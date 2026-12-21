/* Tax App — a small Hnry/Xero-style set of books for a NZ sole trader.

   Underneath everything is one list of transactions per tax year. The
   Vehicle and Other Expenses pages are views onto it, the bank import
   adds to it, and the reconcile queue is whatever in it is still
   unclassified. Everything is stored in this browser. */

'use strict';

/* ------------------------------------------------------------------ *
 * NZ individual income tax rates (composite rates from 1 April 2025)
 * Matches the spreadsheet formula:
 *   MIN(x,15600)*.105 + MAX(0,MIN(x,53500)-15600)*.175
 * + MAX(0,MIN(x,78100)-53500)*.30 + MAX(0,MIN(x,180000)-78100)*.33
 * + MAX(0,x-180000)*.39
 * ------------------------------------------------------------------ */

const BRACKETS = [
  { upTo: 15600, rate: 0.105 },
  { upTo: 53500, rate: 0.175 },
  { upTo: 78100, rate: 0.30 },
  { upTo: 180000, rate: 0.33 },
  { upTo: Infinity, rate: 0.39 }
];

function incomeTax(taxable) {
  if (!(taxable > 0)) return 0;
  let tax = 0, floor = 0;
  for (const b of BRACKETS) {
    tax += Math.max(0, Math.min(taxable, b.upTo) - floor) * b.rate;
    floor = b.upTo;
    if (taxable <= b.upTo) break;
  }
  return tax;
}

/* ------------------------------------------------------------------ *
 * Numbers
 *
 * Amount fields hold a sum, not just a number: "520*46" is kept as typed
 * and shown as 23,920.00 once you leave the field. Click back in and the
 * sum returns, so it stays editable — the way a spreadsheet cell works.
 * ------------------------------------------------------------------ */

function evalExpr(raw) {
  const s = String(raw == null ? '' : raw).replace(/[$,\s]/g, '');
  if (s === '') return { ok: true, value: 0, plain: true, empty: true };
  if (/^-?\d*\.?\d*$/.test(s)) return { ok: true, value: parseFloat(s) || 0, plain: true };
  if (!/^[-+*/().\d]+$/.test(s)) return { ok: false, value: 0, plain: true };
  try {
    const v = Function('"use strict";return (' + s + ')')();
    if (typeof v === 'number' && isFinite(v)) return { ok: true, value: v, plain: false };
  } catch (e) { /* fall through */ }
  return { ok: false, value: 0, plain: true };
}

const amt = raw => evalExpr(raw).value;
const num = v => { const n = parseFloat(String(v == null ? '' : v).replace(/[$,\s]/g, '')); return isFinite(n) ? n : 0; };
const sum = list => list.reduce((a, b) => a + b, 0);

const money = new Intl.NumberFormat('en-NZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt = n => (n < 0 ? '−$' : '$') + money.format(Math.abs(n || 0));
const fmt0 = n => (n < 0 ? '−$' : '$') + new Intl.NumberFormat('en-NZ', { maximumFractionDigits: 0 }).format(Math.abs(n || 0));
const pct = n => (n * 100).toFixed(1) + '%';

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const newId = () => 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/* ------------------------------------------------------------------ *
 * Matching a bank payee to a source of income
 *
 * Banks truncate and shout: "DRUG FREE TESTI" is the same customer as
 * "Drug Free Testing". Close enough counts.
 * ------------------------------------------------------------------ */

const normalise = str => String(str == null ? '' : str)
  .toLowerCase()
  .replace(/[^a-z0-9 ]+/g, ' ')
  .replace(/\b(ltd|limited|nz|new zealand|inc|co|pty|the)\b/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

function similarity(a, b) {
  a = normalise(a); b = normalise(b);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.startsWith(b) || b.startsWith(a)) return 0.95;    // truncated by the bank
  if (a.includes(b) || b.includes(a)) return 0.88;

  const ta = a.split(' '), tb = b.split(' ');
  let hits = 0;
  for (const x of ta) {
    if (tb.some(y => x === y || (x.length > 3 && y.startsWith(x)) || (y.length > 3 && x.startsWith(y)))) hits++;
  }
  return (2 * hits) / (ta.length + tb.length);
}

const MATCH_THRESHOLD = 0.6;

/* The income line a bank payee belongs to, or null when nothing is close. */
function bestSourceFor(payee, sources) {
  let best = null, bestScore = MATCH_THRESHOLD;
  sources.forEach((src, i) => {
    if (!String(src.source || '').trim()) return;
    const score = similarity(payee, src.source);
    if (score > bestScore) { bestScore = score; best = i; }
  });
  return best;
}

/* ------------------------------------------------------------------ *
 * Asking the person something
 *
 * Browsers can switch off prompt() and confirm() — Chrome offers exactly
 * that after a couple of dialogs, and then they return null for the rest
 * of the session without telling anyone. Features that lean on them stop
 * working for no visible reason, so the app asks in the page instead.
 * ------------------------------------------------------------------ */

function dialog(opts) {
  const el = document.getElementById('modal');
  const titleEl = document.getElementById('modalTitle');
  const bodyEl = document.getElementById('modalBody');
  const inputEl = document.getElementById('modalInput');
  const okEl = document.getElementById('modalOk');
  const altEl = document.getElementById('modalAlt');
  const cancelEl = document.getElementById('modalCancel');
  const previous = document.activeElement;

  titleEl.textContent = opts.title || '';
  bodyEl.textContent = opts.body || '';
  okEl.textContent = opts.ok || 'OK';
  cancelEl.textContent = opts.cancel || 'Cancel';
  cancelEl.hidden = opts.cancel === null;
  altEl.hidden = !opts.alt;
  if (opts.alt) altEl.textContent = opts.alt;

  const wantsInput = opts.input === true;
  inputEl.hidden = !wantsInput;
  inputEl.value = wantsInput ? (opts.value == null ? '' : String(opts.value)) : '';

  el.classList.add('on');
  el.setAttribute('aria-hidden', 'false');
  setTimeout(() => (wantsInput ? inputEl : okEl).focus(), 0);

  return new Promise(resolve => {
    const done = result => {
      el.classList.remove('on');
      el.setAttribute('aria-hidden', 'true');
      okEl.removeEventListener('click', onOk);
      altEl.removeEventListener('click', onAlt);
      cancelEl.removeEventListener('click', onCancel);
      el.removeEventListener('mousedown', onBackdrop);
      document.removeEventListener('keydown', onKey, true);
      if (previous && previous.focus) { try { previous.focus(); } catch (e) { /* gone */ } }
      resolve(result);
    };
    const onOk = () => done(wantsInput ? inputEl.value : true);
    const onAlt = () => done('alt');
    const onCancel = () => done(null);
    const onBackdrop = e => { if (e.target === el) done(null); };
    const onKey = e => {
      if (e.key === 'Escape') { e.preventDefault(); done(null); }
      else if (e.key === 'Enter' && (wantsInput || document.activeElement !== cancelEl)) { e.preventDefault(); onOk(); }
    };

    okEl.addEventListener('click', onOk);
    altEl.addEventListener('click', onAlt);
    cancelEl.addEventListener('click', onCancel);
    el.addEventListener('mousedown', onBackdrop);
    document.addEventListener('keydown', onKey, true);
  });
}

/* null when dismissed, otherwise the typed string */
const ask = (title, body, value, ok) => dialog({ title, body, value, ok, input: true });
/* true when agreed, null when dismissed */
const confirmBox = (title, body, ok) => dialog({ title, body, ok }).then(v => v === true);
/* just telling them something */
const notify = (title, body) => dialog({ title, body, ok: 'Close', cancel: null });

/* dd/mm/yyyy, the same way round as every date field in the app and every
   form you will fill in here. Cut from the ISO string rather than handed to
   toLocaleDateString, so it reads the same whatever the machine is set to —
   a date on a tax return is not a place for a browser to have an opinion. */
const niceDate = iso => {
  const p = String(iso || '').split('-');
  return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : '—';
};

/* ------------------------------------------------------------------ *
 * What a transaction can be
 * ------------------------------------------------------------------ */

const KINDS = [
  ['vehicle', 'Vehicle'],
  ['other', 'General expense'],
  ['homeOffice', 'Home Office'],
  ['income', 'Income'],
  ['personal', 'Personal — not claimed'],
  ['transfer', 'Transfer between accounts']
];

const KIND_LABEL = Object.fromEntries(KINDS);
const CATEGORY_KIND = { vehicle: 'vehicle', other: 'otherExpenses', homeOffice: 'homeOffice' };

/* (a) in the square metre rate formula — what a Home Office line can be. */
const HO_CATEGORIES = ['Rent', 'Rates', 'Mortgage'];

/* ------------------------------------------------------------------ *
 * Tax years
 *
 * A year is labelled by the year it ends in: YE2027 is 1 April 2026 to
 * 31 March 2027, the 2026–27 tax year.
 * ------------------------------------------------------------------ */

const STORAGE_KEY = 'nz-tax-app/v2';
const LEGACY_KEY = 'nz-tax-app/v1';

const yearLabel = ending => 'YE' + ending;
const yearSpan = label => {
  const e = +String(label).replace(/\D/g, '');
  return isFinite(e) && e ? '1 Apr ' + (e - 1) + ' – 31 Mar ' + e : '';
};
const yearEnding = label => +String(label).replace(/\D/g, '') || 0;

function blankYear() {
  return {
    income: {
      sources: [{ source: '', amount: '', notes: '' }],
      other: [{ label: '', amount: '', taxPaid: '', taxPaidAuto: true }],
      expensesOverride: null            // no longer used; kept so old books still load
    },
    homeOffice: { businessArea: '', totalFloorArea: '', sqmRate: '', rows: [] },
    vehicle: { businessUsePct: '25', depreciation: '', includeDepreciation: false },
    transactions: [],
    bank: { opening: '', openingDate: '', closing: '', closingDate: '' }
  };
}

function newTxn(fields) {
  const t = Object.assign({
    id: newId(),
    date: '',
    payee: '',
    description: '',
    amount: '',
    direction: 'out',       // 'out' = money spent, 'in' = money received
    kind: '',               // '' until classified
    category: '',
    include: true,          // counts toward its page total
    claimPct: null,         // null = the usual share for its kind
    reconciled: true,       // imported lines start false
    source: 'manual',
    files: [],              // receipts; see receipts.js
    fingerprint: ''
  }, fields);
  if (!Array.isArray(t.files)) t.files = [];
  return t;
}

/* A new year keeps the settings and the shape of the old one — premises,
   business-use rate, the names of your income lines — but none of the
   figures. Those are what you are about to enter. */
function yearFrom(prev) {
  const y = blankYear();
  if (!prev) return y;
  y.income.sources = prev.income.sources.map(r => ({ source: r.source, amount: '', notes: '' }));
  if (!y.income.sources.length) y.income.sources = [{ source: '', amount: '', notes: '' }];
  y.income.other = prev.income.other.map(r => ({ label: r.label, amount: '', taxPaid: '', taxPaidAuto: true }));
  if (!y.income.other.length) y.income.other = [{ label: '', amount: '', taxPaid: '', taxPaidAuto: true }];
  y.homeOffice.businessArea = prev.homeOffice.businessArea;
  y.homeOffice.totalFloorArea = prev.homeOffice.totalFloorArea;
  y.homeOffice.sqmRate = prev.homeOffice.sqmRate;
  y.homeOffice.rows = prev.homeOffice.rows.map(r => ({
    category: r.category, location: r.location, from: '', to: '', amount: '', notes: r.notes
  }));
  y.vehicle.businessUsePct = prev.vehicle.businessUsePct;
  y.vehicle.includeDepreciation = prev.vehicle.includeDepreciation;
  return y;
}

/* The figures the app ships with, from the PHL 26-27 spreadsheet. */
function seedYear() {
  const y = blankYear();
  y.income.sources = [{ source: 'Work', amount: '520*46', notes: '' }];
  y.income.other = [{ label: 'Teaching', amount: '', taxPaid: '', taxPaidAuto: true }];
  y.income.expensesOverride = '6200';
  y.homeOffice = {
    businessArea: '10.5', totalFloorArea: '152', sqmRate: '53.1',
    rows: [
      { category: 'Rent', location: 'Nelson St', from: '2024-11-20', to: '2025-03-31', amount: '1372.92*10', notes: '' },
      { category: 'Rent', location: '', from: '2024-05-08', to: '2024-11-19', amount: '1473.47*14', notes: '' },
      { category: 'Rent', location: '', from: '2024-04-01', to: '2024-05-07', amount: '1152.15*2', notes: '' },
      { category: 'Rates', location: '', from: '2024-04-01', to: '2025-03-31', amount: '(1129.7*3)+957.88', notes: '' },
      { category: '', location: '', from: '', to: '', amount: '643.71', notes: '' }
    ]
  };
  y.transactions = [
    { date: '2026-04-06', amount: '82.13', kind: 'vehicle', category: 'Fuel', description: 'Check Waitomo App', include: false },
    { date: '2026-04-15', amount: '129.17', kind: 'vehicle', category: 'Fuel' },
    { date: '2026-05-08', amount: '144', kind: 'vehicle', category: 'Car parts' },
    { date: '2026-05-10', amount: '122.61', kind: 'vehicle', category: 'Diesel' },
    { date: '2026-06-07', amount: '135.89', kind: 'vehicle', category: 'Diesel' },
    { date: '2026-07-25', amount: '72.72', kind: 'vehicle', category: '' },
    { date: '2026-08-08', amount: '772.44', kind: 'vehicle', category: 'RUC' },
    { date: '2026-09-08', amount: '248.83', kind: 'vehicle', category: 'REGO' },
    { date: '2026-06-14', amount: '119', kind: 'other', category: '', description: 'Parking' }
  ].map(newTxn);
  return y;
}

function defaults() {
  return {
    version: 4,
    page: 'dashboard',
    expenseTab: 'homeOffice',
    activeYear: 'YE2027',
    years: { YE2027: seedYear() },
    rules: [],
    importProfiles: {},
    entity: {
      name: '', trading: '', ird: '', gstRegistered: false,
      address: '', bankName: '', accountName: '', accountNumber: '',
      terms: '', termsDays: '14', invoicePrefix: 'INV-', nextInvoiceNo: '1'
    },
    invoices: [],
    invoiceId: null
  };
}

let state = load();

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return migrate(JSON.parse(raw));

    // Books saved before tax years existed become YE2027.
    const old = localStorage.getItem(LEGACY_KEY);
    if (old) {
      const o = JSON.parse(old);
      return migrate({ page: o.page, activeYear: 'YE2027', years: { YE2027: o } });
    }
  } catch (e) { /* fall through to a fresh set of books */ }
  return defaults();
}

/* Books from before the ledger existed kept Vehicle and Other Expenses as
   two separate lists. Fold them into transactions, losing nothing. */
function upgradeYear(y) {
  const b = blankYear();
  const out = {
    income: Object.assign(b.income, y.income),
    homeOffice: Object.assign(b.homeOffice, y.homeOffice),
    vehicle: {
      businessUsePct: (y.vehicle && y.vehicle.businessUsePct) || '25',
      depreciation: (y.vehicle && y.vehicle.depreciation) || '',
      includeDepreciation: !!(y.vehicle && y.vehicle.includeDepreciation)
    },
    transactions: Array.isArray(y.transactions) ? y.transactions.map(t => newTxn(t)) : [],
    bank: Object.assign(b.bank, y.bank)
  };

  out.homeOffice.rows = (out.homeOffice.rows || []).map(r => {
    const dated = r.from != null || r.to != null;          // already past the dates conversion
    const { from, to, rest } = dated ? r : splitDateRange(r.dates);
    const notes = !dated && rest && rest !== r.notes
      ? [r.notes, rest].filter(Boolean).join(' · ')        // unparseable text survives in Notes
      : r.notes;
    /* Before categories existed, the only place to write "Rates" or "Rent"
       was the Location or Notes cell — both conventions are in the wild. Lift
       whichever one was used back out into the category it always meant, and
       only when the cell is that word alone, so real notes survive intact. */
    const named = cell => HO_CATEGORIES.find(k => k.toLowerCase() === String(cell || '').trim().toLowerCase());
    const fromLoc = named(r.location);
    const fromNotes = fromLoc ? null : named(notes);
    return {
      category: r.category || fromLoc || fromNotes || '',
      location: fromLoc ? '' : (r.location || ''),
      from: from || '', to: to || '', amount: r.amount || '',
      notes: fromNotes ? '' : (notes || '')
    };
  });

  if (!Array.isArray(y.transactions)) {
    const fold = (rows, kind) => (rows || []).forEach(r => out.transactions.push(newTxn({
      date: r.date || '',
      payee: r.supplier || '',
      description: r.reason || r.notes || '',
      amount: r.amount || '',
      kind,
      category: r.category || '',
      include: r.include !== false
    })));
    fold(y.vehicle && y.vehicle.rows, 'vehicle');
    fold(y.otherExpenses && y.otherExpenses.rows, 'other');
  }
  return out;
}

