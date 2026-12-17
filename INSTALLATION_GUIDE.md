# Installation guide

MY P.A. is a static web app backed by Firebase. Setting up your own copy takes about 15 minutes
and needs no build tools.

## Requirements

- A Google account (for Firebase) — the free **Spark** plan is enough.
- Any static web server for local testing (examples use Python 3).
- A modern browser: current Chrome, Edge, Firefox or Safari (Web Crypto, ES modules, `<dialog>`).

## 1. Create the Firebase project

1. Open https://console.firebase.google.com → **Add project**. Analytics is not needed.
2. **Build → Firestore Database → Create database**, choose **Production mode** and a location
   (this installation uses `europe-west1`; it cannot be changed later).
3. **Build → Authentication → Get started → Sign-in method → Email/Password → Enable**
   (leave "Email link" off).
4. **Authentication → Settings → Password policy**: require upper case, lower case, numeric and
   special characters, minimum length 10, and **Require enforcement**.
5. **Authentication → Settings → Authorized domains**: add the domain you will host on
   (for GitHub Pages, `<your-user>.github.io`). `localhost` is there by default.
6. Optional — two-step verification: enable TOTP multi-factor authentication for the project
   (an Identity Platform feature). Without it the app shows that 2-step verification is not
   available.

## 2. Register the web app

**Project settings → General → Your apps → Web (`</>`)**, give it a name, do **not** enable
Firebase Hosting, and copy the `firebaseConfig` object into `assets/js/config.js`:

```js
export const FIREBASE_CONFIG = {
  apiKey: '…',
  authDomain: '<project-id>.firebaseapp.com',
  projectId: '<project-id>',
  storageBucket: '<project-id>.firebasestorage.app',
  messagingSenderId: '…',
  appId: '…'
};
```

This configuration is public by design; it identifies the project but grants no access. Never
put service-account keys or other secrets in the repository.

## 3. Publish the security rules

**Firestore Database → Rules**: replace the contents with [`firestore.rules`](firestore.rules) and
click **Publish**. Without these rules the app will not work (the default production rules deny
everything), and with weaker rules your users' data would not be isolated.

If you change limits in `assets/js/config.js` (`chunkSize`, `maxFileSize`, `defaultQuota`), change
the matching functions at the top of `firestore.rules` as well.

## 4. Run locally

```powershell
cd "C:\path\to\My P.A"
python -m http.server 5180 --bind 127.0.0.1
```

Open http://localhost:5180/, create an account, and check your inbox for the verification email.

Run the tests:

- http://localhost:5180/tests/unit.html — all tests should pass.
- `powershell -ExecutionPolicy Bypass -File tests\rules-anonymous.ps1` (edit `$project` first) —
  every request must be denied.

## 5. Optional settings

- **Raise a user's storage quota:** in Firestore, create document `quotas/{uid}` with a number
  field `bytes` (for example `524288000` for 500 MB). Users cannot write this collection.
- **Email templates:** Authentication → Templates lets you brand the verification and
  password-reset emails.
- **App Check** (abuse protection) can be added later with reCAPTCHA Enterprise; it is not
  configured in this installation.

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| "Missing or insufficient permissions" everywhere | Rules not published, or published to another database. |
| `auth/unauthorized-domain` | Add the site's domain under Authentication → Settings → Authorized domains. |
| `auth/password-does-not-meet-requirements` | The password policy is enforced server-side; the form lists the rules. |
| Two-step verification says "not enabled" | TOTP MFA is not enabled for the project (step 1.6). |
| Uploads fail with "Not enough storage space" | The account quota is full; empty the recycle bin or raise `quotas/{uid}`. |
