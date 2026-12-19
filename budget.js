/* Budget — a personal budgeting page, ported from the BudgetPage React
   component into this app's own idiom.

   Deliberately kept apart from the tax books: its own storage key, its own
   state, and no path by which a figure here can reach Income, Expenses, the
   ledger, the Tax page, the income statement or the tax JSON export. It is
   personal, and it stays personal. */

'use strict';

const BUDGET_KEY = 'nz-tax-app/budget';          // never the tax key
const PER_YEAR = { weekly: 52, fortnightly: 26, monthly: 12, annually: 1 };
const SAVINGS_TERMS = ['fortnightly', 'monthly', 'annually'];
const LOAN_FREQS = ['weekly', 'fortnightly', 'monthly'];
const ENTRY_FREQS = ['weekly', 'fortnightly', 'monthly', 'annually'];

const cap = s => String(s).charAt(0).toUpperCase() + String(s).slice(1);
const perLabel = f => (f === 'annually' ? 'year' : f.replace('ly', ''));

/* An amount said at one frequency, said at another. */
const convertFreq = (value, from, to) => num(value) * PER_YEAR[from] / PER_YEAR[to];

/* ------------------------------------------------------------------ *
 * State
 * ------------------------------------------------------------------ */

function defaultBudget() {
  return {
    entryFreq: 'monthly',
    income: [
      { id: newId(), name: 'Salary', value: '5000', checked: true },
      { id: newId(), name: 'Side income', value: '800', checked: true }
    ],
    expenses: [
      { id: newId(), name: 'Rent', value: '1800', checked: true },
      { id: newId(), name: 'Groceries', value: '600', checked: true },
      { id: newId(), name: 'Utilities', value: '250', checked: false }
    ],
    savings: [
      { id: newId(), name: 'Emergency fund', value: '200', freq: 'monthly' }
    ],
    loans: [
      { id: newId(), name: 'Home loan', principal: '400000', rate: '6.5', termYears: '30', freq: 'monthly' }
    ],
    // One table per statement you bring in, each with its own heading.
    expenseSets: [],
    // Text to look for in a Company, and the category to give it.
    rules: []
  };
}

const newExpenseSet = (title, rows) => ({
  id: newId(),
  title: title || 'Expenses',
  collapsed: false,
  rows: rows || []
});

let budgetState = loadBudget();

function loadBudget() {
  try {
    const saved = localStorage.getItem(BUDGET_KEY);
    if (saved) {
      const b = JSON.parse(saved);
      const base = defaultBudget();
      return {
        entryFreq: ENTRY_FREQS.includes(b.entryFreq) ? b.entryFreq : base.entryFreq,
        income: Array.isArray(b.income) ? b.income : base.income,
        expenses: Array.isArray(b.expenses) ? b.expenses : base.expenses,
        savings: Array.isArray(b.savings) ? b.savings : base.savings,
        loans: Array.isArray(b.loans) ? b.loans : base.loans,
        rules: Array.isArray(b.rules) ? b.rules : [],
        expenseSets: Array.isArray(b.expenseSets) ? b.expenseSets
          // Books saved when there was only one, ungrouped list.
          : Array.isArray(b.actuals) && b.actuals.length
            ? [newExpenseSet('Expenses', b.actuals.map(r => ({
              id: r.id || newId(), date: '', company: r.name || '',
              amount: r.value || '', dir: 'debit', type: '', category: ''
            })))]
            : []
      };
    }
  } catch (e) { /* fall through to a fresh budget */ }
  return defaultBudget();
}

function saveBudget() {
  try { localStorage.setItem(BUDGET_KEY, JSON.stringify(budgetState)); } catch (e) { /* private mode */ }
  if (typeof syncSoon === 'function') syncSoon();
}

function budgetAt(path) {
  return path.split('.').reduce((o, k) => (o == null ? o : o[k]), budgetState);
}

function setBudgetPath(path, value) {
  const keys = path.split('.');
  let node = budgetState;
  for (let i = 0; i < keys.length - 1; i++) node = node[keys[i]];
  node[keys[keys.length - 1]] = value;
  saveBudget();
}

/* ------------------------------------------------------------------ *
 * Loans
 * ------------------------------------------------------------------ */

function loanStats(loan) {
  const principal = num(loan.principal);
  const perYear = PER_YEAR[loan.freq] || 12;
  const n = Math.max(1, Math.round(num(loan.termYears) * perYear));
  const i = num(loan.rate) / 100 / perYear;
  const payment = i === 0 ? principal / n : (principal * i) / (1 - Math.pow(1 + i, -n));
  const totalPaid = payment * n;
  return { payment, n, totalPaid, totalInterest: totalPaid - principal, perYear };
}

/* Every loan's repayments as one monthly figure, so a budget line can be
   linked to "what the mortgage costs me". */
const mortgageMonthlyEquiv = loans =>
  (loans || []).reduce((a, l) => {
    const { payment, perYear } = loanStats(l);
    return a + payment * perYear / 12;
  }, 0);

/* ------------------------------------------------------------------ *
 * Linked fields
 *
 * A row can hold a typed figure, or be worked out from other rows:
 *   { type: 'sum', ids: [...] }  — those fields added up
 *   { type: 'mortgage' }         — the loan repayments
 * A row that ends up depending on itself resolves to zero rather than
 * spinning.
 * ------------------------------------------------------------------ */

function resolveLedger(rows, ctx) {
  const items = (rows || []).filter(r => r.type !== 'subtotal');
  const byId = new Map(items.map(r => [r.id, r]));
  const cache = new Map();

  const resolve = (row, stack) => {
    if (cache.has(row.id)) return cache.get(row.id);
    if (stack.has(row.id)) return 0;                    // a loop
    stack.add(row.id);

    let v;
    const link = row.link;
    if (link && link.type === 'mortgage') {
      v = convertFreq(ctx.mortgageMonthly, 'monthly', ctx.entryFreq);
    } else if (link && link.type === 'expenseSet') {
      v = (ctx.setTotals && ctx.setTotals[link.setId]) || 0;
    } else if (link && link.type === 'sum') {
      v = (link.ids || []).reduce((a, id) => {
        const other = byId.get(id);
        return other ? a + resolve(other, stack) : a;
      }, 0);
    } else {
      v = amt(row.value);                               // sums like 520*46 work here too
    }

    stack.delete(row.id);
    cache.set(row.id, v);
    return v;
  };

  const map = {};
  for (const r of items) map[r.id] = resolve(r, new Set());
  return map;
}

