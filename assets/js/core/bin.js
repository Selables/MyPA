// Recycle bin: soft-deleted records keep a deletedAt time and are purged permanently after the
// retention period (Settings), or on demand. Files are purged chunk by chunk and their size is
// released from the storage counter in the same transaction that removes the file record.
import { APP } from '../config.js';
import * as store from './store.js';
import * as files from './files.js';
import { audit } from './audit.js';

export const BIN_COLLECTIONS = ['schedules', 'activities', 'meetings', 'contacts', 'memories', 'reminders', 'folders', 'files', 'vault', 'birthdays'];

export const BIN_LABELS = {
  schedules: 'Schedule', activities: 'Activity', meetings: 'Meeting', contacts: 'Contact', memories: 'Memory',
  reminders: 'Reminder', folders: 'Folder', files: 'File', vault: 'Vault item', birthdays: 'Birthday'
};

export function retentionDays() {
  const p = (store.profile() && store.profile().prefs) || {};
  return Number(p.retentionDays ?? APP.defaults.retentionDays);
}

export function binItems() {
  const out = [];
  for (const col of BIN_COLLECTIONS) for (const doc of store.trashed(col)) out.push({ col, id: doc.id, doc, deletedAt: doc.deletedAt });
  return out.sort((a, b) => b.deletedAt - a.deletedAt);
}

export async function restoreItem(col, id) {
  const doc = store.get(col, id);
  if (!doc) return;
  if (col === 'files') {
    const folder = doc.folderId ? store.get('folders', doc.folderId) : null;
    await store.update('files', id, { deletedAt: null, ...(doc.folderId && (!folder || folder.deletedAt) ? { folderId: null } : {}) });
    return;
  }
  if (col === 'folders') {
    // Restore the folder, its sub-folders and the files that were deleted with it.
    const ids = [id, ...files.descendantFolderIds(id)];
    for (const fid of ids) {
      const f = store.get('folders', fid);
      if (f && f.deletedAt === doc.deletedAt) await store.restore('folders', fid);
    }
    const parent = doc.parentId ? store.get('folders', doc.parentId) : null;
    if (doc.parentId && (!parent || parent.deletedAt)) await store.update('folders', id, { parentId: null });
    for (const f of store.trashed('files')) if (ids.includes(f.folderId) && f.deletedAt === doc.deletedAt) await store.restore('files', f.id);
    return;
  }
  if (col === 'vault') {
    for (const f of store.trashed('files')) if (f.vault && f.ownerEntry === id && f.deletedAt === doc.deletedAt) await store.restore('files', f.id);
  }
  await store.restore(col, id);
}

export async function purgeItem(col, id, { silent = false } = {}) {
  if (col === 'files') return files.purgeFile(id, { silent });
  if (col === 'vault') {
    for (const f of store.all('files', { deleted: true })) if (f.vault && f.ownerEntry === id) await files.purgeFile(f.id, { silent: true });
  }
  await store.destroy(col, id);
  if (!silent) audit('record.purged', col, id);
}

export async function emptyBin(items = binItems()) {
  // Files first (they release storage), then everything else.
  const ordered = [...items.filter((i) => i.col === 'files'), ...items.filter((i) => i.col !== 'files')];
  let n = 0;
  for (const it of ordered) {
    if (!store.get(it.col, it.id)) continue;
    await purgeItem(it.col, it.id, { silent: true });
    n++;
  }
  if (n) audit('bin.emptied', 'bin', '', { count: n });
  return n;
}

export async function purgeExpired() {
  const days = retentionDays();
  if (!days || days < 1) return 0;
  const cutoff = Date.now() - days * 86400000;
  const expired = binItems().filter((i) => i.deletedAt && i.deletedAt < cutoff);
  if (!expired.length) return 0;
  return emptyBin(expired);
}
