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
      : '<div class="rcpt-drop" data-rcpt-dropzone>' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" ' +
        'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5"/>' +
        '<path d="M12 15V3"/></svg>' +
        /* The foot of the sheet already carries a Choose a file button.
           Two of them, a thumb apart, only make you wonder what the
           difference is. */
        '<p>Nothing attached yet. Drag and drop one here.</p>' +
        '</div>') +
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
  input.dataset.loose = '';
  input.click();
}

async function takeReceiptFiles(input) {
  const txnId = input.dataset.forTxn;
  const files = Array.from(input.files || []);
  input.value = '';
  await addReceiptFiles(txnId, files);
}

/* Chosen, photographed or dropped — the same handful of files landing on
   the same line, so they go in by the same door. */
async function addReceiptFiles(txnId, files) {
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

/* ---- dropping onto the open sheet ----

   The page already catches a drop anywhere on it and reads it as a bank
   statement. With the sheet open the answer is never a bank statement:
   whatever is dropped belongs to the line you have in front of you. The
   page's handler asks here first, and this takes anything it can keep. */
const receiptSheetOpen = () => !!sheetTxnId;

function receiptSheetTake(files) {
  const taken = Array.from(files).filter(f => /^(application\/pdf|image\/)/.test(f.type));
  if (!taken.length) {
    notify('Not a receipt', 'A receipt has to be a photo or a PDF.');
    return true;                 // still ours: the sheet was the target
  }
  addReceiptFiles(sheetTxnId, taken);
  return true;
}

/* The zone lights up while something is over it. dragenter and dragleave
   fire for every child element on the way past, so the depth is counted
   rather than trusted. */
let sheetDragDepth = 0;
const paintSheetDrag = on => {
  const z = document.querySelector('[data-rcpt-dropzone]');
  if (z) z.classList.toggle('over', on);
  /* With receipts already on the line there is no zone to light, so the
     panel itself answers — otherwise a drag over a full sheet looks like
     a drag over nothing. */
  const panel = document.querySelector('.rcpt-panel');
  if (panel) panel.classList.toggle('dragging', on);
};

document.addEventListener('dragenter', e => {
  if (!receiptSheetOpen()) return;
  sheetDragDepth++;
  paintSheetDrag(true);
});
document.addEventListener('dragleave', () => {
  if (!receiptSheetOpen()) return;
  sheetDragDepth = Math.max(0, sheetDragDepth - 1);
  if (!sheetDragDepth) paintSheetDrag(false);
});
document.addEventListener('drop', () => { sheetDragDepth = 0; paintSheetDrag(false); });

/* ------------------------------------------------------------------ *
 * Wiring
 * ------------------------------------------------------------------ */

/* Both inputs are shared between the sheet and the tray; which one asked
   is written on the input just before it is opened. */
document.addEventListener('change', e => {
  const t = e.target;
  if (t.id !== 'receiptCamera' && t.id !== 'receiptFile') return;
  if (t.dataset.loose === '1') takeLooseFiles(t);
  else takeReceiptFiles(t);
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

/* ------------------------------------------------------------------ *
 * Receipts with nowhere to go yet
 *
 * A card payment takes a day or two to clear, so when you photograph a
 * receipt at the counter the bank line it belongs to usually does not
 * exist. Waiting for it would mean not photographing the receipt, which
 * is the one thing that must not happen — thermal paper does not wait.
 *
 * So a receipt can be taken on its own and parked here. The tray is the
 * last tab on Expenses, beside the three tables a receipt can end up in:
 * it is the way into them rather than a fourth kind of expense, and a
 * photograph leaves it the moment it has a line of its own.
 *
 * These sit outside the tax years. A receipt photographed on 31 March
 * does not yet know which year its payment will land in.
 * ------------------------------------------------------------------ */

const loose = () => (state.loose || (state.loose = []));

/* How near a bank line has to be before it is worth offering. A card
   payment normally clears within a few days; a fortnight is generous. */
const RCPT_MATCH_DAYS = 14;
const RCPT_MATCH_CENTS = 0.02;

const isoDay = ms => new Date(ms - new Date(ms).getTimezoneOffset() * 60000)
  .toISOString().slice(0, 10);

async function addLooseReceipt(file) {
  const smaller = await shrinkPhoto(file);

  /* The photo's own timestamp is the purchase date, give or take the walk
     to the car. Better than asking, and it can be corrected in the tray. */
  const takenAt = file.lastModified || Date.now();
  const day = isoDay(takenAt);
  const ext = (String(smaller.name || '').match(/\.[A-Za-z0-9]+$/) || ['.jpg'])[0];
  const named = new File([smaller], day + ' Receipt' + ext, { type: smaller.type });

  const rec = await attachFile(named, 'receipt');
  loose().push({ id: newId(), file: rec, date: day, amount: '', supplier: '', category: '', takenAt });
  save();
}

/* Bank lines this receipt could belong to. An amount, when you have
   typed one, is worth far more than being a day closer. */
function looseMatches(l) {
  const want = l.amount !== '' && l.amount != null ? amt(l.amount) : null;
  const who = String(l.supplier || '').trim();

  return txns()
    .filter(t => t.direction === 'out')
    .map(t => {
      const gap = dayGap(l.date, t.date);
      if (gap > RCPT_MATCH_DAYS) return null;
      if (want != null && Math.abs(amt(t.amount) - want) > RCPT_MATCH_CENTS) return null;
      /* A supplier you have typed is worth as much as the amount: the bank
         writes the same name on the line, give or take a branch number. */
      const named = who && typeof similarity === 'function' ? similarity(who, t.payee || '') : 0;
      return { txn: t, gap, score: (want != null ? 2 : 0) + named * 2 + (1 - gap / RCPT_MATCH_DAYS) };
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);
}

/* Hang a parked receipt on a line, and give the file the name it would
   have had if the line had existed when the photograph was taken. */
async function attachLoose(looseId, txnId) {
  const l = loose().find(x => x.id === looseId);
  const txn = txnById(txnId);
  if (!l || !txn) return;

  if (!Array.isArray(txn.files)) txn.files = [];
  const rec = Object.assign({}, l.file);

  /* What you typed on the receipt fills whatever the line is still
     missing. The bank's own wording wins where there is any — it is what
     the statement will be read against. Done before the file is named,
     so a line that had no payee still gets one in the filename. */
  if (!String(txn.payee || '').trim() && l.supplier) txn.payee = l.supplier;
  if (!String(txn.category || '').trim() && l.category) txn.category = l.category;

  const wanted = receiptName(txn, rec);
  txn.files.push(rec);
  state.loose = loose().filter(x => x.id !== looseId);
  save();

  if (rec.name !== wanted) {
    rec.name = wanted;
    try {
      const local = await getLocalFile(rec.fileId);
      if (local) { local.name = wanted; await putLocalFile(local); }
    } catch (e) { /* the name in the books is the one that is read */ }
    if (rec.driveId && typeof driveRenameFile === 'function' && driveReady()) {
      await driveRenameFile(rec.driveId, wanted);
    }
    save();
  }
}

/* A receipt with no bank line behind it is still a receipt. Done files
   it as an expense line of its own, carrying the photograph with it —
   the paid-in-cash case, and the one where the payment will never show
   up on a statement you import.

   The line is a typed-in one, not an imported one: it was never on the
   bank feed, and the balance check already says so about its own kind. */
function fileLoose(looseId) {
  const l = loose().find(x => x.id === looseId);
  if (!l) return null;

  const txn = newTxn({
    date: l.date || '',
    payee: l.supplier || '',
    amount: l.amount || '',
    direction: 'out',
    kind: kindForCategory(l.category),
    category: l.category || '',
    reconciled: true,
    source: 'manual'
  });

  const rec = Object.assign({}, l.file);
  const wanted = receiptName(txn, rec);
  txn.files = [rec];

  txns().push(txn);
  state.loose = loose().filter(x => x.id !== looseId);
  save();

  /* Renaming is the slow half and nothing waits on it. */
  if (rec.name !== wanted) renameAttachment(rec, wanted);
  return txn;
}

/* The file in Drive is named for the line it hangs on, so moving a
   receipt onto one renames it there too. Fire and forget: the name in
   the books is the one that gets read. */
async function renameAttachment(rec, wanted) {
  rec.name = wanted;
  try {
    const local = await getLocalFile(rec.fileId);
    if (local) { local.name = wanted; await putLocalFile(local); }
  } catch (e) { /* the books hold the name that matters */ }
  if (rec.driveId && typeof driveRenameFile === 'function' && driveReady()) {
    try { await driveRenameFile(rec.driveId, wanted); } catch (e) { /* next sync */ }
  }
  save();
}

async function dropLoose(looseId) {
  const l = loose().find(x => x.id === looseId);
  if (!l) return;
  state.loose = loose().filter(x => x.id !== looseId);
  save();
  try { await removeAttachment(l.file); } catch (e) { /* gone either way */ }
}

/* ---- the tray ---- */

/* Which of the two tables a category belongs to. The select offers both
   tables' worth, so the one you pick is also the answer to where the
   line goes — there is nothing else to ask. */
function kindForCategory(cat) {
  if (!cat) return '';
  for (const [kind, key] of [['vehicle', 'vehicle'], ['other', 'otherExpenses']]) {
    for (const [, items] of (CATEGORIES[key] || [])) {
      if (items.indexOf(cat) !== -1) return kind;
    }
  }
  return 'other';            // one you typed yourself: General Expenses
}

/* The categories a receipt could carry, which is both expense tables'
   worth: until it is on a line nobody knows which of the two it is. */
function looseCategorySelect(l) {
  const groups = []
    .concat((CATEGORIES.otherExpenses || []).map(g => ['General · ' + g[0], g[1]]))
    .concat((CATEGORIES.vehicle || []).map(g => ['Vehicle · ' + g[0], g[1]]));

  return '<select class="cell select" data-loose-category="' + esc(l.id) + '">' +
    '<option value=""' + (l.category ? '' : ' selected') + '>—</option>' +
    groups.map(([label, items]) => '<optgroup label="' + esc(label) + '">' +
      items.map(v => '<option' + (v === l.category ? ' selected' : '') + '>' + esc(v) + '</option>').join('') +
      '</optgroup>').join('') +
    '</select>';
}

function looseRow(l) {
  const matches = looseMatches(l);
  /* Done writes a new expense line, and a line with no figure and no
     category is not one. The two fields it needs are the two it asks
     for, so it waits for them rather than guessing. */
  const ready = String(l.amount || '').trim() !== '' && !!l.category;

  const chip = m =>
    '<button type="button" class="rcpt-match" data-loose-link="' + esc(l.id) + '|' + esc(m.txn.id) + '">' +
    '<span class="rcpt-match-who">' + esc(m.txn.payee || '(no payee)') + '</span>' +
    '<span class="rcpt-match-sum">' + fmt(amt(m.txn.amount)) + ' · ' + niceDate(m.txn.date) + '</span>' +
    '</button>';

  return '<div class="loose-row">' +
    '<button type="button" class="rm loose-x" data-loose-drop="' + esc(l.id) + '" ' +
    'title="Delete this receipt" aria-label="Delete this receipt">×</button>' +

    '<button type="button" class="loose-shot" data-rcpt-loose-open="' + esc(l.id) + '" ' +
    'title="Open ' + esc(l.file.name || 'receipt') + '">' +
    '<span class="rcpt-img" data-rcpt-thumb="' + esc(l.file.fileId) + '">' + ICON_DOC + '</span></button>' +

    '<div class="loose-main">' +
    '<div class="loose-fields">' +
    '<label class="loose-field"><span>Date</span>' +
    '<input class="cell" type="date" data-loose-date="' + esc(l.id) + '" value="' + esc(l.date || '') + '"></label>' +
    '<label class="loose-field"><span>Amount</span>' +
    '<span class="box"><span class="pre">$</span>' +
    '<input class="cell" type="text" inputmode="decimal" placeholder="optional" ' +
    'data-loose-amount="' + esc(l.id) + '" value="' + esc(l.amount || '') + '"></span></label>' +
    '</div>' +

    '<label class="loose-field wide"><span>Supplier</span>' +
    '<input class="cell" type="text" ' +
    'data-loose-supplier="' + esc(l.id) + '" value="' + esc(l.supplier || '') + '"></label>' +

    '<label class="loose-field wide"><span>Category</span>' + looseCategorySelect(l) + '</label>' +

    (matches.length ? '<div class="loose-matches">' + matches.map(chip).join('') + '</div>' : '') +

    '<div class="loose-pick">' +
    '<button type="button" class="mini primary" data-loose-done="' + esc(l.id) + '"' +
    (ready ? '' : ' disabled') + ' title="' +
    (ready ? 'File this as ' + esc(KIND_LABEL[kindForCategory(l.category)] || 'an expense')
      : 'Fill in the amount and the category first') + '">Done</button>' +
    '<button type="button" class="mini" data-loose-choose="' + esc(l.id) + '">Or choose a line</button>' +
    '</div>' +

    '</div></div>';
}

/* ------------------------------------------------------------------ *
 * Choosing the line yourself
 *
 * The suggestions only reach a fortnight either side, and a receipt that
 * surfaces months late still has to be filable. So the escape hatch is
 * the two expense tables themselves, drawn the way they are drawn on
 * Expenses — you are looking for a line you recognise, and you recognise
 * it by the shape it already has.
 * ------------------------------------------------------------------ */

let pickLooseId = null;
let pickKind = 'other';          // which of the two tables is in front

const PICK_TABS = [['other', 'General Expenses'], ['vehicle', 'Vehicle Expenses']];

function pickTable(kind) {
  const entries = typeof acceptedOf === 'function' ? acceptedOf(kind) : [];

  const body = monthGroups(entries).map(g =>
    groupRow(g.label, g.subtotal, 2, 2) +
    g.items.map(({ r }) =>
      '<tr class="pick-row" data-line-pick="' + esc(r.id) + '">' +
      '<td class="muted nowrap mid">' + niceDate(r.date) + '</td>' +
      '<td>' + esc(r.payee || '—') + '</td>' +
      '<td class="num">' + fmt(amt(r.amount)) + '</td>' +
      '<td>' + esc(r.category || '—') + '</td>' +
      '<td class="muted">' + esc(r.description || '—') + '</td>' +
      '</tr>').join('')
  ).join('');

  return '<div class="card"><div class="card-body tight"><div class="table-scroll"><table>' +
    '<thead><tr><th class="mid" style="width:120px">Date</th><th>Supplier</th>' +
    '<th class="num" style="width:120px">Amount</th>' +
    '<th>Category</th><th>Notes</th></tr></thead>' +
    '<tbody>' + (body || '<tr><td colspan="5" class="empty">Nothing here yet.</td></tr>') + '</tbody>' +
    '</table></div></div></div>';
}

function pickSheetHtml(l) {
  const sub = [niceDate(l.date), l.supplier || '', l.amount ? fmt(amt(l.amount)) : '']
    .filter(x => x && x !== '—').join(' · ');

  return '<div class="rcpt-scrim" data-pick-close></div>' +
    '<div class="rcpt-panel wide" role="dialog" aria-modal="true" aria-label="Choose a line">' +

    '<div class="rcpt-head"><div><h2>Choose a line</h2>' +
    '<span class="sub">' + (sub ? esc(sub) + ' — pick' : 'Pick') + ' the expense this receipt belongs to</span></div>' +
    '<div class="spacer"></div>' +
    '<button type="button" class="rm rcpt-close" data-pick-close aria-label="Close">×</button></div>' +

    '<div class="rcpt-body pick-body">' +
    '<div class="tabs" role="tablist">' + PICK_TABS.map(([kind, label]) =>
      '<button type="button" class="tab" role="tab" data-pick-tab="' + kind + '"' +
      (kind === pickKind ? ' aria-selected="true"' : '') + '>' +
      '<span class="tab-label">' + label + '</span></button>').join('') + '</div>' +
    pickTable(pickKind) +
    '</div></div>';
}

function paintPickSheet() {
  const el = document.getElementById('lineSheet');
  if (!el) return;
  const l = pickLooseId ? loose().find(x => x.id === pickLooseId) : null;
  if (!l) { el.classList.remove('on'); el.innerHTML = ''; pickLooseId = null; return; }
  el.innerHTML = pickSheetHtml(l);
  el.classList.add('on');
}

function openLinePick(looseId) { pickLooseId = looseId; pickKind = 'other'; paintPickSheet(); }
function closeLinePick() { pickLooseId = null; paintPickSheet(); }

document.addEventListener('click', e => {
  if (e.target && e.target.classList && e.target.classList.contains('rcpt-scrim') &&
      e.target.dataset.pickClose != null) closeLinePick();
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && pickLooseId) { e.stopPropagation(); closeLinePick(); }
}, true);

/* What the last Done did, until it is read or something else happens. */
let looseNotice = null;

function looseTray() {
  const all = loose();

  const note = looseNotice
    ? '<div class="b-notice"><span>' + esc(looseNotice.what) + ' is now a line in ' +
      (looseNotice.where === 'vehicle' ? 'Vehicle' : 'General') + ' Expenses, with the photo on it.</span>' +
      '<button type="button" class="mini" data-loose-notice-go="' + esc(looseNotice.where) +
      '">Show me</button>' +
      '<button type="button" class="rm" data-loose-notice-shut title="Dismiss">×</button></div>'
    : '';

  /* Above the card rather than inside its heading, the way + New invoice
     sits over All Invoices: the thing that adds a row belongs over the
     table it adds to, not in the label of it. */
  const bar = '<div class="tray-bar"><div class="spacer"></div>' +
    '<button type="button" class="mini primary" data-loose-pick-file>+ New Receipt</button></div>';

  const head = '<div class="card-head"><h2>Receipts Waiting</h2>' +
    '<span class="sub">' + (all.length
      ? all.length + ' with no line yet'
      : 'photograph one before the paper fades') + '</span></div>';

  if (!all.length) {
    return note + bar + '<div class="card">' + head +
      '<div class="card-body"><p class="prose" style="margin:0">Nothing Waiting. ' +
      'A receipt photographed here is parked until the payment turns up on your statement.</p>' +
      '</div></div>';
  }

  return note + bar + '<div class="card">' + head +
    '<div class="card-body loose-list">' +
    all.slice().sort((a, b) => (a.date < b.date ? 1 : -1)).map(looseRow).join('') +
    '</div></div>';
}

/* Tiles in the tray fill in the same way the sheet's do — but with their
   own list of object URLs. Sharing the sheet's would have opening a
   receipt revoke the pictures still on the page behind it. */
let trayUrls = [];

function paintLooseThumbs() {
  for (const u of trayUrls) URL.revokeObjectURL(u);
  trayUrls = [];

  for (const l of loose()) {
    const slot = document.querySelector('[data-rcpt-thumb="' + l.file.fileId + '"]');
    if (!slot || slot.querySelector('img')) continue;
    thumbFor(l.file).then(blob => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      trayUrls.push(url);
      const live = document.querySelector('[data-rcpt-thumb="' + l.file.fileId + '"]');
      if (live && !live.querySelector('img')) live.innerHTML = '<img src="' + url + '" alt="">';
    }).catch(() => { /* the document icon stands in */ });
  }
}

async function takeLooseFiles(input) {
  const files = Array.from(input.files || []);
  input.value = '';
  if (!files.length) return;

  const failed = [];
  for (const f of files) {
    try { await addLooseReceipt(f); }
    catch (err) { failed.push((f.name || 'That file') + ' — ' + (err.message || String(err))); }
  }
  render();
  if (failed.length) await notify('Not everything was added', failed.join('\n'));
}

function pickLoose(which) {
  const input = document.getElementById(which === 'camera' ? 'receiptCamera' : 'receiptFile');
  if (!input) return;
  input.value = '';
  input.dataset.forTxn = '';
  input.dataset.loose = '1';
  input.click();
}

document.addEventListener('click', async e => {
  const el = e.target.closest && e.target.closest('button');
  if (!el) return;

  if (el.dataset.loosePickFile != null) { pickLoose('file'); return; }

  if (el.dataset.looseDone) {
    const txn = fileLoose(el.dataset.looseDone);
    /* The row vanishes when it is filed, so say where it went. Without
       this, pressing Done looks exactly like pressing delete. */
    looseNotice = txn
      ? { where: txn.kind === 'vehicle' ? 'vehicle' : 'general', what: txn.payee || 'The receipt' }
      : null;
    render();
    return;
  }

  if (el.dataset.looseNoticeGo) {
    state.expenseTab = el.dataset.looseNoticeGo === 'vehicle' ? 'vehicle' : 'general';
    state.page = 'expenses';
    looseNotice = null;
    save(); render();
    return;
  }

  if (el.dataset.looseNoticeShut != null) { looseNotice = null; render(); return; }

  if (el.dataset.looseChoose) { openLinePick(el.dataset.looseChoose); return; }
  if (el.dataset.pickClose != null) { closeLinePick(); return; }
  if (el.dataset.pickTab) { pickKind = el.dataset.pickTab; paintPickSheet(); return; }

  if (el.dataset.looseLink) {
    const [looseId, txnId] = el.dataset.looseLink.split('|');
    await attachLoose(looseId, txnId);
    render();
    return;
  }

  if (el.dataset.rcptLooseOpen) {
    const l = loose().find(x => x.id === el.dataset.rcptLooseOpen);
    if (!l) return;
    try { await openAttachment(l.file); }
    catch (err) { await notify('Could not open it', err.message || String(err)); }
    return;
  }

  if (el.dataset.looseDrop) {
    if (!await confirmBox('Delete this receipt',
      'The picture is deleted here and moved to the bin in Drive.', 'Delete')) return;
    await dropLoose(el.dataset.looseDrop);
    render();
  }
});

document.addEventListener('click', async e => {
  const row = e.target.closest && e.target.closest('[data-line-pick]');
  if (!row || !pickLooseId) return;
  const looseId = pickLooseId;
  closeLinePick();
  await attachLoose(looseId, row.dataset.linePick);
  render();
});

/* The two fields re-rank the suggestions, but not while they are being
   typed in: typing "2" into a year makes 0002-06-14 a valid date and
   fires change at once, and redrawing there would destroy the input
   mid-word. Same bargain the dated cells in app.js strike. */
let looseRedraw = false;

document.addEventListener('input', e => {
  const t = e.target;
  const id = t.dataset && (t.dataset.looseDate || t.dataset.looseAmount || t.dataset.looseSupplier);
  if (!id) return;
  const l = loose().find(x => x.id === id);
  if (!l) return;
  if (t.dataset.looseDate) l.date = t.value;
  else if (t.dataset.looseSupplier) l.supplier = t.value;
  else l.amount = t.value;
  save();
  looseRedraw = true;
});

document.addEventListener('focusout', e => {
  const t = e.target;
  if (!t.dataset || !(t.dataset.looseDate || t.dataset.looseAmount || t.dataset.looseSupplier)) return;
  if (!looseRedraw) return;
  looseRedraw = false;
  setTimeout(() => {
    const modal = document.getElementById('modal');
    if (!modal || !modal.classList.contains('on')) render();
  }, 150);
});

document.addEventListener('change', e => {
  const t = e.target;
  if (!t.dataset || !t.dataset.looseCategory) return;
  const l = loose().find(x => x.id === t.dataset.looseCategory);
  if (!l) return;
  l.category = t.value;
  save();
});