/* Everything the page needs, worked out once per draw. */
function budgetFigures() {
  const b = budgetState;
  const mortgageMonthly = mortgageMonthlyEquiv(b.loans);
  const setTotals = {};
  for (const set of b.expenseSets || []) {
    setTotals[set.id] = setTotal(set);
  }
  const ctx = { mortgageMonthly, entryFreq: b.entryFreq, setTotals };

  const incomeRes = resolveLedger(b.income, ctx);
  const expenseRes = resolveLedger(b.expenses, ctx);

  const incomeItems = b.income.filter(r => r.type !== 'subtotal');
  const expenseItems = b.expenses.filter(r => r.type !== 'subtotal');

  const incomeTotal = incomeItems.reduce((a, r) => a + (incomeRes[r.id] || 0), 0);
  const expenseTotal = expenseItems.reduce((a, r) => a + (expenseRes[r.id] || 0), 0);
  const selectedIncome = incomeItems.filter(r => r.checked).reduce((a, r) => a + (incomeRes[r.id] || 0), 0);
  const selectedExpense = expenseItems.filter(r => r.checked).reduce((a, r) => a + (expenseRes[r.id] || 0), 0);

  return {
    mortgageMonthly, ctx,
    incomeRes, expenseRes,
    incomeItems, expenseItems,
    incomeTotal, expenseTotal,
    net: incomeTotal - expenseTotal,
    selectedNet: selectedIncome - selectedExpense
  };
}

/* ------------------------------------------------------------------ *
 * Drawing the page
 * ------------------------------------------------------------------ */

let budgetMenu = null;          // "<list>:<row id>" of the open ⋮ menu
let budgetNotice = null;        // { text, error, undo }
let budgetUndo = null;          // snapshot taken before an import

const bAmount = (path, value) =>
  '<span class="b-money"><span class="b-sign">$</span>' +
  '<input class="cell amount b-value" type="text" inputmode="decimal" data-amount data-bpath="' +
  path + '" value="' + esc(value == null ? '' : value) + '" placeholder="0.00"></span>';

const bGrip = () =>
  '<td class="grip-cell"><span class="grip" data-grip title="Drag to reorder">' +
  '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">' +
  '<circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/>' +
  '<circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/>' +
  '<circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg></span></td>';

function linkLabel(row) {
  if (!row.link) return '';
  if (row.link.type === 'mortgage') return 'loan repayments';
  if (row.link.type === 'expenseSet') {
    const set = (budgetState.expenseSets || []).find(x => x.id === row.link.setId);
    return 'total of ' + (set ? (set.title || 'an expense table') : 'a table since removed');
  }
  if (row.link.type === 'sum') {
    const n = (row.link.ids || []).length;
    return n + ' field' + (n === 1 ? '' : 's') + ' added up';
  }
  return '';
}

/* The ⋮ panel on an Income / Outgoings / Expenses row. */
function ledgerMenu(list, row, items) {
  const others = items.filter(o => o.id !== row.id);
  const ids = row.link && row.link.type === 'sum' ? (row.link.ids || []) : [];

  return '<div class="b-menu">' +
    '<button type="button" class="b-opt' + (!row.link ? ' on' : '') +
    '" data-blink="' + list + '|' + row.id + '|none">Enter it myself</button>' +
    '<button type="button" class="b-opt' + (row.link && row.link.type === 'mortgage' ? ' on' : '') +
    '" data-blink="' + list + '|' + row.id + '|mortgage">Use the loan repayments</button>' +
    (list === 'expenses' && (budgetState.expenseSets || []).length
      ? '<div class="b-menu-label">Follow an expense table</div>' +
        budgetState.expenseSets.map(set =>
          '<button type="button" class="b-opt' +
          (row.link && row.link.type === 'expenseSet' && row.link.setId === set.id ? ' on' : '') +
          '" data-bsetlink="' + list + '|' + row.id + '|' + set.id + '">' +
          esc(set.title || 'Expenses') + '</button>').join('')
      : '') +
    '<div class="b-menu-label">Add up other fields</div>' +
    '<div class="b-menu-list">' +
    (others.length
      ? others.map(o =>
        '<label class="b-check"><input type="checkbox" data-bsum="' + list + '|' + row.id + '|' + o.id + '"' +
        (ids.includes(o.id) ? ' checked' : '') + '><span>' + esc(o.name || 'Untitled') + '</span></label>').join('')
      : '<em class="b-menu-empty">Nothing else here yet</em>') +
    '</div></div>';
}

function ledgerColumn(opts) {
  const list = opts.list;
  const rows = budgetState[list] || [];
  const f = opts.figures;
  const resolved = opts.resolved;
  const val = r => resolved[r.id] || 0;

  const items = rows.filter(r => r.type !== 'subtotal');
  const total = items.reduce((a, r) => a + val(r), 0);
  const selected = items.filter(r => r.checked).reduce((a, r) => a + val(r), 0);
  const anyChecked = items.some(r => r.checked);

  /* Each subtotal divider adds up the rows since the one before it. */
  const sectionSum = {};
  let running = 0;
  for (const r of rows) {
    if (r.type === 'subtotal') { sectionSum[r.id] = running; running = 0; }
    else running += val(r);
  }

  const body = rows.map((row, i) => {
    const key = list + ':' + row.id;
    const open = budgetMenu === key;

    if (row.type === 'subtotal') {
      return '<tr class="b-row b-sub" data-drag-row="' + i + '">' + bGrip() +
        '<td colspan="2"><input class="cell b-name b-sub-name" type="text" data-bpath="' + list + '.' + i +
        '.name" value="' + esc(row.name || '') + '" placeholder="Subtotal"></td>' +
        '<td class="num b-sub-amount">' + fmt(sectionSum[row.id] || 0) + '</td>' +
        '<td class="act" colspan="2"><button type="button" class="rm" data-brow-remove="' + list + '|' + i +
        '" title="Remove subtotal">×</button></td></tr>';
    }

    return '<tr class="b-row' + (row.link ? ' b-linked' : '') + '" data-drag-row="' + i + '">' + bGrip() +
      '<td class="mid"><input type="checkbox" data-bpath="' + list + '.' + i + '.checked"' +
      (row.checked ? ' checked' : '') + ' title="Include in the selected total"></td>' +
      '<td><input class="cell b-name" type="text" data-bpath="' + list + '.' + i + '.name" value="' +
      esc(row.name || '') + '" placeholder="Field"></td>' +
      '<td class="num">' +
      (row.link
        ? '<span class="b-linked-value" title="' + esc(linkLabel(row)) + '">' + fmt(val(row)) + '</span>'
        : bAmount(list + '.' + i + '.value', row.value)) +
      '</td>' +
      '<td class="act b-menu-cell">' +
      '<button type="button" class="rm b-menu-btn' + (row.link ? ' on' : '') + (open ? ' open' : '') +
      '" data-bmenu="' + key + '" title="Where this figure comes from">⋮</button>' +
      (open ? ledgerMenu(list, row, items) : '') +
      '</td>' +
      '<td class="act"><button type="button" class="rm" data-brow-remove="' + list + '|' + i +
      '" title="Remove row">×</button></td></tr>';
  }).join('');

  return '<div class="card b-col' + (opts.wide ? ' b-wide' : '') + '"><div class="card-head">' +
    '<h2 class="' + opts.tone + '">' + esc(opts.title) + '</h2>' +
    '<span class="sub">' + esc(opts.subtitle || ('per ' + perLabel(budgetState.entryFreq))) + '</span></div>' +

    '<div class="card-body tight"><table class="b-table"><tbody data-drag-budget="' + list + '">' +
    (body || '<tr><td colspan="6" class="empty">Nothing here yet.</td></tr>') +
    '</tbody></table></div>' +

    '<div class="b-col-actions">' +
    '<button type="button" class="add" data-badd="' + list + '">+ Add row</button>' +
    '<button type="button" class="add" data-bsubtotal="' + list + '">+ Add subtotal</button>' +
    (opts.importLabel
      ? '<button type="button" class="add b-import" data-bimport-actuals>' + esc(opts.importLabel) + '</button>'
      : '') +
    '</div>' +

    '<div class="lines b-totals">' +
    (anyChecked
      ? '<div class="line sub"><span class="lbl">Total (selected)</span><span class="fill"></span>' +
        '<span class="val">' + fmt(selected) + '</span></div>'
      : '') +
    '<div class="line total"><span class="lbl">Total</span><span class="fill"></span>' +
    '<span class="val">' + fmt(total) + '</span></div>' +
    '</div></div>';
}