function migrate(saved) {
  const base = defaults();
  if (!saved || typeof saved !== 'object' || !saved.years) return base;

  const years = {};
  for (const [label, y] of Object.entries(saved.years)) years[label] = upgradeYear(y || {});
  if (!Object.keys(years).length) return base;

  // The four old pages are now tabs on one Expenses page.
  const TAB_FOR = { vehicle: 'vehicle', otherExpenses: 'general', homeOffice: 'homeOffice' };
  const oldPage = saved.page || 'income';

  /* A book saved before the Dashboard existed opens on it once, so the page
     is found rather than waited for. After that the app reopens wherever you
     left it, the way it always has. */
  const page = num(saved.version) >= 4
    ? (TAB_FOR[oldPage] ? 'expenses' : oldPage)
    : 'dashboard';

  return {
    version: 4,
    page,
    expenseTab: TAB_FOR[oldPage] || saved.expenseTab || 'homeOffice',
    activeYear: years[saved.activeYear] ? saved.activeYear : Object.keys(years)[0],
    years,
    entity: Object.assign({
      name: '', trading: '', ird: '', gstRegistered: false,
      address: '', bankName: '', accountName: '', accountNumber: '',
      terms: '', termsDays: '14', invoicePrefix: 'INV-', nextInvoiceNo: '1'
    }, saved.entity),
    invoices: Array.isArray(saved.invoices) ? saved.invoices : [],
    invoiceId: null,
    /* Bills span tax years the way invoices do — the year a bill lands in
       is decided by the payment, not by the bill. */
    bills: (Array.isArray(saved.bills) ? saved.bills : [])
      .map(b => (typeof normaliseBill === 'function' ? normaliseBill(b) : b)).filter(Boolean),
    billId: null,
    /* Receipts photographed before the payment they belong to exists.
       Not inside a year: a receipt taken on 31 March does not yet know
       which year its bank line will land in. See receipts.js. */
    loose: (Array.isArray(saved.loose) ? saved.loose : []).filter(l => l && l.file),
    rules: (Array.isArray(saved.rules) ? saved.rules : []).filter(r => r && String(r.match || '').trim()),
    importProfiles: saved.importProfiles && typeof saved.importProfiles === 'object' ? saved.importProfiles : {}
  };
}

function save() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* private mode */ }
  if (typeof syncSoon === 'function') syncSoon();
}

/* Everything on the four pages belongs to the open year. */
const yr = () => state.years[state.activeYear];

function nodeAt(path) {
  return path.split('.').reduce((o, k) => (o == null ? o : o[k]), yr());
}

function setPath(path, value) {
  const keys = path.split('.');
  let node = yr();
  for (let i = 0; i < keys.length - 1; i++) node = node[keys[i]];
  node[keys[keys.length - 1]] = value;
  save();
}

const txns = () => yr().transactions;

/* Money in is positive, money out negative — what the bank would show. */
const signed = t => (t.direction === 'in' ? 1 : -1) * amt(t.amount);

/* How much of a line you can actually claim. Most lines just take the usual
   share for their kind — the vehicle's business use, or all of a general
   expense. A line only carries its own figure when you have set one. */
const hasOwnClaim = t => t.claimPct != null && t.claimPct !== '';
const claimPctOf = t => hasOwnClaim(t)
  ? num(t.claimPct)
  : (t.kind === 'vehicle' ? num(yr().vehicle.businessUsePct) : 100);
const claimedFrom = t => amt(t.amount) * claimPctOf(t) / 100;

/* Rows of one kind, carrying their real position in the ledger so that
   editing a filtered view still writes back to the right transaction. */
const entriesOf = kind => txns().map((r, i) => ({ r, i })).filter(e => e.r.kind === kind);

/* Nothing is in your books until you accept it. An imported line waiting in
   the reconcile queue is not counted and is not drawn on its expense page —
   it lives in the queue until you say OK, and ↩ sends it back there. Lines
   you type in yourself start accepted, so they count the moment you add them. */
const acceptedOf = kind => entriesOf(kind).filter(e => e.r.reconciled);
const waitingOf = kind => entriesOf(kind).filter(e => !e.r.reconciled);
const totalOf = kind => sum(acceptedOf(kind).filter(e => e.r.include !== false).map(e => amt(e.r.amount)));

/* ------------------------------------------------------------------ *
 * Calculations
 * ------------------------------------------------------------------ */

function compute() {
  const s = yr();

  // --- Income page ---
  const incomeLines = acceptedOf('income').filter(e => e.r.include !== false);

  const sources = s.income.sources.map((r, i) => ({
    row: r, i, manual: amt(r.amount), matched: [], reconciled: 0, total: 0
  }));

  const unmatchedIncome = [];
  for (const e of incomeLines) {
    const hit = bestSourceFor(e.r.payee || e.r.description, s.income.sources);
    if (hit == null) unmatchedIncome.push(e); else sources[hit].matched.push(e);
  }
  for (const src of sources) {
    src.reconciled = sum(src.matched.map(e => amt(e.r.amount)));
    src.total = src.manual + src.reconciled;
  }

  const invoiced = typeof invoicedIncome === 'function' ? invoicedIncome() : 0;
  const manualIncome = sum(sources.map(src => src.manual));
  const bankedIncome = sum(incomeLines.map(e => amt(e.r.amount)));
  const unmatchedTotal = sum(unmatchedIncome.map(e => amt(e.r.amount)));
  const subtotalIncome = sum(sources.map(src => src.total));
  const incomeTotal = subtotalIncome + unmatchedTotal + invoiced;

  const other = s.income.other.map(r => {
    const amount = amt(r.amount);
    const auto = incomeTax(amount);                      // PAYE already deducted at NZ rates
    const paid = r.taxPaidAuto ? auto : amt(r.taxPaid);
    return { amount, auto, paid };
  });
  const otherTotal = sum(other.map(o => o.amount));
  const taxPaidTotal = sum(other.map(o => o.paid));

  // --- Home Office: (a x b) + (c x d) ---
  /* Each row is a bucket: what you typed, plus every bank line reconciled as
     Home Office under the same category. Rates paid four times a year come
     out as one line, the same way income sources collect their bank lines. */
  const hoRows = s.homeOffice.rows.map((r, i) => ({
    row: r, i, manual: amt(r.amount), matched: [], reconciled: 0, total: 0
  }));

  const unmatchedHo = [];
  for (const e of acceptedOf('homeOffice')) {
    if (e.r.include === false) continue;
    const cat = String(e.r.category || '').trim().toLowerCase();
    const hit = cat
      ? hoRows.findIndex(h => String(h.row.category || '').trim().toLowerCase() === cat)
      : -1;
    if (hit < 0) unmatchedHo.push(e); else hoRows[hit].matched.push(e);
  }
  for (const h of hoRows) {
    h.reconciled = sum(h.matched.map(e => claimedFrom(e.r)));
    h.total = h.manual + h.reconciled;
  }

  const unmatchedHoTotal = sum(unmatchedHo.map(e => claimedFrom(e.r)));
  const hoTotal = sum(hoRows.map(h => h.total)) + unmatchedHoTotal;
  const hoPerLine = hoRows.some(h => h.matched.some(e => hasOwnClaim(e.r))) ||
    unmatchedHo.some(e => hasOwnClaim(e.r));
  const area = num(s.homeOffice.businessArea);
  const floorArea = num(s.homeOffice.totalFloorArea);
  const sqmRate = num(s.homeOffice.sqmRate);
  const hoB = floorArea > 0 ? area / floorArea : 0;
  const hoClaim = (hoTotal * hoB) + (area * sqmRate);

  // --- Vehicle ---
  const vehRows = acceptedOf('vehicle').map(e => e.r).filter(r => r.include !== false);
  const vehTotal = sum(vehRows.map(r => amt(r.amount)));
  const vehPct = num(s.vehicle.businessUsePct) / 100;
  const vehTaxable = sum(vehRows.map(claimedFrom));     // same as Total × % until a line overrides
  const vehPerLine = vehRows.some(hasOwnClaim);
  const vehDep = num(s.vehicle.depreciation);
  const vehClaim = vehTaxable + (s.vehicle.includeDepreciation ? vehDep : 0);

  // --- General Expenses ---
  const oeRows = acceptedOf('other').map(e => e.r).filter(r => r.include !== false);
  const oeTotal = sum(oeRows.map(r => amt(r.amount)));
  const oeClaim = sum(oeRows.map(claimedFrom));
  const oePerLine = oeRows.some(hasOwnClaim);

  // --- Roll-up ---
  const expensesAuto = hoClaim + vehClaim + oeClaim;
  const expenses = expensesAuto;

  const gross = (incomeTotal - expenses) + otherTotal;
  const taxOnGross = incomeTax(gross);
  const tax = taxOnGross - taxPaidTotal;

  // --- Bank ---
  const b = s.bank;
  const inRange = t => (!b.openingDate || t.date >= b.openingDate) &&
                       (!b.closingDate || (t.date && t.date <= b.closingDate));
  /* Only lines that came off a statement belong in a bank balance. A cash
     purchase you typed in is a real expense but the bank never saw it. */
  const banked = txns().filter(t => t.source === 'import' && inRange(t));
  const movement = sum(banked.map(signed));
  const outsideBank = txns().filter(t => t.source !== 'import' && t.date && inRange(t)).length;
  const expected = num(b.opening) + movement;
  const difference = num(b.closing) - expected;
  const unreconciled = txns().filter(t => !t.reconciled).length;

  return {
    sources, incomeLines, unmatchedIncome, unmatchedTotal, subtotalIncome, invoiced,
    manualIncome, bankedIncome, incomeTotal, other, otherTotal, taxPaidTotal,
    hoTotal, hoB, hoClaim, area, floorArea, sqmRate,
    hoRows, unmatchedHo, unmatchedHoTotal, hoPerLine,
    vehTotal, vehPct, vehTaxable, vehDep, vehClaim, vehPerLine,
    oeTotal, oeClaim, oePerLine,
    expensesAuto, expenses,
    gross, taxOnGross, tax,
    effRate: gross > 0 ? taxOnGross / gross : 0,
    afterTax: gross - taxOnGross,
    movement, expected, difference, unreconciled, outsideBank
  };
}

/* ------------------------------------------------------------------ *
 * Grouping dated rows into months
 *
 * Rows keep their place in the array — only the order they are drawn in
 * changes — so a row's data-path stays valid while you are typing in it.
 * ------------------------------------------------------------------ */

function monthGroups(entries) {
  const sorted = entries.slice().sort((a, b) => {
    const da = a.r.date || '', db = b.r.date || '';
    if (!da && !db) return a.i - b.i;
    if (!da) return 1;                 // undated rows collect at the bottom
    if (!db) return -1;
    if (da !== db) return da < db ? -1 : 1;
    return a.i - b.i;
  });

  const groups = [];
  let current = null;
  for (const e of sorted) {
    const key = (e.r.date || '').slice(0, 7) || 'undated';
    if (!current || current.key !== key) { current = { key, items: [] }; groups.push(current); }
    current.items.push(e);
  }
  for (const g of groups) {
    g.label = g.key === 'undated' ? 'No date'
      : new Date(g.key + '-01T00:00:00').toLocaleDateString('en-NZ', { month: 'long', year: 'numeric' });
    g.subtotal = sum(g.items.filter(e => e.r.include !== false).map(e => amt(e.r.amount)));
  }
  return groups;
}

/* ------------------------------------------------------------------ *
 * Expense categories
 *
 * The usual ones for a NZ sole trader. Anything already typed into a row
 * is kept and offered alongside them, so nothing is lost and a category
 * you invent once is there for the next row.
 * ------------------------------------------------------------------ */

const CATEGORIES = {
  vehicle: [
    ['Running', ['Fuel', 'Petrol', 'Diesel', 'RUC', 'Parking', 'Tolls']],
    ['Ownership', ['REGO', 'Insurance', 'Lease or finance', 'Breakdown cover (AA)']],
    ['Repairs & upkeep', ['Repairs & maintenance', 'Servicing', 'WOF', 'Tyres', 'Car parts', 'Cleaning']]
  ],
  otherExpenses: [
    ['Office', ['Stationery & office supplies', 'Printing', 'Postage & courier', 'Office equipment']],
    ['Technology', ['Software & subscriptions', 'Phone', 'Internet', 'Computer equipment']],
    ['Professional', ['Accounting & bookkeeping', 'Legal fees', 'Consulting fees', 'Bank fees & interest',
      'Business insurance', 'ACC levies', 'Licences & permits']],
    ['Working', ['Tools & equipment', 'Protective clothing & uniforms', 'Training & courses',
      'Professional memberships', 'Advertising & marketing']],
    ['Travel', ['Travel & accommodation', 'Parking', 'Public transport', 'Entertainment (50% claimable)']],
    ['Other', ['Donations', 'Sundry']]
  ],
  /* A line reconciled as Home Office joins the row carrying the same
     category, so a year of rates arrives as one line rather than twelve. */
  homeOffice: [
    ['Premises', HO_CATEGORIES]
  ]
};

const standardCategories = kind => new Set(CATEGORIES[kind].reduce((a, g) => a.concat(g[1]), []));

/* Categories in use on this page that aren't in the standard lists. */
function customCategories(rows, kind) {
  const known = standardCategories(kind);
  return [...new Set(rows.map(r => r.category).filter(v => v && !known.has(v)))].sort();
}

function categorySelect(path, value, kind, custom, extraAttr) {
  let html = '<select class="cell select" data-path="' + path + '" data-category' + (extraAttr || '') + '>' +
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

  return html + '<option value="__custom">+ Add category…</option></select>';
}

function categoryCell(path, value, kind, custom) {
  return '<td>' + categorySelect(path, value, kind, custom) + '</td>';
}

/* ------------------------------------------------------------------ *
 * Reading a bank CSV
 * ------------------------------------------------------------------ */

function parseCSV(text) {
  const rows = [];
  let row = [], field = '', inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (ch !== '\r') field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }

  return rows.filter(r => r.some(c => String(c).trim() !== ''));
}

/* NZ banks write day first. 03/04/2026 is 3 April, never 4 March. */
function parseDate(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0');

  m = s.match(/^(\d{1,2})[\/\-. ](\d{1,2})[\/\-. ](\d{2,4})$/);
  if (m) {
    const year = m[3].length === 2 ? '20' + m[3] : m[3];
    return year + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
  }

  m = s.match(/^(\d{1,2})[\/\-. ]([A-Za-z]{3,})[\/\-. ](\d{2,4})$/);
  if (m) {
    const t = Date.parse(m[1] + ' ' + m[2] + ' ' + (m[3].length === 2 ? '20' + m[3] : m[3]));
    if (!isNaN(t)) {
      const d = new Date(t);
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }
  }
  return '';
}

/* Home Office periods used to be free text. Pull the two ends out of
   "20/11/24 - 31/03/25" so nothing has to be retyped. */
function splitDateRange(text) {
  const raw = String(text == null ? '' : text).trim();
  if (!raw) return { from: '', to: '', rest: '' };

  const parts = raw.split(/\s+[–—-]\s+/).filter(Boolean);
  if (parts.length >= 2) {
    const from = parseDate(parts[0]);
    const to = parseDate(parts[parts.length - 1]);
    if (from && to) return { from, to, rest: '' };
  }
  const only = parseDate(raw);
  if (only) return { from: only, to: '', rest: '' };
  return { from: '', to: '', rest: raw };     // kept so nothing is lost
}

function parseMoney(raw) {
  const s = String(raw || '').trim().replace(/[$,\s]/g, '');
  if (!s) return null;
  const negative = /^\(.*\)$/.test(s);          // (12.34) means -12.34
  const n = parseFloat(negative ? s.slice(1, -1) : s);
  if (!isFinite(n)) return null;
  return negative ? -n : n;
}

const HEADER_GUESS = {
  date: /^(date|transaction date|tran date|processed date|posted)/i,
  amount: /^(amount|value|transaction amount)$/i,
  debit: /^(debit|withdrawal|money out|paid out|dr)/i,
  credit: /^(credit|deposit|money in|paid in|cr)/i,
  payee: /^(payee|other party|particulars|details|name|merchant)/i,
  description: /^(description|memo|reference|narrative|code)/i
};

function guessMapping(headers) {
  const find = re => headers.findIndex(h => re.test(String(h).trim()));
  const map = {
    date: find(HEADER_GUESS.date),
    amount: find(HEADER_GUESS.amount),
    debit: find(HEADER_GUESS.debit),
    credit: find(HEADER_GUESS.credit),
    payee: find(HEADER_GUESS.payee),
    description: find(HEADER_GUESS.description)
  };
  if (map.description === map.payee) map.description = -1;
  return map;
}

const headerKey = headers => headers.map(h => String(h).trim().toLowerCase()).join('|');

const fingerprint = t =>
  [t.date, amt(t.amount).toFixed(2), t.direction, (t.payee + ' ' + t.description).trim().toLowerCase()].join('|');

