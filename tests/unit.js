// MY P.A. unit tests: run tests/unit.html from a local web server (no Firebase calls are made).
import { esc, html, raw, safeHref, toCSV, parseCSV, matches, highlight, formatBytes, safeFilename, parseTags } from '../assets/js/core/utils.js';
import { _test as C } from '../assets/js/core/crypto.js';
import * as T from '../assets/js/core/time.js';
import { classify, sniff, extOf } from '../assets/js/core/files.js';
import { _crc32, zip } from '../assets/js/core/zip.js';
import { passwordStrength, passwordInput, field, formToObject } from '../assets/js/core/ui.js';
import { passwordOk, maskEmail } from '../assets/js/pages/auth.js';
import * as BD from '../assets/js/core/birthdays.js';
import { compareVersions, versionIn } from '../assets/js/core/update.js';

const results = [];
let current = '';
function group(name) { current = name; }
function ok(cond, name, detail = '') { results.push({ group: current, name, pass: Boolean(cond), detail: cond ? '' : String(detail) }); }
function eq(a, b, name) { ok(JSON.stringify(a) === JSON.stringify(b), name, `expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); }
async function rejects(p, name) { try { await p; ok(false, name, 'did not reject'); } catch { ok(true, name); } }
const te = new TextEncoder(), td = new TextDecoder();

// ---------- escaping & helpers ----------
group('XSS-safe templating');
eq(esc('<img src=x onerror="a()">'), '&lt;img src=x onerror=&quot;a()&quot;&gt;', 'esc escapes markup and quotes');
eq(html`<p>${'<script>alert(1)</script>'}</p>`.s, '<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>', 'html`` escapes interpolated values');
eq(html`<p>${raw('<b>ok</b>')}</p>`.s, '<p><b>ok</b></p>', 'raw() passes trusted markup through');
eq(html`${['<a>', '<b>']}`.s, '&lt;a&gt;&lt;b&gt;', 'arrays are escaped item by item');
eq(html`${null}${undefined}${false}`.s, '', 'null/undefined/false render as empty');
ok(!highlight('<x> test', 'test').includes('<x>'), 'highlight() escapes text around matches');

group('Safe links');
eq(safeHref('javascript:alert(1)'), '', 'javascript: URLs are rejected');
eq(safeHref('data:text/html,<script>'), '', 'data: URLs are rejected');
eq(safeHref('https://example.com/a'), 'https://example.com/a', 'https URLs are kept');
eq(safeHref('example.com'), 'https://example.com', 'bare domains become https');
eq(safeHref('mailto:a@b.co'), 'mailto:a@b.co', 'mailto is allowed');
eq(safeHref('  JaVaScRiPt:alert(1)'), '', 'mixed-case javascript: is rejected');

group('CSV');
const csv = toCSV([{ a: '=1+1', b: 'x,"y"' }, { a: '@SUM(A1)', b: 'line\nbreak' }], [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }]);
ok(csv.includes("'=1+1") && csv.includes("'@SUM(A1)"), 'formula injection is neutralised');
const rows = parseCSV(csv.replace(/^﻿/, ''));
eq(rows[1][1], 'x,"y"', 'quotes and commas round-trip');
eq(rows[2][1], 'line\nbreak', 'newlines inside cells round-trip');

group('Misc helpers');
ok(matches('alpha gam', 'Alpha beta', ['gamma']), 'matches() needs every word, any field');
ok(!matches('delta', 'Alpha beta'), 'matches() rejects missing words');
eq(formatBytes(1536), '1.5 KB', 'formatBytes');
eq(safeFilename('../../etc/pa:ss?wd'), '_.._etc_pa_ss_wd'.replace(/^_/, '_'), 'safeFilename strips path and reserved characters');
ok(!safeFilename('../x').includes('/'), 'safeFilename never keeps slashes');
eq(parseTags(' a, b ,a,,c '), ['a', 'b', 'c'], 'parseTags trims and de-duplicates');

// ---------- passwords ----------
group('Password rules & strength');
ok(!passwordOk('short1!A'), 'login passwords need 10+ characters');
ok(!passwordOk('alllowercase1!'), 'login passwords need an uppercase letter');
ok(passwordOk('Correct-Horse-9'), 'a compliant password passes');
ok(passwordStrength('password123').score <= 1, '"password123" is weak');
ok(passwordStrength('v9#Lq2!xT7@pRz4&Wm').score >= 3, 'long random password is strong');

// ---------- crypto ----------
group('Vault cryptography (AES-256-GCM, PBKDF2)');
const salt = crypto.getRandomValues(new Uint8Array(16));
const aad = te.encode('mypa/vault-entry/v1/uid/entry1');
const t0 = performance.now();
const k1 = await C.deriveKey('correct horse battery staple', salt, 600000);
const kdfMs = Math.round(performance.now() - t0);
ok(kdfMs > 30, `PBKDF2 600k iterations takes real work (${kdfMs} ms)`);
const msg = te.encode(JSON.stringify({ password: 's3cret', note: 'ünïcødé' }));
const box = await C.seal(k1, msg, aad);
ok(box.iv.length === 12, '96-bit random IV');
ok(box.ct.length === msg.length + 16, 'ciphertext carries a 128-bit authentication tag');
ok(!td.decode(box.ct).includes('s3cret'), 'ciphertext does not contain the plaintext');
eq(td.decode(await C.open(k1, box.iv, box.ct, aad)), td.decode(msg), 'decrypts with the right key and AAD');
const box2 = await C.seal(k1, msg, aad);
ok(box2.iv.join() !== box.iv.join() && box2.ct.join() !== box.ct.join(), 'same plaintext encrypts differently each time');
const k2 = await C.deriveKey('wrong password', salt, 600000);
await rejects(C.open(k2, box.iv, box.ct, aad), 'a wrong master password cannot decrypt');
await rejects(C.open(k1, box.iv, box.ct, te.encode('mypa/vault-entry/v1/OTHER-USER/entry1')), 'ciphertext moved to another user or entry fails (AAD binding)');
const tampered = box.ct.slice(); tampered[3] ^= 1;
await rejects(C.open(k1, box.iv, tampered, aad), 'tampered ciphertext is rejected');
const k3 = await C.deriveKey('correct horse battery staple', crypto.getRandomValues(new Uint8Array(16)), 600000);
await rejects(C.open(k3, box.iv, box.ct, aad), 'a different salt yields a different key');

group('Recovery key');
const rk = C.generateRecoveryKey();
ok(/^[A-Z2-7]{4}(-[A-Z2-7]{4}){7}$/.test(rk), `format XXXX-…-XXXX, 160 bits (${rk.length} chars)`);
eq(C.normalizeRecoveryKey(rk.toLowerCase().replace(/-/g, ' ')), rk.replace(/-/g, ''), 'normalisation ignores case, spaces and dashes');
ok(C.generateRecoveryKey() !== rk, 'recovery keys are random');

group('Password generator');
const g = C.generatePassword({ length: 24 });
ok(g.length === 24 && /[a-z]/.test(g) && /[A-Z]/.test(g) && /\d/.test(g) && /[^A-Za-z0-9]/.test(g), 'includes every enabled character class');
ok(/^\d+$/.test(C.generatePassword({ length: 12, upper: false, lower: false, symbols: false })), 'digits-only option');
ok(!/[Il1O0o]/.test(Array.from({ length: 40 }, () => C.generatePassword({ length: 32, avoidAmbiguous: true })).join('')), 'avoid-ambiguous removes look-alike characters');
eq(C.generatePassword({ length: 500 }).length, 128, 'length is capped at 128');
const set = new Set(Array.from({ length: 200 }, () => C.generatePassword({ length: 16 })));
ok(set.size === 200, 'no repeats in 200 generated passwords');

// ---------- time & recurrence ----------
group('Time zones & recurrence');
T.setTimePrefs({ tz: 'America/New_York', dateFormat: 'D MMM YYYY', timeFormat: '24h', weekStart: 1 });
const ny = T.fromParts(2026, 3, 8, 12, 0); // DST starts 8 Mar 2026 in New York
eq(new Date(ny).toISOString(), '2026-03-08T16:00:00.000Z', 'fromParts respects DST (New York, 8 Mar 2026)');
eq(T.fmtTime(ny), '12:00', 'fmtTime in the user zone');
T.setTimePrefs({ tz: 'UTC' });
eq(T.daysBetween('2026-02-27', '2026-03-02'), 3, 'daysBetween across February');
eq(T.addDays('2024-02-28', 1), '2024-02-29', 'addDays handles leap years');
const mon = T.occurrences({ start: T.fromParts(2026, 1, 31, 9, 0), end: T.fromParts(2026, 1, 31, 10, 0), recurrence: { freq: 'monthly', interval: 1 } }, T.fromParts(2026, 1, 1), T.fromParts(2026, 6, 1));
eq(mon.map((o) => o.key), ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31'], 'monthly on the 31st clamps to month end');
const wk = T.occurrences({ start: T.fromParts(2026, 12, 7, 8, 0), end: T.fromParts(2026, 12, 7, 9, 0), recurrence: { freq: 'weekly', interval: 1, days: [1, 3, 5] } }, T.fromParts(2026, 12, 7), T.fromParts(2026, 12, 14));
eq(wk.map((o) => o.key), ['2026-12-07', '2026-12-09', '2026-12-11'], 'weekly on Mon/Wed/Fri');
const cnt = T.occurrences({ start: T.fromParts(2026, 1, 1, 7, 0), end: T.fromParts(2026, 1, 1, 7, 30), recurrence: { freq: 'daily', interval: 2, count: 3 } }, T.fromParts(2026, 1, 1), T.fromParts(2026, 2, 1));
eq(cnt.map((o) => o.key), ['2026-01-01', '2026-01-03', '2026-01-05'], 'every 2 days, 3 times');
const ex = T.occurrences({ start: T.fromParts(2026, 1, 1, 7, 0), end: T.fromParts(2026, 1, 1, 8, 0), recurrence: { freq: 'daily', interval: 1, until: '2026-01-04' }, exceptions: ['2026-01-02'] }, T.fromParts(2026, 1, 1), T.fromParts(2026, 2, 1));
eq(ex.map((o) => o.key), ['2026-01-01', '2026-01-03', '2026-01-04'], 'until date and skipped occurrences');
const yr = T.nextOccurrence({ start: T.fromParts(2024, 2, 29, 9, 0), end: T.fromParts(2024, 2, 29, 9, 0), recurrence: { freq: 'yearly', interval: 1 } }, T.fromParts(2026, 1, 1));
eq(T.dayKey(yr.start), '2026-02-28', 'yearly on 29 Feb falls on 28 Feb in non-leap years');
eq(T.fmtDate('2026-12-17', 'DD/MM/YYYY'), '17/12/2026', 'date format DD/MM/YYYY');

// ---------- files ----------
group('Upload validation');
eq(classify('Report.PDF').mime, 'application/pdf', 'extension lookup is case-insensitive');
eq(classify('evil.exe'), null, 'executables are not accepted');
eq(classify('page.html'), null, 'HTML is not accepted (could run scripts)');
eq(classify('vector.svg'), null, 'SVG is not accepted (could run scripts)');
eq(extOf('archive.tar.gz'), 'gz', 'extOf uses the last extension');
const png = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])]);
ok(await sniff(png, 'png'), 'a real PNG signature is accepted');
ok(!(await sniff(new Blob(['<html><script>alert(1)</script>']), 'png')), 'HTML renamed to .png is rejected');
ok(!(await sniff(new Blob(['MZ\x90\x00']), 'pdf')), 'an executable renamed to .pdf is rejected');
ok(await sniff(new Blob(['%PDF-1.7\n']), 'pdf'), 'a real PDF header is accepted');
ok(!(await sniff(new Blob([new Uint8Array([65, 0, 66])]), 'text')), 'binary data is rejected as text');

group('ZIP export');
eq(_crc32(te.encode('123456789')).toString(16), 'cbf43926', 'CRC-32 check value');
const z = zip([{ name: 'a/b.txt', data: 'hello' }, { name: 'a/b.txt', data: 'again' }, { name: '../../evil.txt', data: 'x' }]);
const zb = new Uint8Array(await z.arrayBuffer());
eq(Array.from(zb.slice(0, 4)), [0x50, 0x4b, 0x03, 0x04], 'starts with a local file header');
const zs = td.decode(zb);
ok(zs.includes('a/b (2).txt'), 'duplicate names are made unique');
ok(!zs.includes('../'), 'path traversal is stripped from entry names');

group('Password fields (show/hide eye)');
const pf = document.createElement('form');
pf.innerHTML = passwordInput({ name: 'pw', value: '  spaced secret  ' }).s + field({ label: 'Confirm', name: 'confirm', type: 'password' }).s;
document.body.appendChild(pf);
const pin = pf.querySelector('[name=pw]'), eye = pf.querySelector('[data-pw-eye]');
ok(pin.type === 'password' && !!eye, 'password inputs render hidden, with an eye button');
eq(pf.querySelectorAll('[data-pw-eye]').length, 2, 'field({ type: "password" }) gets an eye too');
ok(pin.getAttribute('spellcheck') === 'false', 'spellcheck is off, so a shown password is never sent to a spelling service');
eye.click();
ok(pin.type === 'text' && eye.getAttribute('aria-label') === 'Hide password' && eye.getAttribute('aria-pressed') === 'true', 'the eye shows the password and updates its label');
eq(formToObject(pf).pw, '  spaced secret  ', 'a shown password is read exactly, without trimming');
eye.click();
ok(pin.type === 'password' && eye.getAttribute('aria-label') === 'Show password', 'a second click hides it again');
pf.remove();
eq(html`${passwordInput({ name: 'x', value: '"><img src=x onerror=a()>' })}`.s.includes('<img'), false, 'values in password inputs are escaped');

group('Lock screen password reset');
eq(maskEmail('selablesmcbilbert@gmail.com'), 'se••••••••@gmail.com', 'masks the mailbox name and keeps the domain');
eq(maskEmail('a@x.com'), '•••@x.com', 'one-letter mailbox names are hidden completely');
eq(maskEmail('not-an-email'), '•••', 'non-addresses reveal nothing');

group('Birthdays');
ok(BD.validDate(29, 2, null), '29 February can be saved without a year');
ok(!BD.validDate(29, 2, 2023, 2026) && BD.validDate(29, 2, 2024, 2026), '29 February needs a leap year when a year is given');
ok(!BD.validDate(31, 4) && !BD.validDate(0, 1) && !BD.validDate(1, 13), 'impossible dates are rejected (31 April, day 0, month 13)');
ok(!BD.validDate(1, 1, 2030, 2026) && !BD.validDate(1, 1, 1899, 2026), 'birth years in the future or before 1900 are rejected');
eq([BD.dateIn({ day: 29, month: 2 }, 2026), BD.dateIn({ day: 29, month: 2 }, 2028)], ['2026-02-28', '2028-02-29'], '29 February falls on 28 February in other years');
eq(BD.nextBirthday({ day: 25, month: 12 }, '2026-12-22'), { key: '2026-12-25', year: 2026, age: null, days: 3 }, 'next birthday later this year');
eq(BD.nextBirthday({ day: 5, month: 1, year: 1990 }, '2026-12-22'), { key: '2027-01-05', year: 2027, age: 37, days: 14 }, 'next birthday rolls into next year, with the age they turn');
eq(BD.nextBirthday({ day: 22, month: 12 }, '2026-12-22').days, 0, 'a birthday today is 0 days away');
eq(BD.currentOccurrence({ day: 20, month: 12 }, '2026-12-22').days, -2, 'a birthday 2 days ago can still be marked as celebrated');
eq(BD.currentOccurrence({ day: 10, month: 12 }, '2026-12-22').year, 2027, 'older than a week, the next one is used');
eq([1, 2, 3, 4, 11, 12, 13, 21, 22, 101, 111].map(BD.ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '101st', '111th'], 'ordinals');
const ama = { id: 'abc123', name: 'Ama', day: 15, month: 3, year: 1996, time: '00:00', alerts: [1440, 10, 0] };
const amaStart = BD.startsAt(ama, 2027);
const amaAlerts = BD.birthdayAlerts(amaStart - 2 * 86400000, amaStart + 60000, [ama]);
eq(amaAlerts.map((a) => a.key), ['b_abc123_2027_1440', 'b_abc123_2027_10', 'b_abc123_2027_0'], 'day before, 10 minutes before and at the start, in order');
eq(amaAlerts.map((a) => (amaStart - a.at) / 60000), [1440, 10, 0], 'each alert fires the right number of minutes before');
ok(amaAlerts[2].title.includes('Ama') && amaAlerts[2].body.includes('turns 31'), 'the birthday alert names the person and the age');
eq(BD.birthdayAlerts(amaStart - 2 * 86400000, amaStart + 60000, [{ ...ama, celebratedYears: [2027] }]).length, 0, 'no more alerts once that year is marked as celebrated');
const kofi = { id: 'ny1', name: 'Kofi', day: 1, month: 1, time: '00:00', alerts: [10080] };
const kofiStart = BD.startsAt(kofi, 2027);
eq(BD.birthdayAlerts(kofiStart - 8 * 86400000, kofiStart, [kofi]).map((a) => a.key), ['b_ny1_2027_10080'], 'a week-before alert in December belongs to next year’s birthday');
eq(BD.parseAlertKey('b_abc123_2027_10'), { id: 'abc123', year: 2027, minutes: 10 }, 'alert keys can be read back');
eq(BD.parseAlertKey('s_abc_1_2'), null, 'other notification ids are not taken for birthdays');
ok(!BD.alertText({ id: 'x', name: '<b>x</b>', day: 1, month: 1 }, 0, 2027).title.includes('undefined'), 'alert text has no missing parts without a birth year');

group('App updates');
eq([compareVersions('1.3.2', '1.3.1'), compareVersions('1.3.1', '1.3.1'), compareVersions('1.3.1', '1.10.0'), compareVersions('2.0', '1.9.9')], [1, 0, -1, 1], 'versions compare number by number (1.10 is newer than 1.3)');
eq(versionIn("export const APP = {\n  name: 'MY P.A.',\n  version: '1.3.2',\n};"), '1.3.2', 'the published version is read from config.js');
eq([versionIn('version: "1.0"'), versionIn('<html>Not found</html>'), versionIn('')], [null, null, null], 'anything else gives no version, so no false update alert');

// ---------- report ----------
const pass = results.filter((r) => r.pass).length;
const fail = results.length - pass;
document.getElementById('summary').textContent = `${pass} passed, ${fail} failed (${results.length} tests)`;
document.getElementById('summary').className = fail ? 'fail' : 'pass';
const out = document.getElementById('out');
let g0 = '';
for (const r of results) {
  if (r.group !== g0) { g0 = r.group; const h = document.createElement('h3'); h.textContent = g0; out.appendChild(h); }
  const d = document.createElement('div');
  d.className = r.pass ? 'pass' : 'fail';
  d.textContent = `${r.pass ? '✔' : '✘'} ${r.name}${r.detail ? ' — ' + r.detail : ''}`;
  out.appendChild(d);
}
window.__results = { pass, fail, failures: results.filter((r) => !r.pass) };