/* ---- the savings column ---- */

const savingsLink = row => row.link || (row.computed ? { type: 'netSelected' } : null);

function savingsBase(link, f) {
  if (!link) return 0;
  if (link.type === 'net') return f.net;
  if (link.type === 'netSelected') return f.selectedNet;
  if (link.type === 'custom') {
    const inc = (link.incomeIds || []).reduce((a, id) => a + (f.incomeRes[id] || 0), 0);
    const exp = (link.expenseIds || []).reduce((a, id) => a + (f.expenseRes[id] || 0), 0);
    return inc - exp;
  }
  return 0;
}

const savingsBadge = link =>
  !link ? ''
    : link.type === 'net' ? 'income − outgoings'
      : link.type === 'netSelected' ? 'selected income − outgoings'
        : link.type === 'custom'
          ? (link.incomeIds || []).length + ' in − ' + (link.expenseIds || []).length + ' out'
          : '';

function savingsMenu(row, link, f) {
  const pick = (kind, list) =>
    '<div class="b-menu-sublabel">' + (kind === 'income' ? 'Income (add)' : 'Outgoings (take off)') + '</div>' +
    '<div class="b-menu-list">' +
    (list.length
      ? list.map(o => {
        const on = link && link.type === 'custom' &&
          ((kind === 'income' ? link.incomeIds : link.expenseIds) || []).includes(o.id);
        return '<label class="b-check"><input type="checkbox" data-bsavecustom="' + row.id + '|' + kind + '|' + o.id +
          '"' + (on ? ' checked' : '') + '><span>' + esc(o.name || 'Untitled') + '</span></label>';
      }).join('')
      : '<em class="b-menu-empty">Nothing here yet</em>') +
    '</div>';

  return '<div class="b-menu">' +
    '<button type="button" class="b-opt' + (!link ? ' on' : '') +
    '" data-bsavelink="' + row.id + '|none">Enter it myself</button>' +
    '<div class="b-menu-label">Work it out from</div>' +
    '<button type="button" class="b-opt' + (link && link.type === 'net' ? ' on' : '') +
    '" data-bsavelink="' + row.id + '|net">Income − Outgoings</button>' +
    '<button type="button" class="b-opt' + (link && link.type === 'netSelected' ? ' on' : '') +
    '" data-bsavelink="' + row.id + '|netSelected">Just the ticked rows</button>' +
    '<div class="b-menu-label">Particular fields</div>' +
    pick('income', f.incomeItems) + pick('expense', f.expenseItems) +
    '</div>';
}

function savingsColumn(f) {
  const freq = budgetState.entryFreq;

  const head = '<tr><th class="b-sv-name">Item</th>' +
    SAVINGS_TERMS.map(t => '<th class="num">' + cap(t) + '</th>').join('') + '</tr>';

  const netRow = '<tr class="b-sv-net"><td>Income − Outgoings</td>' +
    SAVINGS_TERMS.map(t => {
      const v = convertFreq(f.net, freq, t);
      return '<td class="num ' + (v >= 0 ? 'pos' : 'neg') + '">' + fmt(v) + '</td>';
    }).join('') + '</tr>';

  const rows = budgetState.savings.map((row, i) => {
    const link = savingsLink(row);
    const open = budgetMenu === 'savings:' + row.id;

    return '<tr class="' + (link ? 'b-sv-linked' : '') + '">' +
      '<td class="b-sv-name"><input class="cell b-name" type="text" data-bpath="savings.' + i +
      '.name" value="' + esc(row.name || '') + '" placeholder="' + (link ? 'Savings' : 'Goal') + '">' +
      '<div class="b-sv-controls">' +
      (link
        ? '<span class="b-sv-badge">' + esc(savingsBadge(link)) + '</span>'
        : bAmount('savings.' + i + '.value', row.value) +
          '<select class="cell select b-sv-freq" data-bpath="savings.' + i + '.freq">' +
          SAVINGS_TERMS.map(t => '<option value="' + t + '"' + (row.freq === t ? ' selected' : '') + '>' +
            cap(t) + '</option>').join('') + '</select>') +
      '<span class="b-menu-cell">' +
      '<button type="button" class="rm b-menu-btn' + (link ? ' on' : '') + (open ? ' open' : '') +
      '" data-bmenu="savings:' + row.id + '" title="Where this figure comes from">⋮</button>' +
      (open ? savingsMenu(row, link, f) : '') + '</span>' +
      '<button type="button" class="rm" data-bsave-remove="' + i + '" title="Remove">×</button>' +
      '</div></td>' +
      SAVINGS_TERMS.map(t => {
        const v = link ? convertFreq(savingsBase(link, f), freq, t) : convertFreq(row.value, row.freq || freq, t);
        return '<td class="num ' + (link ? (v >= 0 ? 'pos' : 'neg') : '') + '">' + fmt(v) + '</td>';
      }).join('') + '</tr>';
  }).join('');

  return '<div class="card b-col"><div class="card-head"><h2 class="b-tone-accent">Savings</h2>' +
    '<span class="sub">follows income − outgoings</span></div>' +
    '<div class="card-body tight"><div class="table-scroll">' +
    '<table class="b-table b-savings"><thead>' + head + '</thead>' +
    '<tbody>' + netRow + rows + '</tbody></table></div></div>' +
    '<div class="b-col-actions"><button type="button" class="add" data-bsave-add>+ New savings</button></div>' +
    '</div>';
}

/* ---- the expense tables ---- */

/* Give a row its category from the first rule whose text appears in the
   company name. Rows you have already categorised are left alone. */
function budgetRuleFor(company) {
  const hay = String(company || '').toLowerCase();
  if (!hay.trim()) return null;
  return (budgetState.rules || []).find(r =>
    r.match && String(r.match).trim() && r.category &&
    hay.includes(String(r.match).toLowerCase())) || null;
}