/* Turn mapped CSV rows into transactions, without adding them yet. */
function draftTransactions(rows, map, hasHeader) {
  const body = hasHeader ? rows.slice(1) : rows;
  const out = [];

  for (const r of body) {
    const date = parseDate(map.date >= 0 ? r[map.date] : '');
    if (!date) continue;

    let value = null;
    if (map.amount >= 0) value = parseMoney(r[map.amount]);
    if (value == null && map.debit >= 0) {
      const d = parseMoney(r[map.debit]);
      if (d != null && d !== 0) value = -Math.abs(d);
    }
    if (value == null && map.credit >= 0) {
      const c = parseMoney(r[map.credit]);
      if (c != null && c !== 0) value = Math.abs(c);
    }
    if (value == null || value === 0) continue;

    const t = newTxn({
      date,
      payee: map.payee >= 0 ? String(r[map.payee] || '').trim() : '',
      description: map.description >= 0 ? String(r[map.description] || '').trim() : '',
      amount: Math.abs(value).toFixed(2),
      direction: value < 0 ? 'out' : 'in',
      reconciled: false,
      source: 'import'
    });
    t.fingerprint = fingerprint(t);
    out.push(t);
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Rules
 * ------------------------------------------------------------------ */

const ruleIsUsable = r => r && r.match && String(r.match).trim() && r.kind;

function matchRule(t) {
  const hay = ((t.payee || '') + ' ' + (t.description || '')).toLowerCase();
  if (!hay.trim()) return null;
  /* An unfinished rule is skipped rather than applied — otherwise it would
     clear a classification you had just made by hand. */
  return state.rules.find(r => ruleIsUsable(r) && hay.includes(String(r.match).toLowerCase())) || null;
}

function applyRule(t) {
  const rule = matchRule(t);
  if (!rule) return false;
  t.kind = rule.kind;
  t.category = rule.category || '';
  return true;
}

function ruleFor(match) {
  const want = String(match).trim().toLowerCase();
  return state.rules.find(r => String(r.match || '').trim().toLowerCase() === want) || null;
}

function applyRulesToUnreconciled() {
  let n = 0;
  for (const t of txns()) {
    if (t.reconciled) continue;
    if (applyRule(t)) n++;
  }
  save();
  return n;
}

/* ------------------------------------------------------------------ *
 * Small view helpers
 * ------------------------------------------------------------------ */

function textCell(path, value, placeholder, cls) {
  return '<td' + (cls ? ' class="' + cls + '"' : '') + '><input class="cell" type="text" data-path="' +
    path + '" value="' + esc(value) + '" placeholder="' + esc(placeholder || '') + '"></td>';
}

function dateCell(path, value) {
  return '<td class="col-date"><input class="cell" type="date" data-path="' + path +
    '" data-regroup value="' + esc(value || '') + '"></td>';
}

function amountCell(path, value, badge) {
  return '<td class="num"><div class="amount-cell">' +
    '<input class="cell amount" type="text" inputmode="decimal" data-amount data-path="' +
    path + '" value="' + esc(value) + '" placeholder="0.00">' +
    (badge || '') + '</div></td>';
}

function checkCell(path, checked) {
  return '<td class="mid"><input type="checkbox" data-path="' + path + '" data-rerender' +
    (checked !== false ? ' checked' : '') + ' title="Include in total"></td>';
}

function removeCell(listPath, index) {
  return '<td class="act"><button type="button" class="rm" data-remove="' + listPath +
    '" data-index="' + index + '" title="Delete row">×</button></td>';
}

function groupRow(label, subtotal, before, after) {
  return '<tr class="group"><td colspan="' + before + '" class="gl">' + esc(label) + '</td>' +
    '<td class="num gv">' + fmt(subtotal) + '</td>' +
    '<td colspan="' + after + '"></td></tr>';
}

/* ------------------------------------------------------------------ *
 * Pages
 * ------------------------------------------------------------------ */

const pages = {};

/* Rows that have been opened up to show what is inside them. */
const openRows = new Set();

const caret = (key, open) =>
  '<button type="button" class="caret' + (open ? ' open' : '') + '" data-expand="' + key +
  '" title="' + (open ? 'Hide the detail' : 'Show what makes this up') + '">' +
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" ' +
  'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></button>';

/* One bank line, shown underneath whatever it belongs to. */
/* Accepting a line used to be a one-way door. This is the way back: it
   returns to the queue still carrying its kind and category, so it only
   needs an OK to come home again. */
const sendBackBtn = i =>
  '<button type="button" class="rm back" data-unreconcile="' + i +
  '" title="Send this line back to the reconcile queue">↩</button>';

const bankSubRow = (e, cols, note) =>
  '<tr class="subrow"><td class="sub-detail" colspan="' + cols + '"><div class="sub-inner">' +
  '<span class="sub-date">' + niceDate(e.r.date) + '</span>' +
  '<span class="sub-payee">' + esc(e.r.payee || e.r.description || '—') + '</span>' +
  (note ? '<span class="sub-note">' + note + '</span>' : '') +
  '<span class="sub-amount">' + fmt(amt(e.r.amount)) + '</span>' +
  '<span class="sub-act">' + sendBackBtn(e.i) + '</span>' +
  '</div></td></tr>';

/* What to show beside a bank line folded into a Home Office row: the memo off
   the statement, and its own claimable share when it carries one. */
const hoNote = (r, lead) => [
  lead,
  r.payee && r.description !== r.payee ? r.description : '',
  hasOwnClaim(r) ? claimPctOf(r) + '% claimed' : ''
].filter(Boolean).map(esc).join(' · ');

pages.income = function (c) {
  const s = yr();

  const sourceRows = c.sources.map(src => {
    const i = src.i;
    const key = 'src:' + i;
    const open = openRows.has(key);
    const hasBank = src.matched.length > 0;

    const amountCellHtml = hasBank
      ? '<td class="num"><div class="folded">' + caret(key, open) +
        '<span class="folded-total" data-calc="src.' + i + '.total">—</span></div></td>'
      : amountCell('income.sources.' + i + '.amount', src.row.amount);

    const sourceCellHtml = hasBank
      ? '<td><div class="payee-cell">' +
        '<input class="cell" type="text" data-path="income.sources.' + i + '.source" value="' +
        esc(src.row.source) + '" placeholder="e.g. Work">' +
        '<span class="from-bank" title="Includes ' + src.matched.length + ' reconciled bank line' +
        (src.matched.length === 1 ? '' : 's') + ' — open the amount to see them">reconciled</span>' +
        '</div></td>'
      : textCell('income.sources.' + i + '.source', src.row.source, 'e.g. Work');

    let html = '<tr>' +
      sourceCellHtml +
      amountCellHtml +
      textCell('income.sources.' + i + '.notes', src.row.notes, '—') +
      '<td class="act"><button type="button" class="rm" data-remove="income.sources" data-index="' + i +
      '" title="Delete row">×</button></td></tr>';

    if (hasBank && open) {
      html += '<tr class="subrow"><td class="sub-detail" colspan="4"><div class="sub-inner">' +
        '<span class="sub-date">—</span>' +
        '<span class="sub-payee">Entered by hand</span>' +
        '<span class="sub-input"><input class="cell amount" type="text" inputmode="decimal" data-amount ' +
        'data-path="income.sources.' + i + '.amount" value="' + esc(src.row.amount) + '" placeholder="0.00"></span>' +
        '</div></td></tr>';
      html += src.matched.map(e => bankSubRow(e, 4, '')).join('');
    }
    return html;
  }).join('');

  const unmatchedOpen = openRows.has('unmatched');
  const unmatchedRows = c.unmatchedIncome.length
    ? '<tr class="foot-line"><td class="label">' +
      caret('unmatched', unmatchedOpen) + 'Unmatched reconciled income</td>' +
      '<td class="num" data-calc="income.unmatched">—</td><td colspan="2"></td></tr>' +
      (unmatchedOpen ? c.unmatchedIncome.map(e => bankSubRow(e, 4, 'no match')).join('') : '')
    : '';

  const other = s.income.other.map((r, i) =>
    '<tr>' +
    textCell('income.other.' + i + '.label', r.label, 'e.g. Teaching') +
    amountCell('income.other.' + i + '.amount', r.amount) +
    '<td class="num"><input class="cell amount" type="text" inputmode="decimal" data-amount data-tax-paid="' + i +
    '" data-path="income.other.' + i + '.taxPaid" placeholder="0.00"></td>' +
    '<td class="act">' + (r.taxPaidAuto
      ? '<span class="auto-badge" title="Calculated at NZ rates on the amount">auto</span>'
      : '<button type="button" class="rm" data-reauto="' + i + '" title="Recalculate at NZ rates">↻</button>') +
    '</td>' +
    '<td class="act"><button type="button" class="rm" data-remove="income.other" data-index="' + i +
    '" title="Delete row">×</button></td>' +
    '</tr>'
  ).join('');

  return '' +
    '<div class="page-head"><h1>Income</h1>' +
    '<p>Income you have invoiced or earned this tax year, plus any other income that has already been taxed at source. ' +
    'Bank lines you reconcile as Income are added to whichever source they match.</p></div>' +

    '<div class="card"><div class="card-head"><h2>Income</h2><div class="spacer"></div>' +
    '<span class="sub">Total <strong data-calc="income.total">—</strong></span></div>' +
    '<div class="card-body tight"><table>' +
    '<thead><tr><th style="width:42%">Source of Income</th><th class="num" style="width:170px">Amount</th>' +
    '<th>Notes</th><th></th></tr></thead>' +
    '<tbody>' + (sourceRows || '<tr><td colspan="4" class="empty">No income yet.</td></tr>') + '</tbody>' +
    '<tfoot>' +
    (c.invoiced
      ? '<tr class="foot-line"><td class="label">Paid invoices</td>' +
        '<td class="num" data-calc="income.invoiced">—</td><td colspan="2"></td></tr>'
      : '') +
    unmatchedRows +
    '<tr class="grand"><td class="label">Total</td><td class="num" data-calc="income.total">—</td>' +
    '<td colspan="2"></td></tr>' +
    '</tfoot></table></div>' +
    waitingNote(waitingOf('income').length) +
    '<button type="button" class="add" data-add="income.sources">+ Add income line</button></div>' +

    '<div class="card"><div class="card-head"><h2>Other Income</h2>' +
    '<span class="sub">Tax Paid is calculated at NZ rates on the amount — type over it to use the real figure</span></div>' +
    '<div class="card-body tight"><table>' +
    '<thead><tr><th>Description</th><th class="num" style="width:160px">Amount</th><th class="num" style="width:160px">Tax Paid</th><th></th><th></th></tr></thead>' +
    '<tbody>' + (other || '<tr><td colspan="5" class="empty">No other income.</td></tr>') + '</tbody>' +
    '<tfoot><tr><td class="label">Total</td>' +
    '<td class="num" data-calc="income.otherTotal">—</td>' +
    '<td class="num" data-calc="income.taxPaidTotal">—</td><td colspan="2"></td></tr></tfoot>' +
    '</table></div>' +
    '<button type="button" class="add" data-add="income.other">+ Add other income</button></div>' +

    '<div class="card"><div class="card-head"><h2>Total Income</h2>' +
    '<div class="spacer"></div><span class="sub">' + esc(yearSpan(state.activeYear)) + '</span></div>' +
    '<div class="lines">' +
    '<div class="line sub"><span class="lbl">Income</span><span class="fill"></span>' +
    '<span class="val" data-calc="income.total">—</span></div>' +
    '<div class="line sub"><span class="lbl">Other Income</span><span class="fill"></span>' +
    '<span class="val" data-calc="income.otherTotal">—</span></div>' +
    '<div class="line total"><span class="lbl">Total Income</span><span class="fill"></span>' +
    '<span class="val" data-calc="income.plusOther">—</span></div>' +
    '</div></div>';
};

pages.tax = function (c) {
  const activeBand = BRACKETS.findIndex(b => c.gross <= b.upTo);

  return '' +
    '<div class="page-head"><h1>Tax</h1>' +
    '<p>What you owe for ' + esc(state.activeYear) + ', worked out from your income and expenses.</p></div>' +

    '<div class="card"><div class="card-head"><h2>Tax Calculation</h2>' +
    '<div class="spacer"></div><span class="sub">' + esc(yearSpan(state.activeYear)) + '</span></div>' +
    '<div class="lines">' +

    '<div class="line"><span class="lbl">Income</span><span class="fill"></span>' +
    '<span class="val" data-calc="income.total">—</span></div>' +

    '<div class="line"><span class="lbl">Expenses</span>' +
    '<span class="meta">Home Office + Vehicle + General</span>' +
    '<span class="fill"></span>' +
    '<span class="val" data-calc="income.expenses">—</span></div>' +

    '<div class="line sub"><span class="lbl">Home Office</span><span class="fill"></span><span class="val" data-calc="ho.claim">—</span></div>' +
    '<div class="line sub"><span class="lbl">Vehicle</span><span class="fill"></span><span class="val" data-calc="veh.claim">—</span></div>' +
    '<div class="line sub"><span class="lbl">General Expenses</span><span class="fill"></span><span class="val" data-calc="oe.claim">—</span></div>' +

    '<div class="line sub"><span class="lbl">Other Income</span><span class="fill"></span><span class="val" data-calc="income.otherTotal">—</span></div>' +

    '<div class="line rule"><span class="lbl">Gross Income Total</span>' +
    '<span class="meta">(Income − Expenses) + Other Income</span><span class="fill"></span>' +
    '<span class="val" data-calc="income.gross">—</span></div>' +

    '<div class="line sub"><span class="lbl">Tax on gross income</span>' +
    '<span class="meta">effective rate <span data-calc="income.effRate">—</span></span><span class="fill"></span>' +
    '<span class="val" data-calc="income.taxOnGross">—</span></div>' +

    '<div class="line sub"><span class="lbl">Less tax already paid</span><span class="fill"></span>' +
    '<span class="val" data-calc="income.taxPaidNeg">—</span></div>' +

    '<div class="line total"><span class="lbl">Tax</span><span class="fill"></span>' +
    '<span class="val" data-calc="income.tax">—</span></div>' +

    '<div class="line sub"><span class="lbl">Income after tax</span><span class="fill"></span>' +
    '<span class="val" data-calc="income.afterTax">—</span></div>' +
    '</div></div>' +

    '<div class="card"><div class="card-head"><h2>NZ Income Tax Rates</h2>' +
    '<span class="sub">Applied to Gross Income Total</span></div>' +
    '<div class="card-body tight"><table class="brackets"><tbody>' +
    BRACKETS.map((b, i) => {
      const from = i === 0 ? 0 : BRACKETS[i - 1].upTo;
      const label = b.upTo === Infinity ? 'Over ' + fmt0(from) : fmt0(from) + ' – ' + fmt0(b.upTo);
      return '<tr' + (i === activeBand ? ' class="active"' : '') + '><td>' + label +
        '</td><td class="r">' + (b.rate * 100).toFixed(1) + '%</td></tr>';
    }).join('') +
    '</tbody></table></div></div>';
};

function homeOfficeTab(c) {
  const s = yr();

  const grip = '<td class="grip-cell"><span class="grip" data-grip title="Drag to reorder">' +
    '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">' +
    '<circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/>' +
    '<circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/>' +
    '<circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg></span></td>';

  /* Categories you have invented yourself, from either side of the join. */
  const hoCustom = customCategories(
    s.homeOffice.rows.concat(entriesOf('homeOffice').map(e => e.r)), 'homeOffice');

  const rows = c.hoRows.map(h => {
    const r = h.row, i = h.i;
    const key = 'ho:' + i;
    const open = openRows.has(key);
    const hasBank = h.matched.length > 0;

    /* A row fed by the bank folds up: one total, with the lines behind it. */
    const amountHtml = hasBank
      ? '<td class="num"><div class="folded">' + caret(key, open) +
        '<span class="folded-total" data-calc="hoRow.' + i + '.total">—</span></div></td>'
      : amountCell('homeOffice.rows.' + i + '.amount', r.amount);

    const catHtml = hasBank
      ? '<td><div class="payee-cell">' +
        categorySelect('homeOffice.rows.' + i + '.category', r.category, 'homeOffice', hoCustom) +
        '<span class="from-bank" title="Includes ' + h.matched.length + ' reconciled bank line' +
        (h.matched.length === 1 ? '' : 's') + ' — open the amount to see them">reconciled</span>' +
        '</div></td>'
      : categoryCell('homeOffice.rows.' + i + '.category', r.category, 'homeOffice', hoCustom);

    let html = '<tr data-drag-row="' + i + '">' + grip +
      catHtml +
      textCell('homeOffice.rows.' + i + '.location', r.location, 'e.g. Nelson St') +
      '<td><input class="cell" type="date" data-path="homeOffice.rows.' + i + '.from" value="' +
      esc(r.from || '') + '"></td>' +
      '<td><input class="cell" type="date" data-path="homeOffice.rows.' + i + '.to" value="' +
      esc(r.to || '') + '"></td>' +
      amountHtml +
      textCell('homeOffice.rows.' + i + '.notes', r.notes, '—') +
      removeCell('homeOffice.rows', i) +
      '</tr>';

    if (hasBank && open) {
      html += '<tr class="subrow"><td class="sub-detail" colspan="8"><div class="sub-inner">' +
        '<span class="sub-date">—</span>' +
        '<span class="sub-payee">Entered by hand</span>' +
        '<span class="sub-input"><input class="cell amount" type="text" inputmode="decimal" data-amount ' +
        'data-path="homeOffice.rows.' + i + '.amount" value="' + esc(r.amount) + '" placeholder="0.00"></span>' +
        '</div></td></tr>';
      html += h.matched.map(e => bankSubRow(e, 8, hoNote(e.r))).join('');
    }
    return html;
  }).join('');

  /* Reconciled as Home Office, but no row wears that category yet. */
  const strayOpen = openRows.has('hoStray');
  const strayRows = c.unmatchedHo.length
    ? '<tr class="foot-line"><td></td><td class="label" colspan="4">' +
      caret('hoStray', strayOpen) + 'Reconciled, not yet in a line above</td>' +
      '<td class="num" data-calc="ho.unmatched">—</td><td colspan="2"></td></tr>' +
      (strayOpen ? c.unmatchedHo.map(e =>
        bankSubRow(e, 8, hoNote(e.r, e.r.category || 'no category'))).join('') : '')
    : '';

  return '' +
    '<p class="tab-blurb">Square metre rate option.</p>' +

    '<div class="card"><div class="card-head"><h2>How It Works</h2></div><div class="card-body prose">' +
    '<p>The equation for the square metre rate option is <span class="eq">(a × b) + (c × d)</span></p>' +
    '<dl>' +
    '<dt>a</dt><dd>is the total amount of mortgage interest, rates and rent you have paid during the year</dd>' +
    '<dt>b</dt><dd>is the area calculated by c divided by the total floor area of your home</dd>' +
    '<dt>c</dt><dd>is the total area (in square metres) of your home that is separately identifiable and used primarily for the business</dd>' +
    '<dt>d</dt><dd>is the square metre rate that is published by Inland Revenue</dd>' +
    '</dl></div></div>' +

    '<div class="card"><div class="card-head"><h2>Your Premises</h2></div><div class="card-body">' +
    '<div class="fields">' +
    '<div class="field"><label>Business area (c)</label><div class="box">' +
    '<input type="text" inputmode="decimal" data-path="homeOffice.businessArea" value="' + esc(s.homeOffice.businessArea) + '">' +
    '<span class="post">m²</span></div><span class="note">Used primarily for the business</span></div>' +

    '<div class="field"><label>Total floor area</label><div class="box">' +
    '<input type="text" inputmode="decimal" data-path="homeOffice.totalFloorArea" value="' + esc(s.homeOffice.totalFloorArea) + '">' +
    '<span class="post">m²</span></div><span class="note">Business proportion (b) = <b data-calc="ho.b">—</b></span></div>' +

    '<div class="field"><label>IRD square metre rate (d)</label><div class="box"><span class="pre">$</span>' +
    '<input type="text" inputmode="decimal" data-path="homeOffice.sqmRate" value="' + esc(s.homeOffice.sqmRate) + '">' +
    '<span class="post">per m²</span></div><span class="note">Published annually by Inland Revenue</span></div>' +
    '</div></div></div>' +

    '<div class="card"><div class="card-head"><h2>Rent, Rates &amp; Mortgage Interest (a)</h2><div class="spacer"></div>' +
    '<span class="sub">Total <strong data-calc="ho.total">—</strong></span></div>' +
    '<div class="card-body prose"><p>Give a line a category, and every bank line you reconcile as ' +
    '<b>Home Office</b> under that category is added to it — so a year of rates arrives as one line. ' +
    'Type an amount as well for anything the bank never saw.</p></div>' +
    '<div class="card-body tight"><div class="table-scroll"><table>' +
    '<thead><tr><th class="grip-cell"></th><th style="width:170px">Category</th>' +
    '<th style="width:18%">Location</th>' +
    '<th style="width:140px">From</th><th style="width:140px">To</th>' +
    '<th class="num" style="width:150px">Amount</th><th>Notes</th><th></th></tr></thead>' +
    '<tbody data-drag-list="homeOffice.rows">' +
    (rows || '<tr><td colspan="8" class="empty">Nothing recorded yet.</td></tr>') + '</tbody>' +
    '<tfoot>' + strayRows +
    '<tr><td class="label" colspan="5">Total</td><td class="num" data-calc="ho.total">—</td>' +
    '<td colspan="2"></td></tr></tfoot>' +
    '</table></div></div>' +
    waitingNote(waitingOf('homeOffice').length) +
    '<button type="button" class="add" data-add="homeOffice.rows">+ Add line</button></div>' +

    '<div class="card"><div class="card-head"><h2>Calculations</h2></div><div class="lines">' +
    '<div class="line sub"><span class="lbl">a × b</span><span class="meta" data-calc="ho.ab.meta">—</span>' +
    '<span class="fill"></span><span class="val" data-calc="ho.ab">—</span></div>' +
    '<div class="line sub"><span class="lbl">c × d</span><span class="meta" data-calc="ho.cd.meta">—</span>' +
    '<span class="fill"></span><span class="val" data-calc="ho.cd">—</span></div>' +
    '<div class="line total"><span class="lbl">Total</span><span class="fill"></span>' +
    '<span class="val" data-calc="ho.claim">—</span></div>' +
    '</div></div>';
}

/* Imported lines you have not accepted yet are not drawn above, so say so
   rather than letting a fresh import look like it went nowhere. */
const waitingNote = n => n
  ? '<p class="waiting-note">' + n + ' imported line' + (n === 1 ? '' : 's') +
    ' still waiting in the queue — ' + (n === 1 ? 'it' : 'they') + ' will count once accepted. ' +
    '<button type="button" class="linkish" data-page="reconcile">Go to Reconcile</button></p>'
  : '';

/* Vehicle and Other Expenses are the same table over different slices of
   the ledger, so they share one builder. */
function expensePage(kind, opts) {
  const entries = acceptedOf(kind);
  const waiting = waitingOf(kind);
  const custom = customCategories(entries.map(e => e.r), CATEGORY_KIND[kind]);

  /* A cell per column rather than a trailing colspan: a phone drops the
     notes column, and a colspan that counted it would drag the figures
     out of line with the rows beneath. */
  const ledgerGroupRow = (label, subtotal) =>
    '<tr class="group"><td colspan="3" class="gl">' + esc(label) + '</td>' +
    '<td class="num gv">' + fmt(subtotal) + '</td>' +
    '<td></td><td class="col-notes"></td><td></td></tr>';

  const body = monthGroups(entries).map(g =>
    ledgerGroupRow(g.label, g.subtotal) +
    g.items.map(({ r, i }) =>
      '<tr' + (r.include === false ? ' class="off"' : '') + '>' +
      checkCell('transactions.' + i + '.include', r.include) +
      dateCell('transactions.' + i + '.date', r.date) +
      '<td><div class="payee-cell">' +
      '<input class="cell" type="text" data-path="transactions.' + i + '.payee" value="' + esc(r.payee) +
      '" placeholder="—">' +
      (r.source === 'import'
        ? '<span class="from-bank" title="Imported from your bank statement">' +
          '<span class="tag-long">bank</span><span class="tag-short">B</span></span>'
        : '') +
      '</div></td>' +
      /* No badge beside the figure: the amount column is for the amount.
         A line with a share of its own says so on its own % button. */
      amountCell('transactions.' + i + '.amount', r.amount, '') +
      categoryCell('transactions.' + i + '.category', r.category, CATEGORY_KIND[kind], custom) +
      textCell('transactions.' + i + '.description', r.description, '—', 'col-notes') +
      '<td class="act nowrap">' +
      (r.source === 'import' ? sendBackBtn(i) : '') +
      '<button type="button" class="rm pct' + (hasOwnClaim(r) ? ' set' : '') +
      '" data-claim="' + i + '" title="' +
      (hasOwnClaim(r) ? claimPctOf(r) + '% of this is claimable — ' + esc(fmt(claimedFrom(r)))
        : 'Set how much of this you can claim') +
      '">' + (hasOwnClaim(r) ? claimPctOf(r) + '%' : '%') + '</button>' +
      /* The clips sit hard against the delete button. The receipt one goes
         last of the two because it is on every row: a bill arriving beside
         it then pushes nothing, and the two controls you reach for most
         stay where your eye left them. */
      (typeof billForTxn === 'function' && billForTxn(r)
        ? '<button type="button" class="rm clip on" data-bill-file="' + billForTxn(r).id +
          '" title="Open the invoice behind this line">' + ICON_CLIP + '</button>'
        : '') +
      (typeof receiptClip === 'function' ? receiptClip(r) : '') +
      '<button type="button" class="rm" data-remove-txn="' + i + '" title="Delete row">×</button></td>' +
      '</tr>'
    ).join('')
  ).join('');

  return '' +
    '<p class="tab-blurb">' + opts.blurb + '</p>' +

    '<div class="card add-top"><div class="card-head"><h2>' + opts.tableTitle + '</h2><div class="spacer"></div>' +
    '<span class="sub">Total <strong data-calc="' + opts.totalCalc + '">—</strong></span></div>' +
    '<div class="card-body tight"><div class="table-scroll"><table class="ledger">' +
    '<thead><tr><th class="mid" title="Include in total">✓</th>' +
    '<th class="col-date">Date</th><th>Supplier</th>' +
    '<th class="num col-amount">Amount</th>' +
    '<th>Category</th><th class="col-notes">Notes</th>' +
    '<th></th></tr></thead>' +
    '<tbody>' + (body || '<tr><td colspan="7" class="empty">Nothing here yet.</td></tr>') + '</tbody>' +
    '<tfoot><tr><td colspan="3" class="label">Total</td><td class="num" data-calc="' + opts.totalCalc +
    '">—</td><td></td><td class="col-notes"></td><td></td></tr></tfoot>' +
    '</table></div></div>' +
    waitingNote(waiting.length) +
    '<button type="button" class="add" data-add-txn="' + kind + '">+ Add expense</button></div>' +
    (opts.after || '');
}

const EXPENSE_TABS = [
  ['homeOffice', 'Home Office', 'ho.claim'],
  ['vehicle', 'Vehicle', 'veh.claim'],
  ['general', 'General Expenses', 'oe.claim']
];

pages.expenses = function (c) {
  const active = EXPENSE_TABS.some(t => t[0] === state.expenseTab) ? state.expenseTab : 'homeOffice';

  const tabs = '<div class="tabs" role="tablist">' + EXPENSE_TABS.map(([key, label, calc]) =>
    '<button type="button" class="tab" role="tab" data-tab="' + key + '"' +
    (key === active ? ' aria-selected="true"' : '') + '>' +
    '<span class="tab-label">' + label + '</span>' +
    '<span class="tab-figure" data-calc="' + calc + '">—</span></button>').join('') + '</div>';

  const body = active === 'vehicle' ? vehicleTab(c)
    : active === 'general' ? generalTab(c)
    : homeOfficeTab(c);

  return '<div class="page-head"><h1>Expenses</h1>' +
    '<p>Everything you can claim against your income this year, in three groups.</p></div>' +
    tabs + body;
};

function vehicleTab(c) {
  const s = yr();
  return expensePage('vehicle', {
    title: 'Vehicle',
    blurb: 'Running costs for the year, grouped by month as you date them. Only the business-use share is deductible — untick a row to leave it out.',
    tableTitle: 'Vehicle Expenses',
    totalCalc: 'veh.total',
    after:
      '<div class="card"><div class="card-head"><h2>Business Use</h2></div><div class="card-body">' +
      '<div class="fields">' +
      '<div class="field"><label>Business use</label><div class="box">' +
      '<input type="text" inputmode="decimal" data-path="vehicle.businessUsePct" value="' + esc(s.vehicle.businessUsePct) + '">' +
      '<span class="post">%</span></div>' +
      '<span class="note">Taxable Expense = Total × <b data-calc="veh.pct">—</b></span></div>' +

      '<div class="field"><label>Car depreciation</label><div class="box"><span class="pre">$</span>' +
      '<input type="text" inputmode="decimal" data-path="vehicle.depreciation" value="' + esc(s.vehicle.depreciation) + '">' +
      '</div><label class="toggle"><input type="checkbox" data-path="vehicle.includeDepreciation" data-rerender' +
      (s.vehicle.includeDepreciation ? ' checked' : '') + '> Include in deductible total</label></div>' +
      '</div></div></div>' +

      '<div class="card"><div class="card-head"><h2>Deductible</h2></div><div class="lines">' +
      '<div class="line sub"><span class="lbl">Total</span><span class="fill"></span><span class="val" data-calc="veh.total">—</span></div>' +
      '<div class="line sub"><span class="lbl">Taxable Expense</span><span class="meta" data-calc="veh.taxable.meta">—</span>' +
      '<span class="fill"></span><span class="val" data-calc="veh.taxable">—</span></div>' +
      (s.vehicle.includeDepreciation
        ? '<div class="line sub"><span class="lbl">Car depreciation</span><span class="fill"></span><span class="val" data-calc="veh.dep">—</span></div>'
        : '') +
      '<div class="line total"><span class="lbl">Claimed</span><span class="fill"></span><span class="val" data-calc="veh.claim">—</span></div>' +
      '</div></div>'
  });
}

function generalTab(c) {
  return expensePage('other', {
    title: 'General Expenses',
    blurb: 'Everything else you have spent on the business this year, grouped by month as you date them. These are claimed in full.',
    tableTitle: 'General Expenses',
    totalCalc: 'oe.total',
    after: c.oePerLine
      ? '<div class="card"><div class="card-head"><h2>Deductible</h2></div><div class="lines">' +
        '<div class="line sub"><span class="lbl">Total</span><span class="fill"></span>' +
        '<span class="val" data-calc="oe.total">—</span></div>' +
        '<div class="line sub"><span class="lbl">Less the part you cannot claim</span>' +
        '<span class="meta">lines with their own share</span><span class="fill"></span>' +
        '<span class="val" data-calc="oe.unclaimed">—</span></div>' +
        '<div class="line total"><span class="lbl">Claimed</span><span class="fill"></span>' +
        '<span class="val" data-calc="oe.claim">—</span></div></div></div>'
      : ''
  });
}

const BLANK_ROW = {
  'income.sources': () => ({ source: '', amount: '', notes: '' }),
  'income.other': () => ({ label: '', amount: '', taxPaid: '', taxPaidAuto: true }),
  'homeOffice.rows': () => ({ category: '', location: '', from: '', to: '', amount: '', notes: '' })
};

/* ------------------------------------------------------------------ *
 * Page: Reconcile — import, the queue, and the balance check
 * ------------------------------------------------------------------ */

let importDraft = null;      // deliberately not saved: a draft dies with the tab
let queueLimit = 25;

/* Reconcile does two jobs — the bank's side and the paper's side — and
   they are rarely done in the same sitting. A tab each, held for the
   session only: which one you were on is not worth saving. */
let reconcileTab = 'queue';

function kindSelect(path, value) {
  return '<select class="cell select" data-path="' + path + '" data-rerender>' +
    '<option value=""' + (value ? '' : ' selected') + '>— choose —</option>' +
    KINDS.map(([k, label]) => '<option value="' + k + '"' + (k === value ? ' selected' : '') + '>' +
      esc(label) + '</option>').join('') +
    '</select>';
}

function billHint(r, i) {
  if (typeof bestBillFor !== 'function') return '';
  const m = bestBillFor(r);
  if (!m || dismissedMatches.has(r.id)) return '';
  const b = m.bill;
  return '<tr class="bill-hint"><td colspan="6"><div class="bill-hint-in">' +
    '<span class="bill-hint-lead">Looks like a bill you already have</span>' +
    '<span class="bill-hint-what">' + esc(b.supplier || '(no supplier)') + ' · ' + fmt(amt(b.amount)) +
    (b.due ? ' · due ' + niceDate(b.due) : '') + '</span>' +
    (b.file ? '<span class="bill-hint-clip" title="' + esc(b.file.name) + '">' + ICON_CLIP + '</span>' : '') +
    '<span class="spacer"></span>' +
    '<button type="button" class="mini primary" data-bill-link="' + b.id + '|' + i + '">Link &amp; accept</button>' +
    '<button type="button" class="mini" data-bill-dismiss="' + esc(r.id) + '">Not this one</button>' +
    '</div></td></tr>';
}

pages.reconcile = function (c) {
  const s = yr();
  const pending = txns().map((r, i) => ({ r, i })).filter(e => !e.r.reconciled)
    .sort((a, b) => (a.r.date < b.r.date ? -1 : a.r.date > b.r.date ? 1 : a.i - b.i));
  const shown = pending.slice(0, queueLimit);

  const queueRows = shown.map(({ r, i }) => {
    const custom = CATEGORY_KIND[r.kind]
      ? customCategories(entriesOf(r.kind).map(e => e.r), CATEGORY_KIND[r.kind]) : [];
    return billHint(r, i) + '<tr>' +
      '<td class="muted nowrap mid">' + niceDate(r.date) + '</td>' +
      '<td><div class="payee">' + esc(r.payee || '—') + '</div>' +
      (r.description ? '<div class="memo">' + esc(r.description) + '</div>' : '') + '</td>' +
      '<td class="num' + (r.direction === 'in' ? ' in' : '') + '">' +
      (r.direction === 'in' ? '+' : '−') + fmt(amt(r.amount)) + '</td>' +
      '<td>' + kindSelect('transactions.' + i + '.kind', r.kind) + '</td>' +
      '<td>' + (CATEGORY_KIND[r.kind]
        ? categorySelect('transactions.' + i + '.category', r.category, CATEGORY_KIND[r.kind], custom)
        : '<span class="muted">—</span>') + '</td>' +
      /* The % is always in the cell, greyed out until the line is
         classified, rather than appearing at that moment. Appearing, it
         widened the column and shifted every column left of it as you
         worked down the queue — the table rewriting itself under you. */
      '<td class="act nowrap">' +
      '<button type="button" class="rm pct' + (hasOwnClaim(r) ? ' set' : '') +
      '" data-claim="' + i + '"' + (CATEGORY_KIND[r.kind] ? '' : ' disabled') + ' title="' +
      (!CATEGORY_KIND[r.kind] ? 'Say what this is first'
        : hasOwnClaim(r) ? claimPctOf(r) + '% of this is claimable'
          : 'Set how much of this you can claim') +
      '">' + (hasOwnClaim(r) ? claimPctOf(r) + '%' : '%') + '</button>' +
      '<button type="button" class="ok" data-accept="' + i + '"' + (r.kind ? '' : ' disabled') +
      ' title="Mark reconciled">OK</button>' +
      '<button type="button" class="rm bolt" data-make-rule="' + i + '"' + (r.kind ? '' : ' disabled') +
      ' title="' + (r.kind
        ? 'Always treat ' + esc(r.payee || 'this payee') + ' as ' + esc(KIND_LABEL[r.kind])
        : 'Choose what this is first, then press this to remember it') + '">⚡</button>' +
      '<button type="button" class="rm" data-remove-txn="' + i + '" title="Delete">×</button>' +
      '</td></tr>';
  }).join('');

  const agreed = Math.abs(c.difference) < 0.005;

  const waitingReceipts = typeof loose === 'function' ? loose().length : 0;
  const tabs = '<div class="tabs" role="tablist">' +
    '<button type="button" class="tab" role="tab" data-recon-tab="queue"' +
    (reconcileTab === 'queue' ? ' aria-selected="true"' : '') + '>' +
    '<span class="tab-label">Reconciliation</span>' +
    '<span class="tab-figure"><strong data-calc="bank.unreconciled">—</strong> waiting</span></button>' +
    '<button type="button" class="tab" role="tab" data-recon-tab="receipts"' +
    (reconcileTab === 'receipts' ? ' aria-selected="true"' : '') + '>' +
    '<span class="tab-label">Receipts</span>' +
    '<span class="tab-figure">' + waitingReceipts + ' waiting</span></button></div>';

  const head = '<div class="page-head"><h1>Reconcile</h1>' +
    '<p>Bring in your bank statement, say what each line was, and check the totals agree with the bank.</p></div>' +
    tabs;

  /* The paper's side of the same job: a receipt with no line is unfinished
     business you can act on without waiting for the bank. */
  if (reconcileTab === 'receipts') {
    return head + (typeof looseTray === 'function' ? looseTray() : '');
  }

  return '' + head +

    (importDraft ? importStep2() : importStep1()) +

    '<div class="card"><div class="card-head"><h2>To Reconcile</h2>' +
    '<span class="sub"><strong data-calc="bank.unreconciled">—</strong> waiting</span>' +
    '<div class="spacer"></div>' +
    (pending.length
      ? '<button type="button" class="mini" data-apply-rules>Apply rules</button>' +
        '<button type="button" class="mini primary" data-accept-all>Accept all classified</button>'
      : '') +
    '</div>' +
    (pending.length
      ? '<div class="card-body tight"><div class="table-scroll"><table class="queue">' +
        '<thead><tr><th class="mid" style="width:130px">Date</th><th>Payee</th>' +
        '<th class="num" style="width:110px">Amount</th>' +
        '<th style="width:170px">What is it?</th><th style="width:190px">Category</th><th style="width:120px"></th></tr></thead>' +
        '<tbody>' + queueRows + '</tbody></table></div></div>' +
        (pending.length > shown.length
          ? '<button type="button" class="add" data-show-more>Show more — ' +
            (pending.length - shown.length) + ' still hidden</button>'
          : '')
      : '<div class="card-body"><p class="done">Nothing waiting. Every transaction has been dealt with.</p></div>') +
    '</div>' +

    '<div class="card"><div class="card-head"><h2>Balance Check</h2>' +
    '<span class="sub">Proves nothing is missing from your books</span></div>' +
    '<div class="card-body">' +
    '<div class="fields">' +
    '<div class="field"><label>Opening balance</label><div class="box"><span class="pre">$</span>' +
    '<input type="text" inputmode="decimal" data-path="bank.opening" value="' + esc(s.bank.opening) + '"></div>' +
    '<span class="note">on <input class="inline-date" type="date" data-path="bank.openingDate" data-regroup value="' +
    esc(s.bank.openingDate) + '"></span></div>' +

    '<div class="field"><label>Closing balance</label><div class="box"><span class="pre">$</span>' +
    '<input type="text" inputmode="decimal" data-path="bank.closing" value="' + esc(s.bank.closing) + '"></div>' +
    '<span class="note">on <input class="inline-date" type="date" data-path="bank.closingDate" data-regroup value="' +
    esc(s.bank.closingDate) + '"></span></div>' +
    '</div></div>' +

    '<div class="lines">' +
    '<div class="line sub"><span class="lbl">Opening balance</span><span class="fill"></span>' +
    '<span class="val" data-calc="bank.opening">—</span></div>' +
    '<div class="line sub"><span class="lbl">Movement on imported lines</span>' +
    '<span class="meta">bank lines dated between the two above</span><span class="fill"></span>' +
    '<span class="val" data-calc="bank.movement">—</span></div>' +
    '<div class="line rule"><span class="lbl">Your books say you should have</span><span class="fill"></span>' +
    '<span class="val" data-calc="bank.expected">—</span></div>' +
    '<div class="line sub"><span class="lbl">The bank says</span><span class="fill"></span>' +
    '<span class="val" data-calc="bank.closingVal">—</span></div>' +
    '<div class="line total ' + (agreed ? 'agreed' : 'adrift') + '">' +
    '<span class="lbl">' + (agreed ? 'Agreed' : 'Out by') + '</span>' +
    '<span class="meta">' + (agreed ? 'your books match the bank'
      : 'something is missing, duplicated, or mistyped') + '</span>' +
    '<span class="fill"></span><span class="val" data-calc="bank.difference">—</span></div>' +
    '</div>' +
    (c.outsideBank
      ? '<div class="card-body"><p class="warn-line" style="margin:0">' + c.outsideBank +
        ' transaction' + (c.outsideBank === 1 ? '' : 's') + ' in this period ' +
        (c.outsideBank === 1 ? 'was' : 'were') + ' typed in rather than imported, so ' +
        (c.outsideBank === 1 ? 'it is' : 'they are') + ' not counted above. ' +
        'That is right for cash, but if any of them also came off your statement you have a duplicate.</p></div>'
      : '') +
    '</div>';
};

function importStep1() {
  return '<div class="card"><div class="card-head"><h2>Import a Bank Statement</h2>' +
    '<span class="sub">CSV from any NZ bank</span></div>' +
    '<div class="card-body">' +
    '<p class="prose">Download a CSV of your bank statement here.</p>' +
    '<div class="dropzone"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5"/><path d="M12 15V3"/></svg>' +
    '<strong>Drag a CSV here</strong>' +
    '<button type="button" class="mini primary" data-choose-csv>or choose a file</button></div>' +
    '<input type="file" id="csvFile" accept=".csv,text/csv,text/plain" hidden>' +
    '</div></div>';
}

function importStep2() {
  const d = importDraft;
  const headers = d.hasHeader ? d.rows[0] : d.rows[0].map((_, i) => 'Column ' + (i + 1));

  const colSelect = (field, label, hint) =>
    '<div class="field"><label>' + label + '</label>' +
    '<select class="cell select bordered" data-map="' + field + '">' +
    '<option value="-1">— none —</option>' +
    headers.map((h, i) => '<option value="' + i + '"' + (d.map[field] === i ? ' selected' : '') + '>' +
      esc(String(h).trim() || 'Column ' + (i + 1)) + '</option>').join('') +
    '</select>' + (hint ? '<span class="note">' + hint + '</span>' : '') + '</div>';

  const preview = draftTransactions(d.rows, d.map, d.hasHeader);
  const have = new Set(txns().map(t => t.fingerprint).filter(Boolean));
  const fresh = preview.filter(t => !have.has(t.fingerprint));
  const dupes = preview.length - fresh.length;

  const sample = fresh.slice(0, 5).map(t =>
    '<tr><td class="muted nowrap">' + niceDate(t.date) + '</td>' +
    '<td>' + esc(t.payee || t.description || '—') + '</td>' +
    '<td class="num' + (t.direction === 'in' ? ' in' : '') + '">' +
    (t.direction === 'in' ? '+' : '−') + fmt(amt(t.amount)) + '</td></tr>').join('');

  return '<div class="card"><div class="card-head"><h2>Import — ' + esc(d.filename) + '</h2>' +
    '<div class="spacer"></div><button type="button" class="mini" data-cancel-import>Cancel</button></div>' +
    '<div class="card-body">' +
    '<label class="toggle"><input type="checkbox" data-has-header' + (d.hasHeader ? ' checked' : '') +
    '> First row is column headings</label>' +
    '<div class="fields" style="margin-top:14px">' +
    colSelect('date', 'Date', 'Day first') +
    colSelect('amount', 'Amount', 'One signed column') +
    colSelect('debit', 'Money out', 'If split in two') +
    colSelect('credit', 'Money in', 'If split in two') +
    colSelect('payee', 'Payee') +
    colSelect('description', 'Description') +
    '</div>' +

    (fresh.length
      ? '<div class="preview"><table><thead><tr><th>Date</th><th>Payee</th><th class="num">Amount</th></tr></thead>' +
        '<tbody>' + sample + '</tbody></table></div>'
      : '<p class="warn-line">No transactions could be read with these columns. ' +
        'Check the Date and Amount settings above.</p>') +

    '<div class="import-foot">' +
    '<span class="note">' + fresh.length + ' to import' +
    (dupes ? ' · ' + dupes + ' already in your books' : '') + '</span>' +
    '<button type="button" class="mini primary" data-do-import' + (fresh.length ? '' : ' disabled') + '>' +
    'Import ' + fresh.length + ' transaction' + (fresh.length === 1 ? '' : 's') + '</button>' +
    '</div></div></div>';
}

/* ------------------------------------------------------------------ *
 * Page: Rules
 * ------------------------------------------------------------------ */

pages.rules = function () {
  const e = state.entity || {};

  const details =
    '<div class="card"><div class="card-head"><h2>Your Details</h2>' +
    '<span class="sub">Printed at the top of the income statement</span></div>' +
    '<div class="card-body"><div class="fields">' +
    '<div class="field"><label>Your name</label><div class="box">' +
    '<input type="text" data-entity="name" value="' + esc(e.name) + '" placeholder="A. Taxpayer">' +
    '</div><span class="note">The person or entity the return is for</span></div>' +

    '<div class="field"><label>Company name</label><div class="box">' +
    '<input type="text" data-entity="trading" value="' + esc(e.trading) + '" placeholder="Optional">' +
    '</div><span class="note">Heads your invoices; your own name is used if blank</span></div>' +

    '<div class="field"><label>IRD / GST number</label><div class="box">' +
    '<input type="text" data-entity="ird" value="' + esc(e.ird) + '" placeholder="123-456-789">' +
    '</div><span class="note">Shown on tax invoices and the income statement</span></div>' +
    '</div>' +
    '<div class="field" style="margin-top:14px"><label>Address</label>' +
    '<textarea class="cell inv-area" rows="3" data-entity="address" ' +
    'placeholder="24 Nelson Street&#10;Whangārei 0110">' + esc(e.address || '') + '</textarea>' +
    '<span class="note">Printed at the head of your invoices</span></div>' +

    '<div class="field" style="margin-top:14px"><label>Logo</label>' +
    (e.logo
      ? '<div class="logo-set"><img src="' + e.logo + '" alt="Your logo">' +
        '<div class="logo-set-actions">' +
        '<button type="button" class="mini" data-logo-choose>Replace…</button>' +
        '<button type="button" class="mini ghost-danger" data-logo-clear>Remove</button>' +
        '</div></div>'
      : '<div class="logo-drop" data-logo-zone>' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" ' +
        'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<rect x="3" y="3" width="18" height="18" rx="2"/>' +
        '<circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>' +
        '<strong>Drag an image here</strong>' +
        '<button type="button" class="mini" data-logo-choose>or choose a file…</button></div>') +
    '<input type="file" id="logoFile" accept="image/*" hidden>' +
    '<span class="note">Printed at the top of your invoices. Scaled down to fit, so a large ' +
    'file is fine.</span></div>' +
    '<label class="toggle" style="margin-top:14px"><input type="checkbox" data-entity="gstRegistered"' +
    (e.gstRegistered ? ' checked' : '') + '> I am registered for GST</label>' +
    '<p class="note" style="margin-top:8px">This only changes the wording of the note on the statement. ' +
    'The app does not calculate GST.</p>' +
    '</div></div>';

  const invoicing =
    '<div class="card"><div class="card-head"><h2>Invoicing</h2>' +
    '<span class="sub">How your invoices are numbered and paid</span></div>' +
    '<div class="card-body"><div class="fields">' +
    '<div class="field"><label>Invoice prefix</label><div class="box">' +
    '<input type="text" data-entity="invoicePrefix" value="' + esc(e.invoicePrefix == null ? 'INV-' : e.invoicePrefix) +
    '" placeholder="INV-"></div><span class="note">Next will be ' +
    esc(typeof nextInvoiceNumber === 'function' ? nextInvoiceNumber() : '—') + '</span></div>' +

    '<div class="field"><label>Next number</label><div class="box">' +
    '<input type="text" inputmode="numeric" data-entity="nextInvoiceNo" value="' +
    esc(e.nextInvoiceNo == null ? '1' : e.nextInvoiceNo) + '"></div>' +
    '<span class="note">Counts up on its own</span></div>' +

    '<div class="field"><label>Payment terms</label><div class="box">' +
    '<input type="text" inputmode="numeric" data-entity="termsDays" value="' +
    esc(e.termsDays == null ? '14' : e.termsDays) + '"><span class="post">days</span></div>' +
    '<span class="note">Sets the due date on a new invoice</span></div>' +
    '</div>' +

    '<div class="fields" style="margin-top:14px">' +
    '<div class="field"><label>Bank</label><div class="box">' +
    '<input type="text" data-entity="bankName" value="' + esc(e.bankName || '') + '" placeholder="ANZ">' +
    '</div></div>' +
    '<div class="field"><label>Account name</label><div class="box">' +
    '<input type="text" data-entity="accountName" value="' + esc(e.accountName || '') + '" placeholder="A. Taxpayer">' +
    '</div></div>' +
    '<div class="field"><label>Account number</label><div class="box">' +
    '<input type="text" data-entity="accountNumber" value="' + esc(e.accountNumber || '') +
    '" placeholder="01-0123-0123456-00"></div></div>' +
    '</div>' +

    '<div class="field" style="margin-top:14px"><label>Standard terms</label>' +
    '<textarea class="cell inv-area" rows="2" data-entity="terms" ' +
    'placeholder="Payment due within 14 days of the invoice date.">' + esc(e.terms || '') + '</textarea>' +
    '<span class="note">Printed on every invoice, under Terms</span></div>' +
    '</div></div>';

  const tab = settingsTab();

  const tabs =
    '<div class="tabs" role="tablist">' +
    SETTINGS_TABS.map(([k, label]) =>
      '<button type="button" class="tab" role="tab" data-settings-tab="' + k + '"' +
      (tab === k ? ' aria-selected="true"' : '') + '>' +
      '<span class="tab-label">' + label + '</span></button>').join('') +
    '</div>';

  /* Rules is two kinds of rule, so it keeps a second row of tabs of its own. */
  const rules =
    '<div class="tabs tabs-sub" role="tablist">' +
    [['reconcile', 'Reconciliation'], ['budget', 'Budget']].map(([k, label]) =>
      '<button type="button" class="tab" role="tab" data-rules-tab="' + k + '"' +
      (rulesTab() === k ? ' aria-selected="true"' : '') + '>' +
      '<span class="tab-label">' + label + '</span></button>').join('') +
    '</div>' +
    (rulesTab() === 'budget'
      ? (typeof budgetRulesPanel === 'function' ? budgetRulesPanel() : '')
      : reconcileRulesPanel());

  const body =
    tab === 'invoicing' ? invoicing
      : tab === 'sync' ? (typeof syncPanel === 'function' ? syncPanel() : '')
        : tab === 'rules' ? rules
          : details;

  return '' +
    '<div class="page-head"><h1>Settings</h1>' +
    '<p>' + esc(SETTINGS_BLURB[tab]) + '</p></div>' +
    tabs + body;
};

const SETTINGS_TABS = [
  ['details', 'Your Details'],
  ['invoicing', 'Invoicing'],
  ['sync', 'Backup & Sync'],
  ['rules', 'Rules']
];

const SETTINGS_BLURB = {
  details: 'Who the return is for, and what heads your invoices.',
  invoicing: 'How your invoices are numbered, paid and worded.',
  sync: 'Where the copy that outlives this machine is kept.',
  rules: 'What classifies things for you as they come in.'
};

const settingsTab = () =>
  SETTINGS_TABS.some(t => t[0] === state.settingsTab) ? state.settingsTab : 'details';

const rulesTab = () => (state.rulesTab === 'budget' ? 'budget' : 'reconcile');

function reconcileRulesPanel() {
  const rows = state.rules.map((r, i) => {
    const custom = CATEGORY_KIND[r.kind]
      ? customCategories(entriesOf(r.kind).map(e => e.r), CATEGORY_KIND[r.kind]) : [];
    return '<tr>' +
      '<td><input class="cell" type="text" data-rule="' + i + '.match" value="' + esc(r.match) +
      '" placeholder="e.g. Z ENERGY"></td>' +
      '<td><select class="cell select" data-rule="' + i + '.kind">' +
      '<option value="">— choose —</option>' +
      KINDS.map(([k, label]) => '<option value="' + k + '"' + (k === r.kind ? ' selected' : '') + '>' +
        esc(label) + '</option>').join('') + '</select></td>' +
      '<td>' + (CATEGORY_KIND[r.kind]
        ? ruleCategorySelect(i, r.category, CATEGORY_KIND[r.kind], custom)
        : '<span class="muted">—</span>') + '</td>' +
      '<td class="act">' +
      (ruleIsUsable(r) ? '' : '<span class="rule-idle" title="This rule does nothing until you say what to treat it as">unused</span>') +
      '<button type="button" class="rm" data-remove-rule="' + i + '" title="Delete rule">×</button></td>' +
      '</tr>';
  }).join('');

  return '<div class="card"><div class="card-head"><h2>Your Rules</h2>' +
    '<span class="sub">Classifying bank lines on the Reconcile page</span><div class="spacer"></div>' +
    '<button type="button" class="mini" data-apply-rules>Apply to everything waiting</button></div>' +
    '<div class="card-body tight"><div class="table-scroll"><table>' +
    '<thead><tr><th style="width:34%">When the line contains</th><th style="width:22%">Treat as</th>' +
    '<th>Category</th><th></th></tr></thead>' +
    '<tbody>' + (rows ||
      '<tr><td colspan="4" class="empty">No rules yet. Add one here, or press ⚡ on any line in the reconcile queue.</td></tr>') +
    '</tbody></table></div></div>' +
    '<button type="button" class="add" data-add-rule>+ Add rule</button></div>';
}

function ruleCategorySelect(i, value, kind, custom) {
  let html = '<select class="cell select" data-rule="' + i + '.category">' +
    '<option value=""' + (value ? '' : ' selected') + '>—</option>';
  if (custom.length) {
    html += '<optgroup label="Yours">' +
      custom.map(v => '<option' + (v === value ? ' selected' : '') + '>' + esc(v) + '</option>').join('') + '</optgroup>';
  }
  for (const [label, items] of CATEGORIES[kind]) {
    html += '<optgroup label="' + esc(label) + '">' +
      items.map(v => '<option' + (v === value ? ' selected' : '') + '>' + esc(v) + '</option>').join('') + '</optgroup>';
  }
  return html + '</select>';
}

/* ------------------------------------------------------------------ *
 * Render
 * ------------------------------------------------------------------ */

/* Every editable field carries one of these. Anything listed here keeps its
   cursor across a redraw — add new field kinds to this list, not to render(). */
const FOCUS_KEYS = [
  ['looseDate', 'data-loose-date'],
  ['looseAmount', 'data-loose-amount'],
  ['ipath', 'data-ipath'],
  ['brule', 'data-brule'],
  ['bsearch', 'data-bsearch'],
  ['bpath', 'data-bpath'],
  ['rule', 'data-rule'],
  ['path', 'data-path']
];

const nav = document.getElementById('nav');
const pageEl = document.getElementById('page');
const yearSelect = document.getElementById('yearSelect');
const settingsBtn = document.getElementById('settingsBtn');
const menuBtn = document.getElementById('menuBtn');
const navScrim = document.getElementById('navScrim');

/* ------------------------------------------------------------------ *
 * The drawer
 *
 * On a phone the nav is not a column the layout can spare, so it slides in
 * from the left when the three-line button is pressed. All of the sliding
 * is CSS; this only says when it is open, and makes every way out of it
 * work — the dimmed page behind it, Escape, and choosing a page.
 * ------------------------------------------------------------------ */

const navIsOpen = () => document.body.classList.contains('nav-open');

function setNav(open) {
  if (open === navIsOpen()) return;
  document.body.classList.toggle('nav-open', open);
  menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');

  if (open) {
    const first = nav.querySelector('.nav-item');
    if (first) first.focus();
  } else if (document.activeElement && nav.contains(document.activeElement)) {
    menuBtn.focus();                        // never leave focus on a hidden panel
  }
}

menuBtn.addEventListener('click', () => setNav(!navIsOpen()));
navScrim.addEventListener('click', () => setNav(false));

document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || !navIsOpen()) return;
  if (document.getElementById('modal').classList.contains('on')) return;   // that is the modal's key
  setNav(false);
});

