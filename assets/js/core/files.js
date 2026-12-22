// File storage on Cloud Firestore.
//
// Cloud Storage for Firebase needs the paid Blaze plan, so files are split into 900 KiB chunks
// stored as Bytes in users/{uid}/files/{fileId}/chunks/{i}. Nothing is publicly addressable:
// every chunk read goes through the signed-in session and firestore.rules.
//
// Storage quota: creating a file record and adding its size to users/{uid}/meta/usage happen
// in one transaction, and the rules refuse the write unless the two match and the new total
// stays under the quota. Deleting works the same way in reverse.
import { APP } from '../config.js';
import { F } from './firebase.js';
import * as store from './store.js';
import * as vault from './crypto.js';
import { audit } from './audit.js';

// ext -> canonical MIME, kind, content signature
export const TYPES = {
  jpg: ['image/jpeg', 'image', 'jpeg'], jpeg: ['image/jpeg', 'image', 'jpeg'], png: ['image/png', 'image', 'png'],
  webp: ['image/webp', 'image', 'webp'], gif: ['image/gif', 'image', 'gif'],
  mp4: ['video/mp4', 'video', 'ftyp'], m4v: ['video/x-m4v', 'video', 'ftyp'], mov: ['video/quicktime', 'video', 'ftyp'],
  webm: ['video/webm', 'video', 'ebml'], ogv: ['video/ogg', 'video', 'ogg'],
  mp3: ['audio/mpeg', 'audio', 'mp3'], wav: ['audio/wav', 'audio', 'wav'], m4a: ['audio/mp4', 'audio', 'ftyp'],
  aac: ['audio/aac', 'audio', 'aac'], ogg: ['audio/ogg', 'audio', 'ogg'], oga: ['audio/ogg', 'audio', 'ogg'],
  opus: ['audio/ogg', 'audio', 'ogg'], flac: ['audio/flac', 'audio', 'flac'], weba: ['audio/webm', 'audio', 'ebml'],
  pdf: ['application/pdf', 'document', 'pdf'],
  doc: ['application/msword', 'document', 'ole'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'document', 'zip'],
  xls: ['application/vnd.ms-excel', 'document', 'ole'],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'document', 'zip'],
  ppt: ['application/vnd.ms-powerpoint', 'document', 'ole'],
  pptx: ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'document', 'zip'],
  odt: ['application/vnd.oasis.opendocument.text', 'document', 'zip'],
  ods: ['application/vnd.oasis.opendocument.spreadsheet', 'document', 'zip'],
  odp: ['application/vnd.oasis.opendocument.presentation', 'document', 'zip'],
  rtf: ['application/rtf', 'document', 'rtf'],
  txt: ['text/plain', 'document', 'text'], csv: ['text/csv', 'document', 'text'], md: ['text/markdown', 'document', 'text']
};
export const ACCEPT = Object.keys(TYPES).map((e) => '.' + e).join(',');
export const ACCEPT_MEDIA = Object.entries(TYPES).filter(([, t]) => t[1] !== 'document').map(([e]) => '.' + e).join(',');

export const KIND_META = {
  image: { label: 'Images', icon: 'image', color: '#4f46e5', tone: 'primary' },
  video: { label: 'Videos', icon: 'video', color: '#db2777', tone: 'pink' },
  audio: { label: 'Audio', icon: 'music', color: '#0d9488', tone: 'accent' },
  document: { label: 'Documents', icon: 'fileText', color: '#d97706', tone: 'warning' },
  vault: { label: 'Vault files', icon: 'fileLock', color: '#7c3aed', tone: 'violet' },
  other: { label: 'Other', icon: 'file', color: '#64748b', tone: '' }
};

export function extOf(name) {
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(String(name || ''));
  return m ? m[1].toLowerCase() : '';
}
export function classify(name) {
  const ext = extOf(name);
  const t = TYPES[ext];
  return t ? { ext, mime: t[0], kind: t[1], sig: t[2] } : null;
}

function ascii(bytes, off, len) {
  let s = '';
  for (let i = off; i < Math.min(bytes.length, off + len); i++) s += String.fromCharCode(bytes[i]);
  return s;
}
function startsWith(bytes, arr, off = 0) { return arr.every((v, i) => bytes[off + i] === v); }

