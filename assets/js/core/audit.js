// Security audit trail: users/{uid}/audit/{id}. Entries are append-only (firestore.rules allow
// create and read, never update), and they never contain secret values: only the action, the
// kind and id of the record touched, and a coarse device label.
import { db, F, auth } from './firebase.js';

function device() {
  const ua = navigator.userAgent || '';
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Unknown OS';
  return `${browser} on ${os}`;
}
export const deviceLabel = device();

const ALLOWED_META = ['count', 'kind', 'method', 'reason', 'version', 'bytes', 'status'];

export async function audit(action, target = '', targetId = '', meta = {}) {
  const user = auth && auth.currentUser;
  if (!user) return;
  const safeMeta = {};
  for (const k of ALLOWED_META) if (meta[k] !== undefined) safeMeta[k] = typeof meta[k] === 'number' ? meta[k] : String(meta[k]).slice(0, 80);
  try {
    await F.addDoc(F.collection(db, 'users', user.uid, 'audit'), {
      action: String(action).slice(0, 60),
      target: String(target || '').slice(0, 40),
      targetId: String(targetId || '').slice(0, 64),
      meta: safeMeta,
      device: deviceLabel,
      at: F.serverTimestamp()
    });
  } catch (e) {
    console.warn('audit write failed', e.code || e.message);
  }
}

export async function loadAudit(max = 200) {
  const user = auth.currentUser;
  const q = F.query(F.collection(db, 'users', user.uid, 'audit'), F.orderBy('at', 'desc'), F.limit(max));
  const snap = await F.getDocs(q);
  return snap.docs.map((d) => {
    const x = d.data({ serverTimestamps: 'estimate' });
    return { id: d.id, ...x, at: x.at && x.at.toMillis ? x.at.toMillis() : x.at };
  });
}

export const AUDIT_LABELS = {
  'auth.register': 'Account created',
  'auth.login': 'Signed in',
  'auth.logout': 'Signed out',
  'auth.password_changed': 'Login password changed',
  'auth.password_reset_requested': 'Password reset requested',
  'auth.email_change_requested': 'Email change requested',
  'auth.verification_sent': 'Verification email sent',
  'auth.mfa_enrolled': 'Two-factor authentication enabled',
  'auth.mfa_removed': 'Two-factor authentication removed',
  'auth.app_unlocked': 'App unlocked after inactivity',
  'vault.setup': 'Vault created',
  'vault.unlock': 'Vault unlocked',
  'vault.unlock_failed': 'Vault unlock failed',
  'vault.lock': 'Vault locked',
  'vault.recovery_used': 'Vault unlocked with recovery key',
  'vault.master_changed': 'Vault master password changed',
  'vault.recovery_regenerated': 'Vault recovery key replaced',
  'vault.key_rotated': 'Vault encryption key rotated',
  'vault.item_created': 'Vault item added',
  'vault.item_updated': 'Vault item updated',
  'vault.item_deleted': 'Vault item moved to recycle bin',
  'vault.secret_copied': 'Secret copied to clipboard',
  'vault.secret_revealed': 'Secret revealed',
  'file.uploaded': 'File uploaded',
  'file.downloaded': 'File downloaded',
  'file.deleted': 'File moved to recycle bin',
  'file.purged': 'File permanently deleted',
  'record.purged': 'Record permanently deleted',
  'bin.emptied': 'Recycle bin emptied',
  'account.exported': 'Account data exported',
  'account.deletion_started': 'Account deletion started',
  'settings.updated': 'Settings updated'
};
