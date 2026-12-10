/* Invoices — write one, send it, mark it paid.

   Invoices are business records, so unlike the Budget they live with the tax
   books: they are part of `state`, and they go into the JSON backup. The
   printed invoice follows Xero's standard layout. */

'use strict';

const GST_RATE = 0.15;

/* ------------------------------------------------------------------ *
 * The shape of an invoice
 * ------------------------------------------------------------------ */

const INVOICE_STATUS = [
  ['draft', 'Draft'],
  ['sent', 'Sent'],
  ['paid', 'Paid']
];

const STATUS_LABEL = Object.fromEntries(INVOICE_STATUS);

function newInvoiceItem(fields) {
  return Object.assign({ id: newId(), description: '', note: '', qty: '1', unit: '' }, fields);
}

/* Today, and a due date the agreed number of days later. */
function invoiceDates(termsDays) {
  const today = new Date();
  const iso = d => d.getFullYear() + '-' +
    String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const due = new Date(today);
  due.setDate(due.getDate() + (num(termsDays) || 14));
  return { date: iso(today), due: iso(due) };
}

function nextInvoiceNumber() {
  const e = state.entity || {};
  const prefix = String(e.invoicePrefix == null ? 'INV-' : e.invoicePrefix);
  const n = Math.max(1, Math.round(num(e.nextInvoiceNo) || 1));
  return prefix + String(n).padStart(4, '0');
}

function newInvoice() {
  const e = state.entity || {};
  const { date, due } = invoiceDates(e.termsDays);
  return {
    id: newId(),
    number: nextInvoiceNumber(),
    date,
    due,
    status: 'draft',
    gst: !!e.gstRegistered,                 // follows your registration, changeable per invoice
    customer: { name: '', attn: '', email: '', address: '' },
    items: [newInvoiceItem()],
    notes: ''
  };
}

const ICON_MAIL =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" ' +
  'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<rect x="2.5" y="5" width="19" height="14" rx="2"/><path d="M3 7l9 6 9-6"/></svg>';

const ICON_PDF =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" ' +
  'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>' +
  '<path d="M7 10l5 5 5-5"/><path d="M12 15V3"/></svg>';

const ICON_BIN =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" ' +
  'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"/></svg>';

const looksLikeEmail = v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || '').trim());

const invoices = () => (state.invoices || (state.invoices = []));
const invoiceById = id => invoices().find(v => v.id === id) || null;

/* ------------------------------------------------------------------ *
 * What an invoice comes to
 *
 * Amounts are entered GST-exclusive, the way Xero does it, so the GST is
 * added on top rather than dug out.
 * ------------------------------------------------------------------ */

/* Round to cents, nudging past the binary-float error that would otherwise
   turn 197.325 into 197.32. An invoice has to add up. */
const round2 = n => Math.round(n * 100 + (n >= 0 ? 1e-9 : -1e-9)) / 100;

const lineTotal = item => round2(amt(item.qty) * amt(item.unit));

/* Every figure is rounded before the next is built on it, so the printed
   subtotal plus the printed GST is always exactly the printed total. */
function invoiceTotals(inv) {
  const subtotal = round2((inv.items || []).reduce((a, it) => a + lineTotal(it), 0));
  const gst = inv.gst ? round2(subtotal * GST_RATE) : 0;
  return { subtotal, gst, total: round2(subtotal + gst) };
}

/* What a paid invoice adds to your income. GST you collected is not yours,
   so when an invoice charges GST only the amount before it counts. */
function invoicedIncome() {
  return invoices()
    .filter(v => v.status === 'paid' && v.countsAsIncome !== false)
    .reduce((a, v) => {
      const t = invoiceTotals(v);
      return a + (v.gst ? t.subtotal : t.total);
    }, 0);
}

/* ------------------------------------------------------------------ *
 * The list
 * ------------------------------------------------------------------ */

const niceDue = inv => {
  if (!inv.due) return '—';
  if (inv.status === 'paid') return niceDate(inv.due);
  const today = new Date().toISOString().slice(0, 10);
  return inv.due < today ? niceDate(inv.due) + ' · overdue' : niceDate(inv.due);
};

