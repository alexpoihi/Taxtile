/* Google Drive sync.

   Your books stay in the browser as the working copy — everything is fast
   and works offline. Drive is the copy that outlives the machine and lets a
   second device pick up where the first left off.

   Two files are kept, mirroring the separation in the app itself:
     taxtile-books.json   — tax years, invoices, settings
     taxtile-budget.json  — the personal budget

   The `drive.file` scope means this can only ever see files it created
   itself. The rest of your Drive is invisible to it. */

'use strict';

const DRIVE_CLIENT_ID = '329836942548-po41845mrecubmbi7a3e5d2p4lgs554l.apps.googleusercontent.com';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const SYNC_KEY = 'nz-tax-app/sync';
const GIS_SRC = 'https://accounts.google.com/gsi/client';
const DRIVE_FOLDER = 'Taxtile';   // both files live in here, in My Drive

/* What we keep in Drive, and how it maps onto the app's own state. */
const SYNC_FILES = [
  {
    key: 'books',
    name: 'taxtile-books.json',
    label: 'Tax books',
    read: () => state,
    apply: data => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      state = load();                       // re-runs migration and validation
    }
  },
  {
    key: 'budget',
    name: 'taxtile-budget.json',
    label: 'Budget',
    read: () => budgetState,
    apply: data => {
      localStorage.setItem(BUDGET_KEY, JSON.stringify(data));
      budgetState = loadBudget();
    }
  }
];

/* ------------------------------------------------------------------ *
 * What we remember between visits
 *
 * For each file: its Drive id, the modifiedTime we last saw, and a
 * fingerprint of the content we last agreed on. Those three let us tell
 * "nothing has changed" from "they changed" from "we both changed".
 * ------------------------------------------------------------------ */

function loadSyncMeta() {
  try {
    const raw = localStorage.getItem(SYNC_KEY);
    if (raw) {
      const m = JSON.parse(raw);
      return {
        connected: !!m.connected, email: m.email || '',
        folderId: m.folderId || '', files: m.files || {}
      };
    }
  } catch (e) { /* start fresh */ }
  return { connected: false, email: '', folderId: '', files: {} };
}

let syncMeta = loadSyncMeta();
let syncStatus = { state: 'idle', text: '', at: 0 };   // idle | working | ok | error | conflict

function saveSyncMeta() {
  try { localStorage.setItem(SYNC_KEY, JSON.stringify(syncMeta)); } catch (e) { /* private mode */ }
}

/* A cheap content fingerprint — enough to notice a change, not a checksum.
   Named for sync specifically: app.js already has a `fingerprint` for bank
   transactions, and these files share one global scope. */
function syncPrint(obj) {
  const s = JSON.stringify(obj);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return s.length + ':' + (h >>> 0).toString(36);
}

function setStatus(st, text) {
  syncStatus = { state: st, text, at: Date.now() };
  const el = document.getElementById('syncPill');
  if (el) paintSyncPill(el);
}

/* ------------------------------------------------------------------ *
 * Signing in
 *
 * This is the one piece of code the app loads from somewhere else:
 * Google's own sign-in library, which is required to obtain a token.
 * ------------------------------------------------------------------ */

let gisReady = null;
let tokenClient = null;
let accessToken = '';
let tokenExpiresAt = 0;

function loadGis() {
  if (gisReady) return gisReady;
  gisReady = new Promise((resolve, reject) => {
    if (window.google && google.accounts && google.accounts.oauth2) return resolve();
    const s = document.createElement('script');
    s.src = GIS_SRC;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Google sign-in could not be loaded. Check your connection.'));
    document.head.appendChild(s);
  });
  return gisReady;
}

/* One request at a time. Two overlapping ones would trample each other's
   callback on the shared token client, and a background sync landing on top
   of a renewal is exactly the case this app runs into. */
let tokenWait = null;

function getToken(interactive) {
  if (accessToken && Date.now() < tokenExpiresAt - 60000) return Promise.resolve(accessToken);
  if (tokenWait && !interactive) return tokenWait;

  const wait = requestToken(interactive);
  tokenWait = wait;
  const clear = () => { if (tokenWait === wait) tokenWait = null; };
  wait.then(clear, clear);
  return wait;
}

