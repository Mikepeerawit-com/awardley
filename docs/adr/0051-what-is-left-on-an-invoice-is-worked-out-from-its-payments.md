# What is left on an invoice is worked out from its payments

Decided 1 January 2027. The first part of the accounting: **money in**. Builds the receipt that
[ADR-0049](0049-a-tax-invoice-is-made-from-a-clients-po-and-the-accountant-sees-no-more.md) left for
later, on the paper, the parts and the access of that decision, which stand.

**In the menu**, the place that was called Tax invoices is called Accounting, with what there is of it
as its tabs: who has not paid, and the tax invoices, whose pages and addresses are the same as before.
There is no tab for something that is not built. The bar of
[ADR-0021](0021-two-destinations-and-the-device-follows-the-role.md) has no place more for it.

## Decision

**What is left on an invoice is its total less the payments that were not undone**, worked out on each
read and stored nowhere. `billed_invoices` in the database is the one place that does it, and the pages,
the receipt and the checks all read it there.

**A payment is from one client, in one sum, for one invoice or several.** The money that reached the
bank and the tax the client held back come to exactly what it pays of its invoices, to the satang, or it
is not saved. Less than an invoice is a part payment, and the rest stays open. Never more than is left:
saving holds the company's money first, and the invoice again with each line, so that two people with
the same last rest get one payment and one refusal.

**The rates are rows with the day they begin**, in `tax_rates`: the VAT of an old list, and what a
client may hold back. What was held back is worked out on the value before VAT, and a person may write
what the client's certificate says instead. A new rate is a new row in a migration.

**The same save twice is one payment.** The page gives each a mark of its own, which stays until an
answer has come, also when the page is opened again. An import has one as well, and while its answer is
missing nothing on its page can be changed. A row that went in stays as it was saved, by its place in the
file, whatever is said of the rest afterwards.

**A receipt is made with its payment or not at all.** It takes the next number of its own series in the
same transaction, so a number is never given twice and none is lost, and everything on it is copied down
then. It is for the whole amount, with a line for the tax held back when there is some, as an original
and a copy. Signed or not, its words stay the same.

**Nothing is deleted or corrected.** A wrong payment is undone with a reason. Its invoices are open again,
and its receipt is cancelled, keeps its number and can still be read, with "cancelled" across it, and
nobody can sign it any more. The
database refuses any other change to a payment, its lines, its files and its receipt.

**A file is with a payment or it is cleared.** It is sent before the save, and a payment takes only files
that are there, for seven days. Nobody signed in can remove one. The daily run clears the files that no
payment has after eight days, whether they were taken off or their page was closed. The day between is so
that a save and a clearing never meet.

**An old sales list is checked before it is saved.** It is read in the browser and the file goes nowhere.
The page compares the rows with the file's own total and says what it found. A row with a question waits,
with the reason in words, and the rest can go in. **Nothing is guessed**: not a Buddhist year, a day that
does not exist, whose a row is, what stands in front of a number that is digits alone, how much was
paid where the file only has the day, or what is meant where one cell has two amounts, is for two columns
or rows, or has a formula without its answer. A person says it once, for many rows where they go together. A
client is found by its whole name, and only capitals and spaces may differ. Which column is which is
remembered for the company.

**An imported invoice is a record of a paper that was made elsewhere.** It is in a table of its own and
says so wherever it stands. It has no PDF, and a payment that includes one has no receipt. A client and a
number are in the lists once, so the same file again adds nothing, and a number in an old list cannot be
issued here. The page holds back a number that another client has, and the import passes over it too, in
the transaction that saves the rest. Where the file has no client, a person says whose the rows are the
second time as well, and only then are they known to be in already. A paid row gets one payment, on its
day or with the day not known. An import can be undone, with a reason, while no later payment touched
it, and then its numbers are free again.

**An .xls is read by SheetJS, and an .xlsx by our own reader as before**, whatever the file is called. It
is version 0.20.3 from its maker, `https://cdn.sheetjs.com`, by address in `package.json` and with its
checksum in `package-lock.json`. Its licence is Apache-2.0. The `xlsx` on npm is an older one that its
maker no longer keeps up, and must not take its place. It is loaded when an .xls is picked, and works
beside the page with a limit of time and the limits of an .xlsx. Only values are taken. The item list of
a client request reads an .xls the same way.

**These pages write no spreadsheet.** What they make is the receipt's PDF. Month end writes one (ADR-0053).

## Who sees what

Who may use the tax invoices may use all of this, and nobody else: `invoice_org_id()` decides, as in
ADR-0049. So an Org Admin and the accountant have these pages, tables and files, and the accountant still
has no Tender, supplier, price, cost or profit. The signature and stamp are an Org Admin's to put on a
receipt, by hand, each time.

**Left out:** an Owner who sees the invoices of their own Tenders. A Client PO is not tied to a Tender on
any screen yet, so there is nothing to decide it by.

## Still to be decided

Each is in one place, and is changed there:

- Who signs a receipt. One line for whoever received the money: `undecided.signer` in
  `src/lib/accounting/receipt-paper.ts`, where the words for how it was paid are as well.
- Whether the receipts' series starts again each year. It does: `receipt_series_key` in the database,
  beside `receipt_number`, which has its form. The first number of a company is 1.
- Whether an imported invoice may have a receipt from here. It may not: `save_payment`.

## What comes later

- Suppliers' bills and money out are there since
  [ADR-0052](0052-a-suppliers-bill-is-saved-by-a-person-and-the-accountant-is-told-four-things-of-a-supplier.md).
- Month end is there since
  [ADR-0053](0053-a-month-is-worked-out-from-its-papers-and-keeps-only-what-it-said-when-sent.md).
- Credit notes, and cancelling or replacing an invoice.
- Matching payments with a bank statement.
- Other currencies. Everything here is in THB.

## What was turned down

- **A column for what is left, or a mark for "paid".** It is right until something else changes.
- **Imported invoices among the issued ones.** Each page and paper would have to ask which kind it has.
- **Correcting a payment.** The client has its receipt already.
- **Finding a row's client by how its PO number begins.** The rows are put together by it, and a person
  says whose they are.

## What must not be quietly undone

- **No payment is more than is left**, whoever asks and however many at once.
- **A receipt is not changed or deleted**, and no number is given twice or lost.
- **Money is text and whole satang on the pages and `numeric(14,2)` in the database**, never a floating
  point number.
- **The access is that of the tax invoices**, decided by their one function.