function invoiceList() {
  const all = invoices().slice().sort((a, b) =>
    (b.date || '').localeCompare(a.date || '') || (b.number || '').localeCompare(a.number || ''));

  const owed = all.filter(v => v.status !== 'paid')
    .reduce((a, v) => a + invoiceTotals(v).total, 0);
  const paid = all.filter(v => v.status === 'paid')
    .reduce((a, v) => a + invoiceTotals(v).total, 0);

  const rows = all.map(inv => {
    const t = invoiceTotals(inv);
    const overdue = inv.status !== 'paid' && inv.due && inv.due < new Date().toISOString().slice(0, 10);
    return '<tr>' +
      '<td class="mid"><button type="button" class="linkish b-open" data-inv-open="' + inv.id + '">' +
      esc(inv.number || '(no number)') + '</button></td>' +
      '<td class="muted nowrap mid">' + niceDate(inv.date) + '</td>' +
      '<td>' + esc(inv.customer && inv.customer.name ? inv.customer.name : '—') + '</td>' +
      '<td class="muted nowrap mid' + (overdue ? ' inv-overdue' : '') + '">' + esc(niceDue(inv)) + '</td>' +
      '<td class="num">' + fmt(t.total) + '</td>' +
      '<td><span class="inv-pill inv-' + inv.status + '">' + STATUS_LABEL[inv.status] + '</span></td>' +
      '<td class="act nowrap">' +
      '<button type="button" class="icon-btn" data-inv-email="' + inv.id + '"' +
      (looksLikeEmail(inv.customer && inv.customer.email) ? '' : ' disabled') +
      ' title="Email this invoice to the customer" aria-label="Email invoice">' + ICON_MAIL + '</button>' +
      '<button type="button" class="icon-btn" data-inv-print="' + inv.id +
      '" title="Open the printable invoice" aria-label="Print or save as PDF">' + ICON_PDF + '</button>' +
      '<button type="button" class="icon-btn danger" data-inv-remove="' + inv.id +
      '" title="Delete invoice" aria-label="Delete invoice">' + ICON_BIN + '</button>' +
      '</td></tr>';
  }).join('');

  return '' +
    '<div class="page-head"><h1>Invoices</h1>' +
    '<p>Bill a customer, keep track of who has paid, and print or save the invoice as a PDF.</p></div>' +

    '<div class="inv-bar">' +
    '<div class="inv-stats">' +
    '<div class="inv-stat"><span class="k">Awaiting payment</span>' +
    '<strong class="' + (owed ? 'warnish' : '') + '">' + fmt(owed) + '</strong></div>' +
    '<div class="inv-stat"><span class="k">Paid</span><strong>' + fmt(paid) + '</strong></div>' +
    '</div>' +
    '<div class="spacer"></div>' +
    '<button type="button" class="mini primary" data-inv-new>+ New invoice</button>' +
    '</div>' +

    '<div class="card"><div class="card-head"><h2>All Invoices</h2><div class="spacer"></div>' +
    '<span class="sub">' + all.length + ' invoice' + (all.length === 1 ? '' : 's') + '</span></div>' +
    '<div class="card-body tight"><div class="table-scroll"><table class="inv-list">' +
    '<thead><tr><th class="mid" style="width:130px">Number</th>' +
    '<th class="mid" style="width:120px">Date</th>' +
    '<th>Customer</th><th class="mid" style="width:150px">Due</th>' +
    '<th class="num" style="width:130px">Total</th><th style="width:90px">Status</th>' +
    '<th style="width:80px"></th></tr></thead>' +
    '<tbody>' + (rows ||
      '<tr><td colspan="7" class="empty">No invoices yet. Press <strong>+ New invoice</strong> to write one.</td></tr>') +
    '</tbody></table></div></div></div>';
}

/* ------------------------------------------------------------------ *
 * The editor
 * ------------------------------------------------------------------ */

