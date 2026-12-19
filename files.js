/* Attachments — the invoice itself, kept whole.

   A bill is worth little without the paperwork behind it, so the original
   PDF or photo is kept as a file rather than reduced to a few figures. It
   lives in two places: IndexedDB here, so it opens instantly and still
   opens on a plane, and Google Drive, so it outlives this machine and
   reaches whatever device you pick up next.

   localStorage is the wrong home for these. It holds the whole of your
   books as one JSON string inside about five megabytes — which is why the
   logo is scaled down before it is stored — and a year of invoices is many
   times that. IndexedDB has the room, and Drive has more.

   Drive is the copy that matters, but it is never the one you wait for:
   a file is saved here first and goes up afterwards, so dropping an invoice
   in works the same offline as on. */

'use strict';

const FILE_DB = 'taxtile-files';
const FILE_STORE = 'attachments';
const FILES_FOLDER = 'Invoices';              // a subfolder of Taxtile, in Drive
const RECEIPTS_FOLDER = 'Receipts';           // its neighbour, for what you photograph
const MAX_ATTACHMENT = 20 * 1024 * 1024;      // 20 MB — a scan, not a video

const ATTACH_TYPES = /^(application\/pdf|image\/(png|jpeg|jpg|heic|heif|webp))$/i;

/* ------------------------------------------------------------------ *
 * The local store
 * ------------------------------------------------------------------ */

let fileDb = null;

function openFileDb() {
  if (fileDb) return Promise.resolve(fileDb);
  return new Promise((resolve, reject) => {
    let req;
    try { req = indexedDB.open(FILE_DB, 1); }
    catch (e) { return reject(new Error('This browser will not store files.')); }

    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(FILE_STORE)) {
        db.createObjectStore(FILE_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => { fileDb = req.result; resolve(fileDb); };
    req.onerror = () => reject(req.error || new Error('This browser will not store files.'));
  });
}

function fileTx(mode, run) {
  return openFileDb().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(FILE_STORE, mode);
    const req = run(tx.objectStore(FILE_STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}

const putLocalFile = rec => fileTx('readwrite', s => s.put(rec));
const getLocalFile = id => fileTx('readonly', s => s.get(id));
const dropLocalFile = id => fileTx('readwrite', s => s.delete(id));
const allLocalFiles = () => fileTx('readonly', s => s.getAll());

/* ------------------------------------------------------------------ *
 * The Drive side
 *
 * These lean on sync.js for the token and the Taxtile folder, so they
 * inherit the same `drive.file` scope: this app can only ever see what
 * it put there itself.
 * ------------------------------------------------------------------ */

const driveReady = () =>
  typeof syncMeta === 'object' && syncMeta && syncMeta.connected && navigator.onLine;

/* Invoices and receipts go in their own subfolders of Taxtile, so the two
   JSON files stay findable and the paperwork stays sorted. Each is tracked
   by id like everything else, so moving or renaming one is fine.

   `filesFolderId` is where the Invoices folder was remembered before there
   was more than one, and is still read so nobody gets a second folder. */
function rememberedFolder(name) {
  if (!syncMeta.folderIds) syncMeta.folderIds = {};
  if (name === FILES_FOLDER && !syncMeta.folderIds[name] && syncMeta.filesFolderId) {
    syncMeta.folderIds[name] = syncMeta.filesFolderId;
  }
  return syncMeta.folderIds[name] || '';
}

function rememberFolder(name, id) {
  if (!syncMeta.folderIds) syncMeta.folderIds = {};
  syncMeta.folderIds[name] = id;
  if (name === FILES_FOLDER) syncMeta.filesFolderId = id;     // older builds read this
  saveSyncMeta();
}

async function ensureFilesFolder(name) {
  name = name || FILES_FOLDER;

  const known = rememberedFolder(name);
  if (known) {
    const have = await fileMeta(known);
    if (have && !have.trashed) return known;
    rememberFolder(name, '');
  }

  const parent = await ensureFolder();
  const q = encodeURIComponent(
    "name='" + name + "' and mimeType='application/vnd.google-apps.folder' and trashed=false" +
    (parent ? " and '" + parent + "' in parents" : ''));
  const found = await driveFetch(
    'https://www.googleapis.com/drive/v3/files?q=' + q + '&spaces=drive&fields=files(id)&pageSize=5', {});
  if (found.ok) {
    const body = await found.json();
    if (body.files && body.files[0]) {
      rememberFolder(name, body.files[0].id);
      return body.files[0].id;
    }
  }

  const meta = { name, mimeType: 'application/vnd.google-apps.folder' };
  if (parent) meta.parents = [parent];
  const made = await driveFetch('https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(meta)
  });
  if (!made.ok) return '';
  const id = (await made.json()).id || '';
  rememberFolder(name, id);
  return id;
}

async function driveUploadBlob(name, blob, folder) {
  const folderId = await ensureFilesFolder(folder);
  const type = blob.type || 'application/octet-stream';
  const meta = folderId ? { name, mimeType: type, parents: [folderId] } : { name, mimeType: type };

  const boundary = 'taxtile' + Math.random().toString(36).slice(2);
  const head =
    '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' +
    JSON.stringify(meta) + '\r\n' +
    '--' + boundary + '\r\nContent-Type: ' + type + '\r\n\r\n';
  /* A Blob body carries the bytes through untouched — a string would mangle
     anything that is not text. */
  const body = new Blob([head, blob, '\r\n--' + boundary + '--']);

  const res = await driveFetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',
    { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + boundary }, body });
  if (!res.ok) throw new Error('Drive would not take the file (' + res.status + ').');
  return (await res.json()).id || '';
}