function applyBudgetRules(rows, overwrite) {
  let n = 0;
  for (const r of rows || []) {
    if (!overwrite && String(r.category || '').trim()) continue;
    const rule = budgetRuleFor(r.company);
    if (rule) { r.category = rule.category; n++; }
  }
  return n;
}



/* A credit — a refund, say — is shown in brackets and comes off the total. */
const rowSigned = r => (r.dir === 'credit' ? -1 : 1) * amt(r.amount);
const setTotal = set => (set.rows || []).reduce((a, r) => a + rowSigned(r), 0);

/* Every category already in use, offered as you type. */
function budgetCategories() {
  const seen = new Set();
  for (const set of budgetState.expenseSets || []) {
    for (const r of set.rows || []) {
      const c = String(r.category || '').trim();
      if (c) seen.add(c);
    }
  }
  return [...seen].sort();
}

/* What each table is filtered by. Deliberately not saved — a filter you
   forgot about would look like missing transactions. */
const expenseSearch = {};

/* Everything on a row, as one lowercase string to look through. */
const rowHaystack = r => [
  r.company, r.type, r.category, r.dir || 'debit',
  r.date ? niceDate(r.date) : '', r.date, r.amount
].join(' ').toLowerCase();

function expenseSet(set, si) {
  const open = !set.collapsed;
  const query = String(expenseSearch[set.id] || '').trim().toLowerCase();

  /* Keep each row's real position so editing a filtered view still writes
     back to the right transaction. */
  const entries = (set.rows || []).map((r, i) => ({ r, i }));
  const shown = query ? entries.filter(e => rowHaystack(e.r).includes(query)) : entries;
  const shownTotal = shown.reduce((a, e) => a + rowSigned(e.r), 0);

  const rows = shown.map(({ r, i }) => {
    const path = 'expenseSets.' + si + '.rows.' + i + '.';
    return '<tr>' +
      '<td><input class="cell" type="date" data-bpath="' + path + 'date" value="' + esc(r.date || '') + '"></td>' +
      '<td><input class="cell" type="text" data-bpath="' + path + 'company" value="' + esc(r.company || '') +
      '" placeholder="Company"></td>' +
      '<td class="num' + (r.dir === 'credit' ? ' b-credit' : '') + '">' +
      bAmount(path + 'amount', r.amount) + '</td>' +
      '<td><select class="cell select" data-bpath="' + path + 'dir">' +
      '<option value="debit"' + (r.dir === 'credit' ? '' : ' selected') + '>Debit</option>' +
      '<option value="credit"' + (r.dir === 'credit' ? ' selected' : '') + '>Credit</option>' +
      '</select></td>' +
      '<td><input class="cell" type="text" data-bpath="' + path + 'type" value="' + esc(r.type || '') +
      '" placeholder="—"></td>' +
      '<td><input class="cell" type="text" list="bCats" data-bpath="' + path + 'category" value="' +
      esc(r.category || '') + '" placeholder="—"></td>' +
      '<td class="act"><button type="button" class="rm" data-bexp-row-remove="' + si + '|' + i +
      '" title="Remove row">×</button></td></tr>';
  }).join('');

  return '<div class="card b-set"><div class="card-head">' +
    '<button type="button" class="caret' + (open ? ' open' : '') + '" data-bexp-toggle="' + si +
    '" title="' + (open ? 'Collapse' : 'Expand') + '">' +
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></button>' +
    '<input class="cell b-set-title" type="text" data-bpath="expenseSets.' + si +
    '.title" value="' + esc(set.title || '') + '" placeholder="Heading">' +
    '<span class="sub">' +
    (query ? shown.length + ' of ' + entries.length : entries.length + ' row' +
      (entries.length === 1 ? '' : 's')) + '</span>' +
    '<div class="spacer"></div>' +
    (open
      ? '<span class="b-search">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
        'stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>' +
        '<input type="text" class="cell" data-bsearch="' + set.id + '" value="' + esc(expenseSearch[set.id] || '') +
        '" placeholder="Search" aria-label="Search this table">' +
        (query ? '<button type="button" class="rm b-search-clear" data-bsearch-clear="' + set.id +
          '" title="Clear search">×</button>' : '') +
        '</span>'
      : '') +
    '<button type="button" class="rm" data-bexp-remove="' + si + '" title="Remove this table">×</button>' +
    '</div>' +

    (open
      ? '<div class="card-body tight"><div class="table-scroll"><table class="b-table b-expenses">' +
        '<thead><tr><th style="width:140px">Date</th><th>Company</th>' +
        '<th class="num" style="width:130px">Amount</th><th style="width:110px">In / out</th>' +
        '<th style="width:17%">Type</th><th style="width:17%">Category</th><th></th></tr></thead>' +
        '<tbody>' + (rows || '<tr><td colspan="7" class="empty">' +
          (query ? 'Nothing matches “' + esc(query) + '”.' : 'Nothing in this table yet.') +
          '</td></tr>') +
        '</tbody></table></div></div>' +
        '<div class="b-col-actions">' +
        '<button type="button" class="add" data-bexp-add-row="' + si + '">+ Add row</button>' +
        ((set.rows || []).length
          ? '<button type="button" class="add b-clear" data-bexp-clear="' + si + '">Clear all</button>'
          : '') +
        '</div>'
      : '') +

    /* The total stands on its own at the foot, so a collapsed table is
       still a heading and a figure. */
    '<div class="b-set-total">' +
    '<span class="lbl">' + (query && open ? 'Matching “' + esc(query) + '”' : 'Total') + '</span>' +
    (query && open ? '<span class="b-of">of ' + fmt(setTotal(set)) + '</span>' : '') +
    '<span class="fill"></span>' +
    '<span class="val">' + fmt(query && open ? shownTotal : setTotal(set)) + '</span></div>' +
    '</div>';
}

function expensesSection() {
  const sets = budgetState.expenseSets || [];
  const grand = sets.reduce((a, set) => a + setTotal(set), 0);

  return '<div class="b-expenses-head">' +
    '<h2>Expenses</h2>' +
    '<span class="sub">what you actually spent</span>' +
    '<div class="spacer"></div>' +
    (sets.length > 1 ? '<span class="b-grand">All tables <strong>' + fmt(grand) + '</strong></span>' : '') +
    '<button type="button" class="mini primary" data-bimport-actuals>⬆ Import bank CSV</button>' +
    '<button type="button" class="mini" data-bexp-add-set>+ Empty table</button>' +
    '</div>' +
    '<datalist id="bCats">' +
    budgetCategories().map(c => '<option value="' + esc(c) + '"></option>').join('') + '</datalist>' +
    (sets.length
      ? sets.map(expenseSet).join('')
      : '<div class="card"><div class="card-body"><p class="note" style="margin:0">' +
        'Nothing here yet. Import a bank CSV and it becomes a table of its own, which you can name ' +
        'and collapse. Import another and it gets its own table alongside.</p></div></div>');
}