/* Choosing a page is the whole point of the drawer, so it closes behind you.
   Export and Print sit in there too, and both open something of their own. */
nav.addEventListener('click', e => {
  if (e.target.closest('button')) setNav(false);
});

/* The year picker is one control, not two. On a narrow screen it moves into
   the head of the drawer, where it has the width to be read and pressed; on a
   wide one it goes back to the spot in the top bar it came from. Moving the
   element itself keeps a single #yearSelect, which is what the rest of the
   app talks to. */
const yearPicker = document.querySelector('.year-picker');
const navYear = document.getElementById('navYear');
const yearHome = { parent: yearPicker.parentNode, before: yearPicker.nextSibling };

function placeYearPicker(narrow) {
  if (narrow) {
    if (yearPicker.parentNode !== navYear) navYear.appendChild(yearPicker);
  } else if (yearPicker.parentNode !== yearHome.parent) {
    yearHome.parent.insertBefore(yearPicker, yearHome.before);
  }
}

/* Turned to landscape, or a window widened, and the nav is a column again —
   it must not be left holding the open state it had as a drawer. The media
   query is the same one the stylesheet uses, so the two cannot disagree. */
const wideEnough = window.matchMedia('(min-width: 861px)');

const fitToWidth = m => {
  if (m.matches) setNav(false);
  placeYearPicker(!m.matches);
};

