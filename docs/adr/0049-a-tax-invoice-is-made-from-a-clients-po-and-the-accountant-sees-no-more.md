# A tax invoice is made from a client's PO, and the accountant sees no more than that

Decided 1 January 2027. Takes the parts of [ADR-0047](0047-a-quotation-is-kept-as-it-was-sent.md) and
[ADR-0048](0048-an-order-copies-the-chosen-price-and-an-item-is-ordered-once.md): the clients, the
company's details, the signature and stamp, the figures, the words and the page. What those papers do
is unchanged.

> **2 January 2027.** The accountant records suppliers' bills as well. For that they are told four things of a supplier and four of an order, and nothing else is opened: [ADR-0052](0052-a-suppliers-bill-is-saved-by-a-person-and-the-accountant-is-told-four-things-of-a-supplier.md).

## Decision

**A tax invoice says what was delivered of a client's PO.** The PO is saved first, read from the
client's PDF or typed, and stands alone: it may point to a Tender and needs none. An Org Admin's save
can set that pointer, no screen does yet, and nobody reads it back with the PO. It is still no sales
order: the sale is the won Item (ADR-0042), and nothing here is read by the price sheet or written to a
Tender.

**What is invoiced is worked out from the issued invoices**, each time, and is stored nowhere.
`issue_tax_invoice` holds the PO, checks every line against what is left of it, gives the number and
copies everything down, in one transaction. A PO that has an invoice keeps its figures and its file;
only the names on it can still be corrected.

**An issued invoice never changes**, by any road. A draft has no number, follows the PO, the client and
the company, and there is one to a PO. As on the other papers, what goes out is what the page had, and
here that is also how much was invoiced: the same press sent twice issues one invoice, and the second
leaves no draft.

**The company's details and its bank account are saved together**, by `save_company_details`, and not
over what somebody else has changed since the form was opened: an invoice takes its copy of both.

**The number** goes on from the last one of its series, and a person may type another. One of the same
form, with the month of its date, moves the series on and never back; any other is taken as it is. A
number is given once in an Org.

**The client's PDF is read on our own server**, by PDF.js in a thread of its own with limits on size,
pages, words, time and memory. Plain code finds the lines by where their words stand. Nothing is
translated or guessed: a name nobody has checked is an empty box, and a checked one is remembered for
the exact words in the PO. What cannot be read is typed, with the file attached.

**A person types the PO's total for lines that came out of a file**: the last one on it, in baht with
VAT. Nothing is saved until the lines come to the same, to the satang. The server compares for itself,
by the same `totalCheck` as the page. The box starts empty, and the page's own total stands nowhere
before something is typed, so that nobody copies it. Another file empties it. A saved PO whose figures
are changed asks for it too, because where they came from is not kept.

No total or amount of VAT is read from a file: a row that has one only makes no item. Another currency
than baht gives no price, which a typed total cannot show, and two rates of VAT are not taken in. A line
keeps the rate that its file gave it, so that no choice made later saves it under another.

**Rows from a spreadsheet are not pasted in, for now.** They can contradict their own sheet about VAT
and prices, and no rule covers every sheet. A PO comes from its PDF or is typed.

**These pages are in Thai for everyone**, with their texts in `src/messages/th.json`. Thai is not one of
the languages a reader can choose, and the rest of the app keeps its two. The paper is Thai with small
English, or all English, and in THB.

## Who sees what

`invoice_org_id()` is the one place that says whose invoices the caller may use. Every table, function
and file of them asks it, and so do the menu, the pages and the actions.

| | Org Admin | Accountant | Any other member |
|---|---|---|---|
| Client POs, drafts, invoices, their files | yes | yes | no |
| A client's details for a paper | yes | yes | as before |
| The company's details and logo | reads and changes | reads | as before |
| The company's bank details | reads and changes | reads | no |
| A signature and the stamp on an invoice | their own and the company's, by hand, each time | no | no |
| Tenders, prices, suppliers, costs, orders, quotations, messages about them | as before | no | as before |

**The accountant is a role on a Membership**, a second boolean beside the Org Admin's and never
together with it. Only an Org Admin gives it or takes it away, in an invite or in People. It takes a
place on the Plan like any other.

**The database refuses the accountant, and the menu only follows.** `current_org_id()` answers them
nobody's Org, and every rule for a Tender, a price or a supplier asks it, so a later one that does is
closed to them as well. `accountant.test.ts` goes through every table, function and file store, and
fails for one that nobody has decided about.

**Somebody with work is not made accountant.** The refusal names the Tenders to hand over first, and
from then on nothing can be assigned to them or handed to them.

An Org Admin still sees no more of a Tender than before. The invoices are the company's, as its details are.

## Still to be decided

Each is in one place, and is changed there:

- Whether the count of a series starts again each month. It does: `invoice_series_key` in the database.
- Whether the invoice's date is always the day of delivery. It is: `undecided.date` in
  `src/lib/invoices/paper.ts`, where the next four are as well.
- What an invoice with 0% VAT must say. Nothing yet: `undecided.zeroRate`.
- Whether every invoice carries one more line of words. None yet: `undecided.onEveryPaper`.
- What an invoice of several sheets says on each. The whole head, which sheet it is, and on all but the
  last that another follows; the totals are on the last: `undecided.sheet` and `undecided.goesOn`.
- Whether the client's Chinese names may stand under the items. They do until somebody takes them off:
  `withPoNamesAtFirst`.
- Which details an invoice cannot be issued without. The company's name, address, tax number and branch
  or head office; the client's address, and of a client registered for VAT the tax number and the branch.
  A client is taken as registered until a person says otherwise: `missing_on_tax_invoice` in the
  database.

## What comes later

- Cancelling or replacing an invoice, and credit notes. Receipts are there since
  [ADR-0051](0051-what-is-left-on-an-invoice-is-worked-out-from-its-payments.md).
- A PO that changes after it was invoiced, and two VAT rates on one PO: one that has them is read, and
  refused in words when it should be saved.
- Sending an invoice from the app.
- Scans and photos of a PO, rows pasted from a spreadsheet, and a translator for the names.
- A list of all invoices. The first page has the latest twenty, and a PO's page has all of its own.

## What must not be quietly undone

- **No line is invoiced beyond what was ordered**, whoever asks and however many at once.
- **An issued invoice is not changed or deleted**, and no number is given twice.
- **No supplier, cost, profit or Tender is read by these pages or by what makes the paper.**
- **The accountant is refused by the database**, and the signature and stamp with them.
