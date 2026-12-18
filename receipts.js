/* Receipts — the paper, photographed.

   An expense line says you spent $54.20 at Repco. The receipt is what
   proves it, and Inland Revenue wants that proof kept for seven years —
   by which time a thermal till receipt in a glovebox is a blank strip of
   paper. So the photograph is the record, and the paper is a formality.

   Everything here leans on files.js, which already knows how to keep a
   file in IndexedDB and send it to Drive. All this adds is the camera,
   the shrinking that makes a 4 MB phone photo sensible to keep, and the
   sheet that hangs it on an expense line.

   Photos land in Taxtile/Receipts in Drive, beside Taxtile/Invoices. */

'use strict';

/* A phone photo is 3-5 MB of detail nobody needs. 2000px down the long
   edge still reads an A4 supplier invoice at about 170dpi, and takes a
   receipt to roughly a quarter of a megabyte. */
const RCPT_MAX_EDGE = 2000;
const RCPT_QUALITY = 0.82;
const RCPT_LEAVE_ALONE = 600 * 1024;   // already small: don't re-encode it
const THUMB_EDGE = 240;

/* Only a phone is worth offering a camera to. A laptop webcam photographs
   a receipt badly, and the file picker is the better answer there. */
const hasCamera = () => {
  try { return window.matchMedia('(pointer: coarse)').matches; }
  catch (e) { return false; }
};

/* ------------------------------------------------------------------ *
 * Making a photograph smaller
 * ------------------------------------------------------------------ */

/* HEIC is the awkward one: iPhones shoot it, and only Safari can decode
   it. Everywhere else this returns null and the original is kept whole —
   worse for space, but never a lost receipt. */