function invoiceEditor(inv) {
  const t = invoiceTotals(inv);
  const i = invoices().indexOf(inv);
  const p = 'invoices.' + i + '.';

  const items = (inv.items || []).map((it, k) => {
    const ip = p + 'items.' + k + '.';
    return '<tr data-drag-row="' + k + '">' +
      '<td class="grip-cell"><span class="grip" data-grip title="Drag to reorder">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">' +
      '<circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/>' +
      '<circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/>' +
      '<circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg></span></td>' +
      '<td><input class="cell" type="text" data-ipath="' + ip + 'description" value="' +
      esc(it.description) + '" placeholder="What you did"></td>' +
      '<td><input class="cell inv-note" type="text" data-ipath="' + ip + 'note" value="' +
      esc(it.note) + '" placeholder="Extra detail (optional)"></td>' +
      '<td class="num"><input class="cell amount inv-qty" type="text" inputmode="decimal" data-amount ' +
      'data-ipath="' + ip + 'qty" value="' + esc(it.qty) + '" placeholder="1"></td>' +
      '<td class="num"><input class="cell amount" type="text" inputmode="decimal" data-amount ' +
      'data-ipath="' + ip + 'unit" value="' + esc(it.unit) + '" placeholder="0.00"></td>' +
      '<td class="num inv-line">' + fmt(lineTotal(it)) + '</td>' +
      '<td class="act"><button type="button" class="rm" data-inv-item-remove="' + k +
      '" title="Remove line">×</button></td></tr>';
  }).join('');

  return '' +
    '<div class="page-head inv-head">' +
    '<button type="button" class="mini" data-inv-back>← All invoices</button>' +
    '<div class="spacer"></div>' +
    '<button type="button" class="mini with-icon" data-inv-print="' + inv.id + '">' +
    ICON_PDF + 'Print or save as PDF</button>' +
    '<button type="button" class="mini primary with-icon" data-inv-email="' + inv.id + '"' +
    (looksLikeEmail(inv.customer.email) ? '' : ' disabled title="Add the customer\'s email below first"') +
    '>' + ICON_MAIL + 'Email invoice</button>' +
    '<button type="button" class="mini danger with-icon" data-inv-remove="' + inv.id + '">' +
    ICON_BIN + 'Delete</button>' +
    '</div>' +

    '<div class="card"><div class="card-head"><h2>Invoice Details</h2></div><div class="card-body">' +
    '<div class="fields">' +
    '<div class="field"><label>Invoice number</label><div class="box">' +
    '<input type="text" data-ipath="' + p + 'number" value="' + esc(inv.number) + '"></div></div>' +
    '<div class="field"><label>Invoice date</label><div class="box">' +
    '<input type="date" data-ipath="' + p + 'date" value="' + esc(inv.date) + '"></div></div>' +
    '<div class="field"><label>Due date</label><div class="box">' +
    '<input type="date" data-ipath="' + p + 'due" value="' + esc(inv.due) + '"></div></div>' +
    '<div class="field"><label>Status</label>' +
    '<select class="cell select bordered" data-ipath="' + p + 'status">' +
    INVOICE_STATUS.map(([k, label]) => '<option value="' + k + '"' +
      (inv.status === k ? ' selected' : '') + '>' + label + '</option>').join('') +
    '</select></div>' +
    '</div>' +

    '<label class="toggle" style="margin-top:14px"><input type="checkbox" data-ipath="' + p + 'gst"' +
    (inv.gst ? ' checked' : '') + '> Charge GST at 15% on this invoice</label>' +
    '<p class="note" style="margin-top:6px">' +
    (inv.gst
      ? 'The invoice will be headed <strong>TAX INVOICE</strong> and show your GST number.'
      : 'The invoice will be headed <strong>INVOICE</strong> with no GST shown — correct if you are not registered.') +
    '</p>' +

    (inv.status === 'paid'
      ? '<label class="toggle" style="margin-top:12px"><input type="checkbox" data-ipath="' + p +
        'countsAsIncome"' + (inv.countsAsIncome !== false ? ' checked' : '') +
        '> Count this toward Income</label>' +
        '<p class="note" style="margin-top:6px">Untick if this payment also arrives through your bank ' +
        'import, so it is not counted twice.</p>'
      : '') +
    '</div></div>' +

    '<div class="card"><div class="card-head"><h2>Bill To</h2></div><div class="card-body">' +
    '<div class="fields">' +
    '<div class="field"><label>Customer</label><div class="box">' +
    '<input type="text" data-ipath="' + p + 'customer.name" value="' + esc(inv.customer.name) +
    '" placeholder="Northland Contracting Ltd"></div></div>' +
    '<div class="field"><label>Attention</label><div class="box">' +
    '<input type="text" data-ipath="' + p + 'customer.attn" value="' + esc(inv.customer.attn) +
    '" placeholder="Accounts Payable"></div></div>' +

    '<div class="field"><label>Email' +
    (looksLikeEmail(inv.customer.email)
      ? ''
      : ' <span class="label-hint">(add one to email this invoice)</span>') +
    '</label><div class="box">' +
    '<input type="email" data-ipath="' + p + 'customer.email" value="' + esc(inv.customer.email || '') +
    '" placeholder="accounts@customer.co.nz"></div></div>' +
    '</div>' +
    '<div class="field" style="margin-top:14px"><label>Address</label>' +
    '<textarea class="cell inv-area" rows="3" data-ipath="' + p + 'customer.address" ' +
    'placeholder="14 Port Road&#10;Whangārei 0110">' + esc(inv.customer.address) + '</textarea></div>' +
    '</div></div>' +

    '<div class="card"><div class="card-head"><h2>Line Items</h2><div class="spacer"></div>' +
    '<span class="sub">Amounts before GST</span></div>' +
    '<div class="card-body tight"><div class="table-scroll"><table class="inv-items">' +
    '<thead><tr><th class="grip-cell"></th><th>Description</th><th style="width:26%">Note</th>' +
    '<th class="num" style="width:90px">Qty</th><th class="num" style="width:120px">Unit price</th>' +
    '<th class="num" style="width:120px">Amount</th><th></th></tr></thead>' +
    '<tbody data-drag-invoice="' + i + '">' +
    (items || '<tr><td colspan="7" class="empty">No lines yet.</td></tr>') +
    '</tbody></table></div></div>' +
    '<button type="button" class="add" data-inv-item-add>+ Add line</button></div>' +

    '<div class="card"><div class="card-head"><h2>Total</h2></div><div class="lines">' +
    '<div class="line sub"><span class="lbl">Subtotal</span><span class="fill"></span>' +
    '<span class="val">' + fmt(t.subtotal) + '</span></div>' +
    (inv.gst
      ? '<div class="line sub"><span class="lbl">GST 15%</span><span class="fill"></span>' +
        '<span class="val">' + fmt(t.gst) + '</span></div>'
      : '') +
    '<div class="line total"><span class="lbl">Total NZD</span><span class="fill"></span>' +
    '<span class="val">' + fmt(t.total) + '</span></div>' +
    '</div></div>' +

    '<div class="card"><div class="card-head"><h2>Notes On This Invoice</h2>' +
    '<span class="sub">Printed under your standard terms</span></div><div class="card-body">' +
    '<textarea class="cell inv-area" rows="2" data-ipath="' + p + 'notes" ' +
    'placeholder="Anything particular to this job">' + esc(inv.notes || '') + '</textarea>' +
    '</div></div>';
}