/* The Budget tab of Settings. */
function budgetRulesPanel() {
  const rows = (budgetState.rules || []).map((r, i) =>
    '<tr>' +
    '<td><input class="cell" type="text" data-brule="' + i + '.match" value="' + esc(r.match || '') +
    '" placeholder="e.g. NEW WORLD"></td>' +
    '<td><input class="cell" type="text" list="bCatsAll" data-brule="' + i + '.category" value="' +
    esc(r.category || '') + '" placeholder="e.g. Groceries"></td>' +
    '<td class="act">' +
    (String(r.match || '').trim() && String(r.category || '').trim()
      ? '' : '<span class="rule-idle" title="Needs both a company and a category">unused</span>') +
    '<button type="button" class="rm" data-brule-remove="' + i + '" title="Delete rule">×</button></td>' +
    '</tr>').join('');

  return '<div class="card"><div class="card-head"><h2>Budget Categories</h2>' +
    '<span class="sub">Naming what you spend on, in the Budget page</span><div class="spacer"></div>' +
    '<button type="button" class="mini" data-brules-apply>Apply to every table</button></div>' +
    '<div class="card-body tight"><table>' +
    '<thead><tr><th style="width:44%">When the company contains</th><th>Call it</th><th></th></tr></thead>' +
    '<tbody>' + (rows ||
      '<tr><td colspan="3" class="empty">No rules yet. Add one and imported transactions ' +
      'get their category filled in for you.</td></tr>') + '</tbody></table></div>' +
    '<datalist id="bCatsAll">' +
    budgetCategories().map(c => '<option value="' + esc(c) + '"></option>').join('') + '</datalist>' +
    '<button type="button" class="add" data-brule-add>+ Add rule</button></div>';
}

/* ---- the loan calculator ---- */

function mortgagePanel() {
  const loans = budgetState.loans || [];
  const computed = loans.map(l => Object.assign({ loan: l }, loanStats(l)));
  const totalPrincipal = computed.reduce((a, c) => a + num(c.loan.principal), 0);
  const totalInterest = computed.reduce((a, c) => a + c.totalInterest, 0);
  const totalPaid = computed.reduce((a, c) => a + c.totalPaid, 0);
  const fortnightly = computed.reduce((a, c) => a + c.payment * c.perYear / 26, 0);

  const rows = computed.map(({ loan, payment, totalInterest: ti, totalPaid: tp }, i) =>
    '<tr>' +
    '<td><input class="cell b-name" type="text" data-bpath="loans.' + i + '.name" value="' +
    esc(loan.name || '') + '" placeholder="Loan"></td>' +
    '<td class="num">' + bAmount('loans.' + i + '.principal', loan.principal) + '</td>' +
    '<td class="num"><input class="cell amount b-small" type="text" inputmode="decimal" data-bpath="loans.' + i +
    '.rate" value="' + esc(loan.rate) + '"></td>' +
    '<td class="num"><input class="cell amount b-small" type="text" inputmode="decimal" data-bpath="loans.' + i +
    '.termYears" value="' + esc(loan.termYears) + '"></td>' +
    '<td><select class="cell select" data-bpath="loans.' + i + '.freq">' +
    LOAN_FREQS.map(x => '<option value="' + x + '"' + (loan.freq === x ? ' selected' : '') + '>' +
      cap(x) + '</option>').join('') + '</select></td>' +
    '<td class="num b-strong">' + fmt(payment) + '<small> /' + perLabel(loan.freq) + '</small></td>' +
    '<td class="num">' + fmt0(ti) + '</td>' +
    '<td class="num">' + fmt0(tp) + '</td>' +
    '<td class="act"><button type="button" class="rm" data-bloan-remove="' + i + '" title="Remove loan">×</button></td>' +
    '</tr>').join('');

  const card = (label, value, cls) =>
    '<div class="b-card"><span class="b-card-label">' + label + '</span>' +
    '<span class="b-card-value' + (cls ? ' ' + cls : '') + '">' + value + '</span></div>';

  return '<div class="card"><div class="card-head"><h2>Mortgage &amp; Loans</h2>' +
    '<div class="spacer"></div>' +
    '<button type="button" class="mini" data-bloan-add>+ Add loan</button></div>' +

    '<div class="card-body tight"><div class="table-scroll"><table class="b-table b-loans">' +
    '<thead><tr><th>Loan</th><th class="num">Amount</th><th class="num">Rate %</th>' +
    '<th class="num">Term (yrs)</th><th>Frequency</th><th class="num">Payment</th>' +
    '<th class="num">Total interest</th><th class="num">Total paid</th><th></th></tr></thead>' +
    '<tbody>' + (rows || '<tr><td colspan="9" class="empty">No loans yet.</td></tr>') + '</tbody>' +
    '<tfoot><tr><td class="label">Totals</td><td class="num">' + fmt0(totalPrincipal) + '</td>' +
    '<td colspan="3"></td><td class="num">' + fmt(fortnightly) + '<small> /fortnight</small></td>' +
    '<td class="num">' + fmt0(totalInterest) + '</td><td class="num">' + fmt0(totalPaid) + '</td><td></td></tr></tfoot>' +
    '</table></div></div>' +

    '<div class="card-body b-cards">' +
    card('Total borrowed', fmt0(totalPrincipal)) +
    card('Repayments, fortnightly equivalent', fmt(fortnightly)) +
    card('Total interest', fmt0(totalInterest), 'neg') +
    card('Total paid over the term', fmt0(totalPaid)) +
    '</div></div>';
}

/* ---- the page ---- */

/* Three jobs on one page: the budget itself, what was actually spent,
   and the loans. They are read at different times and the page was long
   enough that the bottom two were out of sight, so they get a tab each.
   Held for the session only, like the tabs on Reconcile. */
const BUDGET_TABS = [['budget', 'Budget'], ['expenses', 'Expenses'], ['mortgage', 'Mortgage']];
let budgetTab = 'budget';