async function requestToken(interactive) {
  await loadGis();
  if (!tokenClient) {
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: DRIVE_CLIENT_ID,
      scope: DRIVE_SCOPE,
      callback: () => {}                    // replaced per request below
    });
  }

  return new Promise((resolve, reject) => {
    tokenClient.callback = resp => {
      if (resp && resp.access_token) {
        accessToken = resp.access_token;
        tokenExpiresAt = Date.now() + (Number(resp.expires_in || 3600) * 1000);
        scheduleRenewal();
        resolve(accessToken);
      } else {
        reject(new Error(resp && resp.error_description
          ? resp.error_description
          : 'Google did not return a token.'));
      }
    };
    tokenClient.error_callback = err => reject(new Error(
      err && err.type === 'popup_closed'
        ? 'Sign-in was closed before it finished.'
        : 'Google sign-in failed.'));

    /* An empty prompt renews quietly when Google still knows you. */
    tokenClient.requestAccessToken({ prompt: interactive ? 'consent' : '' });
  });
}

function forgetToken() {
  accessToken = '';
  tokenExpiresAt = 0;
  clearTimeout(renewTimer);
}

/* ------------------------------------------------------------------ *
 * Staying connected
 *
 * A Google access token lasts about an hour. Left alone, every sync after
 * that hour would be a sign-in — so the token is renewed quietly a few
 * minutes before it lapses, for as long as the app is connected. Google
 * does the renewal in a hidden frame: no window, nothing to agree to.
 *
 * It can still fail — you signed out of Google, or a browser that blocks
 * cross-site cookies (Safari, and anything on an iPhone) refuses to let
 * Google recognise you quietly. Nothing is lost when it does: the books
 * stay here, the cloud turns red, and one tap on it signs back in.
 * ------------------------------------------------------------------ */

let renewTimer = null;

function scheduleRenewal() {
  clearTimeout(renewTimer);
  if (!syncMeta.connected || !tokenExpiresAt) return;

  const ahead = tokenExpiresAt - Date.now() - 5 * 60 * 1000;
  renewTimer = setTimeout(() => {
    if (!syncMeta.connected) return;
    getToken(false).catch(() => { /* the next sync asks properly */ });
  }, Math.max(30000, ahead));
}

/* ------------------------------------------------------------------ *
 * Talking to Drive
 * ------------------------------------------------------------------ */

async function driveFetch(url, opts, interactive) {
  const token = await getToken(interactive);
  const res = await fetch(url, Object.assign({}, opts, {
    headers: Object.assign({ Authorization: 'Bearer ' + token }, (opts && opts.headers) || {})
  }));

  if (res.status === 401) {               // token went stale mid-flight
    forgetToken();
    const fresh = await getToken(true);
    return fetch(url, Object.assign({}, opts, {
      headers: Object.assign({ Authorization: 'Bearer ' + fresh }, (opts && opts.headers) || {})
    }));
  }
  return res;
}

const FIELDS = 'id,name,modifiedTime,parents,trashed';

async function findFile(name, interactive) {
  const q = encodeURIComponent("name='" + name + "' and trashed=false");
  const res = await driveFetch(
    'https://www.googleapis.com/drive/v3/files?q=' + q +
    '&spaces=drive&fields=files(' + FIELDS + ')&pageSize=10', {}, interactive);
  if (!res.ok) throw new Error('Drive refused the request (' + res.status + ').');
  const body = await res.json();
  return (body.files && body.files[0]) || null;
}

/* ------------------------------------------------------------------ *
 * The folder
 *
 * Loose files in My Drive get lost among everything else, so both of
 * ours live in a folder. It has to be a folder this app created: the
 * `drive.file` scope cannot see one you made yourself, which is also
 * why the app makes it rather than asking you to point at one.
 *
 * Rename it, or drag it anywhere you like — it is tracked by id, not
 * by name or place.
 * ------------------------------------------------------------------ */

async function findFolder() {
  if (syncMeta.folderId) {
    const have = await fileMeta(syncMeta.folderId);
    if (have && !have.trashed) return syncMeta.folderId;
    syncMeta.folderId = '';                 // deleted, or emptied from the bin
  }

  const q = encodeURIComponent(
    "name='" + DRIVE_FOLDER + "' and mimeType='application/vnd.google-apps.folder' " +
    "and trashed=false");
  const res = await driveFetch(
    'https://www.googleapis.com/drive/v3/files?q=' + q + '&spaces=drive&fields=files(id)&pageSize=5',
    {});
  if (res.ok) {
    const body = await res.json();
    if (body.files && body.files[0]) syncMeta.folderId = body.files[0].id;
  }
  return syncMeta.folderId;
}