pages.invoices = function () {
  const inv = state.invoiceId ? invoiceById(state.invoiceId) : null;
  return inv ? invoiceEditor(inv) : invoiceList();
};


/* ------------------------------------------------------------------ *
 * The printable invoice
 * ------------------------------------------------------------------ */

const INVOICE_CSS = ':root {\n    --ink: #1a1a1a;\n    --soft: #555;\n    --faint: #8a8a8a;\n    --rule: #d4d4d4;\n    --hair: #ececec;\n    --head: #f4f4f4;\n  }\n\n  * { box-sizing: border-box; }\n\n  body {\n    margin: 0;\n    background: #f1f3f5;\n    color: var(--ink);\n    font: 13px/1.5 Arial, "Helvetica Neue", Helvetica, sans-serif;\n    -webkit-font-smoothing: antialiased;\n  }\n\n  .sheet {\n    width: 210mm;\n    min-height: 297mm;\n    margin: 24px auto;\n    padding: 18mm 16mm;\n    background: #fff;\n    box-shadow: 0 2px 24px rgba(17, 23, 28, .12);\n  }\n\n  /* ---------- masthead ---------- */\n\n  .top { display: flex; justify-content: space-between; gap: 30px; }\n\n  .from .logo { max-width: 210px; max-height: 90px; display: block; margin: 0 0 10px; }\n  .from .biz { font-size: 17px; font-weight: 700; margin: 0 0 2px; }\n  .from .line { color: var(--soft); font-size: 12.5px; }\n\n  .doc-title {\n    text-align: right;\n    font-size: 21px;\n    font-weight: 700;\n    letter-spacing: .5px;\n    margin: 0 0 12px;\n    white-space: nowrap;\n  }\n\n  table.meta { border-collapse: collapse; margin-left: auto; }\n  table.meta td { padding: 2px 0 2px 22px; font-size: 12.5px; vertical-align: top; }\n  table.meta td.k { color: var(--soft); padding-left: 0; }\n  table.meta td.v { text-align: right; font-weight: 700; white-space: nowrap; }\n\n  /* ---------- bill to ---------- */\n\n  .billto { margin: 26px 0 22px; }\n  .billto .label {\n    font-size: 11px;\n    text-transform: uppercase;\n    letter-spacing: .09em;\n    color: var(--faint);\n    margin-bottom: 5px;\n  }\n  .billto .who { font-weight: 700; font-size: 13.5px; }\n  .billto .line { color: var(--soft); font-size: 12.5px; }\n\n  /* ---------- line items ---------- */\n\n  table.items { width: 100%; border-collapse: collapse; }\n  table.items thead th {\n    background: var(--head);\n    border-top: 1px solid var(--rule);\n    border-bottom: 1px solid var(--rule);\n    padding: 8px 10px;\n    font-size: 11.5px;\n    text-align: left;\n    font-weight: 700;\n  }\n  table.items thead th.r, table.items td.r { text-align: right; }\n  table.items tbody td {\n    padding: 9px 10px;\n    border-bottom: 1px solid var(--hair);\n    font-size: 12.5px;\n    vertical-align: top;\n  }\n  table.items tbody td.r { font-variant-numeric: tabular-nums; white-space: nowrap; }\n  .item-note { display: block; color: var(--faint); font-size: 11.5px; margin-top: 2px; }\n\n  /* ---------- totals ---------- */\n\n  .totals { width: 290px; margin-left: auto; margin-top: 14px; }\n  .totals table { width: 100%; border-collapse: collapse; }\n  .totals td { padding: 6px 0; font-size: 12.5px; }\n  .totals td.v { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }\n  .totals tr.grand td {\n    border-top: 1.5px solid var(--ink);\n    border-bottom: 1.5px solid var(--ink);\n    padding: 9px 0;\n    font-size: 14.5px;\n    font-weight: 700;\n  }\n\n  .due-banner {\n    margin-top: 26px;\n    padding: 11px 14px;\n    background: var(--head);\n    border: 1px solid var(--rule);\n    font-size: 13px;\n  }\n  .due-banner strong { font-size: 14px; }\n\n  /* ---------- payment ---------- */\n\n  .pay { margin-top: 26px; display: flex; gap: 40px; }\n  .pay h4 {\n    margin: 0 0 7px;\n    font-size: 11px;\n    text-transform: uppercase;\n    letter-spacing: .09em;\n    color: var(--faint);\n    font-weight: 700;\n  }\n  .pay dl { margin: 0; display: grid; grid-template-columns: auto auto; gap: 3px 16px; font-size: 12.5px; }\n  .pay dt { color: var(--soft); }\n  .pay dd { margin: 0; font-weight: 700; white-space: nowrap; }\n  .pay .terms { max-width: 62ch; color: var(--soft); font-size: 12.5px; }\n\n  /* ---------- payment advice ---------- */\n\n  .advice {\n    margin-top: 32px;\n    padding-top: 18px;\n    border-top: 1px dashed var(--rule);\n  }\n  .advice h4 {\n    margin: 0 0 10px;\n    font-size: 11px;\n    text-transform: uppercase;\n    letter-spacing: .09em;\n    color: var(--faint);\n    font-weight: 700;\n  }\n  .advice-grid { display: flex; justify-content: space-between; gap: 40px; }\n  .advice table { border-collapse: collapse; }\n  .advice td { padding: 3px 0 3px 22px; font-size: 12.5px; }\n  .advice td.k { color: var(--soft); padding-left: 0; }\n  .advice td.v { text-align: right; font-weight: 700; white-space: nowrap; }\n\n  @page { size: A4; margin: 14mm; }\n  @media print {\n    body { background: #fff; }\n    .sheet { width: auto; min-height: 0; margin: 0; padding: 0; box-shadow: none; }\n    .advice, .pay, .totals { break-inside: avoid; }\n  }\n\n  .bar {\n    position: sticky;\n    top: 0;\n    z-index: 5;\n    display: flex;\n    align-items: center;\n    justify-content: space-between;\n    gap: 16px;\n    padding: 10px 20px;\n    background: #11313a;\n    color: #e9f2f3;\n    font-size: 13px;\n  }\n  .bar button {\n    background: #58c3cf;\n    border: 0;\n    border-radius: 6px;\n    color: #0c2a31;\n    padding: 7px 14px;\n    font: inherit;\n    font-size: 12.5px;\n    font-weight: 650;\n    cursor: pointer;\n  }\n  .bar button:hover { background: #7ad2dc; }\n  @media print { .bar { display: none !important; } }';

