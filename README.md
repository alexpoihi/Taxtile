# Taxtile

A simple NZ sole-trader tax calculator — a stripped-back version of what Hnry or
Xero do — built from the `PHL 26-27` spreadsheet. Four pages, same fields, same
formulas.

## Opening it

**Double-click `Tax App.command`.** It starts the app at
**http://localhost:5400** and opens your browser there.

A Terminal window stays open while the app runs — that window *is* the app.
Close it, or press Control-C, to stop. Double-clicking the launcher again when
it is already running just reopens the browser tab rather than starting a second
copy. The server listens on `127.0.0.1` only, so nothing is reachable from your
network.

Once it is running you can bookmark `http://localhost:5400` like any other site.

### Don't open `index.html` directly

Browsers keep saved data per address, so a double-clicked `index.html` and
`localhost:5400` would each hold **separate, unrelated books**. Some browsers
(Safari among them) also refuse to save from a file at all. Open it from a file
and the app says so in an orange bar across the top.

If you entered figures that way before switching, use **Export** there and
**Settings → Backup & Sync → Restore From a Backup** at `localhost:5400` to
carry them across.

## On a phone

The same app, installed. Open the hosted address on the phone and add it to the
home screen — **Share → Add to Home Screen** on an iPhone, **Install app** from
Chrome's menu on Android. It then opens as its own app: no address bar, its own
icon, its own place in the app switcher.

It is the same code and the same pages, laid out for the width:

- The left-hand nav becomes a drawer. The **three-line button at the far left**,
  with the mark to its right, slides it in; choosing a page, tapping the dimmed
  page behind it, or pressing Escape puts it away.
- **The year picker moves to the head of the drawer**, where it has the width to
  be read and pressed, along with the buttons to start and delete a year. It is
  the same control, moved rather than copied, so there is only ever one of it.
  Tax to pay sits under it, and **Export** and **Print** at the foot.
- The top bar keeps the menu button and the mark on the left, tax to pay, the
  sync cloud and the gear on the right.
- The bar holds its height clear of the phone's own status bar, so the clock and
  the battery sit on the dark band rather than on top of the controls.
- Fields are set at 16px, because anything smaller makes iOS zoom the page in
  the moment you tap one and never zoom back out.
- Reordering rows by dragging is a mouse gesture, so those grips are not drawn
  on a narrow screen; the width goes to the figures instead.

Once it has been opened with a connection it works without one — the service
worker keeps a copy of the app itself, and your figures were always local. What
it cannot do offline is reach Drive; it syncs the moment a connection is back.

The worker is deliberately **network-first**: whenever there is a connection it
takes the real files and only falls back to its copy when the fetch fails. A
cache-first worker would be a few milliseconds faster and would serve you last
week's app after every deploy.

### Where your figures are kept

Not in this folder. This folder holds the app; your figures live in your
**browser's local storage**, under the key `nz-tax-app/v2` for the address
`http://localhost:5400`. On disk that is inside the browser's own profile — for
Chrome, `~/Library/Application Support/Google/Chrome/Default/Local Storage/` —
in a database format only the browser reads.

Three things follow from that:

- **It is per browser.** Open the app in Safari and you will not see figures you
  entered in Chrome. They are separate stores.
- **"Clear browsing data" erases it.** So does clearing site data for localhost.
- **It is not meaningfully backed up.** Time Machine copies the browser profile,
  but you cannot pull one app's figures back out of it.

That is why **Export** matters, and why **Backup and sync** below is worth
turning on — between them they are the only copies you control.

### Export

**Export** asks which you want:

**JSON backup** — every tax year, your rules and your settings in one file.
**Restore From a Backup**, on the Backup & Sync tab of Settings, reads it
straight back. Worth doing after a solid session of entry,
since browser storage is wiped by "clear browsing data". If the app ever detects
that saving is blocked, it says so in that same orange bar instead of losing
your work quietly.

**PDF income statement** — a one-page summary of the open year for Inland
Revenue, an accountant or a bank. It opens in its own window so you can read it
first; the **Print or save as PDF** button at the top takes you to the print
dialog, where macOS offers *Save as PDF*. The toolbar does not appear on the
printed page.

The statement lists each income source, then expenses with General Expenses
broken out by category, then net profit before tax. Under that the tax is shown
band by band, so the figure can be checked rather than taken on trust, with any
tax already deducted at source credited back. Notes below set out how the home
office and vehicle claims were worked out, the basis of preparation, and which
rate set was used.