if (wideEnough.addEventListener) wideEnough.addEventListener('change', fitToWidth);
else if (wideEnough.addListener) wideEnough.addListener(fitToWidth);   // older Safari

placeYearPicker(!wideEnough.matches);

function render() {
  // Hold the caret still: a re-render while typing must not lose the field.
  const active = document.activeElement;
  let keep = null;
  if (active && active.dataset) {
    for (const [prop, attr] of FOCUS_KEYS) {
      if (active.dataset[prop] != null) {
        keep = { attr, value: active.dataset[prop], taxPaid: active.dataset.taxPaid, start: null, end: null };
        break;
      }
    }
  }
  if (keep) {
    try { keep.start = active.selectionStart; keep.end = active.selectionEnd; } catch (e) { /* date inputs */ }
  }

  /* A page saved from a version that had it, or whose file failed to load,
     must not take the whole app down with it. */
  if (typeof pages[state.page] !== 'function') state.page = 'income';

  const c = compute();
  pageEl.innerHTML = pages[state.page](c);

  for (const btn of nav.querySelectorAll('.nav-item')) {
    if (btn.dataset.page === state.page) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  }
  settingsBtn.classList.toggle('on', state.page === 'rules');

  renderYears();
  const pill = document.getElementById('syncPill');
  if (pill && typeof paintSyncPill === 'function') paintSyncPill(pill);
  if (state.page === 'reconcile' && typeof paintLooseThumbs === 'function') paintLooseThumbs();
  showSelectedTab();
  refresh();

  if (keep) {
    const el = pageEl.querySelector('[' + keep.attr + '="' + keep.value + '"]' +
      (keep.attr === 'data-path'
        ? (keep.taxPaid != null ? '[data-tax-paid]' : ':not([data-tax-paid])')
        : ''));
    if (el) {
      if (el.matches('input[data-amount]')) showRaw(el);
      el.focus();
      if (keep.start != null) { try { el.setSelectionRange(keep.start, keep.end); } catch (e) { /* ignore */ } }
    }
  }
}