/** Checks the file's leading bytes against the format its extension claims. */
export async function sniff(file, sig) {
  const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
  switch (sig) {
    case 'jpeg': return startsWith(head, [0xff, 0xd8, 0xff]);
    case 'png': return startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case 'gif': return ascii(head, 0, 6) === 'GIF87a' || ascii(head, 0, 6) === 'GIF89a';
    case 'webp': return ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 4) === 'WEBP';
    case 'wav': return ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 4) === 'WAVE';
    case 'ftyp': return ascii(head, 4, 4) === 'ftyp';
    case 'ebml': return startsWith(head, [0x1a, 0x45, 0xdf, 0xa3]);
    case 'ogg': return ascii(head, 0, 4) === 'OggS';
    case 'flac': return ascii(head, 0, 4) === 'fLaC';
    case 'mp3': return ascii(head, 0, 3) === 'ID3' || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0);
    case 'aac': return ascii(head, 0, 3) === 'ID3' || (head[0] === 0xff && (head[1] & 0xf6) === 0xf0);
    case 'pdf': return ascii(head, 0, 1024).includes('%PDF-');
    case 'zip': return startsWith(head, [0x50, 0x4b, 0x03, 0x04]);
    case 'ole': return startsWith(head, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    case 'rtf': return ascii(head, 0, 5) === '{\\rtf';
    case 'text': return !head.includes(0);
    default: return false;
  }
}

function userError(msg) { return Object.assign(new Error(msg), { userMessage: msg }); }

export function quotaBytes() {
  const q = store.quotaOverride();
  return typeof q === 'number' && q > 0 ? q : APP.defaultQuota;
}
export function usedBytes() {
  const u = store.usage();
  return u && typeof u.bytes === 'number' ? u.bytes : 0;
}

export async function validateFile(file) {
  const info = classify(file.name);
  if (!info) throw userError(`"${file.name}": this file type is not supported.`);
  if (!file.size) throw userError(`"${file.name}" is empty.`);
  if (file.size > APP.maxFileSize) throw userError(`"${file.name}" is larger than the ${Math.round(APP.maxFileSize / 1048576)} MB limit.`);
  if (!(await sniff(file, info.sig))) throw userError(`"${file.name}" does not look like a real .${info.ext} file, so it was not uploaded.`);
  if (usedBytes() + file.size > quotaBytes()) throw userError(`Not enough storage for "${file.name}". Free up space in Storage Management.`);
  return info;
}

// ---------- thumbnails & media metadata ----------
function canvasThumb(source, w, h, max = 360) {
  const scale = Math.min(1, max / Math.max(w, h));
  const cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale));
  const c = document.createElement('canvas');
  c.width = cw; c.height = ch;
  c.getContext('2d').drawImage(source, 0, 0, cw, ch);
  for (const q of [0.72, 0.55, 0.4]) {
    let url = c.toDataURL('image/webp', q);
    if (!url.startsWith('data:image/webp')) url = c.toDataURL('image/jpeg', q);
    if (url.length < 70000) return url;
  }
  return '';
}

function withTimeout(p, ms) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
}

export async function mediaMeta(file, kind) {
  const out = {};
  try {
    if (kind === 'image') {
      const bmp = await createImageBitmap(file);
      out.width = bmp.width; out.height = bmp.height;
      out.thumb = canvasThumb(bmp, bmp.width, bmp.height);
      bmp.close && bmp.close();
    } else if (kind === 'video' || kind === 'audio') {
      const url = URL.createObjectURL(file);
      const el = document.createElement(kind === 'video' ? 'video' : 'audio');
      el.muted = true; el.preload = 'metadata'; el.playsInline = true; el.src = url;
      try {
        await withTimeout(new Promise((res, rej) => { el.onloadedmetadata = res; el.onerror = () => rej(new Error('decode')); }), 10000);
        if (isFinite(el.duration)) out.duration = Math.round(el.duration * 10) / 10;
        if (kind === 'video') {
          out.width = el.videoWidth; out.height = el.videoHeight;
          el.currentTime = Math.min(1, (el.duration || 2) * 0.1);
          await withTimeout(new Promise((res) => { el.onseeked = res; }), 8000);
          if (el.videoWidth) out.thumb = canvasThumb(el, el.videoWidth, el.videoHeight);
        }
      } finally {
        el.removeAttribute('src'); el.load && el.load();
        URL.revokeObjectURL(url);
      }
    }
  } catch (e) {
    console.info('media metadata unavailable for', file.name, e.message);
  }
  return out;
}

