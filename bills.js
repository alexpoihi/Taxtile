/* Bills — the invoices you receive.

   Invoices.js is the other direction: what you send out. This is what comes
   in, and the two behave very differently, because your books are kept on a
   cash basis.

   An invoice you receive is NOT an expense. It is a promise to pay one. The
   expense happens when the money leaves your account, which is a bank line,
   which is something the app already understands. So a bill sits here
   waiting, counting towards nothing, until a payment is reconciled against
   it — and from then on the payment is what counts, carrying the bill's
   category and its paperwork with it.

   That is also what keeps the figures honest: the bill is never a second
   copy of the expense, so there is nothing to double count. */

'use strict';

const BILL_STATUS = { awaiting: 'Awaiting', paid: 'Paid', overdue: 'Overdue' };

/* How close a payment has to be to a bill before we offer the match. */
const BILL_MATCH_DAYS = 60;
const BILL_MATCH_CENTS = 0.02;

const bills = () => (state.bills || (state.bills = []));
const billById = id => bills().find(b => b.id === id) || null;

function newBill(fields) {
  return Object.assign({
    id: newId(),
    supplier: '',
    number: '',                 // their invoice number, not ours
    date: '',                   // the date on the invoice
    due: '',
    amount: '',
    kind: 'other',              // which expense page it belongs on
    category: '',
    claimPct: null,             // null = the usual share for its kind
    txnId: '',                  // the bank line that paid it, once matched
    notes: '',
    file: null                  // { fileId, name, type, size, driveId }
  }, fields);
}

/* Old books have no bills at all, and a hand-edited one may have rubbish
   in the list. Everything that comes off disk goes through here. */
