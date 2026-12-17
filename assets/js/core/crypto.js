// Personal Vault cryptography — zero-knowledge, client-side.
//
// Key hierarchy
//   master password --PBKDF2-SHA256 (600k)--> KEK ----AES-256-GCM wrap----> DEK (random 256-bit)
//   recovery key    --PBKDF2-SHA256 (210k)--> RKEK ---AES-256-GCM wrap----> DEK (same key)
//   DEK --AES-256-GCM--> each vault entry (AAD binds ciphertext to the account and entry id)
//   DEK --AES-256-GCM wrap--> per-file key --AES-256-GCM--> each chunk of a secret file
//
// The server (Firestore) only ever stores salts, IVs and ciphertext. The master password, the
// recovery key, the KEKs and the DEK exist only in this browser's memory, and the DEK is
// imported as a non-extractable CryptoKey. Locking drops every reference to it.
import { F } from './firebase.js';
import * as store from './store.js';
import { APP } from '../config.js';
import { audit } from './audit.js';

const te = new TextEncoder();
const td = new TextDecoder();
const subtle = crypto.subtle;

export const rand = (n) => crypto.getRandomValues(new Uint8Array(n));
export const toBytes = (u8) => F.Bytes.fromUint8Array(u8);
export const fromBytes = (b) => (b instanceof Uint8Array ? b : b && typeof b.toUint8Array === 'function' ? b.toUint8Array() : new Uint8Array(0));

let session = null;            // { dek: CryptoKey, version, unlockedAt }
let lastUse = 0;
const plain = new Map();       // vault entry id -> decrypted object
const listeners = new Set();

export const isUnlocked = () => session !== null;
export const isSetUp = () => Boolean(store.vaultMeta());
export const lastVaultUse = () => lastUse;
export const touchVault = () => { lastUse = Date.now(); };
export function onVaultChange(cb) { listeners.add(cb); return () => listeners.delete(cb); }
function notify() { for (const cb of listeners) { try { cb(); } catch (e) { console.error(e); } } }

// ---------- primitives ----------
async function deriveKey(secret, salt, iterations) {
  const base = await subtle.importKey('raw', te.encode(String(secret).normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function importAesKey(raw) {
  return subtle.importKey('raw', raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function seal(key, data, aad) {
  const iv = rand(12);
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 }, key, data));
  return { iv, ct };
}
export async function open(key, iv, ct, aad) {
  return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 }, key, ct));
}

const uid = () => store.currentUid();
const dekAad = (version) => te.encode(`mypa/dek/v1/${uid()}/${version}`);
const recAad = (version) => te.encode(`mypa/dek-recovery/v1/${uid()}/${version}`);
const entryAad = (id) => te.encode(`mypa/vault-entry/v1/${uid()}/${id}`);
const fileKeyAad = (fileId) => te.encode(`mypa/file-key/v1/${uid()}/${fileId}`);
const fileMetaAad = (fileId) => te.encode(`mypa/file-meta/v1/${uid()}/${fileId}`);
const chunkAad = (fileId, i) => te.encode(`mypa/file-chunk/v1/${uid()}/${fileId}/${i}`);