async function driveDownloadBlob(driveId) {
  const res = await driveFetch(
    'https://www.googleapis.com/drive/v3/files/' + driveId + '?alt=media', {});
  if (!res.ok) throw new Error('Could not fetch the file from Drive (' + res.status + ').');
  return res.blob();
}

/* A receipt photographed before its bank line exists is named for the day
   it was taken. Once it is hung on a line it can be named properly, so the
   folder goes on reading as a filing cabinet. */
async function driveRenameFile(driveId, name) {
  try {
    await driveFetch('https://www.googleapis.com/drive/v3/files/' + driveId, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name })
    });
  } catch (e) { /* the old name is wrong, not broken */ }
}

async function driveTrashFile(driveId) {
  try {
    await driveFetch('https://www.googleapis.com/drive/v3/files/' + driveId, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trashed: true })
    });
  } catch (e) { /* the record is gone either way; Drive can keep the orphan */ }
}

/* ------------------------------------------------------------------ *
 * What the rest of the app calls
 * ------------------------------------------------------------------ */

/* Where a file ends up in Drive is decided by what it is paperwork for.
   Both are subfolders of Taxtile, side by side. */
const folderFor = kind => (kind === 'receipt' ? RECEIPTS_FOLDER : FILES_FOLDER);

/* A file's Drive id is written back wherever that file is referenced. One
   place to look, so a new kind of attachment does not need its own branch
   here or in the pending-upload sweep. */
function linkDriveId(fileId, driveId) {
  let found = false;
  const mark = rec => {
    if (rec && rec.fileId === fileId && rec.driveId !== driveId) { rec.driveId = driveId; found = true; }
  };

  if (typeof bills === 'function') for (const b of bills()) mark(b.file);
  for (const y of Object.values((state && state.years) || {})) {
    for (const t of (y.transactions || [])) for (const r of (t.files || [])) mark(r);
  }
  /* Receipts waiting for a line are held outside the years, so they are
     their own place to look. Missed here, a receipt photographed on the
     phone reaches Drive but nothing in the books says where it went, and
     the next device to open them is told it was never uploaded. */
  for (const l of ((state && state.loose) || [])) mark(l.file);
  return found;
}

/* Take a dropped, chosen or photographed file and keep it. Returns the
   record that goes on the bill or the expense line: enough to name it and
   find it again, never the bytes. */
async function attachFile(file, kind) {
  if (!file) throw new Error('No file.');
  if (file.size > MAX_ATTACHMENT) {
    throw new Error('“' + file.name + '” is ' + Math.round(file.size / 1048576) +
      ' MB. The limit is ' + (MAX_ATTACHMENT / 1048576) + ' MB.');
  }
  if (file.type && !ATTACH_TYPES.test(file.type)) {
    throw new Error('“' + file.name + '” is not a PDF or an image.');
  }

  const id = 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const folder = folderFor(kind);
  const thumb = typeof makeThumb === 'function' ? await makeThumb(file) : null;

  await putLocalFile({
    id, name: file.name, type: file.type || 'application/octet-stream',
    size: file.size, blob: file, thumb, folder, driveId: '', addedAt: Date.now()
  });

  const rec = { fileId: id, name: file.name, type: file.type || '', size: file.size, driveId: '' };
  /* Upload in the background: it is usable the moment it is local. */
  pushFileToDrive(id).then(driveId => {
    if (driveId && linkDriveId(id, driveId)) save();
  }).catch(() => { /* stays local, retried on the next sync */ });

  return rec;
}