pages.budget = function () {
  const f = budgetFigures();
  const sets = budgetState.expenseSets || [];
  const spent = sets.reduce((a, set) => a + setTotal(set), 0);
  const owing = (budgetState.loans || []).reduce((a, l) => a + num(l.principal), 0);

  const tabFigure = {
    budget: (f.net < 0 ? '−' : '+') + fmt(Math.abs(f.net)) + ' a month',
    expenses: sets.length ? fmt(spent) : 'nothing imported',
    mortgage: (budgetState.loans || []).length ? fmt(owing) + ' owing' : 'no loans yet'
  };

  const tabs = '<div class="tabs" role="tablist">' + BUDGET_TABS.map(([key, label]) =>
    '<button type="button" class="tab" role="tab" data-budget-tab="' + key + '"' +
    (key === budgetTab ? ' aria-selected="true"' : '') + '>' +
    '<span class="tab-label">' + label + '</span>' +
    '<span class="tab-figure">' + esc(tabFigure[key]) + '</span></button>').join('') + '</div>';

  const notice = budgetNotice
    ? '<div class="b-notice' + (budgetNotice.error ? ' error' : '') + '">' +
      '<span>' + esc(budgetNotice.text) + '</span>' +
      (budgetNotice.undo ? '<button type="button" class="mini" data-bundo>Undo</button>' : '') +
      '<button type="button" class="rm" data-bdismiss title="Dismiss">×</button></div>'
    : '';

  const head = '<div class="page-head"><h1>Budget</h1>' +
    '<p>Your personal budget. Kept entirely separate from your tax books — nothing here ' +
    'reaches your income, expenses or the tax you owe.</p></div>' + tabs;

  if (budgetTab === 'expenses') return head + notice + expensesSection();
  if (budgetTab === 'mortgage') return head + notice + mortgagePanel();

  return '' + head +

    '<div class="b-bar">' +
    '<label class="b-freq">Amounts entered' +
    '<select class="cell select bordered" data-bpath="entryFreq">' +
    ENTRY_FREQS.map(x => '<option value="' + x + '"' + (budgetState.entryFreq === x ? ' selected' : '') + '>' +
      cap(x) + '</option>').join('') + '</select></label>' +
    '<div class="spacer"></div>' +
    '<button type="button" class="mini" data-bimport-budget>Import a budget CSV</button>' +
    '<button type="button" class="mini ghost-danger" data-breset>Reset budget</button>' +
    '<input type="file" id="budgetFile" accept=".csv,.txt,.tsv,text/csv" hidden>' +
    '</div>' +

    notice +

    '<div class="b-columns">' +
    ledgerColumn({ list: 'income', title: 'Income', tone: 'b-tone-pos', figures: f, resolved: f.incomeRes }) +
    ledgerColumn({ list: 'expenses', title: 'Outgoings', tone: 'b-tone-neg', figures: f, resolved: f.expenseRes }) +
    savingsColumn(f) +
    '</div>';
};

/* ------------------------------------------------------------------ *
 * Reading a budget out of a spreadsheet export
 *
 * The original leaned on SheetJS for .xlsx. This app has no build step
 * and no dependencies, so it reads CSV with the parser already here —
 * the same one the bank import uses.
 * ------------------------------------------------------------------ */

const HEADER_WORDS = new Set(['field', 'fields', 'value', 'values', 'amount', 'amounts', 'name',
  'item', 'items', 'description', 'desc', 'category', 'categories', 'type', 'section', 'budget',
  'notes', 'frequency', 'freq', 'term', 'period', 'monthly', '$']);

/* Roll-up rows, so a "Total" line is not imported as a line item. */
const SUMMARY_RE = /^(total|subtotal|sub-total|net|balance|surplus|deficit|sum)\b/i;

const normWord = t => String(t).toLowerCase().replace(/[^a-z]/g, '');

/* Loose — for a row that is only a heading, e.g. "EXPENSES". */
function detectSection(t) {
  const s = String(t).toLowerCase();
  if (/saving/.test(s)) return 'savings';
  if (/expense|spending|outgoing|cost|bill|debit/.test(s)) return 'expenses';
  if (/income|salary|wage|earning|revenue|credit/.test(s)) return 'income';
  return null;
}

/* Strict — inside a data row, so "Income protection" is not misread. */
function detectSectionExact(t) {
  const w = normWord(t);
  if (['saving', 'savings'].includes(w)) return 'savings';
  if (['expense', 'expenses', 'spending', 'outgoings', 'outgoing'].includes(w)) return 'expenses';
  if (['income', 'incomes'].includes(w)) return 'income';
  return null;
}

function detectFreq(t) {
  const s = String(t).toLowerCase();
  if (/fortnight|bi-?week|every two week/.test(s)) return 'fortnightly';
  if (/month/.test(s)) return 'monthly';
  if (/annual|yearly|year|p\.?a\.?\b/.test(s)) return 'annually';
  if (/week/.test(s)) return 'weekly';
  return null;
}

const isNumericCell = c => {
  const cleaned = String(c == null ? '' : c).replace(/[$,\s%]/g, '');
  return cleaned !== '' && !isNaN(Number(cleaned));
};
const toNumCell = c => Number(String(c == null ? '' : c).replace(/[$,\s%]/g, '')) || 0;

function parseBudgetRows(rows, entryFreq) {
  const income = [], expenses = [], savings = [];
  let current = 'income';

  for (const raw of rows) {
    if (!Array.isArray(raw)) continue;
    const cells = raw.slice();
    while (cells.length && String(cells[cells.length - 1]).trim() === '') cells.pop();
    if (!cells.length) continue;

    const textCells = cells.filter(c => typeof c === 'string' && c.trim() !== '' && !isNumericCell(c));
    const numCells = cells.filter(isNumericCell);

    // A row of column headings — skip.
    if (!numCells.length && textCells.length &&
        textCells.every(c => HEADER_WORDS.has(normWord(c)))) continue;

    // A heading on its own — switch section.
    if (!numCells.length) {
      const sec = detectSection(textCells.join(' '));
      if (sec) current = sec;
      continue;
    }

    const value = toNumCell(numCells[numCells.length - 1]);
    const rowSection = textCells.map(detectSectionExact).find(Boolean);
    const rowFreq = textCells.map(detectFreq).find(Boolean);
    const nameParts = textCells.filter(c =>
      !detectSectionExact(c) &&
      !(detectFreq(c) && normWord(c).length <= 12 && /^[a-z./ ]+$/i.test(c.trim())));
    const name = nameParts.join(' ').replace(/\s+/g, ' ').trim();
    if (!name || SUMMARY_RE.test(name)) continue;

    const section = rowSection || current;
    if (section === 'savings') {
      savings.push({ id: newId(), name, value: String(value),
        freq: rowFreq && rowFreq !== 'weekly' ? rowFreq : entryFreq });
    } else if (section === 'expenses') {
      expenses.push({ id: newId(), name, value: String(value), checked: false });
    } else {
      income.push({ id: newId(), name, value: String(value), checked: false });
    }
  }
  return { income, expenses, savings };
}

/* Read a bank statement into one row per transaction: when, who, how much,
   what kind of transaction the bank called it, and a category you fill in. */