const lines = text => String(text || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean);

function buildInvoice(inv) {
  const e = state.entity || {};
  const t = invoiceTotals(inv);

  const company = String(e.trading || '').trim() || String(e.name || '').trim() || 'Your business';
  const fromLines = [];
  if (String(e.trading || '').trim() && String(e.name || '').trim()) fromLines.push(e.name.trim());
  fromLines.push(...lines(e.address));

  const meta = [['Invoice Number', inv.number]];
  if (inv.date) meta.push(['Invoice Date', niceDateLong(inv.date)]);
  if (inv.due) meta.push(['Due Date', niceDateLong(inv.due)]);
  if (inv.gst && String(e.ird || '').trim()) meta.push(['GST Number', e.ird.trim()]);

  const items = (inv.items || []).filter(it =>
    String(it.description || '').trim() || lineTotal(it));

  const itemRows = items.map(it =>
    '<tr><td>' + esc(it.description || '') +
    (String(it.note || '').trim() ? '<span class="item-note">' + esc(it.note) + '</span>' : '') + '</td>' +
    '<td class="r">' + money.format(amt(it.qty)) + '</td>' +
    '<td class="r">' + money.format(amt(it.unit)) + '</td>' +
    (inv.gst ? '<td class="r">15%</td>' : '') +
    '<td class="r">' + money.format(lineTotal(it)) + '</td></tr>').join('');

  const payRows = [];
  if (String(e.bankName || '').trim()) payRows.push(['Bank', e.bankName.trim()]);
  if (String(e.accountName || '').trim()) payRows.push(['Account name', e.accountName.trim()]);
  if (String(e.accountNumber || '').trim()) payRows.push(['Account', e.accountNumber.trim()]);
  payRows.push(['Reference', inv.number]);

  const terms = [String(e.terms || '').trim(), String(inv.notes || '').trim()].filter(Boolean);

  const title = (inv.gst ? 'TAX INVOICE' : 'INVOICE');
  const docTitle = title.charAt(0) + title.slice(1).toLowerCase() + ' ' + inv.number + ' — ' + company;

  return '<!DOCTYPE html><html lang="en-NZ"><head><meta charset="utf-8">' +
    '<title>' + esc(docTitle) + '</title><style>' + INVOICE_CSS + '</style></head><body>' +

    '<div class="bar"><span>' + esc(title.charAt(0) + title.slice(1).toLowerCase()) + ' ' +
    esc(inv.number) + (inv.customer.name ? ' · ' + esc(inv.customer.name) : '') + '</span>' +
    '<button type="button" onclick="window.print()">Print or save as PDF</button></div>' +

    '<div class="sheet"><div class="top">' +
    '<div class="from">' +
    (e.logo ? '<img class="logo" src="' + e.logo + '" alt="">' : '') +
    '<p class="biz">' + esc(company) + '</p>' +
    fromLines.map(l => '<div class="line">' + esc(l) + '</div>').join('') + '</div>' +
    '<div><h1 class="doc-title">' + title + '</h1><table class="meta">' +
    meta.map(([k, v]) => '<tr><td class="k">' + esc(k) + '</td><td class="v">' + esc(v) + '</td></tr>').join('') +
    '</table></div></div>' +

    '<div class="billto"><div class="label">Bill To</div>' +
    '<div class="who">' + esc(inv.customer.name || '—') + '</div>' +
    (String(inv.customer.attn || '').trim()
      ? '<div class="line">Attn: ' + esc(inv.customer.attn) + '</div>' : '') +
    lines(inv.customer.address).map(l => '<div class="line">' + esc(l) + '</div>').join('') +
    '</div>' +

    '<table class="items"><thead><tr><th>Description</th>' +
    '<th class="r" style="width:80px">Quantity</th>' +
    '<th class="r" style="width:100px">Unit Price</th>' +
    (inv.gst ? '<th class="r" style="width:80px">GST</th>' : '') +
    '<th class="r" style="width:110px">Amount NZD</th></tr></thead>' +
    '<tbody>' + itemRows + '</tbody></table>' +

    '<div class="totals"><table>' +
    '<tr><td>Subtotal</td><td class="v">' + money.format(t.subtotal) + '</td></tr>' +
    (inv.gst ? '<tr><td>TOTAL GST 15%</td><td class="v">' + money.format(t.gst) + '</td></tr>' : '') +
    '<tr class="grand"><td>TOTAL NZD</td><td class="v">' + money.format(t.total) + '</td></tr>' +
    '</table></div>' +

    (inv.due
      ? '<div class="due-banner">Due Date: <strong>' + esc(niceDateLong(inv.due)) +
        '</strong> — please include the invoice number as your reference.</div>'
      : '') +

    '<div class="pay"><div><h4>Payment</h4><dl>' +
    payRows.map(([k, v]) => '<dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd>').join('') +
    '</dl></div>' +
    (terms.length
      ? '<div><h4>Terms</h4><p class="terms" style="margin:0">' +
        terms.map(esc).join('<br>') + '</p></div>'
      : '') +
    '</div>' +

    '<div class="advice"><h4>Payment Advice</h4><div class="advice-grid">' +
    '<div><div style="color:var(--soft); font-size:12.5px">To: ' + esc(company) + '</div>' +
    (lines(e.address).length
      ? '<div style="color:var(--soft); font-size:12.5px">' + esc(lines(e.address).join(', ')) + '</div>'
      : '') + '</div>' +
    '<table>' +
    '<tr><td class="k">Customer</td><td class="v">' + esc(inv.customer.name || '—') + '</td></tr>' +
    '<tr><td class="k">Invoice Number</td><td class="v">' + esc(inv.number) + '</td></tr>' +
    '<tr><td class="k">Amount Due</td><td class="v">' + money.format(t.total) + '</td></tr>' +
    (inv.due ? '<tr><td class="k">Due Date</td><td class="v">' + esc(niceDateLong(inv.due)) + '</td></tr>' : '') +
    '</table></div></div>' +

    '</div></body></html>';
}