/* On a narrow screen a row of tabs scrolls, and the one you are on can
   start out past the right edge — a page that opens looking like none of
   its tabs is chosen. Bring it into the track before it is seen. */
function showSelectedTab() {
  for (const track of pageEl.querySelectorAll('.tabs')) {
    if (track.scrollWidth <= track.clientWidth) continue;
    const on = track.querySelector('[aria-selected="true"]');
    if (!on) continue;
    /* Measured off the boxes themselves: the track is not positioned, so
       offsetLeft here would be against something further up the page. */
    const t = track.getBoundingClientRect();
    const b = on.getBoundingClientRect();
    const pad = 4;
    if (b.right > t.right - pad) track.scrollLeft += b.right - t.right + pad;
    else if (b.left < t.left + pad) track.scrollLeft -= t.left + pad - b.left;
  }
}

function renderYears() {
  const labels = Object.keys(state.years).sort((a, b) => yearEnding(b) - yearEnding(a));
  yearSelect.innerHTML =
    labels.map(l => '<option value="' + esc(l) + '"' + (l === state.activeYear ? ' selected' : '') + '>' +
      esc(l) + '</option>').join('');
  document.getElementById('deleteYear').disabled = labels.length < 2;
}

function refresh() {
  const c = compute();

  /* What wants doing, anywhere in the app: bills to pay, invoices waiting to
     be paid to you, bank lines to sort. The Dashboard's drawer line counts
     them rather than showing a figure — the figures are all on the page. */
  const waiting =
    (typeof bills === 'function' ? bills().filter(billIsOpen).length : 0) +
    (typeof invoices === 'function' ? invoices().filter(v => v.status !== 'paid').length : 0) +
    c.unreconciled;

  const calcs = {
    'income.manual': fmt(c.manualIncome),
    'income.banked': fmt(c.bankedIncome),
    'income.subtotal': fmt(c.subtotalIncome),
    'income.unmatched': fmt(c.unmatchedTotal),
    'income.invoiced': fmt(c.invoiced),
    'income.total': fmt(c.incomeTotal),
    'income.plusOther': fmt(c.incomeTotal + c.otherTotal),
    'income.otherTotal': fmt(c.otherTotal),
    'income.taxPaidTotal': fmt(c.taxPaidTotal),
    'income.taxPaidNeg': '−' + fmt(c.taxPaidTotal),
    'income.expenses': fmt(c.expenses),
    'income.expensesAuto': fmt(c.expensesAuto),
    'income.gross': fmt(c.gross),
    'income.taxOnGross': fmt(c.taxOnGross),
    'income.tax': fmt(c.tax),
    'income.effRate': pct(c.effRate),
    'income.afterTax': fmt(c.afterTax),

    'ho.total': fmt(c.hoTotal),
    'ho.unmatched': fmt(c.unmatchedHoTotal),
    'ho.b': (c.hoB * 100).toFixed(2) + '%',
    'ho.ab': fmt(c.hoTotal * c.hoB),
    'ho.ab.meta': fmt(c.hoTotal) + ' × ' + (c.hoB * 100).toFixed(2) + '%',
    'ho.cd': fmt(c.area * c.sqmRate),
    'ho.cd.meta': c.area + ' m² × ' + fmt(c.sqmRate),
    'ho.claim': fmt(c.hoClaim),

    'veh.total': fmt(c.vehTotal),
    'veh.pct': (c.vehPct * 100).toFixed(1) + '%',
    'veh.taxable': fmt(c.vehTaxable),
    'veh.taxable.meta': c.vehPerLine
      ? 'some lines carry their own share'
      : fmt(c.vehTotal) + ' × ' + (c.vehPct * 100).toFixed(1) + '%',
    'veh.dep': fmt(c.vehDep),
    'veh.claim': fmt(c.vehClaim),

    'oe.total': fmt(c.oeTotal),
    'oe.claim': fmt(c.oeClaim),
    'oe.unclaimed': '−' + fmt(c.oeTotal - c.oeClaim),

    'bank.opening': fmt(num(yr().bank.opening)),
    'bank.movement': (c.movement < 0 ? '' : '+') + fmt(c.movement),
    'bank.expected': fmt(c.expected),
    'bank.closingVal': fmt(num(yr().bank.closing)),
    'bank.difference': fmt(c.difference),
    'bank.unreconciled': String(c.unreconciled),

    'nav.dashboard': waiting
      ? waiting + (waiting === 1 ? ' thing waiting' : ' things waiting')
      : 'All clear',

    'nav.income': 'Income ' + fmt0(c.incomeTotal),
    'nav.expenses': fmt0(c.expensesAuto) + ' claimed',
    'nav.tax': fmt0(c.tax) + ' to pay',
    'nav.invoices': (() => {
      if (typeof invoices !== 'function') return '—';
      const owing = invoices().filter(v => v.status !== 'paid');
      return owing.length
        ? fmt0(owing.reduce((a, v) => a + invoiceTotals(v).total, 0)) + ' owing'
        : (invoices().length ? 'All paid' : 'None yet');
    })(),
    'nav.reconcile': c.unreconciled ? c.unreconciled + ' waiting' : 'All done',
    'nav.bills': (() => {
      if (typeof bills !== 'function') return '—';
      const open = bills().filter(billIsOpen);
      return open.length ? fmt0(billsOutstanding()) + ' to pay' : (bills().length ? 'All paid' : 'None yet');
    })(),
    'nav.budget': typeof budgetFigures === 'function'
      ? (() => { const b = budgetFigures(); return fmt0(b.net) + ' per ' + perLabel(budgetState.entryFreq); })()
      : 'Personal'
  };

  settingsBtn.title = 'Settings — ' + state.rules.length +
    (state.rules.length === 1 ? ' rule' : ' rules');

  for (const src of c.sources) calcs['src.' + src.i + '.total'] = fmt(src.total);
  for (const h of c.hoRows) calcs['hoRow.' + h.i + '.total'] = fmt(h.total);

  for (const el of document.querySelectorAll('[data-calc]')) {
    const key = el.dataset.calc;
    if (key in calcs) {
      el.textContent = calcs[key];
      el.classList.toggle('neg', /^−/.test(calcs[key]) && key !== 'income.taxPaidNeg');
    }
  }

  const badge = nav.querySelector('[data-page="reconcile"]');
  if (badge) badge.classList.toggle('has-work', c.unreconciled > 0);

  /* Whatever is waiting anywhere shows on the Dashboard, so the drawer marks
     it the same way — one dot, and you know where to start. */
  const home = nav.querySelector('[data-page="dashboard"]');
  if (home) home.classList.toggle('has-work', waiting > 0);

  /* An empty date reads as placeholder text, like the fields either side of it. */
  for (const input of document.querySelectorAll('input[type="date"]')) {
    input.classList.toggle('blank', !input.value);
  }

  // Amount fields show their total; the field being typed in is left alone.
  for (const input of document.querySelectorAll('input[data-amount]')) {
    if (input !== document.activeElement) showValue(input);
  }
}

/* ---- amount fields: total when resting, sum when being edited ---- */

function rawFor(input) {
  if (input.dataset.bpath != null) {              // the budget keeps its own state
    const v = budgetAt(input.dataset.bpath);
    return v == null ? '' : String(v);
  }
  if (input.dataset.ipath != null) {
    const v = invoiceAt(input.dataset.ipath);
    return v == null ? '' : String(v);
  }
  if (input.dataset.taxPaid != null) {
    const i = +input.dataset.taxPaid;
    const row = yr().income.other[i];
    if (!row) return '';
    return row.taxPaidAuto ? compute().other[i].auto.toFixed(2) : String(row.taxPaid || '');
  }
  const v = nodeAt(input.dataset.path);
  return v == null ? '' : String(v);
}

function showRaw(input) {
  input.value = rawFor(input);
  input.classList.remove('formula', 'err');
  input.removeAttribute('title');
}

function showValue(input) {
  const raw = rawFor(input);
  const r = evalExpr(raw);
  if (r.empty) { input.value = ''; input.classList.remove('formula', 'err'); input.removeAttribute('title'); return; }
  if (!r.ok) {
    input.value = raw;
    input.classList.add('err');
    input.classList.remove('formula');
    input.title = 'This is not a sum the app can work out';
    return;
  }
  input.value = money.format(r.value);
  input.classList.remove('err');
  input.classList.toggle('formula', !r.plain);
  if (r.plain) input.removeAttribute('title'); else input.title = raw;
}

/* ------------------------------------------------------------------ *
 * Events
 * ------------------------------------------------------------------ */

document.addEventListener('focusin', e => {
  if (e.target.matches && e.target.matches('input[data-amount]')) showRaw(e.target);
});

document.addEventListener('focusout', e => {
  const t = e.target;
  if (!t.matches) return;
  if (t.matches('input[data-amount]')) showValue(t);

  /* A date field must survive being typed in. Typing "2" into the year makes
     0002-06-14 a valid date, so `change` fires at once — redrawing there would
     destroy the input and send the cursor back to the first digit. Instead the
     rows regroup once the field is done with, after a beat so that whatever was
     clicked gets its event first. */
  if (t.matches('input[data-regroup]') && regroupWanted) {
    regroupWanted = false;
    setTimeout(() => { if (!document.getElementById('modal').classList.contains('on')) render(); }, 150);
  }
});

let regroupWanted = false;

document.addEventListener('input', async e => {
  const t = e.target;

  if (t.dataset.rule != null) {
    const dot = t.dataset.rule.indexOf('.');
    const i = +t.dataset.rule.slice(0, dot), field = t.dataset.rule.slice(dot + 1);
    state.rules[i][field] = t.value;
    if (field === 'kind') state.rules[i].category = '';
    save();
    if (field === 'kind') render(); else refresh();
    return;
  }

  if (t.dataset.entity != null) {
    if (!state.entity) state.entity = {};
    state.entity[t.dataset.entity] = t.type === 'checkbox' ? t.checked : t.value;
    save();
    return;
  }

  if (t.dataset.map != null) {
    importDraft.map[t.dataset.map] = +t.value;
    render();
    return;
  }

  if (t.dataset.taxPaid != null) {
    const row = yr().income.other[+t.dataset.taxPaid];
    row.taxPaid = t.value;
    if (row.taxPaidAuto) { row.taxPaidAuto = false; save(); render(); return; }
    save(); refresh(); return;
  }

  if (t.dataset.category != null) {
    if (t.value === '__custom') {
      const typed = await ask('New category', 'What would you like to call it?', '', 'Add');
      setPath(t.dataset.path, (typed || '').trim());   // empty if dismissed, which clears the cell
    } else {
      setPath(t.dataset.path, t.value);
    }
    render();                                // a new category joins every row's list
    return;
  }

  if (t.dataset.path) {
    setPath(t.dataset.path, t.type === 'checkbox' ? t.checked : t.value);
    if (t.dataset.regroup != null) regroupWanted = true;   // redraw when the field is done with
    refresh();
  }
});

document.addEventListener('change', e => {
  const t = e.target;
  if (t.hasAttribute && t.hasAttribute('data-has-header')) {
    importDraft.hasHeader = t.checked;
    importDraft.map = guessMapping(importDraft.hasHeader ? importDraft.rows[0] : []);
    render();
    return;
  }
  if (t.dataset.rerender != null) { render(); return; }     // regroup by month, redraw totals
});

