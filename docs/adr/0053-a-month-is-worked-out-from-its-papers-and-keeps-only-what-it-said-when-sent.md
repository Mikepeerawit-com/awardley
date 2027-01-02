# A month is worked out from its papers, and keeps only what it said when it was sent

Decided 2 January 2027. The third and last part of the accounting: **month end**, where a month's papers
are gathered for the accountant. Stands on
[ADR-0051](0051-what-is-left-on-an-invoice-is-worked-out-from-its-payments.md) and
[ADR-0052](0052-a-suppliers-bill-is-saved-by-a-person-and-the-accountant-is-told-four-things-of-a-supplier.md),
whose payments, bills, files and rules are used again.

**Takes the place** of one point in ADR-0052: a tax invoice that comes after its bill was paid no longer
needs the payment undone.

**In the menu** nothing is added. Accounting has a fourth tab
([ADR-0021](0021-two-destinations-and-the-device-follows-the-role.md)).

## Decision

**Every figure is the sum of the rows behind it, and no sum is stored.** One function in the database,
`month_says`, answers the rows of a month, and `figuresOf` adds up those that count. The page, its lists,
the Excel file and what is kept of a sent month are all made of these same rows.

- Sales go by the day of the tax invoice. Purchases go by the month that the bill says its VAT is used in,
  and have the VAT base as their amount, because VAT may be on a part of a bill.
- The tax we held back goes by the day of the payment. What it was held back of is the part of the bill
  that the payment itself settles, and is not worked back from the tax, which is rounded. The payment that
  holds back the last of the tax has all the rest, with what was paid in parts too small for any tax. So the
  parts of a bill come to the whole of it, also after one was undone and paid again, and none changes by a
  payment that comes after it.
- Sales less purchases is called an early figure. The app files no tax, gives no advice and shows no day to
  file by. The lists are called "รายการ", because they are not the reports that the tax office asks for.
- The page opens on the last month that has a paper and was not marked as sent, and else on this one. An
  earlier month that has only a draft or a cancelled paper can be chosen, and is not opened on by itself.

**No paper is left out without a word.** A bill whose VAT does not count stands in the list of its own month
with the reason, and one that is used in another month stands in both and counts once. A cancelled paper is
in the list as cancelled and in no sum. Drafts, files that nobody has checked, papers of a day that has not
come and money with no known day are named under the figures.

**A number is missing only between the first and the last of its series in a month.** An imported record
counts as there. A number of another form is left alone, and nothing is guessed about it. A person can say
why one is missing. The words go into the list, each correction is a new row, and the last one counts. When
the number turns up, they are no longer shown.

**A tax invoice can be put on a bill that is paid.** It brings its number, its day, its file and the month
its VAT is used in, which is its own or one of the six after it. Where the bill does not say that the buyer
is the company, none is chosen until a person does, as on the form of a bill. No amount, supplier or payment changes. Its
amounts are typed from the paper and have to be the bill's. One that the bill does not say is not asked for.
Where they differ nothing is saved, and the person undoes the payment and changes the bill.
`add_tax_invoice` and the trigger `keep_bill` both hold to it. The number is used from then on, as the
bill's own is, also when the bill is given to another supplier.

Where it was the wrong one, somebody says on the bill that there is none yet, and adds the right one. The
file that came with the wrong one is then set aside: it is kept with the bill, is not shown there and not in
the pack, and the same file can come in again for the bill it is of. A file that was the bill's own before
stays with it. `files_on_bills` says which files stand on a bill, for the page, the month and the pack.

The file of a late tax invoice is sent, waits and is cleared as any other file of a bill
([ADR-0052](0052-a-suppliers-bill-is-saved-by-a-person-and-the-accountant-is-told-four-things-of-a-supplier.md)).
Once it is on a bill the daily run never clears it, also where it was set aside.

**The pack is put together in the browser.** It is one zip: an Excel file with five sheets, our tax invoices
as PDF, and suppliers' bills as the files they came as. A hosted function may answer with a few megabytes and
run for a short time, and a month may have hundreds of scans.

- The browser asks once for the links, which are good for an hour and given only to who may see the files.
  It fetches four files at a time and puts each into the zip as it is, because scans do not get smaller.
  What is done is handed to the browser as a Blob, so that only those few are in the page's memory.
- The limit is 1,000 files and 500 MB, said in words. Suppliers' files are counted before anything is
  fetched. Our own PDFs are made as they are asked for, so they are counted as they come, and the
  finished zip once more as a whole.
- A bill's file has to have the hash it was saved with, and ours has to be a PDF. Where one cannot be had,
  the page names it and there is no pack.
- Each file is named by its paper's number, with what Windows or a Mac does not take replaced. Where two
  would be the same, capitals aside, the later one has a count. The sheet says which file is whose.
- An imported invoice has no PDF and a cancelled paper's file stays out. A bill used in another month goes
  into the pack of that one. The list says each of these.

**In the Excel file every text is text**, whatever it begins with, and tax numbers and paper numbers keep
their zeros. Amounts are numbers and days are days. It is written by the same few lines as the price sheet,
which moved to `src/lib/files/write-workbook.ts`.

**"Sent" is a person's mark, and holds nobody back.** The app sends nothing. The mark keeps who, when and
what every paper said, in `months_sent`. This is the one place where sums can be read from something kept,
and it is never changed. A later change to a paper is saved as always. The month then lists which papers are
new, changed, cancelled or in another month, and what is different, also on one that moved. It can be marked again, also once its
last paper has gone, and the earlier ones stay. Before somebody changes a paper of such a month, its page says that the month was sent.

**One press makes one mark.** The page says what it showed and which mark was the last it knew. Where either
is another by then, nothing is saved and the person looks again. The same press sent twice is found by its
request. With something left to do the page asks a second time, and the database wants to hear that it did.

## Who sees what

Who may use the tax invoices may use all of this, and nobody else: `invoice_org_id()` decides, for every
table and function. Nothing is widened. In the lists, the Excel file and the names of files the accountant
has of a supplier what ADR-0052 tells them, and no more.

## What comes later

- Matching payments with a bank statement.
- Certificates for the tax that was held back.
- Credit notes.
- Sending the pack by mail.
- A file in the layout of an accountant's program, and papers from another program.
- Other currencies. Everything here is in THB.

## What was turned down

- **Keeping the figures of a month.** They are right until a bill is corrected.
- **Closing a month.** A paper that turns up late still has to be recorded, and the accountant has to hear
  of it, which the list of changes is for.
- **Making the pack on the server.** It would need a store for finished packs, a job that fills it and
  somebody to clear it.
- **A pack with a note of what is missing.** The note is not read, and the pack is passed on.
- **Guessing the first or last number of a month.** Nothing says that a series began at 1.

## What must not be quietly undone

- **The page, the lists and the Excel file have the same rows from the same function.**
- **No pack without every file that its list names.**
- **A late tax invoice changes no amount, supplier or payment.**
- **What a month said when it was sent is never changed or deleted.**
- **Every text in the Excel file is a text cell.**