const niceDateLong = iso => iso
  ? new Date(iso + 'T00:00:00').toLocaleDateString('en-NZ', { day: 'numeric', month: 'short', year: 'numeric' })
  : '';

/* ------------------------------------------------------------------ *
 * Emailing an invoice
 *
 * This app has no mail server — it is files served from your own machine —
 * so it cannot send on its own. What it does instead is open the printable
 * invoice to save as a PDF, then hand your email program a message already
 * addressed, titled and written. You attach the PDF and press send.
 * ------------------------------------------------------------------ */

function invoiceEmail(inv) {
  const e = state.entity || {};
  const company = String(e.trading || '').trim() || String(e.name || '').trim() || '';
  const t = invoiceTotals(inv);
  const kind = inv.gst ? 'Tax invoice' : 'Invoice';

  const subject = kind + ' ' + inv.number + (company ? ' from ' + company : '');

  const pay = [];
  if (String(e.accountNumber || '').trim()) {
    pay.push('Account: ' + e.accountNumber.trim() +
      (String(e.accountName || '').trim() ? ' (' + e.accountName.trim() + ')' : ''));
  }
  pay.push('Reference: ' + inv.number);

  /* Built as paragraphs so the blank lines between them survive. */
  const opening = kind + ' ' + inv.number + ' is attached, for ' + fmt(t.total) + '.' +
    (inv.due ? '\nPayment is due by ' + niceDateLong(inv.due) + '.' : '');

  const body = [
    'Hello' + (String(inv.customer.attn || '').trim() ? ' ' + inv.customer.attn.trim() : '') + ',',
    opening,
    pay.join('\n'),
    'Thank you,\n' + (company || String(e.name || '').trim())
  ].filter(Boolean).join('\n\n');

  return 'mailto:' + encodeURIComponent(String(inv.customer.email || '').trim()) +
    '?subject=' + encodeURIComponent(subject) +
    '&body=' + encodeURIComponent(body);
}

