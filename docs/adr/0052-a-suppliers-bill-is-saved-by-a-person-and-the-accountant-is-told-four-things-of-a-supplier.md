# A supplier's bill is saved by a person, and the accountant is told four things of a supplier

Decided 1 January 2027, and what the accountant sees of it on 2 January. The second part of the
accounting: **suppliers' bills and the money that goes out**. Stands on
[ADR-0051](0051-what-is-left-on-an-invoice-is-worked-out-from-its-payments.md), whose payments, rates,
parts and rules are used again.

**Widens** what [ADR-0049](0049-a-tax-invoice-is-made-from-a-clients-po-and-the-accountant-sees-no-more.md)
and [ADR-0050](0050-a-supplier-is-the-companys-and-what-they-charge-is-not.md) decided on the
accountant, by what is written under "Who sees what" and by nothing else. That prices are the Owner's
([ADR-0020](0020-an-assignee-sees-their-own-quotes-and-no-money.md),
[ADR-0044](0044-the-database-keeps-prices-to-the-owner.md)) stands as it is.

**In the menu** nothing is added. Accounting has one tab more, for money out, between money in and the
tax invoices ([ADR-0021](0021-two-destinations-and-the-device-follows-the-role.md)).

## Decision

**A file is not a bill until a person saves it.** Many can be brought in at once. Each waits with what was
read, or with the plain reason why nothing was, and counts nowhere. A file that was never saved as a bill
can be removed. It is gone when Storage has let go of its bytes, and until then it stands in the list and
says so.

**A slip is with a payment or it is cleared**, as
[ADR-0051](0051-what-is-left-on-an-invoice-is-worked-out-from-its-payments.md) has it: money out uses the
same files, the same seven days and the same daily run. That run also clears a bill's file that landed after
it was taken off the list. One that waits, or is on a bill, cancelled or not, is never cleared.

**A file is read by plain code, and amounts are filled in only from an e-Tax file.** The Owner decided the
second on 2 January 2027. Nothing is sent anywhere and nothing is paid for.

- In the XML of an e-Tax PDF each thing has its name, so it is taken over as written. It has to be one of
  the papers of ขมธอ. 3-2560 that a bill can be, and what its XML is called, its code and the name of the
  paper have to say the same one: each code has its own name there, and a receipt that is a tax invoice too
  is not a plain one. Where they differ, or for an invoice by another standard, a person types it. Nobody has
  looked at its signature: the page says "read" and never "verified". The XML has no entities and no DTD, and
  limits on size, depth and count.
- From any other PDF no amount is taken, suggested or compared, whatever it says: the boxes stay empty, and
  a person types them with the file beside them. Who sold and who bought is asked too, because a page of
  words has the numbers of both and does not say which is which. Where it has the tax number of exactly one
  supplier that the company knows, that one is offered, and a person says whether they sold.
- A credit or debit note is named and not read, by any of these in its XML, by the reason it gives there
  for being made, or by its heading, which stands over the first price with nothing else beside it. The
  heading counts in an e-Tax file too. A page that only speaks of one is a bill.
- A photo and a spreadsheet are typed by hand with the file beside them. A sheet may have several bills in
  it, so nothing is taken from its cells. What a file is, its content says and not its name, and a
  spreadsheet is shown as plain text in a table, where a merged cell is there once and a formula without its
  answer says that it could not be read.
- A password opens a PDF once, in the browser. It is not sent, kept or logged.

**A bill is saved with what it says**, also where a check fails. The checks are whether its amounts add up
with the VAT right on the VAT base, whether the buyer is the company, and whether it is as much as its
order. Each says what differs, and the person decides. Only a supplier, a number, a date and a total have to
be there, and where a rate is held back, how much that is. The base is the bill's own and never worked back
from the total, because VAT may be on a part of the amount.

**What is held back, and whether the VAT is used, are suggested and a person says them.** The suggestion
goes by what the bill is for, on the value before VAT, with the rates in `tax_rates`. Money in keeps rates
of its own there. Whether a bill is a full tax invoice, a short one or still without one is a field that
can be seen and changed.

