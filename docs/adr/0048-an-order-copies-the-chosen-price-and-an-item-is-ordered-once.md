# An order copies the chosen price, and an Item is ordered once

Decided 1 January 2027. **Builds** [ADR-0042](0042-a-won-item-is-bought-on-a-purchase-order-and-the-sale-is-the-item-itself.md)'s
Purchase Order as far as marking it as sent, with the parts of
[ADR-0047](0047-a-quotation-is-kept-as-it-was-sent.md). ADR-0042 stands, but for the narrower rules
named here.

## What this adds

**A line is a copy from the first save.** The name, the unit, the offered price and the Quote's
frozen applied rate are copied onto it, because a draft is worked on while its figures are agreed.
The name is what the supplier offered, never what the client asked for. So is the unit, and
where the client asked in another one the quantity begins empty: 100 pieces are not 100 boxes. The supplier, the company
and the buyer are read live until the order is sent, and then copied too.

**A draft that no longer fits is not sent.** If a win is taken back, another price is chosen or the
chosen one is corrected, its rate included, the page says so and the draft is deleted and made
again. Nothing is changed on it silently.

**What goes out is what the page had.** As on a quotation, a draft counts its changes, and a save, a
download and "Mark as sent" each name the one on the page. "Mark as sent" keeps what was typed and
marks it in one step. The day to deliver by may have passed by then, if it is the one on the draft. Deleting a draft names it too. The first save names what the page was filled in
from: from another supplier, currency, price or rate by then, or where the client's quantity or unit
or the supplier's lead time was corrected, no order is made and no Item is held. A supplier's
details are changed only over the ones that were shown, and a tick for the signature and the stamp is
for one file, and for the pictures on the page.

**An Item is on one order at most**, draft or sent, whatever quantity was typed. The database holds
that by a unique index, so two tabs cannot both order it. **One order is in one currency**: a
supplier who quoted in two is listed twice.

**One way in.** A member writes an order through `save_purchase_order` and `send_purchase_order`
alone. A line names an Item, and the database fills in the rest or refuses it, for every role.

**The number** is `PO`, the company's day and a count of its own, from the quotation's counter.

**Nothing of the client reaches the paper**: not the name, the request's number or title, a selling
price or a Landed Cost. What makes the paper is never handed them. The note, the delivery place and
the supplier's reference are the Owner's own words, so the page warns beside one that holds the
client's name, and does not stop it: the name on the request, the one on its papers, and the ones its
sent quotations have. An order begins with an empty note and delivery place. Words from another order
could name the client that one was for, so none are brought along.

**A won Item without a chosen price is still listed to order**, with the way to choose or add one.

**A supplier's details are on `suppliers`.** Who sees a supplier is unchanged (ADR-0044). The Owner
of a request with a Quote of theirs may change the details.

**The plan is asked in the database**, when an order is first saved. ADR-0040 keeps such checks in
the app, and this one is where the order is written. Without `purchasing` nothing is listed to
order, and the orders there are can still be read, finished, sent or deleted.

## Who reads and writes

Only the Tender's Owner writes one, marking it as sent included; ADR-0042 lets the Assignee do that
too, and it waits for their view. An Assignee's session may read an order with a line from their own
Quote, and of its lines only those. There is no screen for it yet.

## What comes later

- **Cancelling.** It was not drawn, so there is no button, and a sent order cannot be undone in the
  app. It has to free the Item, which means the unique index then leaves cancelled orders out.
- Confirmed, and the day the supplier promised.
- Part of an Item ordered on its own.
- The list of suppliers, which takes the same details and the same form.
- The Assignee's view.

## What must not be quietly undone

- **A sent order is not changed or deleted**, by any road.
- **Nothing on an order is written to a Quote or an Item.**
- **No client, request or selling price is handed to what makes the paper.**
- **Not Yet Ordered is worked out**, never stored.