function normaliseBill(b) {
  if (!b || typeof b !== 'object') return null;
  const out = newBill({
    id: b.id || newId(),
    supplier: String(b.supplier || ''),
    number: String(b.number || ''),
    date: String(b.date || ''),
    due: String(b.due || ''),
    amount: String(b.amount == null ? '' : b.amount),
    kind: CATEGORY_KIND[b.kind] ? b.kind : 'other',
    category: String(b.category || ''),
    claimPct: b.claimPct == null || b.claimPct === '' ? null : String(b.claimPct),
    txnId: String(b.txnId || ''),
    notes: String(b.notes || '')
  });
  if (b.file && b.file.fileId) {
    out.file = {
      fileId: String(b.file.fileId), name: String(b.file.name || 'invoice'),
      type: String(b.file.type || ''), size: +b.file.size || 0,
      driveId: String(b.file.driveId || '')
    };
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Paid or not
 *
 * A bill is paid when the transaction it points at exists and has been
 * accepted. Nothing is stored for this — a link that has been deleted or
 * sent back to the queue stops counting on its own, which is the whole
 * point of deriving it rather than keeping a flag in step by hand.
 * ------------------------------------------------------------------ */

function billTxn(bill) {
  if (!bill || !bill.txnId) return null;
  for (const y of Object.values(state.years || {})) {
    const hit = (y.transactions || []).find(t => t.id === bill.txnId);
    if (hit) return hit;
  }
  return null;
}

function billStatus(bill) {
  const t = billTxn(bill);
  if (t && t.reconciled) return 'paid';
  const today = new Date().toISOString().slice(0, 10);
  if (bill.due && bill.due < today) return 'overdue';
  return 'awaiting';
}

const billIsOpen = b => billStatus(b) !== 'paid';
const billsOutstanding = () => bills().filter(billIsOpen).reduce((a, b) => a + amt(b.amount), 0);

/* ------------------------------------------------------------------ *
 * Matching a payment to a bill
 *
 * Offered, never applied on its own: the app says what it thinks and you
 * press the button. Same manners as the reconcile queue itself.
 * ------------------------------------------------------------------ */

const dayGap = (a, b) => (!a || !b) ? 9999
  : Math.abs(new Date(a + 'T00:00:00') - new Date(b + 'T00:00:00')) / 86400000;

function billMatchesFor(txn) {
  if (!txn || txn.direction === 'in') return [];
  const paid = amt(txn.amount);
  if (!paid) return [];

  return bills()
    .filter(b => billIsOpen(b) && Math.abs(amt(b.amount) - paid) <= BILL_MATCH_CENTS)
    .map(b => {
      /* The bank's own wording is the best clue to who was paid. Nearness in
         time breaks ties when a supplier bills the same amount every month. */
      const name = similarity(txn.payee || txn.description, b.supplier);
      const gap = Math.min(dayGap(txn.date, b.due), dayGap(txn.date, b.date));
      return { bill: b, name, gap, score: name + (gap <= BILL_MATCH_DAYS ? (1 - gap / BILL_MATCH_DAYS) : 0) };
    })
    .filter(m => m.gap <= BILL_MATCH_DAYS || m.name >= MATCH_THRESHOLD)
    .sort((a, b) => b.score - a.score);
}

const bestBillFor = txn => (billMatchesFor(txn)[0] || null);

/* Tie the two together and let the bill dress the transaction: its page,
   its category, its claimable share. The payment is what counts from here. */
function linkBillToTxn(bill, txn) {
  const already = bills().find(b => b.txnId === txn.id && b !== bill);
  if (already) already.txnId = '';          // one payment, one bill

  bill.txnId = txn.id;
  txn.kind = bill.kind || 'other';
  if (bill.category) txn.category = bill.category;
  if (bill.claimPct != null && bill.claimPct !== '') txn.claimPct = String(bill.claimPct);
  if (!txn.payee && bill.supplier) txn.payee = bill.supplier;
}

/* The bill behind a transaction, for the paperclip on an expense row. */
const billForTxn = txn => (txn && txn.id ? bills().find(b => b.txnId === txn.id) || null : null);

/* ------------------------------------------------------------------ *
 * The list
 * ------------------------------------------------------------------ */

const ICON_CLIP =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" ' +
  'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>';

function billList() {
  const all = bills().slice().sort((a, b) => {
    const sa = billStatus(a), sb = billStatus(b);
    if ((sa === 'paid') !== (sb === 'paid')) return sa === 'paid' ? 1 : -1;
    return (b.date || '').localeCompare(a.date || '');
  });

  const open = all.filter(billIsOpen);
  const owed = open.reduce((a, b) => a + amt(b.amount), 0);
  const overdue = all.filter(b => billStatus(b) === 'overdue').reduce((a, b) => a + amt(b.amount), 0);

  const rows = all.map(b => {
    const st = billStatus(b);
    const t = billTxn(b);
    return '<tr>' +
      '<td class="mid">' + (b.file
        ? '<button type="button" class="icon-btn clip" data-bill-file="' + b.id +
          '" title="Open ' + esc(b.file.name) + '" aria-label="Open the invoice">' + ICON_CLIP + '</button>'
        : '<span class="muted">—</span>') + '</td>' +
      '<td><button type="button" class="linkish b-open" data-bill-open="' + b.id + '">' +
      esc(b.supplier || '(no supplier)') + '</button>' +
      (b.number ? '<div class="memo">' + esc(b.number) + '</div>' : '') + '</td>' +
      '<td class="muted nowrap mid">' + niceDate(b.date) + '</td>' +
      '<td class="muted nowrap mid' + (st === 'overdue' ? ' inv-overdue' : '') + '">' + niceDate(b.due) + '</td>' +
      '<td class="num">' + fmt(amt(b.amount)) + '</td>' +
      '<td><span class="inv-pill bill-' + st + '">' + BILL_STATUS[st] + '</span>' +
      (t && t.reconciled ? '<div class="memo">' + niceDate(t.date) + '</div>' : '') + '</td>' +
      '<td class="act nowrap">' +
      '<button type="button" class="icon-btn danger" data-bill-remove="' + b.id +
      '" title="Delete bill" aria-label="Delete bill">' + ICON_BIN + '</button></td>' +
      '</tr>';
  }).join('');

  return '' +
    '<div class="page-head"><h1>Bills</h1>' +
    '<p>Invoices you have received. A bill is not an expense until it is paid — reconcile the ' +
    'payment against it and it lands on the right expense page, with the invoice attached.</p></div>' +

    '<div class="inv-bar">' +
    '<div class="inv-stats">' +
    '<div class="inv-stat"><span class="k">Awaiting payment</span>' +
    '<strong class="' + (owed ? 'warnish' : '') + '">' + fmt(owed) + '</strong></div>' +
    '<div class="inv-stat"><span class="k">Overdue</span>' +
    '<strong class="' + (overdue ? 'badish' : '') + '">' + fmt(overdue) + '</strong></div>' +
    '</div>' +
    '<div class="spacer"></div>' +
    '<button type="button" class="mini" data-bill-new>+ Enter by hand</button>' +
    '<button type="button" class="mini primary" data-bill-pick>Add an invoice</button>' +
    '</div>' +

    '<div class="card"><div class="card-head"><h2>All Bills</h2><div class="spacer"></div>' +
    '<span class="sub">' + all.length + ' bill' + (all.length === 1 ? '' : 's') + '</span></div>' +
    '<div class="card-body tight"><div class="table-scroll"><table class="inv-list">' +
    '<thead><tr><th class="mid" style="width:44px"></th><th>Supplier</th>' +
    '<th class="mid" style="width:120px">Date</th><th class="mid" style="width:120px">Due</th>' +
    '<th class="num" style="width:130px">Amount</th><th style="width:110px">Status</th>' +
    '<th style="width:56px"></th></tr></thead>' +
    '<tbody>' + (rows ||
      '<tr><td colspan="7" class="empty">No bills yet. Drop a PDF or a photo anywhere on this page.</td></tr>') +
    '</tbody></table></div></div>' +
    '<div class="bill-drop">' +
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5"/>' +
    '<path d="M12 15V3"/></svg>' +
    '<p>Drop a PDF or a photo here, or ' +
    '<button type="button" class="linkish" data-bill-pick>choose a file</button></p></div></div>';
}

/* ------------------------------------------------------------------ *
 * The editor
 * ------------------------------------------------------------------ */

/* The same categories the expense pages offer, on a bill's own path.
   categorySelect writes to data-path, which belongs to the open tax year. */
function billCategorySelect(path, value, kind, custom) {
  let html = '<select class="bare" data-ipath="' + path + '">' +
    '<option value=""' + (value ? '' : ' selected') + '>—</option>';
  if (custom.length) {
    html += '<optgroup label="Yours">' +
      custom.map(v => '<option' + (v === value ? ' selected' : '') + '>' + esc(v) + '</option>').join('') +
      '</optgroup>';
  }
  for (const [label, items] of CATEGORIES[kind]) {
    html += '<optgroup label="' + esc(label) + '">' +
      items.map(v => '<option' + (v === value ? ' selected' : '') + '>' + esc(v) + '</option>').join('') +
      '</optgroup>';
  }
  return html + '</select>';
}

function billEditor(bill) {
  const i = bills().indexOf(bill);
  const p = 'bills.' + i + '.';
  const st = billStatus(bill);
  const txn = billTxn(bill);
  const custom = customCategories(
    bills().concat(txns().filter(t => t.kind === bill.kind)), CATEGORY_KIND[bill.kind] || 'otherExpenses');

  const field = (label, path, value, placeholder, type) =>
    '<div class="field"><label>' + label + '</label><div class="box">' +
    '<input type="' + (type || 'text') + '" data-ipath="' + p + path + '" value="' + esc(value) +
    '" placeholder="' + esc(placeholder || '') + '"></div></div>';

  return '' +
    '<div class="inv-bar">' +
    '<button type="button" class="mini" data-bill-back>← All bills</button>' +
    '<div class="spacer"></div>' +
    (bill.file
      ? '<button type="button" class="mini with-icon" data-bill-file="' + bill.id + '">' +
        ICON_CLIP + 'Open invoice</button>' +
        '<button type="button" class="mini" data-bill-unfile="' + bill.id + '">Remove file</button>'
      : '<button type="button" class="mini with-icon" data-bill-pick="' + bill.id + '">' +
        ICON_CLIP + 'Attach invoice</button>') +
    '<button type="button" class="mini danger with-icon" data-bill-remove="' + bill.id + '">' +
    ICON_BIN + 'Delete</button>' +
    '</div>' +

    '<div class="card"><div class="card-head"><h2>' + esc(bill.supplier || 'New bill') + '</h2>' +
    '<div class="spacer"></div><span class="inv-pill bill-' + st + '">' + BILL_STATUS[st] + '</span></div>' +
    '<div class="card-body"><div class="fields">' +
    field('Supplier', 'supplier', bill.supplier, 'e.g. Repco') +
    field('Their invoice number', 'number', bill.number, 'optional') +
    field('Invoice date', 'date', bill.date, '', 'date') +
    field('Due', 'due', bill.due, '', 'date') +
    '<div class="field"><label>Amount</label><div class="box"><span class="pre">$</span>' +
    '<input type="text" inputmode="decimal" data-ipath="' + p + 'amount" value="' +
    esc(bill.amount) + '" placeholder="0.00"></div></div>' +

    '<div class="field"><label>Goes on</label><div class="box">' +
    '<select class="bare" data-ipath="' + p + 'kind">' +
    [['vehicle', 'Vehicle'], ['other', 'General expenses'], ['homeOffice', 'Home Office']]
      .map(([k, l]) => '<option value="' + k + '"' + (bill.kind === k ? ' selected' : '') + '>' + l + '</option>')
      .join('') + '</select></div></div>' +

    '<div class="field"><label>Category</label><div class="box">' +
    billCategorySelect(p + 'category', bill.category, CATEGORY_KIND[bill.kind] || 'otherExpenses', custom) +
    '</div></div>' +
    '</div>' +

    (bill.file
      ? '<p class="bill-file-note">' + ICON_CLIP + '<strong>' + esc(bill.file.name) + '</strong> · ' +
        fmtBytes(bill.file.size) +
        (bill.file.driveId ? ' · in Drive' : ' · on this device, not yet in Drive') + '</p>'
      : '') +
    '</div></div>' +

    '<div class="card"><div class="card-head"><h2>Payment</h2></div><div class="card-body">' +
    (txn && txn.reconciled
      ? '<p class="prose">Paid by the bank line of ' + niceDate(txn.date) + ' for ' +
        fmt(amt(txn.amount)) + (txn.payee ? ' to ' + esc(txn.payee) : '') + '. ' +
        'That payment is what is claimed — this bill adds nothing of its own.</p>' +
        '<button type="button" class="mini" data-bill-unlink="' + bill.id + '">Unlink the payment</button>'
      : '<p class="prose">Not paid yet, so nothing here is claimed. When the payment turns up in ' +
        'your bank import, the reconcile queue will offer this bill against it.</p>' +
        '<button type="button" class="mini" data-page="reconcile">Go to Reconcile</button>') +
    '</div></div>';
}

pages.bills = function () {
  const b = state.billId ? billById(state.billId) : null;
  return b ? billEditor(b) : billList();
};

/* ------------------------------------------------------------------ *
 * Taking a file in
 * ------------------------------------------------------------------ */

/* One file becomes one bill, opened ready to fill in. The name is a decent
   first guess at the supplier — "repco-48213.pdf" is more than nothing. */
async function billFromFile(file, existing) {
  let rec;
  try {
    rec = await attachFile(file);
  } catch (err) {
    await notify('That file could not be added', err.message || String(err));
    return;
  }

  if (existing) {
    if (existing.file) await removeAttachment(existing.file);
    existing.file = rec;
    save(); render();
    return;
  }

  const guess = String(file.name || '').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  const bill = newBill({ supplier: guess.replace(/\b\d{3,}\b/g, '').trim(), file: rec });
  bills().push(bill);
  state.billId = bill.id;
  save(); render();
}

function pickBillFile(billId) {
  const input = document.getElementById('billFile');
  if (!input) return;
  input.value = '';
  input.dataset.forBill = billId || '';
  input.click();
}

document.addEventListener('change', e => {
  const t = e.target;
  if (t.id !== 'billFile' || !t.files || !t.files[0]) return;
  const existing = t.dataset.forBill ? billById(t.dataset.forBill) : null;
  billFromFile(t.files[0], existing);
});

/* ------------------------------------------------------------------ *
 * Wiring
 * ------------------------------------------------------------------ */

document.addEventListener('click', async e => {
  const btn = e.target.closest && e.target.closest('button');
  if (!btn) return;

  if (btn.dataset.billNew != null) {
    const bill = newBill();
    bills().push(bill);
    state.billId = bill.id;
    save(); render(); return;
  }

  if (btn.dataset.billPick != null) { pickBillFile(btn.dataset.billPick); return; }
  if (btn.dataset.billOpen) { state.billId = btn.dataset.billOpen; save(); render(); return; }
  if (btn.dataset.billBack != null) { state.billId = null; save(); render(); return; }

  if (btn.dataset.billFile) {
    const bill = billById(btn.dataset.billFile);
    if (!bill || !bill.file) return;
    try { await openAttachment(bill.file); }
    catch (err) { await notify('Could not open it', err.message || String(err)); }
    return;
  }

  if (btn.dataset.billUnfile) {
    const bill = billById(btn.dataset.billUnfile);
    if (!bill || !bill.file) return;
    if (!await confirmBox('Remove the file',
      'Delete “' + bill.file.name + '” from this device and from Drive? The bill itself stays.',
      'Remove it')) return;
    await removeAttachment(bill.file);
    bill.file = null;
    save(); render(); return;
  }

  if (btn.dataset.billUnlink) {
    const bill = billById(btn.dataset.billUnlink);
    if (!bill) return;
    bill.txnId = '';
    save(); render(); return;
  }

  if (btn.dataset.billRemove) {
    const bill = billById(btn.dataset.billRemove);
    if (!bill) return;
    if (!await confirmBox('Delete this bill',
      'Delete the bill from ' + (bill.supplier || 'this supplier') + '?' +
      (bill.file ? ' Its invoice file goes too, here and in Drive.' : '') +
      ' Any payment already reconciled against it stays in your books.',
      'Delete')) return;
    if (bill.file) await removeAttachment(bill.file);
    bills().splice(bills().indexOf(bill), 1);
    if (state.billId === bill.id) state.billId = null;
    save(); render(); return;
  }

  /* --- from the reconcile queue --- */

  if (btn.dataset.billLink) {
    const [billId, idx] = btn.dataset.billLink.split('|');
    const bill = billById(billId);
    const txn = txns()[+idx];
    if (!bill || !txn) return;
    linkBillToTxn(bill, txn);
    txn.reconciled = true;                   // linked and accepted in one press
    save(); render(); return;
  }

  if (btn.dataset.billDismiss) {
    dismissedMatches.add(btn.dataset.billDismiss);
    render(); return;
  }
});

/* Matches waved away this session. Deliberately not saved: next time round
   is a fresh look, and a wrong guess should not be remembered as a rule. */
const dismissedMatches = new Set();
