/* Dashboard — the page the app opens on.

   Every other page already works out its own figures. This one asks each of
   them for a summary and draws it, so the first thing you see is what is
   waiting: bills to pay, invoices waiting to be paid to you, bank lines to
   sort out.

   It holds no state and nothing can be edited here. Every card is a way
   through to the page that owns the numbers — press one and you are there. */

'use strict';

/* ------------------------------------------------------------------ *
 * The twelve months of a tax year
 *
 * In the order they happen: April through March, which is not the order a
 * calendar year runs in. A date lands in a month by the first seven
 * characters of its ISO string, so nothing here has to parse a date.
 * ------------------------------------------------------------------ */

const MONTH_TICK = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
const MONTH_NAME = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];

function taxYearMonths(label) {
  const end = yearEnding(label);
  const out = [];
  for (let i = 0; i < 12; i++) {
    const m = 4 + i;                                   // April is the first
    const mm = m > 12 ? m - 12 : m;
    const y = m > 12 ? end : end - 1;
    out.push({ key: y + '-' + String(mm).padStart(2, '0'), month: mm, year: y });
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * The shapes a card can draw
 *
 * Three of them, and that is on purpose: a month-by-month column chart for
 * anything that happens over a year, a row of bars for anything that splits
 * into named parts, and one proportion bar for anything that is a share of
 * a whole. Every card uses one of the three, so the page reads as one thing
 * rather than seven.
 * ------------------------------------------------------------------ */

/* A span rather than a paragraph: a card is a button, and a button may only
   hold phrasing content. The CSS gives it the box it needs. */
const dashEmpty = msg => '<span class="dash-empty">' + esc(msg) + '</span>';

/* Columns, one per month. Heights are a percentage of the biggest month, so
   the chart scales with the card and needs no viewBox arithmetic. */
function dashColumns(points, empty) {
  const max = Math.max(0, ...points.map(p => p.value));
  if (max <= 0) return dashEmpty(empty);

  return '<div class="dash-chart">' +
    '<div class="dash-scale"><span>' + fmt0(max) + '</span><span>$0</span></div>' +
    '<div class="dash-cols">' +
    points.map(p => {
      const h = (p.value / max) * 100;
      return '<span class="dash-col" title="' + esc(p.label + ' — ' + fmt(p.value)) + '">' +
        '<span class="dash-col-track"><span class="dash-col-fill" style="height:' +
        (p.value > 0 ? Math.max(h, 1.5).toFixed(2) : '0') + '%"></span></span>' +
        '<span class="dash-col-tick">' + p.tick + '</span></span>';
    }).join('') +
    '</div></div>';
}

/* A labelled bar per part, each a share of the biggest. The count beside a
   label is optional — "Awaiting 3" reads better than a bar on its own. */
function dashBars(rows, empty) {
  const max = Math.max(0, ...rows.map(r => Math.abs(r.value)));
  if (!rows.length || max <= 0) return dashEmpty(empty);

  return '<div class="dash-bars">' + rows.map(r => {
    const w = (Math.abs(r.value) / max) * 100;
    return '<span class="dash-bar">' +
      '<span class="dash-bar-k">' + esc(r.label) +
      (r.count != null ? '<small>' + r.count + '</small>' : '') + '</span>' +
      '<span class="dash-bar-track"><span class="dash-bar-fill' + (r.tone ? ' ' + r.tone : '') +
      '" style="width:' + (r.value ? Math.max(w, 1.5).toFixed(2) : '0') + '%"></span></span>' +
      '<span class="dash-bar-v">' + fmt0(r.value) + '</span></span>';
  }).join('') + '</div>';
}

/* One bar cut into shares, with a key underneath. Only the parts that are
   worth something are drawn — a nil share would be an invisible segment —
   but the key lists them all, because "Waiting 0" is worth saying.

   Most shares are money; the reconcile card's are a count of lines, so a
   part may carry its own `text` rather than be formatted as dollars. */
function dashSplit(parts, empty) {
  const reads = p => (p.text != null ? p.text : fmt(p.value));
  const live = parts.filter(p => p.value > 0);
  const total = sum(live.map(p => p.value));
  if (total <= 0) return dashEmpty(empty);

  return '<div class="dash-split">' +
    live.map(p => '<span class="dash-seg ' + p.tone + '" style="width:' +
      ((p.value / total) * 100).toFixed(2) + '%" title="' +
      esc(p.label + ' — ' + reads(p)) + '"></span>').join('') +
    '</div>' +
    '<div class="dash-keys">' + parts.map(p =>
      '<span class="dash-key ' + p.tone + '">' + esc(p.label) +
      '<strong>' + esc(p.text != null ? p.text : fmt0(p.value)) + '</strong></span>').join('') +
    '</div>';
}

/* ------------------------------------------------------------------ *
 * The pieces of furniture
 * ------------------------------------------------------------------ */

/* A tile is a headline figure you can press. `tone` colours the figure when
   the number is one that wants attention. */
function dashTile(opts) {
  return '<button type="button" class="dash-tile' + (opts.tone ? ' ' + opts.tone : '') +
    '" data-page="' + opts.page + '">' +
    '<span class="k">' + esc(opts.label) + '</span>' +
    '<strong>' + opts.value + '</strong>' +
    '<span class="dash-tile-note">' + (opts.note || '&nbsp;') + '</span></button>';
}

/* A card is the whole thing: press anywhere on it to go to its page. It is
   a button, so nothing inside it may be one — which is why the charts above
   are built out of spans. */
function dashCard(opts) {
  return '<button type="button" class="dash-card" data-page="' + opts.page + '">' +
    '<span class="dash-card-head"><span class="dash-card-title">' + esc(opts.title) + '</span>' +
    '<span class="dash-card-sub">' + (opts.sub || '') + '</span>' +
    '<span class="dash-card-go" aria-hidden="true">' +
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" ' +
    'stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg></span></span>' +
    '<span class="dash-card-body">' + opts.body + '</span></button>';
}

/* ------------------------------------------------------------------ *
 * What each page comes to
 * ------------------------------------------------------------------ */

/* Bills and invoices are the two questions the dashboard was asked to
   answer, so each is counted the same way: how many are still open, how
   much that comes to, and how many of them are late. */
function dashBills() {
  const all = (typeof bills === 'function' ? bills() : [])
    .map(b => ({ st: billStatus(b), amount: amt(b.amount) }));

  const by = st => all.filter(r => r.st === st);
  const open = all.filter(r => r.st !== 'paid');

  return {
    all,
    count: all.length,
    due: open.length,
    dueTotal: sum(open.map(r => r.amount)),
    overdue: by('overdue').length,
    overdueTotal: sum(by('overdue').map(r => r.amount)),
    awaiting: by('awaiting').length,
    awaitingTotal: sum(by('awaiting').map(r => r.amount)),
    paid: by('paid').length,
    paidTotal: sum(by('paid').map(r => r.amount))
  };
}

function dashInvoices() {
  const today = new Date().toISOString().slice(0, 10);
  const all = (typeof invoices === 'function' ? invoices() : []).map(v => ({
    status: v.status,
    total: invoiceTotals(v).total,
    overdue: v.status !== 'paid' && !!v.due && v.due < today
  }));

  const by = st => all.filter(r => r.status === st);
  const owing = all.filter(r => r.status !== 'paid');
  const late = all.filter(r => r.overdue);

  return {
    all,
    count: all.length,
    owing: owing.length,
    owingTotal: sum(owing.map(r => r.total)),
    overdue: late.length,
    overdueTotal: sum(late.map(r => r.total)),
    draft: by('draft').length,
    draftTotal: sum(by('draft').map(r => r.total)),
    sent: by('sent').length,
    sentTotal: sum(by('sent').map(r => r.total)),
    paid: by('paid').length,
    paidTotal: sum(by('paid').map(r => r.total))
  };
}

/* Income by the month it arrived in. Bank lines carry a date and invoices
   carry one; money typed straight into a source row does not, so it cannot
   be put in a month and is reported beside the chart instead. */
function dashIncomeByMonth(c) {
  const months = taxYearMonths(state.activeYear);
  const into = Object.fromEntries(months.map(m => [m.key, 0]));
  let undated = 0;

  const add = (date, value) => {
    const key = String(date || '').slice(0, 7);
    if (key in into) into[key] += value; else undated += value;
  };

  for (const e of c.incomeLines) add(e.r.date, amt(e.r.amount));

  for (const v of (typeof invoices === 'function' ? invoices() : [])) {
    if (v.status !== 'paid' || v.countsAsIncome === false) continue;
    const t = invoiceTotals(v);
    add(v.date, v.gst ? t.subtotal : t.total);
  }

  undated += sum(c.sources.map(s => s.manual));

  return {
    undated,
    points: months.map(m => ({
      tick: MONTH_TICK[m.month - 1],
      label: MONTH_NAME[m.month - 1] + ' ' + m.year,
      value: into[m.key]
    }))
  };
}

/* ------------------------------------------------------------------ *
 * The page
 * ------------------------------------------------------------------ */

pages.dashboard = function (c) {
  const bill = dashBills();
  const inv = dashInvoices();
  const income = dashIncomeByMonth(c);
  const waitingReceipts = typeof loose === 'function' ? loose().length : 0;

  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);

  /* --- the four figures across the top --- */

  const tiles = '<div class="dash-tiles">' +
    dashTile({
      page: 'tax',
      label: 'Tax to pay',
      value: fmt0(c.tax),
      note: esc(yearSpan(state.activeYear)),
      tone: c.tax > 0 ? 'warn' : ''
    }) +
    dashTile({
      page: 'bills',
      label: 'Bills due',
      value: String(bill.due),
      note: bill.due
        ? fmt0(bill.dueTotal) + ' to pay' + (bill.overdue ? ' · ' + bill.overdue + ' overdue' : '')
        : (bill.count ? 'All paid' : 'None yet'),
      tone: bill.overdue ? 'bad' : (bill.due ? 'warn' : 'good')
    }) +
    dashTile({
      page: 'invoices',
      label: 'Invoices awaiting payment',
      value: String(inv.owing),
      note: inv.owing
        ? fmt0(inv.owingTotal) + ' owing' + (inv.overdue ? ' · ' + inv.overdue + ' overdue' : '')
        : (inv.count ? 'All paid' : 'None yet'),
      tone: inv.overdue ? 'bad' : (inv.owing ? 'warn' : 'good')
    }) +
    dashTile({
      page: 'reconcile',
      label: 'Bank lines waiting',
      value: String(c.unreconciled),
      note: waitingReceipts
        ? plural(waitingReceipts, 'receipt waiting', 'receipts waiting')
        : (c.unreconciled ? 'In the reconcile queue' : 'Nothing to sort'),
      tone: c.unreconciled ? 'warn' : 'good'
    }) +
    '</div>';

  /* --- Income: what came in, month by month --- */

  const incomeCard = dashCard({
    page: 'income',
    title: 'Income',
    sub: fmt0(c.incomeTotal) + ' this year',
    body: dashColumns(income.points,
      income.undated ? 'Nothing dated to chart — see below.' : 'No income for this year yet.') +
      '<span class="dash-foot">' +
      (income.undated
        ? 'Dated income only — ' + fmt0(income.undated) + ' was entered without a date'
        : 'Reconciled bank lines and paid invoices, by the month they fall in') +
      '</span>'
  });

  /* --- Expenses: the three buckets, as the page itself splits them --- */

  const expensesCard = dashCard({
    page: 'expenses',
    title: 'Expenses',
    sub: fmt0(c.expensesAuto) + ' claimed',
    body: dashBars([
      { label: 'Home Office', value: c.hoClaim },
      { label: 'Vehicle', value: c.vehClaim },
      { label: 'General', value: c.oeClaim }
    ], 'Nothing claimed yet.') +
      '<span class="dash-foot">What you can claim, after each page has taken ' +
      'its business share</span>'
  });

  /* --- Tax: where a year's income actually goes --- */

  const taxCard = dashCard({
    page: 'tax',
    title: 'Tax',
    sub: fmt0(c.tax) + ' to pay',
    body: dashSplit([
      { label: 'Expenses', value: c.expenses, tone: 'tone-soft' },
      { label: 'Tax', value: Math.max(0, c.taxOnGross), tone: 'tone-bad' },
      { label: 'Kept', value: Math.max(0, c.afterTax), tone: 'tone-good' }
    ], 'No income to tax yet.') +
      '<span class="dash-foot">Every dollar that came in, and where it went. ' +
      'Effective rate ' + pct(c.effRate) + '</span>'
  });

  /* --- Invoices and Bills: the same shape, pointing opposite ways --- */

  const invoicesCard = dashCard({
    page: 'invoices',
    title: 'Invoices',
    sub: inv.count ? plural(inv.count, 'invoice', 'invoices') : 'None yet',
    body: dashBars([
      { label: 'Draft', value: inv.draftTotal, count: inv.draft, tone: 'tone-soft' },
      { label: 'Sent', value: inv.sentTotal, count: inv.sent, tone: 'tone-warn' },
      { label: 'Paid', value: inv.paidTotal, count: inv.paid, tone: 'tone-good' }
    ], 'No invoices yet — write one and it shows up here.') +
      '<span class="dash-foot' + (inv.overdue ? ' bad' : '') + '">' +
      (inv.overdue
        ? plural(inv.overdue, 'invoice is', 'invoices are') + ' past the due date · ' +
          fmt0(inv.overdueTotal)
        : (inv.owing ? fmt0(inv.owingTotal) + ' awaiting payment, none of it late'
                     : 'Nothing is waiting on a customer')) +
      '</span>'
  });

  const billsCard = dashCard({
    page: 'bills',
    title: 'Bills',
    sub: bill.count ? plural(bill.count, 'bill', 'bills') : 'None yet',
    body: dashBars([
      { label: 'Awaiting', value: bill.awaitingTotal, count: bill.awaiting, tone: 'tone-warn' },
      { label: 'Overdue', value: bill.overdueTotal, count: bill.overdue, tone: 'tone-bad' },
      { label: 'Paid', value: bill.paidTotal, count: bill.paid, tone: 'tone-good' }
    ], 'No bills yet — drop a PDF on the Bills page.') +
      '<span class="dash-foot' + (bill.overdue ? ' bad' : '') + '">' +
      (bill.overdue
        ? plural(bill.overdue, 'bill is', 'bills are') + ' past the due date · ' +
          fmt0(bill.overdueTotal)
        : (bill.due ? fmt0(bill.dueTotal) + ' to pay, none of it late'
                    : 'Nothing is waiting to be paid')) +
      '</span>'
  });

  /* --- Reconcile: how much of the statement has been dealt with --- */

  const lines = typeof txns === 'function' ? txns().length : 0;
  const sorted = lines - c.unreconciled;

  const reconcileCard = dashCard({
    page: 'reconcile',
    title: 'Reconcile',
    sub: c.unreconciled ? plural(c.unreconciled, 'line waiting', 'lines waiting') : 'All done',
    body: dashSplit([
      { label: 'Sorted', value: sorted, text: String(sorted), tone: 'tone-good' },
      { label: 'Waiting', value: c.unreconciled, text: String(c.unreconciled), tone: 'tone-warn' }
    ], 'No bank lines yet — import a statement to get started.') +
      '<span class="dash-foot">' +
      (lines ? plural(lines, 'line', 'lines') + ' imported or entered' : '') +
      (waitingReceipts
        ? (lines ? ' · ' : '') + plural(waitingReceipts, 'receipt', 'receipts') + ' looking for a line'
        : '') +
      '</span>'
  });

  /* --- Budget: shown, and nothing more. It stays personal. --- */

  const budgetCard = (() => {
    if (typeof budgetFigures !== 'function') return '';
    const b = budgetFigures();
    const per = perLabel(budgetState.entryFreq);

    return dashCard({
      page: 'budget',
      title: 'Budget',
      sub: fmt0(b.net) + ' per ' + per,
      body: dashBars([
        { label: 'Income', value: b.incomeTotal, tone: 'tone-good' },
        { label: 'Outgoings', value: b.expenseTotal, tone: 'tone-warn' }
      ], 'Nothing budgeted yet.') +
        '<span class="dash-foot">Per ' + per + ', and personal — no figure here ' +
        'reaches your tax books</span>'
    });
  })();

  return '' +
    '<div class="page-head"><h1>Dashboard</h1>' +
    '<p>' + esc(state.activeYear) + ' at a glance. Press any card to open the page behind it.</p></div>' +

    tiles +

    '<div class="dash-grid">' +
    billsCard + invoicesCard +
    incomeCard + expensesCard +
    taxCard + reconcileCard +
    budgetCard +
    '</div>';
};
