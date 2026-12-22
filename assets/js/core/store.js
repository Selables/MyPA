// Live, per-user data store over Cloud Firestore.
//
// Every record lives under users/{uid}/<collection>/<id>; the uid comes from the signed-in
// Firebase session, never from the URL or the page, and firestore.rules refuse any path whose
// uid is not the caller's own. Collections are mirrored in memory with onSnapshot so the
// dashboard, search and calendar work instantly and stay current across devices.
import { auth, db, F } from './firebase.js';

export const COLLECTIONS = ['schedules', 'activities', 'meetings', 'contacts', 'memories', 'reminders', 'notifications', 'folders', 'files', 'vault', 'birthdays'];

const state = {
  uid: null,
  profile: null,
  usage: null,
  quota: null,
  vaultMeta: null,
  cols: new Map(),     // name -> Map(id -> doc)
  ready: new Map(),    // name -> Promise
  unsubs: [],
  listeners: new Set()
};

export function currentUid() {
  const u = auth && auth.currentUser;
  if (!u) throw Object.assign(new Error('Not signed in'), { code: 'unauthenticated' });
  return u.uid;
}

const userDoc = () => F.doc(db, 'users', currentUid());
export const colRef = (name) => F.collection(db, 'users', currentUid(), name);
export const docRef = (name, id) => F.doc(db, 'users', currentUid(), name, id);
export const metaRef = (id) => F.doc(db, 'users', currentUid(), 'meta', id);
export const newId = (name) => F.doc(colRef(name)).id;

/** Firestore Timestamps become epoch milliseconds so the UI only deals with numbers. */
function normalize(data) {
  const out = {};
  for (const [k, v] of Object.entries(data || {})) {
    if (v && typeof v === 'object' && typeof v.toMillis === 'function') out[k] = v.toMillis();
    else out[k] = v;
  }
  return out;
}

function emit(name) {
  for (const l of state.listeners) {
    if (!l.names || l.names.includes(name)) {
      try { l.cb(name); } catch (e) { console.error(e); }
    }
  }
}

/** Subscribe to changes; returns an unsubscribe function. names = null means everything. */
export function onChange(names, cb) {
  const l = { names: names ? [].concat(names) : null, cb };
  state.listeners.add(l);
  return () => state.listeners.delete(l);
}

export async function start(uid) {
  stop();
  state.uid = uid;
  // Profile document
  await new Promise((resolve) => {
    let first = true;
    state.unsubs.push(F.onSnapshot(userDoc(), (snap) => {
      state.profile = snap.exists() ? { id: snap.id, ...normalize(snap.data({ serverTimestamps: 'estimate' })) } : null;
      emit('profile');
      if (first) { first = false; resolve(); }
    }, (err) => { console.warn('profile listener', err.code); if (first) { first = false; resolve(); } }));
  });
  state.unsubs.push(F.onSnapshot(metaRef('usage'), (snap) => {
    state.usage = snap.exists() ? snap.data() : null;
    emit('usage');
  }, (err) => console.warn('usage listener', err.code)));
  state.ready.set('vaultMeta', new Promise((resolve) => {
    state.unsubs.push(F.onSnapshot(metaRef('vault'), (snap) => {
      state.vaultMeta = snap.exists() ? snap.data() : null;
      emit('vaultMeta');
      resolve();
    }, (err) => { console.warn('vault meta listener', err.code); resolve(); }));
  }));
  F.getDoc(F.doc(db, 'quotas', uid)).then((s) => { state.quota = s.exists() ? s.data().bytes : null; emit('usage'); }).catch(() => {});

  for (const name of COLLECTIONS) {
    const map = new Map();
    state.cols.set(name, map);
    let q = colRef(name);
    if (name === 'notifications') q = F.query(q, F.orderBy('createdAt', 'desc'), F.limit(300));
    state.ready.set(name, new Promise((resolve) => {
      let first = true;
      state.unsubs.push(F.onSnapshot(q, (snap) => {
        for (const ch of snap.docChanges()) {
          if (ch.type === 'removed') map.delete(ch.doc.id);
          else map.set(ch.doc.id, { id: ch.doc.id, ...normalize(ch.doc.data({ serverTimestamps: 'estimate' })) });
        }
        emit(name);
        if (first) { first = false; resolve(); }
      }, (err) => {
        console.warn('listener', name, err.code);
        if (first) { first = false; resolve(); }
      }));
    }));
  }
}

export function stop() {
  for (const u of state.unsubs) { try { u(); } catch { /* ignore */ } }
  state.unsubs = [];
  state.cols.clear();
  state.ready.clear();
  state.profile = null;
  state.usage = null;
  state.quota = null;
  state.vaultMeta = null;
  state.uid = null;
}

export const whenReady = (names = COLLECTIONS) => Promise.all([].concat(names).map((n) => state.ready.get(n) || Promise.resolve()));

export const profile = () => state.profile;
export const usage = () => state.usage;
export const quotaOverride = () => state.quota;
export const vaultMeta = () => state.vaultMeta;

/** All live records of a collection. Soft-deleted ones are excluded unless asked for. */
export function all(name, { deleted = false } = {}) {
  const m = state.cols.get(name);
  if (!m) return [];
  const arr = Array.from(m.values());
  return deleted ? arr : arr.filter((x) => !x.deletedAt);
}
export function trashed(name) {
  const m = state.cols.get(name);
  return m ? Array.from(m.values()).filter((x) => x.deletedAt) : [];
}
export function get(name, id) {
  const m = state.cols.get(name);
  return m ? m.get(id) || null : null;
}

const stamp = () => F.serverTimestamp();

function clean(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) if (v !== undefined) out[k] = v;
  return out;
}

export async function create(name, data, id = null) {
  const ref = id ? docRef(name, id) : F.doc(colRef(name));
  await F.setDoc(ref, clean({ ...data, createdAt: stamp(), updatedAt: stamp(), deletedAt: null }));
  return ref.id;
}

export async function update(name, id, patch) {
  await F.updateDoc(docRef(name, id), clean({ ...patch, updatedAt: stamp() }));
}

export async function softDelete(name, id) {
  await F.updateDoc(docRef(name, id), { deletedAt: Date.now(), updatedAt: stamp() });
}

export async function restore(name, id) {
  await F.updateDoc(docRef(name, id), { deletedAt: null, updatedAt: stamp() });
}

export async function destroy(name, id) {
  await F.deleteDoc(docRef(name, id));
}

export async function saveProfile(patch) {
  await F.setDoc(userDoc(), clean({ ...patch, updatedAt: stamp() }), { merge: true });
}

export async function savePrefs(patch) {
  const p = state.profile && state.profile.prefs ? state.profile.prefs : {};
  await saveProfile({ prefs: { ...p, ...patch } });
}

/** Creates the profile and storage-usage documents for a new account (idempotent). */
export async function ensureAccountDocs(user, extra = {}) {
  const uref = F.doc(db, 'users', user.uid);
  const snap = await F.getDoc(uref);
  if (!snap.exists()) {
    await F.setDoc(uref, {
      displayName: extra.displayName || user.displayName || '',
      email: user.email || '',
      photo: '',
      status: 'active',
      prefs: {},
      createdAt: stamp(),
      updatedAt: stamp()
    });
  }
  const usageRef = F.doc(db, 'users', user.uid, 'meta', 'usage');
  const us = await F.getDoc(usageRef);
  if (!us.exists()) await F.setDoc(usageRef, { bytes: 0, files: 0, lastFile: '', op: 'init' });
}

export const _db = () => db;
export { state as _state };
