// Firebase initialisation. The SDK is loaded as ES modules from Google's CDN (no build step).
// Firestore uses the default in-memory cache on purpose: personal data is not written to the
// device's IndexedDB, so nothing lingers on a shared computer after sign-out.
import { FIREBASE_CONFIG, FIREBASE_SDK } from '../config.js';

export const configured = Boolean(FIREBASE_CONFIG.apiKey && FIREBASE_CONFIG.projectId);

export let app = null;
export let auth = null;
export let db = null;
export let A = null;   // firebase/auth exports
export let F = null;   // firebase/firestore exports

export async function initFirebase() {
  if (!configured) return false;
  if (app) return true;
  const [appSdk, authSdk, fsSdk] = await Promise.all([
    import(FIREBASE_SDK + 'firebase-app.js'),
    import(FIREBASE_SDK + 'firebase-auth.js'),
    import(FIREBASE_SDK + 'firebase-firestore.js')
  ]);
  A = authSdk;
  F = fsSdk;
  app = appSdk.initializeApp(FIREBASE_CONFIG);
  auth = A.initializeAuth(app, {
    persistence: [A.indexedDBLocalPersistence, A.browserLocalPersistence, A.browserSessionPersistence],
    popupRedirectResolver: undefined
  });
  db = F.getFirestore(app);
  return true;
}

/** Converts Firebase error codes into messages a person can act on. */
export function friendlyError(err) {
  const code = (err && err.code) || '';
  const map = {
    'auth/invalid-credential': 'Incorrect email or password.',
    'auth/invalid-login-credentials': 'Incorrect email or password.',
    'auth/wrong-password': 'Incorrect password.',
    'auth/user-not-found': 'Incorrect email or password.',
    'auth/email-already-in-use': 'An account with this email already exists. Try signing in or resetting your password.',
    'auth/invalid-email': 'Enter a valid email address.',
    'auth/weak-password': 'Choose a stronger password.',
    'auth/password-does-not-meet-requirements': 'The password does not meet the requirements.',
    'auth/too-many-requests': 'Too many attempts. Wait a few minutes, or reset your password.',
    'auth/network-request-failed': 'Network error. Check your connection and try again.',
    'auth/requires-recent-login': 'For your security, confirm your password and try again.',
    'auth/user-disabled': 'This account has been disabled.',
    'auth/invalid-verification-code': 'That code is not valid. Check your authenticator app and try again.',
    'auth/operation-not-allowed': 'This sign-in method is not enabled for this deployment.',
    'auth/unverified-email': 'Verify your email address first.',
    'auth/missing-password': 'Enter your password.',
    'permission-denied': 'Permission denied. You can only access your own data.',
    'unavailable': 'The service is unreachable. Check your connection.',
    'resource-exhausted': 'A usage limit was reached. Try again later.',
    'deadline-exceeded': 'The request took too long. Try again.'
  };
  if (map[code]) return map[code];
  if (err && err.userMessage) return err.userMessage;
  if (err && err.message && !code) return err.message;
  return 'Something went wrong' + (code ? ` (${code})` : '') + '. Please try again.';
}