async function emailInvoice(inv) {
  if (!looksLikeEmail(inv.customer.email)) {
    await notify('No email address',
      'Add the customer’s email under Bill To, then try again.');
    return;
  }

  const go = await dialog({
    title: 'Email ' + inv.number,
    body: 'The invoice will open so you can save it as a PDF, and your email program will ' +
      'open with a message already addressed to ' + inv.customer.email.trim() + '.\n\n' +
      'Attach the PDF and press send — this app has no mail server of its own, so it ' +
      'cannot send on your behalf.',
    ok: 'Open both',
    alt: 'Just the email',
    cancel: 'Cancel'
  });
  if (go === null) return;

  if (go === true) await openInvoice(inv);
  window.location.href = invoiceEmail(inv);

  /* It has gone out, so say so — but never knock a paid invoice back. */
  inv.emailed = true;
  if (inv.status === 'draft') inv.status = 'sent';
  save();
  render();
}

async function openInvoice(inv) {
  const win = window.open('', '_blank');
  if (!win) {
    await notify('Could not open the invoice',
      'Your browser blocked the new window. Allow pop-ups for localhost:5400 and try again.');
    return;
  }
  win.document.write(buildInvoice(inv));
  win.document.close();
  win.focus();
}

/* ------------------------------------------------------------------ *
 * What the page responds to
 * ------------------------------------------------------------------ */