// ---------- recovery key ----------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function generateRecoveryKey() {
  const bytes = rand(20);
  let bits = 0, value = 0, out = '';
  for (const b of bytes) {
    value = (value << 8) | b; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  return out.match(/.{4}/g).join('-');
}
export function normalizeRecoveryKey(s) {
  return String(s || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
}

// ---------- unlock throttling (slows down guessing at the keyboard) ----------
function failKey() { return 'mypa.vaultFails.' + uid(); }
function readFails() {
  try { return JSON.parse(localStorage.getItem(failKey()) || '{"n":0,"t":0}'); } catch { return { n: 0, t: 0 }; }
}
function writeFails(v) { try { localStorage.setItem(failKey(), JSON.stringify(v)); } catch { /* ignore */ } }
export function unlockWaitMs() {
  const f = readFails();
  if (f.n < 5) return 0;
  const wait = Math.min(15 * 60000, 30000 * Math.pow(2, f.n - 5));
  return Math.max(0, f.t + wait - Date.now());
}
function recordFailure() { const f = readFails(); writeFails({ n: f.n + 1, t: Date.now() }); }
function clearFailures() { writeFails({ n: 0, t: 0 }); }
function guard() {
  const w = unlockWaitMs();
  if (w > 0) throw Object.assign(new Error('locked'), { userMessage: `Too many failed attempts. Try again in ${Math.ceil(w / 1000)} seconds.` });
}

// ---------- setup / unlock / lock ----------
async function wrapDek(rawDek, password, version) {
  const salt = rand(16);
  const kek = await deriveKey(password, salt, APP.vaultKdfIterations);
  const w = await seal(kek, rawDek, dekAad(version));
  return { salt: toBytes(salt), iter: APP.vaultKdfIterations, wIv: toBytes(w.iv), wCt: toBytes(w.ct) };
}
async function wrapRecovery(rawDek, recoveryKey, version) {
  const rSalt = rand(16);
  const rkek = await deriveKey(normalizeRecoveryKey(recoveryKey), rSalt, APP.recoveryKdfIterations);
  const r = await seal(rkek, rawDek, recAad(version));
  return { rSalt: toBytes(rSalt), rIter: APP.recoveryKdfIterations, rIv: toBytes(r.iv), rCt: toBytes(r.ct) };
}
async function unwrapWithPassword(meta, password) {
  const kek = await deriveKey(password, fromBytes(meta.salt), meta.iter);
  return open(kek, fromBytes(meta.wIv), fromBytes(meta.wCt), dekAad(meta.keyVersion));
}
async function unwrapWithRecovery(meta, recoveryKey) {
  const rkek = await deriveKey(normalizeRecoveryKey(recoveryKey), fromBytes(meta.rSalt), meta.rIter);
  return open(rkek, fromBytes(meta.rIv), fromBytes(meta.rCt), recAad(meta.keyVersion));
}
async function startSession(rawDek, version) {
  session = { dek: await importAesKey(rawDek), version, unlockedAt: Date.now() };
  rawDek.fill(0);
  lastUse = Date.now();
  await decryptAll();
  notify();
}

export async function setupVault(masterPassword) {
  if (String(masterPassword).length < 10) throw Object.assign(new Error('weak'), { userMessage: 'Use at least 10 characters for the master password.' });
  const ref = store.metaRef('vault');
  const rawDek = rand(32);
  const keep = rawDek.slice();
  const recoveryKey = generateRecoveryKey();
  const now = Date.now();
  const meta = {
    v: 1, cipher: 'AES-256-GCM', kdf: 'PBKDF2-HMAC-SHA256', keyVersion: 1,
    ...(await wrapDek(rawDek, masterPassword, 1)),
    ...(await wrapRecovery(rawDek, recoveryKey, 1)),
    createdAt: now, passwordChangedAt: now, recoveryCreatedAt: now, rotatedAt: null,
    history: [{ version: 1, at: now, reason: 'created' }]
  };
  await F.runTransaction(store._db(), async (tx) => {
    const cur = await tx.get(ref);
    if (cur.exists()) throw Object.assign(new Error('exists'), { userMessage: 'A vault already exists for this account.' });
    tx.set(ref, meta);
  });
  await startSession(keep, 1);
  rawDek.fill(0);
  audit('vault.setup', 'vault');
  return recoveryKey;
}

export async function unlock(masterPassword) {
  guard();
  const meta = store.vaultMeta();
  if (!meta) throw Object.assign(new Error('no vault'), { userMessage: 'Set up your vault first.' });
  let raw;
  try {
    raw = await unwrapWithPassword(meta, masterPassword);
  } catch {
    recordFailure();
    audit('vault.unlock_failed', 'vault');
    throw Object.assign(new Error('bad password'), { userMessage: 'Incorrect master password.' });
  }
  clearFailures();
  await startSession(raw, meta.keyVersion);
  audit('vault.unlock', 'vault');
}

/** Unlocks with the recovery key and sets a new master password in the same step. */
export async function recover(recoveryKey, newMasterPassword) {
  guard();
  const meta = store.vaultMeta();
  if (!meta) throw Object.assign(new Error('no vault'), { userMessage: 'There is no vault to recover.' });
  let raw;
  try {
    raw = await unwrapWithRecovery(meta, recoveryKey);
  } catch {
    recordFailure();
    audit('vault.unlock_failed', 'vault', '', { method: 'recovery' });
    throw Object.assign(new Error('bad recovery key'), { userMessage: 'That recovery key is not correct.' });
  }
  clearFailures();
  const wrapped = await wrapDek(raw, newMasterPassword, meta.keyVersion);
  await F.updateDoc(store.metaRef('vault'), { ...wrapped, passwordChangedAt: Date.now() });
  await startSession(raw, meta.keyVersion);
  audit('vault.recovery_used', 'vault');
}

export async function changeMasterPassword(current, next) {
  const meta = store.vaultMeta();
  let raw;
  try { raw = await unwrapWithPassword(meta, current); } catch { throw Object.assign(new Error('bad'), { userMessage: 'The current master password is not correct.' }); }
  const wrapped = await wrapDek(raw, next, meta.keyVersion);
  raw.fill(0);
  await F.updateDoc(store.metaRef('vault'), { ...wrapped, passwordChangedAt: Date.now() });
  audit('vault.master_changed', 'vault');
}

export async function regenerateRecoveryKey(masterPassword) {
  const meta = store.vaultMeta();
  let raw;
  try { raw = await unwrapWithPassword(meta, masterPassword); } catch { throw Object.assign(new Error('bad'), { userMessage: 'Incorrect master password.' }); }
  const recoveryKey = generateRecoveryKey();
  const wrapped = await wrapRecovery(raw, recoveryKey, meta.keyVersion);
  raw.fill(0);
  await F.updateDoc(store.metaRef('vault'), { ...wrapped, recoveryCreatedAt: Date.now() });
  audit('vault.recovery_regenerated', 'vault');
  return recoveryKey;
}

/**
 * Replaces the data-encryption key: every entry is re-encrypted and every secret-file key is
 * re-wrapped under a new DEK, and the new DEK is wrapped under the master password and a new
 * recovery key. Everything is written in one atomic batch, so a failure changes nothing.
 */
export async function rotateKey(masterPassword) {
  const meta = store.vaultMeta();
  let oldRaw;
  try { oldRaw = await unwrapWithPassword(meta, masterPassword); } catch { throw Object.assign(new Error('bad'), { userMessage: 'Incorrect master password.' }); }
  const oldKey = await importAesKey(oldRaw);
  oldRaw.fill(0);
  const entries = store.all('vault', { deleted: true });
  const files = store.all('files', { deleted: true }).filter((f) => f.vault);
  if (entries.length + files.length > APP.maxVaultItemsForRotation) {
    throw Object.assign(new Error('too many'), { userMessage: `Rotation handles up to ${APP.maxVaultItemsForRotation} vault items in one step.` });
  }
  const version = (meta.keyVersion || 1) + 1;
  const newRaw = rand(32);
  const keep = newRaw.slice();
  const newKey = await importAesKey(newRaw);
  const recoveryKey = generateRecoveryKey();
  const batch = F.writeBatch(store._db());
  for (const e of entries) {
    const pt = await open(oldKey, fromBytes(e.iv), fromBytes(e.ct), entryAad(e.id));
    const s = await seal(newKey, pt, entryAad(e.id));
    pt.fill(0);
    batch.update(store.docRef('vault', e.id), { iv: toBytes(s.iv), ct: toBytes(s.ct), kv: version });
  }
  for (const f of files) {
    const fk = await open(oldKey, fromBytes(f.keyIv), fromBytes(f.keyCt), fileKeyAad(f.id));
    const s = await seal(newKey, fk, fileKeyAad(f.id));
    fk.fill(0);
    batch.update(store.docRef('files', f.id), { keyIv: toBytes(s.iv), keyCt: toBytes(s.ct), kv: version });
  }
  const now = Date.now();
  batch.update(store.metaRef('vault'), {
    keyVersion: version,
    ...(await wrapDek(newRaw, masterPassword, version)),
    ...(await wrapRecovery(newRaw, recoveryKey, version)),
    rotatedAt: now, recoveryCreatedAt: now,
    history: [...(meta.history || []), { version, at: now, reason: 'rotation' }].slice(-20)
  });
  newRaw.fill(0);
  await batch.commit();
  await startSession(keep, version);
  audit('vault.key_rotated', 'vault', '', { version, count: entries.length + files.length });
  return recoveryKey;
}

export function lock(reason = 'manual') {
  if (!session) return;
  session = null;
  plain.clear();
  notify();
  if (reason !== 'signout') audit('vault.lock', 'vault', '', { reason });
}

function requireUnlocked() {
  if (!session) throw Object.assign(new Error('vault locked'), { userMessage: 'Unlock your vault first.' });
  lastUse = Date.now();
}

// ---------- entries ----------
export async function encryptEntry(id, obj) {
  requireUnlocked();
  const s = await seal(session.dek, te.encode(JSON.stringify(obj)), entryAad(id));
  return { iv: toBytes(s.iv), ct: toBytes(s.ct), kv: session.version };
}

export async function decryptEntry(doc) {
  requireUnlocked();
  const pt = await open(session.dek, fromBytes(doc.iv), fromBytes(doc.ct), entryAad(doc.id));
  return JSON.parse(td.decode(pt));
}

let decrypting = null;
async function decryptAll() {
  if (!session) return;
  const docs = store.all('vault', { deleted: true });
  const seen = new Set();
  for (const d of docs) {
    seen.add(d.id);
    const sig = d.updatedAt + ':' + d.kv + ':' + (d.ct ? fromBytes(d.ct).length : 0) + ':' + (d.deletedAt || '');
    const cur = plain.get(d.id);
    if (cur && cur.sig === sig) continue;
    try {
      const data = await decryptEntry(d);
      plain.set(d.id, { sig, data });
    } catch {
      plain.set(d.id, { sig, data: null, error: true });
    }
  }
  for (const id of Array.from(plain.keys())) if (!seen.has(id)) plain.delete(id);
}

store.onChange(['vault'], () => {
  if (!session) return;
  decrypting = (decrypting || Promise.resolve()).then(decryptAll).then(notify).catch(console.error);
});

/** Decrypted entries (only while unlocked). */
export function entries(kind = null, { deleted = false } = {}) {
  if (!session) return [];
  return store.all('vault', { deleted: true })
    .filter((d) => (deleted ? true : !d.deletedAt) && (!kind || d.kind === kind))
    .map((d) => {
      const p = plain.get(d.id);
      return { id: d.id, kind: d.kind, createdAt: d.createdAt, updatedAt: d.updatedAt, deletedAt: d.deletedAt, data: p ? p.data : null, error: p ? p.error : false };
    })
    .filter((e) => e.data || e.error);
}
export function entry(id) {
  if (!session) return null;
  const d = store.get('vault', id);
  const p = plain.get(id);
  return d && p ? { id, kind: d.kind, createdAt: d.createdAt, updatedAt: d.updatedAt, deletedAt: d.deletedAt, data: p.data } : null;
}

// ---------- secret files ----------
export async function newFileKey(fileId) {
  requireUnlocked();
  const raw = rand(32);
  const key = await importAesKey(raw);
  const w = await seal(session.dek, raw, fileKeyAad(fileId));
  raw.fill(0);
  return { key, keyIv: toBytes(w.iv), keyCt: toBytes(w.ct), kv: session.version };
}
export async function openFileKey(fileDoc) {
  requireUnlocked();
  const raw = await open(session.dek, fromBytes(fileDoc.keyIv), fromBytes(fileDoc.keyCt), fileKeyAad(fileDoc.id));
  const key = await importAesKey(raw);
  raw.fill(0);
  return key;
}
export async function encryptFileMeta(fileId, obj) {
  requireUnlocked();
  const s = await seal(session.dek, te.encode(JSON.stringify(obj)), fileMetaAad(fileId));
  return { metaIv: toBytes(s.iv), metaCt: toBytes(s.ct) };
}
export async function decryptFileMeta(fileDoc) {
  requireUnlocked();
  const pt = await open(session.dek, fromBytes(fileDoc.metaIv), fromBytes(fileDoc.metaCt), fileMetaAad(fileDoc.id));
  return JSON.parse(td.decode(pt));
}
export async function encryptChunk(key, fileId, i, data) {
  const s = await seal(key, data, chunkAad(fileId, i));
  return { iv: toBytes(s.iv), d: toBytes(s.ct) };
}
export async function decryptChunk(key, fileId, i, chunk) {
  return open(key, fromBytes(chunk.iv), fromBytes(chunk.d), chunkAad(fileId, i));
}

// ---------- password generator ----------
function randomInt(n) {
  const limit = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  let x;
  do { crypto.getRandomValues(buf); x = buf[0]; } while (x >= limit);
  return x % n;
}
export function generatePassword({ length = 20, upper = true, lower = true, digits = true, symbols = true, avoidAmbiguous = false } = {}) {
  let sets = [];
  const amb = /[Il1O0o]/g;
  if (lower) sets.push('abcdefghijklmnopqrstuvwxyz');
  if (upper) sets.push('ABCDEFGHIJKLMNOPQRSTUVWXYZ');
  if (digits) sets.push('0123456789');
  if (symbols) sets.push('!@#$%^&*()-_=+[]{};:,.?/~');
  if (avoidAmbiguous) sets = sets.map((s) => s.replace(amb, ''));
  if (!sets.length) sets = ['abcdefghijklmnopqrstuvwxyz'];
  length = Math.max(sets.length, Math.min(128, length | 0));
  const all = sets.join('');
  const out = sets.map((s) => s[randomInt(s.length)]);
  while (out.length < length) out.push(all[randomInt(all.length)]);
  for (let i = out.length - 1; i > 0; i--) { const j = randomInt(i + 1); [out[i], out[j]] = [out[j], out[i]]; }
  return out.join('');
}

// ---------- clipboard ----------
let clipTimer = null;
export async function copySecret(text, seconds = APP.defaults.clipboardClearSeconds) {
  await navigator.clipboard.writeText(String(text || ''));
  clearTimeout(clipTimer);
  clipTimer = setTimeout(() => { navigator.clipboard.writeText('').catch(() => {}); }, seconds * 1000);
}

// Exposed for tests: primitives without Firestore.
export const _test = { deriveKey, seal, open, generateRecoveryKey, normalizeRecoveryKey, generatePassword };