// ---------- upload ----------
const usageRef = () => store.metaRef('usage');
const chunkRef = (fileId, i) => F.doc(store._db(), 'users', store.currentUid(), 'files', fileId, 'chunks', String(i));

export async function uploadFile(file, { folderId = null, inVault = false, ownerEntry = null, onProgress = null, description = '', tags = [] } = {}) {
  const info = await validateFile(file);
  const id = store.newId('files');
  const size = file.size;
  const chunkCount = Math.ceil(size / APP.chunkSize);
  let fileKey = null;
  const record = {
    size, chunkCount, status: 'uploading', vault: Boolean(inVault), folderId: inVault ? null : (folderId || null),
    ownerEntry: inVault && ownerEntry ? String(ownerEntry) : null,
    description: inVault ? '' : String(description || '').slice(0, 2000), tags: inVault ? [] : tags,
    createdAt: F.serverTimestamp(), updatedAt: F.serverTimestamp(), deletedAt: null
  };
  if (inVault) {
    const k = await vault.newFileKey(id);
    fileKey = k.key;
    Object.assign(record, { name: 'Encrypted file', ext: 'bin', mime: 'application/octet-stream', kind: 'vault', keyIv: k.keyIv, keyCt: k.keyCt, kv: k.kv });
    Object.assign(record, await vault.encryptFileMeta(id, { name: file.name.slice(0, 200), ext: info.ext, mime: info.mime, kind: info.kind }));
  } else {
    Object.assign(record, { name: file.name.slice(0, 200), ext: info.ext, mime: info.mime, kind: info.kind });
    Object.assign(record, await mediaMeta(file, info.kind));
  }

  // 1) file record + quota counter, atomically
  await F.runTransaction(store._db(), async (tx) => {
    const u = await tx.get(usageRef());
    const cur = u.exists() ? u.data() : { bytes: 0, files: 0 };
    if ((cur.bytes || 0) + size > quotaBytes()) throw userError('Not enough storage space for this file.');
    tx.set(store.docRef('files', id), record);
    tx.update(usageRef(), { bytes: (cur.bytes || 0) + size, files: (cur.files || 0) + 1, lastFile: id, op: 'add' });
  });

  // 2) chunks, a few per batch
  try {
    let written = 0;
    for (let start = 0; start < chunkCount; start += APP.uploadBatchChunks) {
      const batch = F.writeBatch(store._db());
      const end = Math.min(chunkCount, start + APP.uploadBatchChunks);
      for (let i = start; i < end; i++) {
        const buf = new Uint8Array(await file.slice(i * APP.chunkSize, Math.min(size, (i + 1) * APP.chunkSize)).arrayBuffer());
        const data = fileKey ? await vault.encryptChunk(fileKey, id, i, buf) : { d: F.Bytes.fromUint8Array(buf) };
        batch.set(chunkRef(id, i), { i, ...data });
        written += buf.length;
      }
      await batch.commit();
      if (onProgress) onProgress(written / size);
    }
    await F.updateDoc(store.docRef('files', id), { status: 'ready', updatedAt: F.serverTimestamp() });
  } catch (err) {
    try { await purgeFile(id, { silent: true }); } catch (e2) { console.warn('cleanup failed', e2); }
    throw err;
  }
  audit('file.uploaded', inVault ? 'vault-file' : 'file', id, { kind: inVault ? 'vault' : info.kind, bytes: size });
  return id;
}

// ---------- upload queue (drives the progress panel) ----------
const queue = [];
const qListeners = new Set();
export const uploadQueue = () => queue;
export function onQueueChange(cb) { qListeners.add(cb); return () => qListeners.delete(cb); }
const qNotify = () => qListeners.forEach((cb) => cb(queue));