**The same bill is there once.** In a company a supplier's number is, with capitals, spaces and dashes aside
(`bill_number_key`), and so is a file, by the hash of its bytes. Both are unique in the database, so it
holds for two tabs and the same second as well. The page's mark of the save that made a bill stays with it
through every change, so a save whose answer was lost finds it again. A cancelled bill keeps its place and
lets its number and its file come in again. Before a bill is paid that looks like one already paid, the page
asks. The payment is saved with what was asked, each bill and the payment it looks like, so one that a
colleague has saved since is asked about as well.

**What is left to pay is worked out from the payments that were not undone**, as with an invoice, by
`bills_with_paid` alone, and stored nowhere. The bill is held while a payment is saved, so that of two
people with the same last rest one is refused. One payment is for one bill of a supplier or several, and
may be a part. It says which version of each bill the page showed, and one that was changed since is looked
at again first. The tax held back goes along in the same part as the money, and a bill is never settled
with tax alone.

**Money out is in the tables of money in, and the two never meet.** A payment says which way it went, and
has a client or a supplier by that. Each function of money in asks for what came in, and has tests that a
payment to a supplier changes none of its sums and lists.

**A bill can be changed while nothing is paid on it.** After that the payment is undone first, with a
reason. Only its tax invoice can still be added (ADR-0053). A bill is cancelled with a reason too, and neither
is ever deleted. Changing and cancelling both say which version the page showed, and one that somebody else
has changed since is looked at again first. An undone payment keeps the number that each of its bills had,
whatever the bill is put right to.

**Awardley pays nobody.** "Paid" is a person's record of what they did at the bank, and the page says so.

## Who sees what

Who may use the tax invoices may use all of this, and nobody else: `invoice_org_id()` decides, for every
table, function and file.

To record a bill the accountant has to say whose it is and which order it is for. This is their **second
tier**, and all of it:

| | The accountant is told | and not |
|---|---|---|
| Of a supplier | its name, legal name, tax number and branch | its other name, contact, notes, who asked it, any price |
| Of an order in THB that was sent to the bill's supplier | its number, supplier, date and total | its Items, page, file, Tender |
| Of suppliers' bills | everything, amounts as well | |
| Prices that were compared or not chosen, selling prices, costs, profit, Tenders | nothing | |

**The database decides it, by functions that answer exactly these columns**: `bill_suppliers` and
`bill_orders`. The tables, the pages and every other function of suppliers and orders stay closed to the
accountant, and `accountant.test.ts` asks at the database.

**A supplier can be added from a bill, and only with those four.** `add_bill_supplier` has the one rule for
when two names are the same supplier. One that is there is answered as it is and never changed, and one
that only looks alike is asked about.

**Left out:** an Owner who sees the bills of their own Tenders. They see none, as with the invoices.

## What comes later

- A tax invoice that comes after its bill was paid, and month end with its lists, are there since
  [ADR-0053](0053-a-month-is-worked-out-from-its-papers-and-keeps-only-what-it-said-when-sent.md).
- Matching payments with a bank statement.
- Certificates for the tax that was held back.
- Credit notes. A file that is one is named and is not read as a bill.
- Forwarding bills by mail.
- Other currencies. Everything here is in THB, and an order in another currency cannot be chosen.
- Reading scans and photos, which would cost money for each.

## What was turned down

- **Opening the supplier's or the order's page to the accountant, with parts of it left out.** A page that
  leaves something out has been sent it, and the next field added to it would be theirs as well.
- **Holding the button until every check passes.** A supplier's mistake is still a bill that has to be
  paid.
- **Filling in what is likely.** A wrong amount that looks as if it was read is not looked at again.
- **Working amounts out from the words of a PDF.** It was built, with more and more rules for what goes
  against a total, and there was always one more bill that added up and was wrong.
- **Tables of their own for payments to suppliers.** Undoing, slips and the same save sent twice would be
  there two times.

## What must not be quietly undone

- **No payment is more than is left on a bill**, whoever asks and however many at once.
- **The same number of a supplier, and the same file, is one bill.**
- **The accountant is told the four things of a supplier and the four of an order, and no more.** A column
  added to either function is a new decision.
- **A file is never said to be verified, and no amount is filled in but from the XML of an e-Tax file.**
- **A PDF's password stays in the browser.**