Fill in **Your Details** under the gear icon — name, trading name, IRD number,
and whether you are GST registered — and they appear at the head of the
statement. The GST tick only changes the wording of the note; the app does not
calculate GST.

## Backup and sync

**Export** gives you a file you have to remember to make. **Backup & Sync**,
a tab under the gear icon, does the same job on its own: it keeps a copy of your books
in your own Google Drive, so a dead Mac costs you nothing and your phone sees
the same figures.

Press **Connect Google Drive** and sign in. From then on the app keeps a
folder called **Taxtile** in My Drive, holding two files:

| File | |
|---|---|
| `taxtile-books.json` | every tax year, your rules, invoices and settings |
| `taxtile-budget.json` | the Budget page, kept separate as it always is |

They are ordinary files in your Drive. You can open, download or delete them
yourself, and the app never sees anything else in there — it asks only for the
`drive.file` scope, which grants it the files it created and nothing more. That
is also why the app makes the folder rather than letting you point it at one:
under that scope a folder you made yourself is invisible to it.

### Staying connected

Connecting is a one-off. From then on the app keeps itself in step without
being asked:

- on opening, and again whenever you bring it back to the front
- every five minutes while you are looking at it
- four seconds after you stop typing, so a sentence is one upload, not thirty
- the moment a connection comes back after being away
- immediately when a phone freezes the app, rather than losing what was waiting
  on that four-second pause

The Google token that authorises all this lasts about an hour, so it is renewed
quietly a few minutes before it lapses — in a hidden frame, with no window and
nothing to agree to.

That renewal can still fail: you signed out of Google, or the browser blocks
the cross-site cookie Google needs to recognise you quietly. **Safari and
everything on an iPhone do block it**, so expect to re-authorise on the phone
from time to time. Nothing is lost when that happens — your books are on the
device either way, the cloud in the top bar turns red, and one tap on it signs
back in.

Rename the folder, or drag it wherever you keep things — it is followed by id,
not by name or place. Drag the two files somewhere else instead and the app
takes that as the new home and leaves them there. What it will not do is leave
them loose in My Drive: a file sitting in the root gets filed, once.

Don't rename the files, don't put them in a Shared Drive, and don't edit them by
hand. Reading one to check it really is your data is fine; an edit that lands
between syncs comes back as a conflict.

### How it decides what to do

Every save queues a sync a few seconds later, and opening the app pulls anything
another device left. On each file the app compares what changed here against
what changed in Drive:

- changed here only → **push**
- changed in Drive only → **pull**
- changed in both → it stops and asks, offering *keep what is on this device*,
  *keep what is in Drive*, or *leave it for now*

It never merges the two silently. The cloud button in the top bar shows where
things stand — green tick synced, red cloud not — and hovering it says in words.
Press it to sync immediately.

### Sharing a budget

Two people, one budget. **Only the budget** — the tax books are a return with
one name on it and are never shared.

One of you owns the file; the other joins it:

1. The owner syncs once, so `taxtile-budget.json` exists in their Drive. The
   **Share a Budget** card on the Backup & Sync tab links straight to it.
2. The owner opens it in Drive and shares it with the other person **as an
   editor**.
3. The other person opens the same card, presses **Open a shared budget…**,
   and picks the file. Their own budget is replaced by it, once, after a
   confirmation that says so.

From then on both devices write to that one file and the ordinary sync applies.
**Use my own again** puts it back: the figures stay on the device, a budget of
your own goes back into your Drive, and their file is left alone.

#### Why a picker, and not just a link

The `drive.file` scope grants this app the files it created itself and nothing
else — which is what keeps the rest of your Drive invisible to it. The price is
that a file shared *with* you is invisible too, however plainly it sits in
"Shared with me". Sharing the folder from Drive and expecting the app to notice
does not work and never will.

Google's picker is the sanctioned way across: a file you choose in it is handed
to the app by you, explicitly, and becomes one of the files it may touch. The
scope does not widen. It gains that one file.

#### Setting the picker up