// The progress panel shows real names, including those of secret files. When the vault locks,
// finished secret-file rows lose their names so nothing from the vault stays on screen.
vault.onVaultChange(() => {
  if (vault.isUnlocked()) return;
  let changed = false;
  for (const it of queue) if (it.inVault && it.name !== 'Encrypted file') { it.name = 'Encrypted file'; it.error = it.error ? 'Upload failed' : ''; changed = true; }
  if (changed) qNotify();
});

export async function enqueueUploads(fileList, opts = {}) {
  const items = Array.from(fileList).map((f) => ({ id: Math.random().toString(36).slice(2), name: f.name, size: f.size, progress: 0, status: 'queued', error: '', file: f, inVault: !!opts.inVault }));
  queue.push(...items);
  qNotify();
  const ids = [];
  for (const it of items) {
    it.status = 'uploading'; qNotify();
    try {
      const fid = await uploadFile(it.file, { ...opts, onProgress: (p) => { it.progress = p; qNotify(); } });
      it.status = 'done'; it.progress = 1; it.fileId = fid; ids.push(fid);
    } catch (e) {
      it.status = 'error'; it.error = (e && (e.userMessage || e.message)) || 'Upload failed';
    }
    it.file = null;
    qNotify();
  }
  return { ids, failed: items.filter((i) => i.status === 'error') };
}
export function clearFinishedUploads() {
  for (let i = queue.length - 1; i >= 0; i--) if (queue[i].status === 'done' || queue[i].status === 'error') queue.splice(i, 1);
  qNotify();
}

// ---------- download / preview ----------
const cache = new Map(); // fileId -> { blob, at }
let cacheBytes = 0;
const CACHE_LIMIT = 120 * 1024 * 1024;

function cachePut(id, blob) {
  cache.set(id, { blob, at: Date.now() });
  cacheBytes += blob.size;
  while (cacheBytes > CACHE_LIMIT && cache.size > 1) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    cacheBytes -= oldest[1].blob.size;
    cache.delete(oldest[0]);
  }
}
export function dropCache() { cache.clear(); cacheBytes = 0; }

/** Returns { blob, name, mime, kind } with secret files decrypted in memory. */
export async function getFile(id, { onProgress = null } = {}) {
  const f = store.get('files', id);
  if (!f) throw userError('File not found.');
  let name = f.name, mime = f.mime, kind = f.kind;
  if (f.vault) {
    const m = await vault.decryptFileMeta(f);
    name = m.name; mime = m.mime; kind = m.kind;
  }
  const hit = cache.get(id);
  if (hit) { hit.at = Date.now(); return { blob: hit.blob, name, mime, kind }; }
  const snap = await F.getDocs(F.collection(store._db(), 'users', store.currentUid(), 'files', id, 'chunks'));
  const chunks = snap.docs.map((d) => d.data()).sort((a, b) => a.i - b.i);
  if (chunks.length !== f.chunkCount) throw userError('This file is incomplete (its upload did not finish). Delete it and upload again.');
  const key = f.vault ? await vault.openFileKey(f) : null;
  const parts = [];
  for (let i = 0; i < chunks.length; i++) {
    parts.push(key ? await vault.decryptChunk(key, id, i, chunks[i]) : chunks[i].d.toUint8Array());
    if (onProgress) onProgress((i + 1) / chunks.length);
  }
  const blob = new Blob(parts, { type: mime });
  if (!f.vault) cachePut(id, blob); // decrypted secret files are never cached
  return { blob, name, mime, kind };
}

export async function downloadFile(id) {
  const { blob, name } = await getFile(id);
  const { downloadBlob } = await import('./utils.js');
  downloadBlob(blob, name);
  const f = store.get('files', id);
  audit('file.downloaded', f && f.vault ? 'vault-file' : 'file', id);
}