document.addEventListener('click', async e => {
  const btn = e.target.closest('button');
  if (!btn) return;

  if (btn.dataset.expand) {
    const key = btn.dataset.expand;
    if (openRows.has(key)) openRows.delete(key); else openRows.add(key);
    render();
    return;
  }

  if (btn.dataset.tab) {
    state.expenseTab = btn.dataset.tab; save(); render();
    return;
  }

  if (btn.dataset.reconTab) {
    reconcileTab = btn.dataset.reconTab; render();
    return;
  }

  if (btn.dataset.budgetTab) {
    budgetTab = btn.dataset.budgetTab; render();
    return;
  }

  if (btn.dataset.settingsTab) {
    state.settingsTab = btn.dataset.settingsTab; save(); render();
    return;
  }

  if (btn.dataset.rulesTab) {
    state.rulesTab = btn.dataset.rulesTab; save(); render();
    return;
  }

  if (btn.dataset.page) {
    state.page = btn.dataset.page; queueLimit = 25; save(); render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }

  if (btn.dataset.add) {
    const list = nodeAt(btn.dataset.add);
    list.push(BLANK_ROW[btn.dataset.add]());
    save(); render();
    const added = pageEl.querySelector('[data-path^="' + btn.dataset.add + '.' + (list.length - 1) + '."]');
    if (added) added.focus();
    return;
  }

  if (btn.dataset.addTxn) {
    txns().push(newTxn({ kind: btn.dataset.addTxn }));
    save(); render();
    const added = pageEl.querySelector('[data-path="transactions.' + (txns().length - 1) + '.date"]');
    if (added) added.focus();
    return;
  }

  if (btn.dataset.remove) {
    nodeAt(btn.dataset.remove).splice(+btn.dataset.index, 1);
    save(); render(); return;
  }

  if (btn.dataset.removeTxn != null) {
    txns().splice(+btn.dataset.removeTxn, 1);
    save(); render(); return;
  }

  /* --- reconciling --- */

  if (btn.dataset.accept != null) {
    txns()[+btn.dataset.accept].reconciled = true;
    save(); render(); return;
  }

  if (btn.dataset.unreconcile != null) {
    const t = txns()[+btn.dataset.unreconcile];
    if (t) { t.reconciled = false; save(); render(); }
    return;
  }

  if (btn.hasAttribute('data-accept-all')) {
    const ready = txns().filter(t => !t.reconciled && t.kind);
    if (!ready.length) {
      await notify('Nothing to accept',
        'No waiting line has been classified yet. Say what each one is first, or apply your rules.');
      return;
    }
    if (!await confirmBox('Accept these lines',
      'Mark ' + ready.length + ' classified line' + (ready.length === 1 ? '' : 's') + ' as reconciled?',
      'Accept')) return;
    ready.forEach(t => { t.reconciled = true; });
    save(); render(); return;
  }

  if (btn.hasAttribute('data-apply-rules')) {
    const n = applyRulesToUnreconciled();
    render();
    await notify('Rules applied',
      n ? n + ' line' + (n === 1 ? '' : 's') + ' classified by your rules.'
        : 'No waiting lines matched your rules.');
    return;
  }

  if (btn.dataset.makeRule != null) {
    const t = txns()[+btn.dataset.makeRule];

    if (!t.kind) {
      await notify('Say what it is first',
        'Choose Vehicle, General expense, Income, Personal or Transfer for this line, ' +
        'then press ⚡ to remember it for this payee.');
      return;
    }

    const as = KIND_LABEL[t.kind] + (t.category ? ' / ' + t.category : '');
    const answer = await ask('Remember this payee',
      'Always treat lines containing this text as ' + as + '.',
      (t.payee || t.description || '').trim(), 'Save rule');
    const match = (answer || '').trim();
    if (!match) return;

    const existing = ruleFor(match);
    if (existing) {
      if (!await confirmBox('Rule already exists',
        'There is already a rule for “' + existing.match + '” (' +
        (KIND_LABEL[existing.kind] || 'nothing set') + ').\n\nChange it to ' + as + '?', 'Change it')) return;
      existing.kind = t.kind;
      existing.category = t.category || '';
    } else {
      state.rules.push({ match, kind: t.kind, category: t.category || '' });
    }

    const n = applyRulesToUnreconciled();
    save(); render();
    await notify(existing ? 'Rule updated' : 'Rule saved',
      'Lines containing “' + match + '” → ' + as + '.\n\n' +
      (n ? n + ' waiting line' + (n === 1 ? '' : 's') + ' now classified.' : 'No other waiting lines matched.') +
      '\n\nYour rules live under Settings → Rules, behind the gear icon in the top right.');
    return;
  }

  if (btn.hasAttribute('data-show-more')) { queueLimit += 50; render(); return; }

  /* --- importing --- */

  if (btn.hasAttribute('data-choose-csv')) { document.getElementById('csvFile').click(); return; }
  if (btn.hasAttribute('data-cancel-import')) { importDraft = null; render(); return; }

  if (btn.hasAttribute('data-do-import')) {
    const d = importDraft;
    const have = new Set(txns().map(t => t.fingerprint).filter(Boolean));
    const fresh = draftTransactions(d.rows, d.map, d.hasHeader).filter(t => !have.has(t.fingerprint));
    fresh.forEach(applyRule);
    txns().push(...fresh);

    state.importProfiles[headerKey(d.hasHeader ? d.rows[0] : [])] = { map: d.map, hasHeader: d.hasHeader };
    importDraft = null;
    save(); render();
    await notify('Imported',
      fresh.length + ' transaction' + (fresh.length === 1 ? '' : 's') + ' added, waiting to be reconciled.');
    return;
  }

  /* --- rules --- */

  if (btn.hasAttribute('data-add-rule')) {
    state.rules.push({ match: '', kind: '', category: '' });
    save(); render();
    const added = pageEl.querySelector('[data-rule="' + (state.rules.length - 1) + '.match"]');
    if (added) added.focus();
    return;
  }

  if (btn.dataset.removeRule != null) {
    state.rules.splice(+btn.dataset.removeRule, 1);
    save(); render(); return;
  }

  if (btn.dataset.claim != null) {
    const t = txns()[+btn.dataset.claim];
    const usual = t.kind === 'vehicle' ? num(yr().vehicle.businessUsePct) : 100;
    const answer = await ask('Claimable share',
      'What share of this ' + fmt(amt(t.amount)) + ' can you claim?\n' +
      'Leave blank to use the usual ' + usual + '% for ' +
      (t.kind === 'vehicle' ? 'vehicle costs'
        : t.kind === 'homeOffice' ? 'home office costs'
          : 'general expenses') + '.',
      hasOwnClaim(t) ? String(t.claimPct) : '', 'Set');
    if (answer === null) return;
    const clean = String(answer).trim();
    t.claimPct = clean === '' ? null : String(Math.max(0, Math.min(100, num(clean))));
    save(); render(); return;
  }

  if (btn.dataset.reauto != null) {
    yr().income.other[+btn.dataset.reauto].taxPaidAuto = true;
    save(); render(); return;
  }

  if (btn.id === 'newYear') { newYear(); return; }
  if (btn.dataset.logoChoose != null) { document.getElementById('logoFile').click(); return; }

  if (btn.dataset.logoClear != null) {
    if (await confirmBox('Remove your logo',
      'Your invoices will go back to showing just your company name.', 'Remove')) {
      delete state.entity.logo;
      save(); render();
    }
    return;
  }

  if (btn.id === 'deleteYear') { deleteYear(); return; }

  switch (btn.dataset.action) {
    case 'print': window.print(); break;
    case 'export': {
      const choice = await dialog({
        title: 'Export ' + state.activeYear,
        body: 'A PDF income statement summarises this year for Inland Revenue, ' +
          'an accountant or a bank.\n\n' +
          'A JSON backup holds every tax year, your rules and your settings, and can be ' +
          'restored from Settings → Backup & Sync.',
        ok: 'PDF income statement',
        alt: 'JSON backup',
        cancel: 'Cancel'
      });
      if (choice === true) await openReport();
      else if (choice === 'alt') exportJSON();
      break;
    }
    case 'import': document.getElementById('importFile').click(); break;
  }
});

/* ------------------------------------------------------------------ *
 * Dragging a row into a different place
 *
 * The row only becomes draggable once the grip is taken hold of, so
 * selecting text inside the cells still works normally.
 * ------------------------------------------------------------------ */

let dragFrom = null;

document.addEventListener('mousedown', e => {
  const grip = e.target.closest && e.target.closest('[data-grip]');
  if (!grip) return;
  const row = grip.closest('tr[data-drag-row]');
  if (row) row.draggable = true;
});

document.addEventListener('dragstart', e => {
  const row = e.target.closest && e.target.closest('tr[data-drag-row]');
  if (!row || !row.draggable) return;
  dragFrom = +row.dataset.dragRow;
  row.classList.add('dragging');
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', String(dragFrom));   // Firefox needs something set
});

document.addEventListener('dragover', e => {
  if (dragFrom == null) return;
  const row = e.target.closest && e.target.closest('tr[data-drag-row]');
  if (!row) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';

  const box = row.getBoundingClientRect();
  const below = e.clientY > box.top + box.height / 2;
  for (const r of row.parentElement.children) r.classList.remove('drop-above', 'drop-below');
  row.classList.add(below ? 'drop-below' : 'drop-above');
});

document.addEventListener('drop', e => {
  if (dragFrom == null) return;
  const row = e.target.closest && e.target.closest('tr[data-drag-row]');
  const body = row && row.closest('tbody[data-drag-list], tbody[data-drag-budget], tbody[data-drag-invoice]');
  if (!row || !body) return;
  e.preventDefault();
  e.stopPropagation();

  const box = row.getBoundingClientRect();
  const below = e.clientY > box.top + box.height / 2;
  let target = +row.dataset.dragRow + (below ? 1 : 0);

  const budgetList = body.dataset.dragBudget;
  const invoiceIdx = body.dataset.dragInvoice;
  const list = budgetList ? budgetState[budgetList]
    : invoiceIdx != null ? state.invoices[+invoiceIdx].items
      : nodeAt(body.dataset.dragList);
  const moved = list.splice(dragFrom, 1)[0];
  if (dragFrom < target) target--;                       // the list shifted under us
  list.splice(Math.max(0, Math.min(list.length, target)), 0, moved);

  dragFrom = null;
  if (budgetList) saveBudget(); else save();
  render();
}, true);

document.addEventListener('dragend', () => {
  dragFrom = null;
  for (const r of document.querySelectorAll('tr[data-drag-row]')) {
    r.draggable = false;
    r.classList.remove('dragging', 'drop-above', 'drop-below');
  }
});

/* ------------------------------------------------------------------ *
 * Your logo
 *
 * Kept with your details as a data URL, which means it shares the same few
 * megabytes as everything else — so it is scaled down to invoice size and
 * re-encoded before being stored, not kept at whatever the camera made.
 * ------------------------------------------------------------------ */

const LOGO_MAX_W = 420;
const LOGO_MAX_H = 180;

function readLogoFile(file) {
  if (!file) return;
  if (!/^image\//.test(file.type)) {
    notify('That is not an image', '“' + file.name + '” could not be used as a logo. ' +
      'A PNG or JPEG works best.');
    return;
  }

  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();

    img.onload = () => {
      const scale = Math.min(1, LOGO_MAX_W / img.width, LOGO_MAX_H / img.height);
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d').drawImage(img, 0, 0, w, h);

      /* PNG keeps transparency, which most logos want. If that comes out
         heavy, fall back to JPEG on white rather than fill up storage. */
      let url = canvas.toDataURL('image/png');
      if (url.length > 300000) {
        const flat = document.createElement('canvas');
        flat.width = w; flat.height = h;
        const ctx = flat.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        url = flat.toDataURL('image/jpeg', 0.85);
      }

      if (!state.entity) state.entity = {};
      state.entity.logo = url;
      save();
      render();
    };

    img.onerror = () => notify('Could not read that image',
      'The file may be damaged, or in a format this browser cannot open.');
    img.src = reader.result;
  };
  reader.onerror = () => notify('Could not read that file', 'Try choosing it again.');
  reader.readAsDataURL(file);
}

document.addEventListener('change', e => {
  if (e.target.id !== 'logoFile') return;
  const file = e.target.files[0];
  e.target.value = '';
  readLogoFile(file);
});

/* ---- reading the chosen CSV ---- */