/* Only ever called when a file is about to be written, so a sync that
   finds everything already filed never leaves an empty folder behind. */
async function ensureFolder() {
  if (syncMeta.folderId) return syncMeta.folderId;

  const made = await driveFetch('https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: DRIVE_FOLDER, mimeType: 'application/vnd.google-apps.folder' })
  });
  if (!made.ok) return '';                  // no folder is not worth failing a sync over
  const body = await made.json();
  syncMeta.folderId = body.id || '';
  return syncMeta.folderId;
}

async function driveRootId() {
  const res = await driveFetch('https://www.googleapis.com/drive/v3/files/root?fields=id', {});
  if (!res.ok) return '';
  return (await res.json()).id || '';
}

/* A file still sitting loose in My Drive gets filed, once. One you have
   already put somewhere is left exactly where it is — and on a second
   device, where you moved it to is what the folder becomes. */
async function fileIntoFolder(file) {
  const stay = { file, moved: false };
  if (!file || !file.parents || file.parents.length !== 1) return stay;
  if (syncMeta.folderId && file.parents[0] === syncMeta.folderId) return stay;

  const rootId = await driveRootId();
  if (file.parents[0] !== rootId) {
    if (!syncMeta.folderId) syncMeta.folderId = file.parents[0];   // follow you
    return stay;
  }
  if (!syncMeta.folderId) await ensureFolder();   // loose in My Drive — make one
  if (!syncMeta.folderId) return stay;

  const res = await driveFetch(
    'https://www.googleapis.com/drive/v3/files/' + file.id +
    '?addParents=' + syncMeta.folderId + '&removeParents=' + rootId + '&fields=' + FIELDS,
    { method: 'PATCH' });
  return res.ok ? { file: await res.json(), moved: true } : stay;
}

async function createFile(name, data, folderId) {
  const boundary = 'taxtile' + Math.random().toString(36).slice(2);
  const body =
    '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' +
    JSON.stringify(folderId
      ? { name, mimeType: 'application/json', parents: [folderId] }
      : { name, mimeType: 'application/json' }) + '\r\n' +
    '--' + boundary + '\r\nContent-Type: application/json\r\n\r\n' +
    JSON.stringify(data, null, 2) + '\r\n' +
    '--' + boundary + '--';

  const res = await driveFetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=' + FIELDS,
    { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + boundary }, body });
  if (!res.ok) throw new Error('Could not create the file in Drive (' + res.status + ').');
  return res.json();
}

async function updateFile(id, data) {
  const res = await driveFetch(
    'https://www.googleapis.com/upload/drive/v3/files/' + id + '?uploadType=media&fields=' + FIELDS,
    { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data, null, 2) });
  if (!res.ok) throw new Error('Could not save to Drive (' + res.status + ').');
  return res.json();
}

async function readFile(id) {
  const res = await driveFetch('https://www.googleapis.com/drive/v3/files/' + id + '?alt=media', {});
  if (!res.ok) throw new Error('Could not read the file from Drive (' + res.status + ').');
  return res.json();
}

async function fileMeta(id) {
  const res = await driveFetch(
    'https://www.googleapis.com/drive/v3/files/' + id + '?fields=' + FIELDS, {});
  if (!res.ok) return null;
  return res.json();
}

async function whoAmI() {
  const res = await driveFetch(
    'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', {});
  if (!res.ok) return '';
  const body = await res.json();
  return (body.user && body.user.emailAddress) || '';
}

/* ------------------------------------------------------------------ *
 * Deciding what to do
 *
 * For each file we know three things: what is here, what is in Drive,
 * and what the two last agreed on. From those:
 *
 *   neither moved      → nothing to do
 *   only this device   → push
 *   only Drive         → pull
 *   both               → conflict, and we ask rather than guess
 * ------------------------------------------------------------------ */