It needs an API key of its own, on top of the OAuth client id. In the
[Google Cloud console](https://console.cloud.google.com/), on the same project:

1. **APIs & Services → Library** → enable **Google Picker API**.
2. **APIs & Services → Credentials → Create credentials → API key**.
3. Restrict it: *Application restrictions* → **Websites**, with your site's
   address; *API restrictions* → **Google Picker API** only.
4. Put it in `DRIVE_API_KEY` at the top of `sync.js`.

It is not a secret — it ships in `sync.js` where anyone can read it. The
referrer restriction in step 3 is what protects it, so do not skip it.

Until that key is set the button is still there, and says plainly that it is
not set up yet rather than failing when pressed.

#### What it does not do

Changes are reconciled **a whole file at a time**, not row by row. If you have
both changed the budget since it last agreed, it asks which copy to keep and
the other is lost — not just the clashing row. In practice that means telling
each other before a big edit, and it is worth a sync before you start.

Merging per row is possible — every row already carries an id — but it is a
larger job, and this is not it.

### What this adds

The app loads one script from Google, `accounts.google.com/gsi/client`, which is
what puts the sign-in window on screen. It is the only code in the app that
comes from anywhere else. Nothing else leaves the machine: your figures go to
your Drive and nowhere else.

**Disconnect** stops the syncing and forgets the sign-in. It leaves the two
files sitting in your Drive — delete them there if you want them gone.

## Tax years

The year picker in the top bar holds a separate set of books per year, labelled
by the year each one ends in: **YE2027** runs 1 April 2026 to 31 March 2027.

Press **+** beside the picker to start another. A new year carries over your
*settings* — home office measurements, the IRD square metre rate, vehicle
business-use percentage, and the names of your income lines — but none of the
figures. The bin icon deletes the open year, and is greyed out when only one
year is left. Export backs up every year in one file.

## Sums in any amount field

Type `520*46` into an amount and the field shows **23,920.00** as soon as you
leave it. Click back into the field and the sum returns, ready to edit — the way
a spreadsheet cell works. A small green corner marks a field holding a sum, and
hovering shows it.

`(1129.7*3)+957.88` works too. If a sum can't be worked out the field turns red
rather than silently reading as zero.

## The pages

### Dashboard

Where the app opens, and the one page that holds no figures of its own.

Across the top sit four headline numbers: **Tax to pay**, **Bills due**,
**Invoices awaiting payment** and **Bank lines waiting**. Each is the count or
the figure you would otherwise have to open a page to find, and each turns a
colour when it wants attention — amber for work outstanding, red for anything
past its due date.

Below them is one card per page, each with a small graph of what that page
comes to:

| Card | What it draws |
|---|---|
| **Bills** | awaiting, overdue and paid, by amount and by count |
| **Invoices** | draft, sent and paid, by amount and by count |
| **Income** | a column per month of the tax year, April through March |
| **Expenses** | Home Office, Vehicle and General, as claimed |
| **Tax** | one bar cut three ways — expenses, tax, and what you keep |
| **Reconcile** | how much of the bank has been sorted, and how much has not |
| **Budget** | income against outgoings, at your entry frequency |

**Press any card and you are on the page behind it.** Nothing can be edited
here — it is a way in, not a second place to type a figure.

The Income chart can only place money it has a date for, so bank lines and paid
invoices are in it and anything typed straight into a source row is not. When
there is undated income the card says so, and says how much, rather than
quietly leaving it out.

The Budget card is the one exception to the wall between the budget and the tax
books: it *shows* your budget totals, and that is all it does. No figure on it
reaches your income, your expenses or the tax you owe.

The drawer entry is the one with no figure under it. It carries an amber dot
when anything is waiting anywhere in the app — a bill to pay, an invoice
waiting to be paid to you, a bank line to sort — and nothing when there is
not. A count there would only be a number you then had to come here to read.

### Income

Your income lines, and any other income already taxed at source.

**Reconciled income lands in the table by itself.** When you classify a bank
line as Income, the app looks for an income line whose *Source of Income* is a
close match to the payee and adds the amount there. Banks truncate and shout, so
the matching is forgiving — `DRUG FREE TESTI` finds **Drug Free Testing**, and
so does `DRUG FREE TESTING NZ LTD`.

A line fed from the bank is tagged **RECONCILED** and shows one combined
**Amount** with a ▸ beside it. Open it to see what makes up that figure:
anything you entered by hand (still editable there) and every bank line that
matched. To change a figure on a line the bank is feeding, add a separate income
line rather than editing it.

The table ends in a **Total**. If any bank income matched no source it gets its
own expandable line just above, so the figure always reconciles.

Below **Other Income** sits a **Total Income** table adding the two together —
Income plus Other Income — which is the figure the Tax page works from.

### Tax

The calculation, on its own page:

| Field | Formula |
|---|---|
| Income | sum of the income lines |
| Expenses | Home Office + Vehicle + General Expenses |
| Gross Income Total | `(Income − Expenses) + Other Income` |
| Tax on gross income | NZ progressive rates applied to Gross Income Total |
| **Tax** | `tax on gross income − Tax Paid` |

**Other Income** is editable. **Tax Paid** fills in automatically — it applies
the NZ rates to the Other Income amount, which is the PAYE an employer would
already have deducted. Type over it to use the real figure from your payslip or
IR summary; the ↻ button next to the field puts it back on automatic.

The **Expenses** line always adds up the three expense groups. There is no
manual override.

### Expenses

One page, three tabs, each showing what it contributes: **Home Office**,
**Vehicle**, **General Expenses**.

**Vehicle** — running costs, grouped under month headings automatically as you
date each row, with a subtotal on every heading. Rows sort themselves into date
order and anything undated collects under "No date" at the bottom.
`Taxable Expense = Total × business use %` (25% by default, editable).

Each row has a tick box — untick one to leave it out of the total without
deleting it. There is a **Car depreciation** field with its own switch for
whether it counts toward the deductible total; it is off by default, matching
the spreadsheet.

**General Expenses** — everything else, claimed in full, grouped by month the
same way.

**Home Office** — square metre rate option, `(a × b) + (c × d)`:

- **a** — total mortgage interest, rates and rent paid during the year (the table total)
- **b** — business area ÷ total floor area
- **c** — business area in m²
- **d** — the square metre rate published by Inland Revenue

All three premises figures are editable, so the IRD rate can be updated each year.

Each line has a **From** and **To** date, chosen from a calendar rather than
typed as text, and a **⠿** grip on the left — drag it to reorder the lines.
Periods entered as text in an older version (`20/11/24 - 31/03/25`) are converted
automatically; anything that could not be read is kept in that line's Notes
rather than thrown away.

Rows that came from a bank import carry a small **BANK** tag, or **NEW** while
they are still waiting in the reconcile queue.

### Claiming only part of a line

Some costs are only partly business — a phone bill, a laptop, entertainment.
Hover a row and press **%** to set the share you can claim — on the Expenses
tabs and in the reconcile queue, so you can set it as a line comes in.

This stays out of your way: there is no extra column, and nothing shows at all
until you use it. A line with its own share wears a small orange badge beside
the amount (`50%`), and the tab gains a **Deductible** panel showing what was
taken off.

Lines without one use the usual share for their group — the Vehicle tab's
business-use percentage, or all of a general expense. So the Vehicle total is
unchanged until you override a line, at which point the panel stops claiming
"Total × 25%" and says the lines carry their own shares.

This is the proper way to handle **entertainment at 50%**.

## Receipts

Every line in **Vehicle Expenses** and **General Expenses** carries a
paperclip. Press it and the receipt for that line goes on — on a phone,
straight from the camera.

That is the point of it. A thermal till receipt is unreadable long before
the seven years Inland Revenue wants it for, so the photograph is the
record and the paper is a formality. Photograph it at the counter, before
it goes in a pocket.

### What happens to the picture

A phone photo is three to five megabytes of detail nobody needs. It is
scaled to 2000px down the long edge first — still enough to read an A4
supplier invoice — which takes a receipt to roughly a quarter of a
megabyte. The original is kept whole only when it cannot be read here,
which in practice means HEIC outside Safari.

It is then saved twice: in this browser, so it opens instantly and still
opens on a plane, and in **Taxtile / Receipts** in your Drive, beside
*Taxtile / Invoices*. Drive is the copy that matters but never the one you
wait for — the receipt is attached the moment it is local, and goes up
afterwards. Photograph one in a car park with no signal and it will be
waiting to upload when you are back in range.

Each arrives in Drive named for the line it belongs to —
`2026-12-02 Repco $54.20.jpg` — so the folder reads as a filing cabinet
rather than a pile of IMG_4032s. A second shot of the same purchase, the
long half of a receipt or the EFTPOS slip, is numbered after it.

### Receipts with no line yet

A card payment takes a day or two to clear, so when you photograph a
receipt at the counter the bank line it belongs to usually does not exist.
Waiting for it would mean not photographing the receipt, which is the one
thing that must not happen.

So you can take one on its own — the **camera button in the top bar**, from
any page — and it is parked in **Receipts Waiting** at the top of
**Reconcile**. That is where it belongs: the same unfinished business the
rest of that page deals with, approached from the other end.

Each waiting receipt shows the date the photograph was taken, which is the
purchase date give or take the walk to the car, and offers the bank lines
near it. Type the amount and the list narrows to the ones that match to the
cent. Press one and the receipt hangs on that line — and is renamed in
Drive to suit, so the folder goes on reading as a filing cabinet. Nothing is
matched for you: two payments of $54.20 in a month is not rare, and a
receipt filed silently against the wrong one is worse than one still
waiting.

If nothing is close, correct the date, or pick any line yourself from
**Or choose a line**, which holds every expense in the year.

These sit outside the tax years, like bills. A receipt photographed on
31 March does not yet know which year its payment will land in.

### A few things worth knowing

- **More than one receipt a line is fine.** The clip shows how many.
- **Removing one** deletes it here and moves it to the bin in Drive. The
  expense line itself is untouched.
- **Home Office lines have no clip.** Those rows are categories that
  gather bank lines, not single purchases — the receipt belongs on the
  payment, which is a Vehicle or General line.
- **Nothing you put in the Drive folder yourself is visible to the app.**
  It can only see files it created, which is the same `drive.file` scope
  that keeps the rest of your Drive invisible to it. Add receipts through
  the paperclip, not through Drive.

## Invoices

Bill a customer, track who has paid, and print or save the invoice as a PDF.
Invoices sit with your tax books, so they are in the JSON backup.

The list shows what is **awaiting payment** and what has been **paid**, with
anything past its due date marked overdue. Click an invoice number to open it.

Each invoice has a number (counting up on its own), an invoice date, a due date
set from your standard terms, a customer, and as many lines as you need —
description, an optional note, quantity and unit price. Drag a line by its grip
to reorder. Amounts are entered **before GST**, the way Xero does it.

**GST is a per-invoice switch.** On, the document is headed **TAX INVOICE**,
shows your GST number and adds 15%. Off, it is headed **INVOICE** with no GST
anywhere — which is what the law requires if you are not registered. A new
invoice follows your registration setting, and you can change it on any one
invoice.

Every figure is rounded to cents before the next is built on it, so the printed
subtotal plus the printed GST is always exactly the printed total.

### Emailing an invoice

**Bill To** takes the customer's email address. With one on file, **Email
invoice** lights up in the editor, and an ✉ appears on that row in the list.
Setting an invoice to **Sent** also offers to email it there and then.

What happens: the printable invoice opens so you can save it as a PDF, and your
email program opens with a message already addressed, titled
*"Tax invoice INV-0042 from Drug Free Testing"*, and written — the amount, the
due date, your account number and the reference. You attach the PDF and press
send.

A draft invoice becomes **Sent** as soon as you email it. An invoice already
marked Paid stays paid.

**It cannot send on its own, and nothing here pretends to.** This app is a set
of files served from your own machine, with no mail server behind it and no
account to send from. A browser can hand a message to your email program but it
cannot attach a file to it, and it cannot send anything without you. Truly
automatic sending would need a mail server and your email credentials stored
somewhere — a different kind of application.

### Paid invoices and your income

Marking an invoice **Paid** adds it to your Income, shown as its own
**Paid invoices** line in the Income table. Only the amount **before GST**
counts, since GST you collected is not yours to keep.

If that same payment also arrives through your bank import it would be counted
twice — so a paid invoice carries a **Count this toward Income** tick you can
turn off, leaving the invoice as a record without it touching your tax.

### What to fill in first

Under the gear icon, **Your Details** takes your company name, address and
IRD/GST number, and **Invoicing** takes your bank account, payment terms and
invoice numbering. These print at the head and foot of every invoice.

**Your logo** goes in Your Details — drag an image onto the panel, or choose a
file. It prints at the top of every invoice. Whatever you give it is scaled down
to invoice size and re-encoded before being stored, so a photo-sized file is
fine and will not fill up the few megabytes the browser allows. Dropping an
image anywhere while the Your Details tab is open sets the logo; drop one
elsewhere and the app says where it should go rather than ignoring it.

## Budget

A personal budgeting page, under **Budget** in the menu. Ported from the
standalone `BudgetPage` React component into this app's own plain-JavaScript
idiom — same features, no build step and no dependencies.

**It is completely separate from your tax books.** Its own storage key
(`nz-tax-app/budget`), its own state, its own file. Nothing you enter here
reaches your income, expenses, the ledger, the Tax page, the income statement
or the tax JSON export, and resetting one does not touch the other.

- **Income** and **Outgoings** — rows you can drag to reorder, tick to include
  in a selected total, and divide with subtotal lines. The ⋮ on a row says where
  its figure comes from: typed in, the loan repayments, or other fields added up.
- **Savings** — each goal shown fortnightly, monthly and annually, above a row
  tracking income − outgoings. A goal can follow income − outgoings, just the
  ticked rows, or particular fields you choose to add and subtract.
- **Expenses** — what you actually spent, under its own heading beneath the
  three columns. Import a bank CSV and it becomes a table of **Date, Company,
  Amount, In / out, Type** (EFTPOS, ATM, Direct Debit, Transfer — whatever your
  bank called it) and a **Category**.

  Money out is a **debit**; money in is a **credit**, shown in brackets and
  taken off the table's total. Both come in on import, so a refund lands beside
  the purchase it reverses. A wage going in will come through as a credit too —
  delete that row, or switch it to debit, if you would rather it stayed out.

  Each import makes **its own table**, so a second statement sits alongside the
  first rather than replacing it. Rename a heading by typing over it, and remove
  a table with the ×. Every table ends in a **Total** banner, so collapsing one
  with the ▸ leaves its heading and its figure — the rest folds away.
  **Clear all** empties a table of transactions but keeps the table, ready to
  import into again.

  Each table has a **search box** top right. It looks through everything on a
  row — company, type, category, date, amount, and whether it is a debit or a
  credit — so `credit` finds every credit, `payment` every line your bank called
  a payment, and `new world` the groceries. While a search is on, the heading
  shows *3 of 12* and the banner totals **just what is showing**, with the full
  total beside it. The search is not saved, so a filter you forgot about can
  never look like missing transactions. With more than one table the running total across all of
  them shows at the top. Categories you have used are offered as you type.

  An **Outgoings** row can follow one of these tables: press ⋮ on the row and
  choose it under *Follow an expense table*. The budgeted figure then tracks
  what you actually spent, and changes as you add to or clear that table. The
  total is used as it stands, at whatever frequency the amounts are entered at —
  so a month's statement belongs with monthly entry.
- **Mortgage & Loans** — any number of loans, each amortised at its own rate,
  term and payment frequency, with the combined repayment shown as a
  fortnightly equivalent.

Amounts are entered at whichever frequency you choose in the bar at the top, and
everything converts from there. Sums work in budget fields too, so `520*46` is
fine.

The original read `.xlsx` through the SheetJS library. This port uses the CSV
parser already in the app instead, so there is nothing to install — but imports
are **CSV only**. Save a spreadsheet as CSV first. An import can be undone from
the banner it leaves behind.

### Budget categories

Under the gear icon, the **Rules** tab of Settings splits in two.
**Reconciliation** holds the rules that classify bank lines for your tax books.
**Budget** holds a separate set that name what you spend on: *when the company
contains* `NEW WORLD`, *call it* `Groceries`.

They run as a statement comes in, and **Apply to every table** runs them over
everything already imported. A transaction that already has a category is left
alone, so applying rules never overwrites a choice you made by hand.

These rules live with your budget, not your tax books.

## Reconcile

Underneath the pages is a single list of transactions for each tax year.
The Vehicle and General Expenses tabs are views onto it; the bank import adds to it.

### Importing a bank statement

Download a CSV from internet banking and **drag it anywhere onto the app** —
you do not need to be on the Reconcile page first, and the importer opens by
itself. There is a **choose a file…** button on the Reconcile page if you prefer.

Drop a spreadsheet or a PDF by mistake and the app says so rather than failing
quietly; drop several files and it takes the first and tells you.

The app reads the column headings and guesses which is the date, the amount and
the payee — correct it if needed and it remembers that layout for next time, so
the second import from the same bank needs no setup.

- Dates are read **day first**: 03/04/2026 is 3 April.
- Either one signed Amount column, or separate Money out / Money in columns.
- Lines already in your books are skipped, so re-importing an overlapping date
  range cannot double-count. The footer tells you how many were skipped.

### The queue

Each imported line waits until you say what it is: Vehicle, Other expense,
Income, **Personal** (not claimed), or **Transfer** between your own accounts.
Personal and Transfer keep the line in your books for the balance check without
letting it touch your tax.

Press **OK** to reconcile a line, or **Accept all classified** to clear every
line that already has a classification. The sidebar shows how many are waiting.

### Rules

Rules live under **Settings → Rules**, behind the **gear icon** at the far
right of the top bar.

They match text in the payee or description and classify the line for you —
`Z ENERGY` → Vehicle / Fuel.

To build one from a line you are looking at: **say what the line is first**
(Vehicle, General expense, Income, Personal or Transfer), then press **⚡**. The
bolt stays greyed out until you have chosen, because a rule that does not say
what to treat something as would do nothing. It confirms what it saved and how
many other waiting lines it just classified.

A rule with nothing in its *Treat as* column is marked **unused** on this page
and is skipped — it will never clear a classification you made by hand. Rules run automatically on import and can be
re-run over everything waiting at any time. They are shared across all tax years.

After a few months of rules, most of a statement classifies itself.

### Balance check

Enter the opening and closing balances from your statement. The app adds up the
imported lines between those dates and tells you whether your books agree with
the bank.

This is the only check that catches an expense you **forgot** — a calculator
never can. Anything typed in by hand rather than imported is left out of this
sum, which is right for cash purchases; the app says how many there were.

## Categories

**Category** on both expense pages is a dropdown of the usual sole-trader
categories, grouped so they are quick to scan:

- **Vehicle** — Running (Fuel, Petrol, Diesel, RUC, Parking, Tolls), Ownership
  (REGO, Insurance, Lease or finance, Breakdown cover), Repairs & upkeep
  (Repairs & maintenance, Servicing, WOF, Tyres, Car parts, Cleaning)
- **General Expenses** — Office, Technology, Professional, Working, Travel, Other

Anything already typed into a row is kept and shown under **Yours** at the top
of the list, so nothing was lost when the dropdowns arrived. **+ Add category…**
at the bottom adds your own, and it then appears on every row of that page.

Categories are labels for your own sorting and for your accountant — they don't
change any calculation. Two worth knowing:

- **Entertainment is only 50% claimable in NZ.** Put the full amount in and set
  the line to 50% with the **%** button — see *Claiming only part of a line*.
- **Vehicle has no Depreciation category** on purpose — there is a dedicated
  Car depreciation field under Business use, which is where it belongs.

## Handy to know

- **Print** produces a clean one-document summary (the nav and buttons drop out),
  which saves to PDF from the print dialog.
- **The cloud button** in the top bar is the whole sync status: a green tick
  means Drive has the latest, a red cloud means it does not. Press it to sync
  now, or to connect Drive if you have not.
- **The gear** at the far right opens Settings, which has a tab each for Your
  Details, Invoicing, Backup & Sync and Rules.

## Tax rates

Composite rates applying from 1 April 2025:

| Income | Rate |
|---|---|
| $0 – $15,600 | 10.5% |
| $15,600 – $53,500 | 17.5% |
| $53,500 – $78,100 | 30% |
| $78,100 – $180,000 | 33% |
| Over $180,000 | 39% |

To change them, edit `BRACKETS` at the top of `app.js`.

These cover income tax only — ACC levies, GST, student loan and KiwiSaver are
not included, the same as the spreadsheet.

## Files

| File | |
|---|---|
| `Tax App.command` | double-click to start the app on port 5400 |
| `index.html` | page shell and navigation |
| `logo.svg` · `favicon.svg` | the mark, in the top bar and the browser tab |
| `dashboard.js` | the Dashboard: every page summarised, and its graphs |
| `invoices.js` | the Invoices page and the printed invoice |
| `budget.js` | the Budget page, kept separate from the tax code |
| `styles.css` | all styling |
| `app.js` | tax rates, calculations, pages, storage |
| `receipts.js` | the camera, and the receipts on an expense line |
| `sync.js` | the Google Drive backup |
| `manifest.webmanifest` | what the phone reads when you install it |
| `sw.js` | the service worker, so the installed app opens offline |
| `icons/` | the app icon, in the sizes a phone asks for |