async function decodeImage(file) {
  if (!/^image\//i.test(file.type || '')) return null;
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch (e) {
    try { return await createImageBitmap(file); } catch (e2) { return null; }
  }
}

function drawToBlob(bmp, maxEdge, quality) {
  const scale = Math.min(1, maxEdge / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * scale));
  const h = Math.max(1, Math.round(bmp.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';                       // a JPEG has no transparency
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bmp, 0, 0, w, h);

  return new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
}

const jpegName = name => String(name || 'receipt').replace(/\.[^.]+$/, '') + '.jpg';

/* Returns a smaller file, or the one it was given. Never a larger one. */
async function shrinkPhoto(file) {
  if (!/^image\//i.test(file.type || '')) return file;

  const bmp = await decodeImage(file);
  if (!bmp) return file;

  const longEdge = Math.max(bmp.width, bmp.height);
  if (longEdge <= RCPT_MAX_EDGE && file.size <= RCPT_LEAVE_ALONE) {
    if (bmp.close) bmp.close();
    return file;
  }

  let blob = null;
  try { blob = await drawToBlob(bmp, RCPT_MAX_EDGE, RCPT_QUALITY); }
  catch (e) { /* canvas refused; keep the original */ }
  if (bmp.close) bmp.close();

  if (!blob || blob.size >= file.size) return file;
  return new File([blob], jpegName(file.name), { type: 'image/jpeg', lastModified: Date.now() });
}

/* A tile-sized copy, kept beside the file so the sheet draws instantly
   and offline. files.js calls this on the way in. */
async function makeThumb(file) {
  const bmp = await decodeImage(file);
  if (!bmp) return null;
  let blob = null;
  try { blob = await drawToBlob(bmp, THUMB_EDGE, 0.7); } catch (e) { /* no tile, no matter */ }
  if (bmp.close) bmp.close();
  return blob;
}

/* ------------------------------------------------------------------ *
 * Receipts on a line
 * ------------------------------------------------------------------ */

const receiptsOf = t => (t && Array.isArray(t.files) ? t.files : []);
const txnById = id => txns().find(t => t.id === id) || null;

/* Named so the Drive folder reads as a filing cabinet rather than a pile
   of IMG_4032s. Drive is relaxed about names; slashes are the exception. */
function receiptName(txn, file) {
  const ext = (String(file.name || '').match(/\.[A-Za-z0-9]+$/) || ['.jpg'])[0];
  const parts = [
    txn.date || new Date().toISOString().slice(0, 10),
    (txn.payee || 'Receipt').slice(0, 40),
    txn.amount ? '$' + txn.amount : ''
  ].filter(Boolean);
  const stem = parts.join(' ').replace(/[\\/:*?"<>|\r\n]+/g, '-').replace(/\s+/g, ' ').trim() || 'Receipt';

  /* A second shot of the same purchase — the long half of the receipt, or
     the EFTPOS slip — must not arrive in Drive under the same name. */
  const n = receiptsOf(txn).length;
  return stem + (n ? ' (' + (n + 1) + ')' : '') + ext;
}

async function addReceipt(txnId, file) {
  const txn = txnById(txnId);
  if (!txn) return;

  const smaller = await shrinkPhoto(file);
  const named = new File([smaller], receiptName(txn, smaller), { type: smaller.type });

  const rec = await attachFile(named, 'receipt');
  rec.addedAt = Date.now();
  if (!Array.isArray(txn.files)) txn.files = [];
  txn.files.push(rec);
  save();
}

async function dropReceipt(txnId, fileId) {
  const txn = txnById(txnId);
  if (!txn) return;
  const rec = receiptsOf(txn).find(r => r.fileId === fileId);
  if (!rec) return;
  txn.files = receiptsOf(txn).filter(r => r.fileId !== fileId);
  save();
  try { await removeAttachment(rec); } catch (e) { /* the line is clean either way */ }
}

/* The clip that sits on every expense line. */
function receiptClip(txn) {
  const n = receiptsOf(txn).length;
  return '<button type="button" class="rm clip rcpt' + (n ? ' on' : '') +
    '" data-receipts="' + esc(txn.id) + '" title="' +
    (n ? n + ' receipt' + (n === 1 ? '' : 's') + ' — open, or add another' : 'Add a receipt') +
    '" aria-label="Receipts">' + ICON_CLIP +
    (n > 1 ? '<span class="clip-n">' + n + '</span>' : '') + '</button>';
}

/* ------------------------------------------------------------------ *
 * The sheet
 *
 * Its own overlay rather than the shared dialog: that one is text only,
 * and this wants tiles you can see at arm's length on a phone.
 * ------------------------------------------------------------------ */

let sheetTxnId = null;
let sheetUrls = [];                     // object URLs to let go of on close

function releaseSheetUrls() {
  for (const u of sheetUrls) URL.revokeObjectURL(u);
  sheetUrls = [];
}

const ICON_DOC =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" ' +
  'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/>' +
  '<path d="M14 3v5h5"/></svg>';

function receiptTile(rec) {
  const kb = typeof fmtBytes === 'function' ? fmtBytes(rec.size) : '';
  return '<div class="rcpt-tile" data-rcpt-tile="' + esc(rec.fileId) + '">' +
    '<button type="button" class="rcpt-shot" data-rcpt-open="' + esc(rec.fileId) + '" ' +
    'title="Open ' + esc(rec.name || 'receipt') + '">' +
    '<span class="rcpt-img" data-rcpt-thumb="' + esc(rec.fileId) + '">' + ICON_DOC + '</span>' +
    '</button>' +
    '<div class="rcpt-meta"><span class="rcpt-name">' + esc(rec.name || 'Receipt') + '</span>' +
    '<span class="rcpt-size">' + esc(kb) + (rec.driveId ? ' · in Drive' : ' · on this device') + '</span></div>' +
    '<button type="button" class="rm rcpt-x" data-rcpt-remove="' + esc(rec.fileId) + '" ' +
    'title="Remove this receipt" aria-label="Remove this receipt">×</button>' +
    '</div>';
}

function sheetHtml(txn) {
  const list = receiptsOf(txn);
  const sub = [niceDate(txn.date), txn.payee || '', txn.amount ? fmt(amt(txn.amount)) : '']
    .filter(x => x && x !== '—').join(' · ');

  return '<div class="rcpt-scrim" data-rcpt-close></div>' +
    '<div class="rcpt-panel" role="dialog" aria-modal="true" aria-label="Receipts">' +

    '<div class="rcpt-head"><div><h2>Receipts</h2>' +
    (sub ? '<span class="sub">' + esc(sub) + '</span>' : '') + '</div>' +
    '<div class="spacer"></div>' +
    '<button type="button" class="rm rcpt-close" data-rcpt-close aria-label="Close">×</button></div>' +

    '<div class="rcpt-body">' +
    (list.length
      ? '<div class="rcpt-grid">' + list.map(receiptTile).join('') + '</div>'
      : '<p class="rcpt-empty">Nothing attached yet. Photograph the receipt now — ' +
        'thermal paper fades long before the seven years are up.</p>') +
    '</div>' +

    '<div class="rcpt-foot">' +
    (hasCamera()
      ? '<button type="button" class="mini primary" data-rcpt-camera>Take a photo</button>'
      : '') +
    '<button type="button" class="mini" data-rcpt-pick>Choose a file</button>' +
    '<div class="spacer"></div>' +
    '<span class="rcpt-note">Kept in Taxtile / Receipts</span>' +
    '</div></div>';
}

function paintSheet() {
  const el = document.getElementById('rcptSheet');
  if (!el) return;
  const txn = sheetTxnId ? txnById(sheetTxnId) : null;

  releaseSheetUrls();
  if (!txn) { el.classList.remove('on'); el.innerHTML = ''; sheetTxnId = null; return; }

  el.innerHTML = sheetHtml(txn);
  el.classList.add('on');
  paintThumbs(txn);
}

/* Tiles fill in as their pictures arrive. One that was taken on another
   device is only in Drive, so it is fetched once and then kept here. */
async function paintThumbs(txn) {
  for (const rec of receiptsOf(txn)) {
    const slot = document.querySelector('[data-rcpt-thumb="' + rec.fileId + '"]');
    if (!slot) continue;
    try {
      const blob = await thumbFor(rec);
      if (!blob) continue;
      const url = URL.createObjectURL(blob);
      sheetUrls.push(url);
      const live = document.querySelector('[data-rcpt-thumb="' + rec.fileId + '"]');
      if (live) live.innerHTML = '<img src="' + url + '" alt="">';
    } catch (e) { /* leave the document icon in place */ }
  }
}

async function thumbFor(rec) {
  let local = null;
  try { local = await getLocalFile(rec.fileId); } catch (e) { /* no store */ }
  if (local && local.thumb) return local.thumb;

  /* Nothing local. Worth pulling down only for a picture we can draw. */
  if (!/^image\//i.test(rec.type || '')) return null;
  if (!local && !navigator.onLine) return null;

  const blob = await getAttachment(rec);          // caches the full file as a side effect
  const thumb = await makeThumb(blob);
  if (thumb) {
    try {
      const now = await getLocalFile(rec.fileId);
      if (now) { now.thumb = thumb; await putLocalFile(now); }
    } catch (e) { /* drawing it is enough */ }
  }
  return thumb;
}

function openReceipts(txnId) {
  sheetTxnId = txnId;
  paintSheet();
}

function closeReceipts() {
  sheetTxnId = null;
  paintSheet();
}

/* ------------------------------------------------------------------ *
 * Taking the photograph
 * ------------------------------------------------------------------ */

function pickReceipt(which) {
  const input = document.getElementById(which === 'camera' ? 'receiptCamera' : 'receiptFile');
  if (!input || !sheetTxnId) return;
  input.value = '';
  input.dataset.forTxn = sheetTxnId;
  input.click();
}

async function takeReceiptFiles(input) {
  const txnId = input.dataset.forTxn;
  const files = Array.from(input.files || []);
  input.value = '';
  if (!txnId || !files.length) return;

  const panel = document.querySelector('.rcpt-panel');
  if (panel) panel.classList.add('busy');

  const failed = [];
  for (const f of files) {
    try { await addReceipt(txnId, f); }
    catch (err) { failed.push((f.name || 'That file') + ' — ' + (err.message || String(err))); }
  }

  render();
  paintSheet();
  if (failed.length) await notify('Not everything was added', failed.join('\n'));
}

/* ------------------------------------------------------------------ *
 * Wiring
 * ------------------------------------------------------------------ */

document.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'receiptCamera' || t.id === 'receiptFile') takeReceiptFiles(t);
});

document.addEventListener('click', async e => {
  const el = e.target.closest && e.target.closest('[data-rcpt-close],button');
  if (!el) return;

  if (el.dataset.receipts) { openReceipts(el.dataset.receipts); return; }
  if (el.dataset.rcptClose != null) { closeReceipts(); return; }
  if (el.dataset.rcptCamera != null) { pickReceipt('camera'); return; }
  if (el.dataset.rcptPick != null) { pickReceipt('file'); return; }

  if (el.dataset.rcptOpen) {
    const txn = txnById(sheetTxnId);
    const rec = txn && receiptsOf(txn).find(r => r.fileId === el.dataset.rcptOpen);
    if (!rec) return;
    try { await openAttachment(rec); }
    catch (err) { await notify('Could not open it', err.message || String(err)); }
    return;
  }

  if (el.dataset.rcptRemove) {
    const id = el.dataset.rcptRemove;
    const txnId = sheetTxnId;
    if (!await confirmBox('Remove this receipt',
      'The picture is deleted here and moved to the bin in Drive. The expense line stays.',
      'Remove')) return;
    await dropReceipt(txnId, id);
    render();
    paintSheet();
  }
});

/* The scrim is not a button, so it needs its own listener. */
document.addEventListener('mousedown', e => {
  if (e.target && e.target.classList && e.target.classList.contains('rcpt-scrim')) closeReceipts();
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && sheetTxnId) { e.stopPropagation(); closeReceipts(); }
}, true);