function parseStatement(rows) {
  if (!rows || !rows.length) return [];
  const lower = c => String(c == null ? '' : c).trim().toLowerCase();
  const cell = (row, i) => (i >= 0 ? String(row[i] == null ? '' : row[i]).trim() : '');

  let headerIdx = -1;
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    if ((rows[i] || []).map(lower).some(c => /amount|debit|credit|withdraw|deposit|paid out|paid in/.test(c))) {
      headerIdx = i;
      break;
    }
  }
  const header = headerIdx >= 0 ? (rows[headerIdx] || []).map(lower) : [];
  const find = re => header.findIndex(h => re.test(h));

  /* Banks name the payee column a dozen different ways; take the best on offer. */
  let companyCol = -1;
  for (const re of [/payee/, /other party/, /merchant/, /^details$/, /description/,
                    /particular/, /narrat/, /^reference$/, /memo/]) {
    companyCol = find(re);
    if (companyCol >= 0) break;
  }

  const dateCol = find(/date/);
  const typeCol = find(/type/);
  const debitCol = find(/debit|withdraw|paid out|money out/);
  const creditCol = find(/credit|deposit|paid in|money in/);
  const amountCol = debitCol >= 0 ? -1 : find(/amount|value/);

  const tidy = s2 => String(s2 || '')
    .replace(/\s+/g, ' ')
    .replace(/\b\d{6,}\b/g, '')          // long card and reference numbers
    .trim();

  const data = headerIdx >= 0 ? rows.slice(headerIdx + 1) : rows;
  const out = [];

  for (const raw of data) {
    if (!Array.isArray(raw) || !raw.length) continue;

    let value = 0;
    if (debitCol >= 0) {
      const d = toNumCell(raw[debitCol]);
      if (d) value = -Math.abs(d);
      else if (creditCol >= 0) value = Math.abs(toNumCell(raw[creditCol]));
    } else if (amountCol >= 0) {
      value = toNumCell(raw[amountCol]);
    } else {
      const nums = raw.filter(isNumericCell);
      value = nums.length ? toNumCell(nums[nums.length - 1]) : 0;
    }
    if (!value) continue;

    const spend = Math.abs(value);
    const dir = value < 0 ? 'debit' : 'credit';         // money in is a credit

    let company = tidy(cell(raw, companyCol));
    if (!company) {
      company = tidy(String(raw.find(c => typeof c === 'string' &&
        c.replace(/[^a-zA-Z]/g, '').length >= 3) || ''));
    }

    out.push({
      id: newId(),
      date: parseDate(cell(raw, dateCol)),
      company: company || 'Unknown',
      amount: spend.toFixed(2),
      dir,
      type: tidy(cell(raw, typeCol)),
      category: ''
    });
  }

  return out;
}

let budgetImportKind = null;     // 'budget' or 'actuals'

function readBudgetFile(file) {
  if (!file) return;
  const name = String(file.name || '').toLowerCase();

  if (/\.(xlsx?|numbers|ods)$/.test(name)) {
    budgetNotice = { error: true, text: '“' + file.name + '” is a spreadsheet. Save a copy as CSV and try that.' };
    render();
    return;
  }

  const reader = new FileReader();
  reader.onload = () => {
    const rows = parseCSV(String(reader.result));
    if (!rows.length) {
      budgetNotice = { error: true, text: 'There are no rows in that file.' };
      render();
      return;
    }

    if (budgetImportKind === 'actuals') {
      const parsed = parseStatement(rows);
      if (!parsed.length) {
        budgetNotice = { error: true, text: 'No spending found. The statement needs a description ' +
          'and an amount (or debit) column.' };
        render();
        return;
      }
      budgetUndo = JSON.parse(JSON.stringify(budgetState));
      const title = String(file.name || 'Expenses').replace(/\.[^.]+$/, '');
      const tagged = applyBudgetRules(parsed, false);
      budgetState.expenseSets.push(newExpenseSet(title, parsed));
      const spent = parsed.reduce((a, p) => a + rowSigned(p), 0);   // credits come off
      budgetNotice = { undo: true, text: 'Added a table of ' + parsed.length + ' transactions, ' +
        fmt(spent) + ' in total, from “' + file.name + '”.' +
        (tagged ? ' Your rules categorised ' + tagged + ' of them.' : '') };
    } else {
      const parsed = parseBudgetRows(rows, budgetState.entryFreq);
      const found = parsed.income.length + parsed.expenses.length + parsed.savings.length;
      if (!found) {
        budgetNotice = { error: true, text: 'No rows found. Each line needs a label and a number; ' +
          'use Income / Expenses / Savings heading rows to group them.' };
        render();
        return;
      }
      budgetUndo = JSON.parse(JSON.stringify(budgetState));
      if (parsed.income.length) budgetState.income = parsed.income;
      if (parsed.expenses.length) budgetState.expenses = parsed.expenses;
      if (parsed.savings.length) budgetState.savings = parsed.savings;
      budgetNotice = { undo: true, text: 'Brought in ' + parsed.income.length + ' income, ' +
        parsed.expenses.length + ' outgoing and ' + parsed.savings.length + ' savings rows from “' +
        file.name + '”.' };
    }

    saveBudget();
    render();
  };
  reader.onerror = () => { budgetNotice = { error: true, text: 'That file could not be read.' }; render(); };
  reader.readAsText(file);
}

/* ------------------------------------------------------------------ *
 * What the page responds to
 * ------------------------------------------------------------------ */

document.addEventListener('input', e => {
  const t = e.target;

  if (t.dataset.bsearch != null) {
    expenseSearch[t.dataset.bsearch] = t.value;
    render();
    return;
  }

  if (t.dataset.brule != null) {
    const dot = t.dataset.brule.indexOf('.');
    const i = +t.dataset.brule.slice(0, dot);
    const field = t.dataset.brule.slice(dot + 1);
    budgetState.rules[i][field] = t.value;
    saveBudget(); render();
    return;
  }

  if (t.dataset.bpath == null) return;
  setBudgetPath(t.dataset.bpath, t.type === 'checkbox' ? t.checked : t.value);
  render();
});

document.addEventListener('change', e => {
  if (e.target.id !== 'budgetFile') return;
  const file = e.target.files[0];
  e.target.value = '';
  readBudgetFile(file);
});