async function syncOne(spec, interactive, resolution) {
  const mem = syncMeta.files[spec.key] || {};
  const local = spec.read();
  const localPrint = syncPrint(local);
  const localMoved = mem.print !== localPrint;

  let file = mem.id ? await fileMeta(mem.id) : null;
  if (file && file.trashed) file = null;              // you put it in the bin
  if (!file) file = await findFile(spec.name, interactive);

  /* Nothing in Drive yet — this device starts it off. */
  if (!file) {
    const made = await createFile(spec.name, local, await ensureFolder());
    syncMeta.files[spec.key] = { id: made.id, modifiedTime: made.modifiedTime, print: localPrint };
    return { action: 'created', label: spec.label };
  }

  const filed = await fileIntoFolder(file);
  file = filed.file;
  /* Tidying it into the folder is our doing, not an edit from elsewhere.
     Drive can touch modifiedTime when the parent changes, and that must
     not read as "Drive moved on" and raise a conflict. */
  if (filed.moved && mem.id) mem.modifiedTime = file.modifiedTime;

  const remoteMoved = mem.modifiedTime !== file.modifiedTime;

  if (!localMoved && !remoteMoved) return { action: 'none', label: spec.label };

  if (localMoved && !remoteMoved) {
    const saved = await updateFile(file.id, local);
    syncMeta.files[spec.key] = { id: file.id, modifiedTime: saved.modifiedTime, print: localPrint };
    return { action: 'pushed', label: spec.label };
  }

  if (!localMoved && remoteMoved) {
    const data = await readFile(file.id);
    spec.apply(data);
    syncMeta.files[spec.key] = {
      id: file.id, modifiedTime: file.modifiedTime, print: syncPrint(spec.read())
    };
    return { action: 'pulled', label: spec.label };
  }

  /* Both moved — but they may well have moved to the same place: two
     devices saving the same figures, or a first sync here against a Drive
     copy that already matches. Settle that quietly instead of asking a
     question with nothing at stake. */
  if (!resolution) {
    const remote = await readFile(file.id);
    if (syncPrint(remote) === localPrint) {
      syncMeta.files[spec.key] = { id: file.id, modifiedTime: file.modifiedTime, print: localPrint };
      return { action: 'none', label: spec.label };
    }
  }

  /* Genuinely different. Never silently pick a winner. */
  if (resolution === 'keepLocal') {
    const saved = await updateFile(file.id, local);
    syncMeta.files[spec.key] = { id: file.id, modifiedTime: saved.modifiedTime, print: localPrint };
    return { action: 'pushed', label: spec.label, wasConflict: true };
  }
  if (resolution === 'keepRemote') {
    const data = await readFile(file.id);
    spec.apply(data);
    syncMeta.files[spec.key] = {
      id: file.id, modifiedTime: file.modifiedTime, print: syncPrint(spec.read())
    };
    return { action: 'pulled', label: spec.label, wasConflict: true };
  }

  return { action: 'conflict', label: spec.label, remoteModified: file.modifiedTime };
}

let syncing = false;

async function runSync(interactive, resolution) {
  if (syncing) return;
  if (!syncMeta.connected && !interactive) return;
  if (!navigator.onLine) {
    setStatus('error', 'No connection — your books are saved here and will go up when you are back online.');
    return;
  }

  syncing = true;
  setStatus('working', 'Syncing…');

  try {
    await findFolder();
    const results = [];
    for (const spec of SYNC_FILES) results.push(await syncOne(spec, interactive, resolution));

    const clash = results.find(r => r.action === 'conflict');
    if (clash) {
      saveSyncMeta();
      setStatus('conflict', clash.label + ' changed here and in Drive');
      syncing = false;
      await resolveConflict(clash);
      return;
    }

    if (!syncMeta.email) syncMeta.email = await whoAmI();
    syncMeta.connected = true;
    syncMeta.lastSync = Date.now();
    saveSyncMeta();

    const changed = results.filter(r => r.action !== 'none');
    setStatus('ok', changed.length
      ? changed.map(r => r.label + ' ' + r.action).join(', ')
      : 'Everything up to date');
    render();
  } catch (err) {
    setStatus('error', err.message || 'Sync failed.');
  } finally {
    syncing = false;
  }
}

async function resolveConflict(clash) {
  const choice = await dialog({
    title: clash.label + ' changed in two places',
    body: 'This device and Google Drive both have changes that the other has not seen. ' +
      'Keeping one means losing the other, so choose deliberately.\n\n' +
      'Drive was last changed ' + new Date(clash.remoteModified).toLocaleString('en-NZ') + '.',
    ok: 'Keep what is on this device',
    alt: 'Keep what is in Drive',
    cancel: 'Leave it for now'
  });

  if (choice === true) await runSync(true, 'keepLocal');
  else if (choice === 'alt') await runSync(true, 'keepRemote');
  else setStatus('conflict', 'Not synced — ' + clash.label + ' differs from Drive');
}

