// Personal Vault: overview and health, identity documents, financial records and secret files.
import * as store from '../core/store.js';
import * as vault from '../core/crypto.js';
import * as files from '../core/files.js';
import { html, mount, sortBy, matches, formatBytes, pct } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { toast, toastError, emptyState, donut, legend, menu, confirmDialog } from '../core/ui.js';
import { fmtDate, fmtDateTime, fmtRelative, todayKey, isKey, daysBetween } from '../core/time.js';
import { gate, unlockedHeader, wireLock, editEntry, showEntry, expiryBadge, vaultFiles, vaultFileMeta, credentialHealth, confirmTrash, KIND_LABELS, KIND_ICONS } from './vault-common.js';

const TABS = [['overview', 'Overview', 'shield'], ['identity', 'Identity documents', 'idCard'], ['financial', 'Financial records', 'wallet'], ['files', 'Secret files', 'fileLock']];

export async function render(ctx) {
  const ui = { tab: TABS.some((t) => t[0] === ctx.params.tab) ? ctx.params.tab : 'overview', q: '' };
  let drawToken = 0;

  ctx.actions({
    'new-identity': () => editEntry('identity'),
    'new-financial': () => editEntry('financial'),
    open: (el, e) => { if (e.target.closest('.menu-wrap')) return; showEntry(el.dataset.id); },
    edit: (el) => { const x = vault.entry(el.dataset.id); if (x) editEntry(x.kind, x.id); },
    delete: (el) => confirmTrash(el.dataset.id, 'this item'),
    goto: (el) => { ui.tab = el.dataset.tab; ctx.setQuery({ tab: ui.tab }); syncTabs(); draw(); },
    'vf-open': (el) => import('./viewer.js').then((v) => v.openViewer(el.dataset.id)),
    'vf-download': (el) => files.downloadFile(el.dataset.id),
    'vf-delete': async (el) => {
      if (!(await confirmDialog({ title: 'Delete this file?', message: 'The encrypted file moves to the recycle bin.', confirmLabel: 'Move to bin', danger: true }))) return;
      await files.trashFile(el.dataset.id);
      toast('Moved to the recycle bin.', 'success');
    }
  });

  function syncTabs() {
    ctx.root.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('active', x.dataset.tab === ui.tab));
  }

  function counts() {
    const n = { identity: vault.entries('identity').length, financial: vault.entries('financial').length, files: vaultFiles().length };
    for (const [k, v] of Object.entries(n)) { const el = ctx.root.querySelector(`[data-n="${k}"]`); if (el) el.textContent = v; }
  }

  function draw() {
    const body = ctx.root.querySelector('[data-body]');
    if (!body) return;
    counts();
    const token = ++drawToken;
    if (ui.tab === 'overview') drawOverview(body);
    else if (ui.tab === 'files') drawFiles(body, token).catch(toastError);
    else drawEntries(body, ui.tab);
  }

  function drawOverview(body) {
    const creds = vault.entries('credential'), recs = vault.entries('record'), ids = vault.entries('identity'), fins = vault.entries('financial');
    const vf = vaultFiles();
    const vfBytes = vf.reduce((s, f) => s + (f.size || 0), 0);
    const h = credentialHealth(creds);
    const meta = store.vaultMeta() || {};
    const today = todayKey();
    const expiring = sortBy([...ids, ...fins].filter((e) => e.data && isKey(e.data.expiryDate) && daysBetween(today, e.data.expiryDate) <= 120), (e) => e.data.expiryDate);
    const recent = sortBy(vault.entries(), (e) => e.updatedAt || 0, -1).slice(0, 8);
    const tile = (ic, tone, value, label, href) => html`<a class="card stat hover" href="${href}" style="color:inherit;text-decoration:none"><div class="stat-icon tone-${tone}">${icon(ic)}</div><div><div class="stat-value">${value}</div><div class="stat-label">${label}</div></div></a>`;
    mount(body, html`
      <div class="grid cols-4">
        ${tile('key', 'primary', creds.length, 'Saved passwords', '#/passwords')}
        ${tile('notebook', 'accent', recs.length, 'Personal records', '#/records')}
        ${tile('idCard', 'pink', ids.length, 'Identity documents', '#/vault?tab=identity')}
        ${tile('wallet', 'warning', fins.length, 'Financial records', '#/vault?tab=financial')}
      </div>
      <div class="grid cols-2 mt-3">
        <div class="card"><div class="card-header"><h3>${icon('shieldCheck')} Password health</h3><a class="link" href="#/passwords?tab=health">Review</a></div>
          <div class="card-body">${h.total ? html`<div class="row gap-lg wrap">${donut([{ label: 'Healthy', value: h.total - h.issues, color: 'var(--success)' }, { label: 'Needs attention', value: h.issues, color: 'var(--warning)' }], { center: h.score + '%', sub: 'health score' })}
            <div class="col grow">
              <div class="row between"><span>${icon('alert', 'sm')} Weak</span><b class="${h.weak.length ? 'danger-text' : ''}">${h.weak.length}</b></div>
              <div class="row between"><span>${icon('copy', 'sm')} Reused</span><b class="${h.reused.length ? 'warning-text' : ''}">${h.reused.length}</b></div>
              <div class="row between"><span>${icon('clock', 'sm')} Older than a year</span><b>${h.old.length}</b></div>
              <div class="row between"><span>${icon('repeat', 'sm')} Due for change</span><b>${h.due.length}</b></div>
            </div></div>` : emptyState({ icon: 'key', title: 'No passwords yet', text: 'Save your first password to see its health here.', small: true, action: html`<a class="btn btn-primary btn-sm" href="#/passwords?new=1">${icon('plus', 'sm')} Add password</a>` })}</div></div>
        <div class="card"><div class="card-header"><h3>${icon('calendarClock')} Expiring soon</h3><button class="btn btn-ghost btn-xs" data-action="new-identity">${icon('plus', 'sm')} Add document</button></div>
          <div class="card-body flush">${expiring.length ? html`<div class="list">${expiring.slice(0, 7).map((e) => html`<div class="list-item clickable" data-action="open" data-id="${e.id}">
              <span class="file-ico tone-${e.kind === 'identity' ? 'pink' : 'warning'}">${icon(KIND_ICONS[e.kind])}</span>
              <div class="main-text"><div class="title truncate">${e.data.title}</div><div class="meta">${e.data.docType || e.data.finType || KIND_LABELS[e.kind]}</div></div>${expiryBadge(e.data.expiryDate)}</div>`)}</div>`
            : emptyState({ icon: 'idCard', title: 'Nothing expiring', text: 'Documents and cards expiring within the next 4 months appear here.', small: true })}</div></div>
      </div>
      <div class="grid cols-2 mt-3">
        <div class="card"><div class="card-header"><h3>${icon('history')} Recently updated</h3></div>
          <div class="card-body flush">${recent.length ? html`<div class="list">${recent.map((e) => html`<a class="list-item clickable" style="color:inherit;text-decoration:none" href="${e.kind === 'credential' ? `#/passwords?open=${e.id}` : e.kind === 'record' ? `#/records?open=${e.id}` : `#/vault?tab=${e.kind}&open=${e.id}`}">
              <span class="file-ico tone-primary">${icon(KIND_ICONS[e.kind])}</span>
              <div class="main-text"><div class="title truncate">${e.data ? e.data.title : 'Unreadable item'}</div><div class="meta">${KIND_LABELS[e.kind]} · ${fmtRelative(e.updatedAt)}</div></div></a>`)}</div>`
            : emptyState({ icon: 'shield', title: 'Your vault is empty', text: 'Add passwords, identity documents, financial records, personal records and secret files.', small: true })}</div></div>
        <div class="card"><div class="card-header"><h3>${icon('lock')} Encryption</h3><a class="link" href="#/security">Manage keys</a></div>
          <div class="card-body"><div class="kv">
            <div class="k">Cipher</div><div class="v">${meta.cipher || 'AES-256-GCM'} with a random 256-bit data key</div>
            <div class="k">Key derivation</div><div class="v">${meta.kdf || 'PBKDF2-HMAC-SHA256'}, ${(meta.iter || 0).toLocaleString()} iterations</div>
            <div class="k">Key version</div><div class="v">${meta.keyVersion || 1}${meta.rotatedAt ? ` · rotated ${fmtDate(meta.rotatedAt)}` : ''}</div>
            <div class="k">Created</div><div class="v">${meta.createdAt ? fmtDateTime(meta.createdAt) : '—'}</div>
            <div class="k">Master password</div><div class="v">changed ${meta.passwordChangedAt ? fmtRelative(meta.passwordChangedAt) : '—'}</div>
            <div class="k">Recovery key</div><div class="v">created ${meta.recoveryCreatedAt ? fmtRelative(meta.recoveryCreatedAt) : '—'}</div>
            <div class="k">Secret files</div><div class="v">${vf.length} file${vf.length === 1 ? '' : 's'} · ${formatBytes(vfBytes)} (${pct(vfBytes, files.quotaBytes())}% of your storage)</div>
          </div></div></div>
      </div>`);
  }

  function drawEntries(body, kind) {
    const all = vault.entries(kind);
    const list = sortBy(all.filter((e) => e.data && matches(ui.q, e.data.title, e.data.docType, e.data.finType, e.data.institution, e.data.holder, e.data.country, e.data.issuer, e.data.tags)), (e) => (e.data.favorite ? '0' : '1') + e.data.title.toLowerCase());
    const isId = kind === 'identity';
    const unreadable = all.filter((e) => e.error).length;
    mount(body, html`
      <div class="toolbar">
        <div class="input-icon">${icon('search')}<input class="input" placeholder="Search ${isId ? 'documents' : 'records'}…" data-q value="${ui.q}" aria-label="Search"></div>
        <div class="grow"></div>
        <button class="btn btn-primary" data-action="${isId ? 'new-identity' : 'new-financial'}">${icon('plus')} ${isId ? 'New identity document' : 'New financial record'}</button>
      </div>
      ${unreadable ? html`<div class="banner danger">${icon('alert')}<div class="grow small">${unreadable} item(s) could not be decrypted with the current key.</div></div>` : ''}
      ${list.length ? html`<div class="grid auto">${list.map((e) => html`<div class="card hover" data-action="open" data-id="${e.id}">
          <div class="card-body">
            <div class="row between start"><div class="row"><div class="stat-icon tone-${isId ? 'pink' : 'warning'}" style="width:40px;height:40px">${icon(KIND_ICONS[kind])}</div>
              <div style="min-width:0"><div class="strong truncate">${e.data.title} ${e.data.favorite ? html`<span class="warning-text">${icon('star', 'sm')}</span>` : ''}</div><div class="faint small truncate">${isId ? e.data.docType : e.data.finType}${e.data.country ? ' · ' + e.data.country : ''}${e.data.institution ? ' · ' + e.data.institution : ''}</div></div></div>
              ${menu([{ action: 'edit', id: e.id, label: 'Edit', icon: 'edit' }, '-', { action: 'delete', id: e.id, label: 'Delete', icon: 'trash', danger: true }])}</div>
            <div class="row wrap gap-sm mt-2">${isKey(e.data.expiryDate) ? expiryBadge(e.data.expiryDate) : html`<span class="badge">No expiry date</span>`}
              ${vaultFiles({ ownerEntry: e.id }).length ? html`<span class="badge violet">${icon('paperclip', 'sm')} ${vaultFiles({ ownerEntry: e.id }).length}</span>` : ''}</div>
            ${e.data.holder ? html`<div class="small muted mt-1 truncate">${e.data.holder}</div>` : ''}
          </div></div>`)}</div>`
        : emptyState({ icon: KIND_ICONS[kind], title: all.length ? 'Nothing matches your search' : isId ? 'No identity documents yet' : 'No financial records yet', text: isId ? 'Store passport, ID card and licence details, with scans encrypted alongside them and reminders before they expire.' : 'Keep bank, card, insurance and investment details encrypted, with attachments such as statements and policies.', action: html`<button class="btn btn-primary" data-action="${isId ? 'new-identity' : 'new-financial'}">${icon('plus')} Add the first one</button>` })}`);
    const q = body.querySelector('[data-q]');
    q.addEventListener('input', () => { ui.q = q.value; const pos = q.selectionStart; drawEntries(body, kind); const nq = body.querySelector('[data-q]'); nq.focus(); nq.setSelectionRange(pos, pos); });
  }

  async function drawFiles(body, token) {
    const list = sortBy(vaultFiles(), 'createdAt', -1);
    const metas = await Promise.all(list.map(vaultFileMeta));
    if (token !== drawToken) return;
    const rows = list.map((f, i) => ({ f, m: metas[i] })).filter((x) => matches(ui.q, x.m.name));
    const owner = (f) => { if (!f.ownerEntry) return ''; const e = vault.entry(f.ownerEntry); return e && e.data ? e.data.title : ''; };
    mount(body, html`
      <div class="banner info">${icon('fileLock')}<div class="grow small">Secret files are encrypted in your browser with their own AES-256-GCM key, which is itself protected by your vault key. Names and contents are never stored in readable form; only the size is visible, for your storage quota. No thumbnails are made.</div></div>
      <div class="toolbar">
        <div class="input-icon">${icon('search')}<input class="input" placeholder="Search secret files…" data-q value="${ui.q}" aria-label="Search secret files"></div>
        <div class="grow"></div>
        <label class="btn btn-primary">${icon('upload')} Upload encrypted files<input type="file" multiple accept="${files.ACCEPT}" hidden data-up></label>
      </div>
      <div class="dropzone mb-2" data-drop>${icon('upload')} Drop files here to encrypt and store them in your vault</div>
      ${rows.length ? html`<div class="table-wrap"><table class="table"><thead><tr><th>Name</th><th class="hide-sm">Attached to</th><th>Size</th><th class="hide-sm">Added</th><th></th></tr></thead><tbody>
        ${rows.map(({ f, m }) => html`<tr class="clickable" data-action="vf-open" data-id="${f.id}">
          <td><div class="row"><span class="file-ico tone-violet">${icon('fileLock')}</span><div style="min-width:0"><div class="strong truncate">${m.name}</div><div class="faint xsmall">${m.mime}${f.status !== 'ready' ? ' · upload incomplete' : ''}</div></div></div></td>
          <td class="hide-sm">${owner(f) || html`<span class="faint">—</span>`}</td>
          <td>${formatBytes(f.size)}</td><td class="hide-sm">${fmtDate(f.createdAt)}</td>
          <td class="actions">${menu([{ action: 'vf-open', id: f.id, label: 'Open', icon: 'eye' }, { action: 'vf-download', id: f.id, label: 'Download', icon: 'download' }, '-', { action: 'vf-delete', id: f.id, label: 'Delete', icon: 'trash', danger: true }])}</td></tr>`)}
      </tbody></table></div>`
        : emptyState({ icon: 'fileLock', title: list.length ? 'No files match' : 'No secret files yet', text: 'Upload private documents, scans, photos or recordings. They are encrypted before they leave this device.' })}`);
    const q = body.querySelector('[data-q]');
    q.addEventListener('input', () => { ui.q = q.value; const pos = q.selectionStart; drawFiles(body, ++drawToken).then(() => { const nq = body.querySelector('[data-q]'); if (nq) { nq.focus(); nq.setSelectionRange(pos, pos); } }).catch(toastError); });
    const upload = async (list2) => {
      if (!list2.length) return;
      const { failed } = await files.enqueueUploads(list2, { inVault: true });
      if (failed.length) toast(failed.map((f) => f.error).join(' '), 'error', 8000);
    };
    body.querySelector('[data-up]').addEventListener('change', (e) => { const l = Array.from(e.target.files || []); e.target.value = ''; upload(l).catch(toastError); });
    const dz = body.querySelector('[data-drop]');
    dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('over'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('over'));
    dz.addEventListener('drop', (e) => { e.preventDefault(); dz.classList.remove('over'); upload(Array.from(e.dataTransfer.files || [])).catch(toastError); });
  }

  await gate(ctx, {
    title: 'Personal Vault',
    sub: 'Your most private information, encrypted on this device before it is stored.',
    mountUnlocked(root) {
      mount(root, html`${unlockedHeader('Personal Vault', 'Zero-knowledge encrypted space for your most private information.', html`<a class="btn" href="#/passwords">${icon('key')} Passwords</a><a class="btn" href="#/records">${icon('notebook')} Records</a>`)}
        <div class="tabs" data-tabs>${TABS.map(([v, l, i]) => html`<button type="button" data-tab="${v}" class="${ui.tab === v ? 'active' : ''}">${icon(i, 'sm')} ${l} ${v === 'overview' ? '' : html`<span class="n" data-n="${v}"></span>`}</button>`)}</div>
        <div data-body></div>`);
      wireLock(root);
      root.querySelector('[data-tabs]').addEventListener('click', (e) => {
        const b = e.target.closest('[data-tab]');
        if (!b) return;
        ui.tab = b.dataset.tab; ui.q = '';
        ctx.setQuery({ tab: ui.tab === 'overview' ? '' : ui.tab });
        syncTabs();
        draw();
      });
      draw();
      const p = ctx.params;
      const openId = p.open, newKind = p.new;
      if (openId || newKind) ctx.setQuery({ tab: ui.tab === 'overview' ? '' : ui.tab });
      if (openId && vault.entry(openId)) showEntry(openId);
      if (newKind === 'identity' || newKind === 'financial') editEntry(newKind);
      return { refresh: draw };
    }
  });
  ctx.watch(['files'], () => { if (vault.isUnlocked() && (ui.tab === 'files' || ui.tab === 'overview')) draw(); });
}