function invoiceAt(path) {
  return path.split('.').reduce((o, k) => (o == null ? o : o[k]), state);
}

function setInvoicePath(path, value) {
  const keys = path.split('.');
  let node = state;
  for (let i = 0; i < keys.length - 1; i++) node = node[keys[i]];
  node[keys[keys.length - 1]] = value;
  save();
}

document.addEventListener('input', async e => {
  const t = e.target;
  if (t.dataset.ipath == null) return;

  const path = t.dataset.ipath;
  const value = t.type === 'checkbox' ? t.checked : t.value;
  setInvoicePath(path, value);
  render();

  /* Marking an invoice Sent is the natural moment to actually send it.
     This has to ride on `input` rather than `change`: the redraw above
     detaches the element, so a later `change` would never reach us. */
  if (/\.status$/.test(path) && value === 'sent') {
    const inv = invoiceById(state.invoiceId);
    if (inv && looksLikeEmail(inv.customer.email) && !inv.emailed) {
      if (await confirmBox('Email it now?',
        'Marked as sent. Would you like to email ' + inv.number + ' to ' +
        inv.customer.email.trim() + '?', 'Email it')) {
        await emailInvoice(inv);
      }
    }
  }
});

document.addEventListener('click', async e => {
  const btn = e.target.closest && e.target.closest('button');
  if (!btn) return;

  if (btn.dataset.invNew != null) {
    const inv = newInvoice();
    invoices().push(inv);
    if (!state.entity) state.entity = {};
    state.entity.nextInvoiceNo = (Math.max(1, Math.round(num(state.entity.nextInvoiceNo) || 1))) + 1;
    state.invoiceId = inv.id;
    save(); render(); return;
  }

  if (btn.dataset.invOpen) { state.invoiceId = btn.dataset.invOpen; save(); render(); return; }
  if (btn.dataset.invBack != null) { state.invoiceId = null; save(); render(); return; }

  if (btn.dataset.invEmail) {
    const inv = invoiceById(btn.dataset.invEmail);
    if (inv) await emailInvoice(inv);
    return;
  }

  if (btn.dataset.invPrint) {
    const inv = invoiceById(btn.dataset.invPrint);
    if (inv) await openInvoice(inv);
    return;
  }

  if (btn.dataset.invRemove) {
    const inv = invoiceById(btn.dataset.invRemove);
    if (!inv) return;
    if (!await confirmBox('Delete ' + (inv.number || 'this invoice'),
      'This removes the invoice and everything on it. It cannot be undone.', 'Delete')) return;
    invoices().splice(invoices().indexOf(inv), 1);
    if (state.invoiceId === inv.id) state.invoiceId = null;
    save(); render(); return;
  }

  if (btn.dataset.invItemAdd != null) {
    const inv = invoiceById(state.invoiceId);
    if (inv) inv.items.push(newInvoiceItem());
    save(); render();
    const added = pageEl.querySelector('[data-ipath$=".items.' + (inv.items.length - 1) + '.description"]');
    if (added) added.focus();
    return;
  }

  if (btn.dataset.invItemRemove != null) {
    const inv = invoiceById(state.invoiceId);
    if (inv) inv.items.splice(+btn.dataset.invItemRemove, 1);
    save(); render(); return;
  }
});