/* ------------------------------------------------------------------ *
 * When it happens
 * ------------------------------------------------------------------ */

let pushTimer = null;

/* Called after anything is saved. Waits for typing to settle so a sentence
   typed into a notes field is one upload, not thirty. */
function syncSoon() {
  if (!syncMeta.connected) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => { pushTimer = null; runSync(false); }, 4000);
}

/* A phone does not close an app, it freezes it. Anything still waiting on
   that four-second pause would be frozen with it, so it goes now. */
function flushPending() {
  if (!pushTimer) return;
  clearTimeout(pushTimer);
  pushTimer = null;
  runSync(false);
}

/* ------------------------------------------------------------------ *
 * When it happens on its own
 *
 * Connected means connected: the app does not wait to be asked. It syncs
 * on opening, whenever it is brought back to the front, every few minutes
 * while you are looking at it, and the moment a connection comes back.
 * The floor below keeps that from turning into a pointless drumbeat.
 * ------------------------------------------------------------------ */

const SYNC_EVERY = 5 * 60 * 1000;
const SYNC_MIN_GAP = 45 * 1000;

let lastAutoSync = 0;
let pollTimer = null;

function autoSync(force) {
  if (!syncMeta.connected || syncing) return;
  if (!force && Date.now() - lastAutoSync < SYNC_MIN_GAP) return;
  lastAutoSync = Date.now();
  runSync(false);
}

function startPolling() {
  clearInterval(pollTimer);
  if (!syncMeta.connected) return;
  pollTimer = setInterval(() => {
    if (document.visibilityState === 'visible') autoSync();
  }, SYNC_EVERY);
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { flushPending(); return; }
  autoSync();
});

/* Shutting the app, or switching away on a phone, fires this when
   visibilitychange is not guaranteed to run. */
window.addEventListener('pagehide', flushPending);

window.addEventListener('online', () => {
  if (!syncMeta.connected) return;
  setStatus('working', 'Back online — syncing…');
  autoSync(true);
});

window.addEventListener('offline', () => {
  if (!syncMeta.connected) return;
  setStatus('error', 'No connection — your books are saved here and will go up when you are back online.');
});

async function connectDrive() {
  try {
    setStatus('working', 'Waiting for Google…');
    await getToken(true);
    syncMeta.connected = true;
    syncMeta.email = await whoAmI();
    saveSyncMeta();
    scheduleRenewal();
    startPolling();
    await runSync(true);
    render();
  } catch (err) {
    setStatus('error', err.message || 'Could not connect to Drive.');
    render();
  }
}

async function disconnectDrive() {
  if (!await confirmBox('Stop syncing',
    'Your books stay on this device and the files stay in Drive — they just stop talking to ' +
    'each other until you connect again.', 'Stop syncing')) return;

  if (accessToken && window.google && google.accounts && google.accounts.oauth2) {
    try { google.accounts.oauth2.revoke(accessToken); } catch (e) { /* already gone */ }
  }
  forgetToken();
  clearInterval(pollTimer);
  clearTimeout(pushTimer);
  pushTimer = null;
  syncMeta = { connected: false, email: '', folderId: '', files: {} };
  saveSyncMeta();
  setStatus('idle', '');
  render();
}

/* ------------------------------------------------------------------ *
 * What you see
 * ------------------------------------------------------------------ */

/* One button in the top bar, so it has to say everything in a glyph: a cloud
   with a green tick when Drive has the latest, a red cloud when it does not. */
const CLOUD = '<path d="M17.5 19H7a4.5 4.5 0 0 1-.5-9 6 6 0 0 1 11.6 1.5A3.75 3.75 0 0 1 17.5 19z"/>';

const syncSvg = inner =>
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" ' +
  'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + inner + '</svg>';

const SYNC_ICON = {
  cloud: syncSvg(CLOUD),
  cloudTick: syncSvg(CLOUD + '<path d="M9.2 13.5l2 2 3.6-4" stroke-width="2.1"/>')
};