// ---------- organise ----------
export async function renameFile(id, newName) {
  const f = store.get('files', id);
  const clean = String(newName || '').trim().slice(0, 200);
  if (!clean) throw userError('Enter a name.');
  if (f.vault) {
    const meta = await vault.decryptFileMeta(f);
    const name = extOf(clean) === meta.ext ? clean : clean + '.' + meta.ext;
    await store.update('files', id, await vault.encryptFileMeta(id, { ...meta, name }));
    return;
  }
  const name = extOf(clean) === f.ext ? clean : clean + '.' + f.ext;
  await store.update('files', id, { name });
}

export async function moveFiles(ids, folderId) {
  const batch = F.writeBatch(store._db());
  for (const id of ids) batch.update(store.docRef('files', id), { folderId: folderId || null, updatedAt: F.serverTimestamp() });
  await batch.commit();
}

export async function copyFile(id, folderId) {
  const f = store.get('files', id);
  const { blob, name } = await getFile(id);
  const dot = name.lastIndexOf('.');
  const copyName = dot > 0 ? `${name.slice(0, dot)} (copy)${name.slice(dot)}` : `${name} (copy)`;
  const file = new File([blob], copyName, { type: blob.type });
  return uploadFile(file, { folderId: folderId === undefined ? f.folderId : folderId, inVault: Boolean(f.vault), description: f.description || '', tags: f.tags || [] });
}

export async function trashFile(id) {
  await store.softDelete('files', id);
  audit('file.deleted', 'file', id);
}

/** Permanent deletion: chunks first, then the record and the quota counter together. */
export async function purgeFile(id, { silent = false } = {}) {
  const f = store.get('files', id);
  const count = f ? f.chunkCount : 0;
  for (let start = 0; start < count; start += 450) {
    const batch = F.writeBatch(store._db());
    for (let i = start; i < Math.min(count, start + 450); i++) batch.delete(chunkRef(id, i));
    await batch.commit();
  }
  await F.runTransaction(store._db(), async (tx) => {
    const fs = await tx.get(store.docRef('files', id));
    if (!fs.exists()) return;
    const size = fs.data().size || 0;
    const u = await tx.get(usageRef());
    const cur = u.data();
    tx.delete(store.docRef('files', id));
    tx.update(usageRef(), { bytes: (cur.bytes || 0) - size, files: Math.max(0, (cur.files || 0) - 1), lastFile: id, op: 'remove' });
  });
  cache.delete(id);
  if (!silent) audit('file.purged', f && f.vault ? 'vault-file' : 'file', id);
}

// ---------- folders ----------
export function folderPath(folderId) {
  const path = [];
  let cur = folderId ? store.get('folders', folderId) : null;
  let guard = 0;
  while (cur && guard++ < 50) { path.unshift(cur); cur = cur.parentId ? store.get('folders', cur.parentId) : null; }
  return path;
}
export function descendantFolderIds(folderId) {
  const out = [];
  const stack = [folderId];
  const folders = store.all('folders', { deleted: true });
  while (stack.length) {
    const id = stack.pop();
    for (const f of folders) if (f.parentId === id) { out.push(f.id); stack.push(f.id); }
  }
  return out;
}
export async function trashFolder(folderId) {
  const ids = [folderId, ...descendantFolderIds(folderId)];
  const now = Date.now();
  const writes = [];
  for (const fid of ids) writes.push(['folders', fid]);
  for (const f of store.all('files')) if (ids.includes(f.folderId)) writes.push(['files', f.id]);
  for (let i = 0; i < writes.length; i += 450) {
    const batch = F.writeBatch(store._db());
    for (const [c, id] of writes.slice(i, i + 450)) batch.update(store.docRef(c, id), { deletedAt: now, updatedAt: F.serverTimestamp() });
    await batch.commit();
  }
  return writes.length;
}

export function storageBreakdown() {
  const out = { image: 0, video: 0, audio: 0, document: 0, vault: 0, other: 0, total: 0, count: 0, trash: 0, incomplete: 0 };
  for (const f of store.all('files', { deleted: true })) {
    const k = out[f.kind] !== undefined ? f.kind : 'other';
    out[k] += f.size || 0;
    out.total += f.size || 0;
    out.count++;
    if (f.deletedAt) out.trash += f.size || 0;
    if (f.status === 'uploading') out.incomplete++;
  }
  return out;
}