function loadCSVFile(file) {
  if (!file) return;
  const name = String(file.name || '').toLowerCase();

  if (/\.(xlsx?|numbers|ods)$/.test(name)) {
    notify('That is a spreadsheet, not a CSV',
      '“' + file.name + '” is a spreadsheet.\n\n' +
      'Open it and save a copy as CSV, or export CSV from internet banking.');
    return;
  }
  if (!/\.(csv|txt|tsv)$/.test(name)) {
    notify('That does not look like a CSV',
      '“' + file.name + '” could not be read as a bank statement.\n\n' +
      'In internet banking, export your transactions as CSV and try again.');
    return;
  }

  const reader = new FileReader();
  reader.onload = () => {
    const rows = parseCSV(String(reader.result));
    if (!rows.length) { notify('Nothing in that file', 'The file has no rows in it.'); return; }

    const saved = state.importProfiles[headerKey(rows[0])];
    importDraft = {
      filename: file.name,
      rows,
      hasHeader: saved ? saved.hasHeader : true,
      map: saved ? Object.assign({}, saved.map) : guessMapping(rows[0])
    };
    state.page = 'reconcile';
    save();
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  reader.onerror = () => notify('Could not read that file', 'Try exporting it from internet banking again.');
  reader.readAsText(file);
}

document.addEventListener('change', e => {
  if (e.target.id !== 'csvFile') return;
  const file = e.target.files[0];
  e.target.value = '';
  loadCSVFile(file);
});

/* ---- dropping a CSV anywhere on the app ---- */

const dropOverlay = document.getElementById('dropOverlay');
let dragDepth = 0;

const draggingFiles = e => e.dataTransfer &&
  Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') !== -1;

/* An image dragged onto Settings is a logo, not a bank statement. */
const draggingImage = e => {
  const items = (e.dataTransfer && e.dataTransfer.items) || [];
  for (const it of items) if (it.kind === 'file' && /^image\//.test(it.type)) return true;
  const files = (e.dataTransfer && e.dataTransfer.files) || [];
  for (const f of files) if (/^image\//.test(f.type)) return true;
  return false;
};

/* The logo lives on the Your Details tab, so that is the only place a
   dragged image has anywhere to land. */
const onLogoTab = () => state.page === 'rules' && settingsTab() === 'details';
const logoDrop = e => draggingImage(e) && onLogoTab();
/* On Bills, a dropped PDF or photo is an invoice rather than a statement. */
const onBillsPage = () => state.page === 'bills';

const showDrop = (on, asLogo) => {
  /* With the receipts sheet open the drop has an obvious target of its
     own, and the page-wide overlay would cover it over. */
  if (on && typeof receiptSheetOpen === 'function' && receiptSheetOpen()) return;
  dropOverlay.classList.toggle('on', on);
  dropOverlay.setAttribute('aria-hidden', on ? 'false' : 'true');
  if (on) {
    const strong = dropOverlay.querySelector('strong');
    const span = dropOverlay.querySelector('span');
    const asBill = !asLogo && onBillsPage();
    if (strong) strong.textContent = asLogo ? 'Drop your logo'
      : asBill ? 'Drop the invoice' : 'Drop your bank CSV';
    if (span) span.textContent = asLogo ? 'It becomes the logo on your invoices'
      : asBill ? 'PDF or photo — it becomes a bill' : 'It will open in the importer';
  }
};

window.addEventListener('dragenter', e => {
  if (!draggingFiles(e)) return;
  e.preventDefault();
  dragDepth++;
  showDrop(true, logoDrop(e));
});

window.addEventListener('dragover', e => {
  if (!draggingFiles(e)) return;
  e.preventDefault();                       // without this the browser opens the file
  e.dataTransfer.dropEffect = 'copy';
});

window.addEventListener('dragleave', e => {
  if (!draggingFiles(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) showDrop(false);
});

window.addEventListener('drop', e => {
  if (!draggingFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  showDrop(false);

  const files = e.dataTransfer.files;
  if (!files || !files.length) return;

  /* An open receipts sheet is the target, whatever page is behind it. */
  if (typeof receiptSheetOpen === 'function' && receiptSheetOpen()) {
    if (receiptSheetTake(files)) return;
  }

  /* On the Bills page, anything that looks like paperwork is an invoice.
     One drop can carry a whole folder of them, so they all go in. */
  if (onBillsPage() && typeof billFromFile === 'function') {
    const taken = [...files].filter(f => /^(application\/pdf|image\/)/.test(f.type));
    if (taken.length) {
      (async () => { for (const f of taken) await billFromFile(f); })();
      return;
    }
  }

  /* An image goes to the logo when you are on Settings; anywhere else it is
     not something this app has a use for, so say so rather than ignore it. */
  if (/^image\//.test(files[0].type)) {
    if (onLogoTab()) readLogoFile(files[0]);
    else notify('Nothing to do with an image here',
      'To set your logo, open Settings with the gear icon, go to Your Details, and drop it there.');
    return;
  }

  /* A PDF is never a bank statement. */
  if (files[0].type === 'application/pdf') {
    notify('That looks like an invoice',
      'Open Bills from the menu and drop it there, and it becomes a bill you can reconcile a payment against.');
    return;
  }
  if (files.length > 1) {
    notify('One at a time', 'Only “' + files[0].name + '” was taken. Import one statement at a time.')
      .then(() => loadCSVFile(files[0]));
    return;
  }
  loadCSVFile(files[0]);
});

/* ---- tax years ---- */

yearSelect.addEventListener('change', () => {
  state.activeYear = yearSelect.value;
  save(); render();
});

async function newYear() {
  const current = yearEnding(state.activeYear);
  const taken = Object.keys(state.years).map(yearEnding);
  const suggestion = Math.max(current, ...taken) + 1;

  const answer = await ask('New tax year',
    'Which year does it end in?\n' +
    'YE' + suggestion + ' runs 1 Apr ' + (suggestion - 1) + ' to 31 Mar ' + suggestion + '.',
    String(suggestion), 'Create');

  if (answer === null) { renderYears(); return; }               // dismissed
  const ending = parseInt(String(answer).replace(/\D/g, ''), 10);
  if (!ending || ending < 2000 || ending > 2200) {
    await notify('That is not a year', 'Give the year it ends in, like 2028.');
    renderYears();
    return;
  }

  const label = yearLabel(ending);
  if (!state.years[label]) state.years[label] = yearFrom(state.years[state.activeYear]);
  state.activeYear = label;
  save();
  render();
}

async function deleteYear() {
  const labels = Object.keys(state.years);
  if (labels.length < 2) return;
  if (!await confirmBox('Delete ' + state.activeYear,
    'This removes the year and everything in it. It cannot be undone.', 'Delete')) return;
  delete state.years[state.activeYear];
  state.activeYear = Object.keys(state.years).sort((a, b) => yearEnding(b) - yearEnding(a))[0];
  save();
  render();
}

/* ------------------------------------------------------------------ *
 * The income statement
 *
 * A one-page summary of the year for Inland Revenue, an accountant, or
 * anyone else who needs to see where the figure came from. Opened in its
 * own window so it can be read before it is printed or saved as a PDF.
 * ------------------------------------------------------------------ */

const REPORT_CSS = ':root {\n    --ink: #11171c;\n    --soft: #5b6b78;\n    --faint: #8b9aa6;\n    --rule: #c9d3da;\n    --hair: #e6ecf0;\n    --accent: #0f7c8a;\n  }\n\n  * { box-sizing: border-box; }\n\n  body {\n    margin: 0;\n    background: #f1f3f5;\n    color: var(--ink);\n    font: 13px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;\n    -webkit-font-smoothing: antialiased;\n  }\n\n  .sheet {\n    width: 210mm;\n    min-height: 297mm;\n    margin: 24px auto;\n    padding: 20mm 18mm;\n    background: #fff;\n    box-shadow: 0 2px 24px rgba(17, 23, 28, .12);\n  }\n\n  /* ---------- masthead ---------- */\n\n  .masthead { display: flex; justify-content: space-between; align-items: flex-start; gap: 24px; }\n  .entity-name { font-size: 19px; font-weight: 700; letter-spacing: -.2px; margin: 0; }\n  .entity-meta { margin: 3px 0 0; font-size: 12px; color: var(--soft); }\n  .doc-type { text-align: right; }\n  .doc-type h2 {\n    margin: 0;\n    font-size: 12px;\n    letter-spacing: .14em;\n    text-transform: uppercase;\n    color: var(--accent);\n    font-weight: 700;\n  }\n  .doc-type .period { font-size: 12.5px; color: var(--soft); margin-top: 3px; }\n\n  .masthead-rule { height: 2px; background: var(--accent); margin: 14px 0 26px; }\n\n  /* ---------- statement ---------- */\n\n  table.stmt { width: 100%; border-collapse: collapse; }\n  table.stmt td { padding: 5px 0; vertical-align: baseline; }\n  td.amt {\n    text-align: right;\n    font-variant-numeric: tabular-nums;\n    white-space: nowrap;\n    width: 108px;\n    padding-left: 18px;\n  }\n  td.amt.inner { width: 108px; color: var(--soft); }\n\n  tr.section-head td {\n    padding-top: 20px;\n    padding-bottom: 7px;\n    font-size: 11px;\n    letter-spacing: .12em;\n    text-transform: uppercase;\n    font-weight: 700;\n    color: var(--faint);\n    border-bottom: 1px solid var(--hair);\n  }\n  tr.section-head:first-child td { padding-top: 0; }\n\n  tr.item td { color: var(--ink); }\n  tr.item td.label { padding-left: 2px; }\n  tr.item.sub td.label { padding-left: 16px; color: var(--soft); }\n  .note-ref { color: var(--faint); font-size: 11px; margin-left: 5px; }\n\n  tr.total td {\n    border-top: 1px solid var(--rule);\n    font-weight: 650;\n    padding-top: 8px;\n  }\n  tr.grand td {\n    border-top: 1px solid var(--rule);\n    border-bottom: 3px double var(--rule);\n    font-weight: 700;\n    font-size: 14.5px;\n    padding-top: 9px;\n    padding-bottom: 9px;\n  }\n  tr.spacer td { height: 6px; padding: 0; }\n\n  .payable {\n    margin-top: 26px;\n    border: 1.5px solid var(--accent);\n    border-radius: 6px;\n    padding: 16px 18px;\n    display: flex;\n    align-items: center;\n    justify-content: space-between;\n    gap: 20px;\n    background: #f4fafb;\n  }\n  .payable .lbl { font-size: 13px; font-weight: 700; letter-spacing: .02em; }\n  .payable .sub { font-size: 11.5px; color: var(--soft); margin-top: 2px; }\n  .payable .val {\n    font-size: 24px;\n    font-weight: 700;\n    font-variant-numeric: tabular-nums;\n    color: var(--accent);\n    white-space: nowrap;\n  }\n\n  /* ---------- workings ---------- */\n\n  .workings { margin-top: 26px; }\n  .workings h3, .notes h3 {\n    font-size: 11px;\n    letter-spacing: .12em;\n    text-transform: uppercase;\n    color: var(--faint);\n    font-weight: 700;\n    margin: 0 0 9px;\n    padding-bottom: 6px;\n    border-bottom: 1px solid var(--hair);\n  }\n  table.bands { width: 100%; border-collapse: collapse; font-size: 12.5px; }\n  table.bands td { padding: 4px 0; }\n  table.bands td.band { color: var(--soft); }\n  table.bands td.rate { text-align: right; width: 70px; color: var(--soft); font-variant-numeric: tabular-nums; }\n  table.bands td.amt { width: 108px; }\n  table.bands tr.total td { border-top: 1px solid var(--rule); font-weight: 650; color: var(--ink); padding-top: 7px; }\n\n  /* ---------- notes ---------- */\n\n  .notes { margin-top: 26px; }\n  .notes ol { margin: 0; padding-left: 18px; }\n  .notes li { margin-bottom: 7px; color: var(--soft); font-size: 12px; line-height: 1.55; }\n  .notes li strong { color: var(--ink); font-weight: 650; }\n\n  .signoff {\n    margin-top: 30px;\n    padding-top: 12px;\n    border-top: 1px solid var(--hair);\n    display: flex;\n    justify-content: space-between;\n    gap: 20px;\n    font-size: 11px;\n    color: var(--faint);\n  }\n\n  @page { size: A4; margin: 16mm; }\n  @media print {\n    body { background: #fff; }\n    .sheet { width: auto; min-height: 0; margin: 0; padding: 0; box-shadow: none; }\n    .workings, .notes, .payable { break-inside: avoid; }\n  }\n\n  .bar {\n    position: sticky;\n    top: 0;\n    z-index: 5;\n    display: flex;\n    align-items: center;\n    justify-content: space-between;\n    gap: 16px;\n    padding: 10px 20px;\n    background: #11313a;\n    color: #e9f2f3;\n    font-size: 13px;\n  }\n  .bar button {\n    background: #58c3cf;\n    border: 0;\n    border-radius: 6px;\n    color: #0c2a31;\n    padding: 7px 14px;\n    font: inherit;\n    font-size: 12.5px;\n    font-weight: 650;\n    cursor: pointer;\n  }\n  .bar button:hover { background: #7ad2dc; }\n  @media print { .bar { display: none !important; } }';

function taxBands(taxable) {
  const out = [];
  let floor = 0;
  for (const b of BRACKETS) {
    const amount = Math.max(0, Math.min(taxable, b.upTo) - floor);
    if (amount > 0) out.push({ from: floor, upTo: b.upTo, amount, rate: b.rate, tax: amount * b.rate });
    floor = b.upTo;
    if (taxable <= b.upTo) break;
  }
  return out;
}

const plain = n => (n < 0 ? '(' + money.format(Math.abs(n)) + ')' : money.format(n));

function generalByCategory() {
  const totals = new Map();
  for (const { r } of acceptedOf('other')) {
    if (r.include === false) continue;
    const key = String(r.category || '').trim() || 'Uncategorised';
    totals.set(key, (totals.get(key) || 0) + claimedFrom(r));
  }
  return [...totals.entries()].sort((a, b) => b[1] - a[1]);
}

function buildReport() {
  const s = yr();
  const c = compute();
  const e = state.entity || {};
  const label = state.activeYear;
  const ending = yearEnding(label);

  const name = String(e.name || '').trim() || 'Unnamed taxpayer';
  const meta = ['Sole trader'];
  if (String(e.trading || '').trim()) meta.push('Trading as ' + e.trading.trim());
  if (String(e.ird || '').trim()) meta.push('IRD number ' + e.ird.trim());

  const row = (lab, inner, outer, cls) =>
    '<tr class="' + (cls || 'item') + '"><td class="label">' + lab + '</td>' +
    '<td class="amt inner">' + (inner == null ? '' : plain(inner)) + '</td>' +
    '<td class="amt">' + (outer == null ? '' : plain(outer)) + '</td></tr>';

  // --- income ---
  let incomeRows = c.sources
    .filter(src => String(src.row.source || '').trim() || src.total)
    .map(src => row(esc(src.row.source || 'Unnamed'), src.total, null)).join('');

  if (c.unmatchedTotal) {
    incomeRows += row('Other banked income <span class="note-ref">(unmatched)</span>', c.unmatchedTotal, null);
  }
  for (const [i, o] of c.other.entries()) {
    const lab = esc(s.income.other[i].label || 'Other income');
    if (o.amount) incomeRows += row(lab + ' <span class="note-ref">(3)</span>', o.amount, null);
  }
  incomeRows += row('Total income', null, c.incomeTotal + c.otherTotal, 'total');

  // --- expenses ---
  let expenseRows = '';
  if (c.hoClaim) expenseRows += row('Home office <span class="note-ref">(1)</span>', c.hoClaim, null);
  if (c.vehClaim) expenseRows += row('Vehicle <span class="note-ref">(2)</span>', c.vehClaim, null);

  const cats = generalByCategory();
  if (cats.length) {
    expenseRows += row('General expenses', null, null);
    expenseRows += cats.map(([cat, amount]) => row(esc(cat), amount, null, 'item sub')).join('');
  }
  expenseRows += row('Total expenses', null, c.expenses, 'total');

  // --- tax ---
  const bands = taxBands(c.gross);
  const bandRows = bands.map(b =>
    '<tr><td class="band">' + fmt0(b.from) + ' – ' +
    (b.upTo === Infinity ? 'and above' : fmt0(Math.min(c.gross, b.upTo))) + '</td>' +
    '<td class="rate">' + (b.rate * 100).toFixed(1) + '%</td>' +
    '<td class="amt">' + plain(b.tax) + '</td></tr>').join('');

  // --- notes ---
  const notes = [];
  if (c.hoClaim) {
    notes.push('<strong>Home office.</strong> Claimed under the square metre rate option: ' +
      '(a&nbsp;×&nbsp;b)&nbsp;+&nbsp;(c&nbsp;×&nbsp;d), where a&nbsp;=&nbsp;' + fmt(c.hoTotal) +
      ' of rent, rates and mortgage interest, b&nbsp;=&nbsp;' + (c.hoB * 100).toFixed(2) + '% (' +
      c.area + '&nbsp;m² of a ' + c.floorArea + '&nbsp;m² dwelling), c&nbsp;=&nbsp;' + c.area +
      '&nbsp;m² and d&nbsp;=&nbsp;' + fmt(c.sqmRate) + ' per m² as published by Inland Revenue.');
  }
  if (c.vehClaim) {
    notes.push('<strong>Vehicle.</strong> Running costs of ' + fmt(c.vehTotal) + ' for the year, claimed at ' +
      (c.vehPct * 100).toFixed(1) + '% business use.' +
      (s.vehicle.includeDepreciation && c.vehDep
        ? ' Depreciation of ' + fmt(c.vehDep) + ' is included.'
        : ' No depreciation has been claimed.'));
  }
  if (c.taxPaidTotal) {
    notes.push('<strong>Tax deducted at source.</strong> ' + fmt(c.taxPaidTotal) +
      ' already deducted from the income marked (3) has been credited against the income tax calculated above.');
  }
  if (c.oePerLine || c.vehPerLine || c.hoPerLine) {
    notes.push('<strong>Partial claims.</strong> Some costs are only partly deductible and have been ' +
      'claimed at the share applying to each, rather than in full.');
  }
  notes.push('<strong>Basis of preparation.</strong> Prepared on a cash basis from bank records imported and ' +
    'reconciled in Tax App. Figures are GST ' +
    (state.entity && state.entity.gstRegistered
      ? 'exclusive; the taxpayer is GST registered and GST is accounted for separately.'
      : 'inclusive; the taxpayer is not GST registered.'));
  notes.push('<strong>Rates applied</strong> are the New Zealand individual income tax rates in force from 1 April 2025.');

  const today = new Date().toLocaleDateString('en-NZ', { day: 'numeric', month: 'long', year: 'numeric' });
  const title = 'Income Statement ' + label + ' — ' + name;

  return '<!DOCTYPE html><html lang="en-NZ"><head><meta charset="utf-8">' +
    '<title>' + esc(title) + '</title><style>' + REPORT_CSS + '</style></head><body>' +

    '<div class="bar"><span>Income statement for ' + esc(label) + '</span>' +
    '<button type="button" onclick="window.print()">Print or save as PDF</button></div>' +

    '<div class="sheet"><div class="masthead"><div>' +
    '<h1 class="entity-name">' + esc(name) + '</h1>' +
    '<p class="entity-meta">' + esc(meta.join(' · ')) + '</p></div>' +
    '<div class="doc-type"><h2>Income Statement</h2>' +
    '<div class="period">For the year ended 31 March ' + ending + '</div></div></div>' +
    '<div class="masthead-rule"></div>' +

    '<table class="stmt">' +
    '<tr class="section-head"><td>Income</td><td class="amt inner"></td><td class="amt"></td></tr>' +
    incomeRows +
    '<tr class="section-head"><td>Less: business expenses</td><td class="amt inner"></td><td class="amt"></td></tr>' +
    expenseRows +
    '<tr class="spacer"><td colspan="3"></td></tr>' +
    row('Net profit before tax', null, c.gross, 'grand') +
    '</table>' +

    '<div class="workings"><h3>Taxation</h3><table class="bands">' + bandRows +
    '<tr class="total"><td class="band">Income tax on net profit</td><td class="rate"></td>' +
    '<td class="amt">' + plain(c.taxOnGross) + '</td></tr>' +
    (c.taxPaidTotal
      ? '<tr><td class="band">Less tax already deducted at source <span class="note-ref">(3)</span></td>' +
        '<td class="rate"></td><td class="amt">' + plain(-c.taxPaidTotal) + '</td></tr>'
      : '') +
    '</table></div>' +

    '<div class="payable"><div><div class="lbl">' +
    (c.tax < 0 ? 'Tax overpaid' : 'Tax to pay') + '</div>' +
    '<div class="sub">Income tax only — excludes ACC levies, GST and student loan</div></div>' +
    '<div class="val">' + fmt(Math.abs(c.tax)) + '</div></div>' +

    '<div class="notes"><h3>Notes to the statement</h3><ol>' +
    notes.map(n => '<li>' + n + '</li>').join('') + '</ol></div>' +

    '<div class="signoff"><span>Prepared from Tax App records · ' + today + '</span>' +
    '<span>' + esc(label) + ' · ' + esc(yearSpan(label)) + '</span></div>' +

    '</div></body></html>';
}

async function openReport() {
  const win = window.open('', '_blank');
  if (!win) {
    await notify('Could not open the report',
      'Your browser blocked the new window. Allow pop-ups for this site and try again.');
    return;
  }
  win.document.write(buildReport());
  win.document.close();
  win.focus();
}

/* ---- backup ---- */

function exportJSON() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  /* Dated, so a folder of backups sorts by name and the newest is obvious. */
  const d = new Date();
  const stamp = d.getFullYear() + '-' +
    String(d.getMonth() + 1).padStart(2, '0') + '-' +
    String(d.getDate()).padStart(2, '0');
  a.download = 'taxtile-' + String(state.activeYear).replace(/[^\w-]/g, '') + '-' + stamp + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

document.getElementById('importFile').addEventListener('change', e => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      if (!data || typeof data !== 'object') throw new Error('bad file');
      state = migrate(data.years ? data : { years: { YE2027: data }, activeYear: 'YE2027' });
      save();
      render();
    } catch (err) {
      notify('Could not read that file', 'It does not look like a Tax App backup.');
    }
  };
  reader.readAsText(file);
  e.target.value = '';
});

/* ------------------------------------------------------------------ *
 * Two things that would otherwise fail quietly
 * ------------------------------------------------------------------ */

function checkEnvironment() {
  const el = document.getElementById('notice');
  const notes = [];

  // Browser storage is per-origin: a double-clicked file and localhost:5400
  // keep entirely separate books. Say so rather than let them drift apart.
  if (location.protocol === 'file:') {
    notes.push('You have opened this straight from the file. Anything you enter here is kept ' +
      'separately from the hosted version, and some browsers refuse to save at all. ' +
      'Double-click <code>Tax App.command</code> to open it properly, or use the address you host it at.');
  }

  let storageWorks = false;
  try {
    localStorage.setItem('nz-tax-app/probe', '1');
    localStorage.removeItem('nz-tax-app/probe');
    storageWorks = true;
  } catch (e) { /* blocked */ }

  if (!storageWorks) {
    notes.push('<strong>This browser will not save your figures.</strong> Nothing you type will survive ' +
      'closing the tab. Use <strong>Export</strong> before you leave, and restore it from ' +
      'Settings → Backup &amp; Sync to pick the work back up.');
  }

  if (notes.length) { el.innerHTML = notes.join('<br><br>'); el.hidden = false; }
}

/* The installed app offers shortcuts straight to a page — long-press the
   icon on a phone. They arrive as ?page=, and the address is tidied away
   afterwards so a reload does not keep forcing the same page. */
function pageFromAddress() {
  try {
    const want = new URL(location.href).searchParams.get('page');
    if (want && pages[want]) {
      state.page = want;
      history.replaceState(null, '', location.pathname);
    }
  } catch (e) { /* a browser without URL is a browser without shortcuts */ }
}

function boot() {
  checkEnvironment();
  pageFromAddress();
  render();
  if (typeof syncOnStart === 'function') syncOnStart();
}