const sinceText = t => {
  if (!t) return '';
  const mins = Math.round((Date.now() - t) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return mins + ' min ago';
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return hrs + (hrs === 1 ? ' hour ago' : ' hours ago');
  return new Date(t).toLocaleDateString('en-NZ', { day: 'numeric', month: 'short' });
};

function paintSyncPill(el) {
  const s = syncStatus.state;
  const bad = !syncMeta.connected || s === 'error' || s === 'conflict';
  const working = syncMeta.connected && s === 'working';

  el.className = 'icon sync-cloud ' + (bad ? 'bad' : working ? 'busy' : 'ok');
  el.innerHTML = bad || working ? SYNC_ICON.cloud : SYNC_ICON.cloudTick;

  const label = !syncMeta.connected
    ? 'Not backed up — your books are only on this device. Click to connect Google Drive.'
    : working ? 'Syncing…'
      : s === 'conflict' ? (syncStatus.text || 'Needs a decision')
        : s === 'error' ? (syncStatus.text || 'Sync problem')
          : 'Synced ' + sinceText(syncMeta.lastSync) +
            ' as ' + (syncMeta.email || 'your Google account');

  el.title = label;
  el.setAttribute('aria-label', 'Backup and sync — ' + label);
}

/* The card on the Settings page. */
function syncPanel() {
  const connected = syncMeta.connected;
  const files = SYNC_FILES.map(spec => {
    const mem = syncMeta.files[spec.key] || {};
    return '<div class="line sub"><span class="lbl">' + esc(spec.label) + '</span>' +
      '<span class="meta">' + esc(spec.name) + '</span><span class="fill"></span>' +
      '<span class="val">' + (mem.id ? 'in Drive' : 'not yet') + '</span></div>';
  }).join('');

  return '<div class="card"><div class="card-head"><h2>Backup &amp; Sync</h2>' +
    '<span class="sub">Keeps your books in your own Google Drive</span>' +
    '<div class="spacer"></div>' +
    (connected
      ? '<button type="button" class="mini" data-sync-now>Sync now</button>' +
        '<button type="button" class="mini ghost-danger" data-sync-off>Disconnect</button>'
      : '<button type="button" class="mini primary" data-sync-on>Connect Google Drive</button>') +
    '</div>' +

    '<div class="card-body">' +
    (connected
      ? '<p class="note" style="margin:0 0 4px">Signed in as <strong>' +
        esc(syncMeta.email || 'your Google account') + '</strong>' +
        (syncMeta.lastSync ? ' · last synced ' + esc(sinceText(syncMeta.lastSync)) : '') + '.</p>' +
        (syncStatus.text
          ? '<p class="note' + (syncStatus.state === 'error' || syncStatus.state === 'conflict'
            ? ' sync-bad' : '') + '" style="margin:6px 0 0">' + esc(syncStatus.text) + '</p>'
          : '')
      : '<p class="prose" style="margin:0">Your books live in this browser, which means a lost or ' +
        'wiped machine takes them with it, and another device cannot see them. Connecting Drive ' +
        'keeps a copy in your own Google account that any device you sign in on can pick up.</p>' +
        '<p class="note" style="margin:8px 0 0">Two files, <code>taxtile-books.json</code> and ' +
        '<code>taxtile-budget.json</code>. This app can only ever see files it created itself — ' +
        'the rest of your Drive stays invisible to it.</p>') +
    '</div>' +

    (connected ? '<div class="lines">' + files + '</div>' : '') +
    '</div>' +

    /* The one way back in from an exported JSON backup, now that the top bar
       no longer carries an Import button. */
    '<div class="card"><div class="card-head"><h2>Restore From a Backup</h2>' +
    '<span class="sub">Reads a JSON file made by Export</span><div class="spacer"></div>' +
    '<button type="button" class="mini" data-action="import">Choose a file…</button></div>' +
    '<div class="card-body"><p class="note" style="margin:0">This replaces every tax year, ' +
    'rule and setting on this device with what is in the file. Export first if you are not ' +
    'sure you want to lose what is here.</p></div></div>';
}

document.addEventListener('click', async e => {
  const btn = e.target.closest && e.target.closest('button');
  if (!btn) return;
  if (btn.dataset.syncOn != null || btn.id === 'syncPill' && !syncMeta.connected) {
    await connectDrive(); return;
  }
  if (btn.dataset.syncNow != null) { await runSync(true); render(); return; }
  if (btn.dataset.syncOff != null) { await disconnectDrive(); return; }
  if (btn.id === 'syncPill') { await runSync(true); render(); return; }
});

/* Pick up anything another device did, and keep it up from there. */
function syncOnStart() {
  const el = document.getElementById('syncPill');
  if (el) paintSyncPill(el);               // say where things stand before asking Drive
  if (!syncMeta.connected) return;
  startPolling();
  setTimeout(() => autoSync(true), 1200);
}
