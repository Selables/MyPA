// MY P.A. configuration.
//
// FIREBASE_CONFIG is the public web-app config of the Firebase project. It is not a secret:
// every visitor's browser receives it. Access to data is controlled by firestore.rules
// (per-user isolation) and by the Authentication > Settings > Authorized domains list.
// Never put service-account keys, admin credentials or private API keys in this file.
export const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyAqUIdqgG1mle0bx_8R9F60vRRnjDUop7w',
  authDomain: 'mypa-f610f.firebaseapp.com',
  projectId: 'mypa-f610f',
  storageBucket: 'mypa-f610f.firebasestorage.app',
  messagingSenderId: '196855572518',
  appId: '1:196855572518:web:daff20f5fa71489628dee7'
};

export const FIREBASE_SDK = 'https://www.gstatic.com/firebasejs/13.5.1/';

export const APP = {
  name: 'MY P.A.',
  fullName: 'MY P.A. — Personal Assistant',
  tagline: 'Your Personal Life. Your Records. Your Digital Space.',
  mission: 'One platform. Your entire personal digital space.',
  version: '1.3.1',

  // Files are stored as chunks in Firestore (Cloud Storage is not available on the Spark plan).
  // These limits are mirrored in firestore.rules; change both together.
  chunkSize: 921600,                 // 900 KiB per chunk document (Firestore documents max out at 1 MiB)
  maxFileSize: 50 * 1024 * 1024,     // 50 MiB per file
  defaultQuota: 100 * 1024 * 1024,   // 100 MiB per user unless quotas/{uid} says otherwise
  uploadBatchChunks: 8,              // chunks per write batch (keeps each request under 10 MiB)

  // Vault key derivation (PBKDF2-HMAC-SHA256). 600k iterations follows OWASP 2023 guidance.
  vaultKdfIterations: 600000,
  recoveryKdfIterations: 210000,
  maxVaultItemsForRotation: 450,

  defaults: {
    theme: 'system',
    dateFormat: 'D MMM YYYY',
    timeFormat: '12h',
    weekStart: 1,                    // 0 = Sunday, 1 = Monday
    vaultLockMinutes: 5,
    appLockMinutes: 30,              // 0 disables the inactivity lock screen
    retentionDays: 30,               // recycle bin retention
    defaultReminderMinutes: 15,
    activityLeadMinutes: 1440,       // deadline warning one day ahead
    clipboardClearSeconds: 30,
    passwordLength: 20
  },

  reminderTickMs: 30000,
  reminderCatchUpHours: 48
};