document.addEventListener('click', async e => {
  const btn = e.target.closest && e.target.closest('button');

  // Clicking anywhere else closes an open ⋮ menu.
  if (budgetMenu && !(e.target.closest && e.target.closest('.b-menu-cell'))) {
    budgetMenu = null;
    render();
    return;
  }
  if (!btn) return;

  const pick = attr => (btn.dataset[attr] || '').split('|');

  if (btn.dataset.bmenu != null) {
    budgetMenu = budgetMenu === btn.dataset.bmenu ? null : btn.dataset.bmenu;
    render();
    return;
  }

  if (btn.dataset.badd) {
    budgetState[btn.dataset.badd].push({ id: newId(), name: '', value: '', checked: false });
    saveBudget(); render(); return;
  }

  if (btn.dataset.bsubtotal) {
    budgetState[btn.dataset.bsubtotal].push({ id: newId(), type: 'subtotal', name: 'Subtotal' });
    saveBudget(); render(); return;
  }

  if (btn.dataset.browRemove) {
    const [list, i] = pick('browRemove');
    budgetState[list].splice(+i, 1);
    saveBudget(); render(); return;
  }

  if (btn.dataset.blink) {
    const [list, id, kind] = pick('blink');
    const row = budgetState[list].find(r => String(r.id) === id);
    if (row) row.link = kind === 'mortgage' ? { type: 'mortgage' } : null;
    budgetMenu = null;
    saveBudget(); render(); return;
  }

  if (btn.dataset.bsavelink) {
    const [id, kind] = pick('bsavelink');
    const row = budgetState.savings.find(r => String(r.id) === id);
    if (row) {
      row.link = kind === 'none' ? null : { type: kind };
      row.computed = false;
    }
    budgetMenu = null;
    saveBudget(); render(); return;
  }

  if (btn.dataset.bsaveAdd != null) {
    budgetState.savings.push({ id: newId(), name: '', value: '', freq: budgetState.entryFreq });
    saveBudget(); render(); return;
  }

  if (btn.dataset.bsaveRemove != null) {
    budgetState.savings.splice(+btn.dataset.bsaveRemove, 1);
    saveBudget(); render(); return;
  }

  if (btn.dataset.bexpToggle != null) {
    const set = budgetState.expenseSets[+btn.dataset.bexpToggle];
    if (set) set.collapsed = !set.collapsed;
    saveBudget(); render(); return;
  }

  if (btn.dataset.bexpAddSet != null) {
    budgetState.expenseSets.push(newExpenseSet('Expenses ' + (budgetState.expenseSets.length + 1), []));
    saveBudget(); render(); return;
  }

  if (btn.dataset.bexpAddRow != null) {
    const set = budgetState.expenseSets[+btn.dataset.bexpAddRow];
    if (set) set.rows.push({ id: newId(), date: '', company: '', amount: '', dir: 'debit', type: '', category: '' });
    saveBudget(); render(); return;
  }

  if (btn.dataset.bexpRowRemove) {
    const [si, i] = pick('bexpRowRemove');
    budgetState.expenseSets[+si].rows.splice(+i, 1);
    saveBudget(); render(); return;
  }

  if (btn.dataset.bsearchClear != null) {
    delete expenseSearch[btn.dataset.bsearchClear];
    render(); return;
  }

  if (btn.dataset.bruleAdd != null) {
    budgetState.rules.push({ match: '', category: '' });
    saveBudget(); render();
    const added = pageEl.querySelector('[data-brule="' + (budgetState.rules.length - 1) + '.match"]');
    if (added) added.focus();
    return;
  }

  if (btn.dataset.bruleRemove != null) {
    budgetState.rules.splice(+btn.dataset.bruleRemove, 1);
    saveBudget(); render(); return;
  }

  if (btn.dataset.brulesApply != null) {
    let n = 0;
    for (const set of budgetState.expenseSets || []) n += applyBudgetRules(set.rows, false);
    saveBudget(); render();
    await notify('Rules applied', n
      ? n + ' transaction' + (n === 1 ? '' : 's') + ' given a category.'
      : 'Nothing left to categorise — every transaction either has a category already or matches no rule.');
    return;
  }

  if (btn.dataset.bexpClear != null) {
    const set = budgetState.expenseSets[+btn.dataset.bexpClear];
    const n = set ? (set.rows || []).length : 0;
    if (!n) return;
    if (!await confirmBox('Clear this table',
      'Remove all ' + n + ' transaction' + (n === 1 ? '' : 's') + ' from “' +
      (set.title || 'Expenses') + '”? The table stays, so you can import into it again.',
      'Clear all')) return;
    set.rows = [];
    saveBudget(); render(); return;
  }

  if (btn.dataset.bsetlink) {
    const [list, rowId, setId] = pick('bsetlink');
    const row = budgetState[list].find(r => String(r.id) === rowId);
    if (row) row.link = { type: 'expenseSet', setId };
    budgetMenu = null;
    saveBudget(); render(); return;
  }

  if (btn.dataset.bexpRemove != null) {
    const set = budgetState.expenseSets[+btn.dataset.bexpRemove];
    const n = set ? (set.rows || []).length : 0;
    if (n && !await confirmBox('Remove this table',
      '“' + (set.title || 'Expenses') + '” holds ' + n + ' row' + (n === 1 ? '' : 's') +
      '. Removing it cannot be undone.', 'Remove')) return;
    budgetState.expenseSets.splice(+btn.dataset.bexpRemove, 1);
    saveBudget(); render(); return;
  }

  if (btn.dataset.bloanAdd != null) {
    budgetState.loans.push({ id: newId(), name: 'Loan ' + (budgetState.loans.length + 1),
      principal: '100000', rate: '6', termYears: '25', freq: 'monthly' });
    saveBudget(); render(); return;
  }

  if (btn.dataset.bloanRemove != null) {
    budgetState.loans.splice(+btn.dataset.bloanRemove, 1);
    saveBudget(); render(); return;
  }

  if (btn.dataset.bimportBudget != null) {
    budgetImportKind = 'budget';
    document.getElementById('budgetFile').click();
    return;
  }

  if (btn.dataset.bimportActuals != null) {
    budgetImportKind = 'actuals';
    document.getElementById('budgetFile').click();
    return;
  }

  if (btn.dataset.bundo != null) {
    if (budgetUndo) {
      budgetState = budgetUndo;
      budgetUndo = null;
      budgetNotice = { text: 'Put back the way it was.' };
      saveBudget();
    }
    render(); return;
  }

  if (btn.dataset.bdismiss != null) { budgetNotice = null; render(); return; }

  if (btn.dataset.breset != null) {
    if (await confirmBox('Reset the budget',
      'This clears your budget and puts the starting example back. ' +
      'It does not touch your tax books.', 'Reset budget')) {
      budgetState = defaultBudget();
      budgetUndo = null;
      budgetNotice = null;
      saveBudget();
      render();
    }
    return;
  }
});

/* Ticking a field inside a ⋮ menu — keeps the menu open. */
document.addEventListener('change', e => {
  const t = e.target;

  if (t.dataset.bsum) {
    const [list, rowId, otherId] = t.dataset.bsum.split('|');
    const row = budgetState[list].find(r => String(r.id) === rowId);
    if (row) {
      const ids = row.link && row.link.type === 'sum' ? (row.link.ids || []).slice() : [];
      const at = ids.indexOf(otherId);
      if (at >= 0) ids.splice(at, 1); else ids.push(otherId);
      row.link = ids.length ? { type: 'sum', ids } : null;
    }
    saveBudget(); render(); return;
  }

  if (t.dataset.bsavecustom) {
    const [rowId, kind, otherId] = t.dataset.bsavecustom.split('|');
    const row = budgetState.savings.find(r => String(r.id) === rowId);
    if (row) {
      const cur = row.link && row.link.type === 'custom'
        ? row.link : { type: 'custom', incomeIds: [], expenseIds: [] };
      const key = kind === 'income' ? 'incomeIds' : 'expenseIds';
      const list = (cur[key] || []).slice();
      const at = list.indexOf(otherId);
      if (at >= 0) list.splice(at, 1); else list.push(otherId);
      const next = { type: 'custom', incomeIds: cur.incomeIds || [], expenseIds: cur.expenseIds || [] };
      next[key] = list;
      row.link = (!next.incomeIds.length && !next.expenseIds.length) ? null : next;
      row.computed = false;
    }
    saveBudget(); render(); return;
  }
});
