# A quotation is a copy of what was offered, kept as it was sent

Decided 1 January 2027. **Adds to** [ADR-0042](0042-a-won-item-is-bought-on-a-purchase-order.md),
which stands unchanged, and follows [ADR-0044](0044-the-database-keeps-prices-to-the-owner.md): it is
its Tender's Owner's, on the screen and in the database.

## Decision

**A Quotation is the document the client is given, and no Sales Order.** ADR-0042 already says that
the sale is the won Item and is never stored a second time, and that still holds. A Quotation says
what was offered, on a day, under a number. Nothing reads it to learn what was sold, what it was
sold for, or what is still to be bought: whatever wants that reads the won Item.

**A draft follows the prices; a sent one never changes.** A draft stores only what was typed for it:
the discount, the last good day, the note, and whether prices are before or with VAT. Its Items,
prices, company and client are read where they live, each time it is opened. Marking it as sent
copies all of them onto it, and from then on the database refuses to change or delete it, whoever
asks. What is copied is what the person was looking at: if anything moved since, nothing is sent and
they are asked to look again. That goes for what is read and for what was typed, so a draft counts
its changes, and a save, a download and "Mark as sent" each name the one on the page. A client's
details are kept the same way, and only for the client that the page named.

**Changing a sent one makes a new one.** It has a new number and starts from the old one's words.
The old one is kept unchanged, and is marked as replaced when the new one is marked as sent. A Tender
has at most one draft and one that stands.

**Sent is a person's record**, as it is for a Purchase Order in ADR-0042. Awardley sends nothing. It
also records the Tender's submission where nobody had, in the same write, because it is the same
fact.

**A new one begins with the last note its Owner sent to the same client**, from a quotation they
marked as sent, on a Tender that is still theirs. Which client that is goes by the name on the request that it
was made for, as the client's remembered details do. Neither a draft's note, nor a colleague's, nor one
for another client is read for it, and with none the note starts empty.

**A note is for one client.** A draft keeps the name of the client that it was typed for. The database
refuses a save that names another client than the request has, and does not mark such a draft as sent.
When the request is for another client by now, the draft opens without its note, and says so; the note
comes back only when its Owner asks for it. A new one made from a sent one leaves the note out too.

**The number is given at the first save**: `QT`, the company's own day, and a count that starts again
each day. The database gives it under a lock, so two saves at one moment get two. A deleted draft's
number is not used again.

**Money is whole satang, worked out in one place.** The screen, the page and the file take their
figures from `src/lib/papers/figures.ts`, which rounds a line as the price sheet does. VAT is worked out once, on
what is left after the discount, so that the client finds 7% of the amount above it. The price sheet
works it out on each line, and the two totals can differ by some satang. The database holds
only the one rule that must survive every caller: a discount is no larger than the subtotal.

**The client is given no cost, margin, supplier, supplier price or internal note**, because what
makes the page never reads them. An Item without a selling price is left off, and only the screen
says so. Thai words, and Thai VAT without being asked, are for THB alone.

**A signature and a stamp are put on by hand, each time.** The box is off whenever the page is opened,
and that it was ticked is not stored anywhere. The tick is for one file, and for the pictures on the page:
it is off again after the download, and with others in their place. A file is not made without a picture that could not be read. A member's signature is theirs alone; the company's
stamp is its Administrators'.

**The Purchase Order takes the same parts**: the counter, the company's details and pictures, the
figures, the words in Thai and English, and the page.

## Plans

Quotations are on every plan for now, and the owner decides that before it goes live. Nothing checks
a plan for the quotation itself. A selling price still needs a plan with prices (ADR-0040), so on a
plan without them there is nothing yet to put on a new one. One already sent stays readable.

## The PDF

`src/lib/papers/file.ts` is the one place that turns a finished paper into a file, with PDFKit, on
the server. It draws the page that stands beside the form, from the same words and figures. The
column heads stand again on every page with lines on it, and the totals and the signatures are never
parted. Its properties hold a title and no name, and a photograph's own details are taken out.

**An uploaded picture is never kept itself.** The server reads all of it with `sharp` and keeps a plain
PNG copy, at most 2000 by 600 points, without what a camera wrote. PDFKit puts some other pictures on
a page blank or wrongly, and a sent quotation keeps its logo for good. One that can't be read in full
is refused, and the picture before it stays.

The fonts are in the repository under the SIL Open Font License: Sarabun for Thai and Latin, and Noto
Sans SC, which is read only for a paper with a letter that Sarabun has no shape for. Noto has one
weight here, so a client's name in Chinese is not bold.

## What must not be quietly undone

- **No Sales Order.** A Quotation is what was offered, and the won Item is what was sold.
- **A sent Quotation is not changed or deleted**, by any road.
- **Figures are not worked out a second time** anywhere else.
- **The signature is never remembered as on.**
