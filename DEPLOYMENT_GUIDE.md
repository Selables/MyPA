# Deployment guide

The production site is served by **GitHub Pages** from the `main` branch of the public repository
`Selables/MyPA`, at **https://selables.github.io/MyPA/**. Data and accounts live in the Firebase
project `mypa-f610f`. There is no build step: the repository contents are the site.

## What gets published

Only the files the app needs:

```
.nojekyll  index.html  sw.js  manifest.webmanifest  firestore.rules
assets/**  tests/**  *.md  .gitignore
```

`.nojekyll` stops GitHub from running Jekyll. Never publish service-account keys, `.env` files or
the original project brief (`Prompt.txt`); `.gitignore` excludes them.

## First deployment

1. Create the repository (public, so the free GitHub Pages plan can serve it):
   ```powershell
   gh repo create Selables/MyPA --public --description "MY P.A. — private personal assistant web app"
   ```
2. Push the files to `main` (with git, or with the GitHub API as described below).
3. Enable Pages: **Settings → Pages → Build and deployment → Deploy from a branch →
   `main` / `/ (root)`**, or:
   ```powershell
   gh api -X POST repos/Selables/MyPA/pages -f "source[branch]=main" -f "source[path]=/"
   ```
4. Add `selables.github.io` to Firebase **Authentication → Settings → Authorized domains**.
5. Publish `firestore.rules` in the Firebase console (Firestore Database → Rules) if it changed.
6. Wait for the Pages build (about a minute) and open https://selables.github.io/MyPA/.

## Updating

With git:

```powershell
git add -A
git commit -m "Describe the change"
git push origin main
```

Without git (this machine has none), the release was pushed as a single commit through the
GitHub Git Data API with `gh`: one blob per published file → a tree → a commit whose parent is
the current `main` → update `refs/heads/main`. The script refuses to continue if `main` moved
since it was read, so it never overwrites someone else's push.

Pages redeploys automatically on every push to `main`. Browsers pick up the new version on the
next load: the service worker does not cache the app.

## Checklist after each deployment

- [ ] https://selables.github.io/MyPA/ loads the sign-in page with no console errors.
- [ ] Sign-in works (if it fails with `auth/unauthorized-domain`, re-check Authorized domains).
- [ ] `tests/unit.html` on the live site shows all tests passing.
- [ ] `tests/rules-anonymous.ps1` reports every request denied.
- [ ] If `firestore.rules` changed, the console shows the new version as published.

## Rolling back

Revert the commit on `main` (`git revert <sha>` then push, or re-run the API script with the
previous tree). Firestore data is unaffected by site rollbacks; rules have their own history in
the console (Rules → history) and can be restored there.

## Custom domain (optional)

Add a `CNAME` file containing the domain, configure DNS as GitHub describes, enable **Enforce
HTTPS**, and add the domain to Firebase Authorized domains.