/* Send one local file up, if it is not there already. */
async function pushFileToDrive(fileId) {
  if (!driveReady()) return '';
  const rec = await getLocalFile(fileId);
  if (!rec || !rec.blob) return '';
  if (rec.driveId) return rec.driveId;

  const driveId = await driveUploadBlob(rec.name, rec.blob, rec.folder);
  if (driveId) {
    rec.driveId = driveId;
    await putLocalFile(rec);
  }
  return driveId;
}

/* Anything that was saved while offline, or while signed out. Called after
   a successful sync, so the two copies end up agreeing without being asked. */
async function pushPendingFiles() {
  if (!driveReady()) return 0;
  let n = 0;
  let local = [];
  try { local = await allLocalFiles(); } catch (e) { return 0; }

  /* An upload that finished before its record was written into the books
     had nothing to write back to. The file is in Drive and this device
     can still open it from here, so the gap only shows on the next device
     — which is too late to notice. Repair it on the way past. */
  let relinked = false;
  for (const rec of local) {
    if (rec.driveId && linkDriveId(rec.id, rec.driveId)) relinked = true;
  }
  if (relinked) save();

  for (const rec of local) {
    if (rec.driveId || !rec.blob) continue;
    try {
      const driveId = await driveUploadBlob(rec.name, rec.blob, rec.folder);
      if (!driveId) continue;
      rec.driveId = driveId;
      await putLocalFile(rec);
      linkDriveId(rec.id, driveId);
      n++;
    } catch (e) { break; }        // Drive is unhappy; leave the rest for later
  }
  if (n) save();
  return n;
}

/* The bytes, wherever they happen to be. A file saved on another device is
   only in Drive, so it is fetched once and then kept here too. */
async function getAttachment(rec) {
  if (!rec || !rec.fileId) throw new Error('Nothing attached.');

  let local = null;
  try { local = await getLocalFile(rec.fileId); } catch (e) { /* no store */ }
  if (local && local.blob) return local.blob;

  const driveId = (local && local.driveId) || rec.driveId;
  if (!driveId) throw new Error('That file is not on this device, and was never uploaded.');
  if (!navigator.onLine) throw new Error('That file is in Drive, and you are offline.');

  const blob = await driveDownloadBlob(driveId);
  try {
    await putLocalFile({
      id: rec.fileId, name: rec.name || 'attachment', type: blob.type || rec.type || '',
      size: blob.size, blob, thumb: (local && local.thumb) || null,
      folder: (local && local.folder) || '', driveId, addedAt: Date.now()
    });
  } catch (e) { /* viewing works even if caching does not */ }
  return blob;
}

/* Open it in a tab. Object URLs are revoked on a timer rather than at once:
   revoking immediately races the tab that is still loading it. */
async function openAttachment(rec) {
  const blob = await getAttachment(rec);
  const url = URL.createObjectURL(blob);
  const win = window.open(url, '_blank');
  if (!win) {                                  // pop-ups blocked — fall back to a download
    const a = document.createElement('a');
    a.href = url;
    a.download = rec.name || 'invoice';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/* Forget a file in both places. */
async function removeAttachment(rec) {
  if (!rec || !rec.fileId) return;
  let local = null;
  try { local = await getLocalFile(rec.fileId); } catch (e) { /* no store */ }
  try { await dropLocalFile(rec.fileId); } catch (e) { /* already gone */ }

  const driveId = (local && local.driveId) || rec.driveId;
  if (driveId && driveReady()) await driveTrashFile(driveId);
}

/* How much is being kept here, for the settings page to own up to. */
async function attachmentFootprint() {
  let local = [];
  try { local = await allLocalFiles(); } catch (e) { return { count: 0, bytes: 0, pending: 0 }; }
  return {
    count: local.length,
    bytes: local.reduce((a, r) => a + (r.size || 0), 0),
    pending: local.filter(r => !r.driveId).length
  };
}

const fmtBytes = n => n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB'
  : n >= 1024 ? Math.round(n / 1024) + ' KB'
    : (n || 0) + ' B';
