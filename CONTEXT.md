# Awardley

Tracks client tenders/RFQs at a medical-supplies trading company: what a client asked
for, what suppliers quoted in response, what we bid back, and whether we won.

## Language

The terms below are the **domain** model: what we call things in conversation, in code,
in tests and in ADRs. They are not automatically what the screen says. Where a term is
jargon to a supplier-chaser on a phone, a `_Label_` line records the words the interface
uses instead, per language. The domain term never bends to fit the button; the button is
free to say something a new colleague understands on first read.

A term with no `_Label_` line has none noted here; the words on the screen are in
`src/messages/`.

A term carrying a `_Not built yet_` line is one this glossary has settled and the code has
not caught up with. It is written down because the language is decided, and marked because
a glossary that describes behaviour the app does not have is worse than one with a gap in
it — a reader trusts every other entry here to be true of the running app.

### The client side

**Tender**:
One request from one client, with one deadline and one owner. The unit a client
would recognise as "the enquiry they sent us".
_Label_: en "Client request" · zh 客户询价 (ADR-0045). The email and the WeCom messages say
en "tender" · zh 招标, never 标书, which is the bid *document* and points the other way.
_Avoid_: RFQ, enquiry, bid request

**Tender Item**:
One distinct product a Tender asks for. A Tender always has at least one; multi-item
Tenders are normal and the model carries them natively.
_Label_: en "Item" · zh 产品项 — one word, everywhere. 招标明细, 条目 and bare 产品 are
three more names for this and are not used.
_Avoid_: line item, product, requested product, SKU

**Bid**:
What we submit back to the client — our offer, derived from the Quotes we selected.
Distinct from a Quote, which points the other way.
_Avoid_: our quote, submission, proposal

**Reference Image**:
A picture the *client* supplied showing what a Tender Item is asking for. It belongs on
the Tender Item, so that it sits beside the Quote Photos it is meant to be compared
against. Points the opposite way to a Quote Photo and is never called a photo.
_Avoid_: photo, client photo, RFQ image, attachment

**Unassigned**:
A Reference Image that has arrived on a Tender but has not yet been said to be of any one
Tender Item. The state every Reference Image starts in, and a finished one rather than a
half-written one: they arrive as a single email carrying five pictures, with nothing in it
saying which Item each is about, so the upload is per-Tender and the assignment is a
separate act afterwards. Shown on the Tender rather than hidden until somebody places it,
because the ones nobody has placed are the ones with work outstanding on them.
_Avoid_: orphan, pending, untagged, unlinked

### The supplier side

**Quote**:
One supplier's price for one Tender Item. A supplier who prices three items produces
three Quotes; a supplier who can only price two produces two.
_Label_: en "Price" · zh 价格 (ADR-0045). The panel for one is en "Add a price" · zh 填写价格, or
en "Correct a price" · zh 更正价格, and what is not always asked for is behind en "More" · zh 更多.
_Avoid_: supplier quote, quotation, offer

**No Supplier Found**:
An Assignee's explicit record that they could not source a Tender Item. Silences the
sourcing nag for them and distinguishes "nobody could supply this" from "nobody tried"
— which mean opposite things when deciding whether to Bid at all.
_Label_: en "No supplier found" · zh 找不到供应商, undone by "I found one after all" ·
我后来找到了, and left for a price by "Add a price instead" · 改为填写价格. The words round it say that it is the reader's own answer and not the Item's.
_Avoid_: skipped, unavailable, N/A

**Alternative**:
A Quote where the supplier priced a different product from the one the Tender Item
asked for. Carries the substitute's own name — never buried in notes.
_Label_: en "Different product" · zh 替代品; the box that says so is en "This is a different
product" · zh 这是替代品, and the substitute's name en "What the supplier offers" · zh
供应商报的产品.
_Avoid_: substitute, equivalent, non-exact

**Quote Photo**:
A picture the *supplier* supplied showing what they can actually provide, attached to
the Quote. Load-bearing rather than decorative: on an Alternative it is often the only
way to judge how far the substitute really is from what was asked for.
_Avoid_: photo, image, supplier image, attachment

**Not Yet Sourced**:
A Tender Item an Assignee holds and has neither Quoted nor marked No Supplier Found. The
third sourcing state, and the only one that is overdue: an Item nobody has touched means
different work from one somebody has already given up on.

It has a screen of its own: **My work** lists the Items an Assignee is Not Yet Sourced
on, and nothing else anybody could still answer for. The list is finishable — marking No
Supplier Found removes a row just as entering a Quote does, because both are answers and
only silence is not.

Two things end a row without the Assignee doing anything, and they are the price of
finishable: an Item whose **Outcome** has been recorded, and one on a Tender whose **Bid
has gone out**. Neither is still work — the client pulled it, or it was bid without their
price — and a row nobody is asking for is one no honest act of theirs could ever clear.
Leaving them on would mean an Assignee reaching zero only by claiming they could not
source something that was never wanted.
_Label_: the list's view of them is en "Needs prices" · zh 还缺价格. The line under it, when it is
chosen, names both answers, a price and "No supplier found", because "without a price" would
count an Item somebody has already answered for (ADR-0045). The view shows the Owner every such
Item, whoever holds it, and anybody else only the ones they hold and have not answered.
The screen is "My work", its rows stand under en "Prices to find" · zh 要找的价格, and a row is never
headed "pending".
On the page of one client request, an Item nobody has answered for reads, to its Owner, en "No price
yet" · zh 还没有价格: it is the whole team's silence, and never "from you", which is for the reader's
own answer.
_Avoid_: no quote, missing, blank, pending, unsourced — the last is the abbreviation a URL
key reaches for, and it is still a second name for this

**Assignee**:
A user working a Tender Item. Assignment is per Item, and how many Assignees an Item
carries is the whole of what a team's way of working says: several on one Item is
competing, one Item each is dividing, and one Tender may do both (ADR-0033). Nothing asks
an organisation which it does.

Taihue competes — each Assignee sources every Item they can through their own suppliers,
because comparing their Quotes is the point. Only an Assignee may enter Quotes on an Item
they hold, since they are the one who actually asked the supplier.

An Assignee sees their own Quotes and no one else's, and sees no money at all
(ADR-0020), and the database holds them to it as well as the app (ADR-0044). Comparing is
the Owner's act, not theirs.
_Label_: en "People finding prices" · zh 找价格的同事 — named by what they do, and never
负责人, which is the Owner. The messages that are sent say en "assignee" · zh 参与人.
_Avoid_: sourcer, responsible person, assigned user

**Owner**:
The user who created a Tender. Accountable for the client relationship and for the Bid
going out on time; receives submission and decision reminders. Usually also an
Assignee. A role, not a rank — every user can create Tenders and be an Assignee.

**Ownership is accountability, not exclusive write access.** Under ten trusted users there
is no editing gate beyond org membership: anyone who can see a Tender may correct it or its
Tender Items. What ownership does confer is named elsewhere — comparing and the money
(ADR-0020), assigning somebody other than yourself, and recording what came of it: only the
Owner records that the Bid went out or an Item's **Outcome**, or takes either back
(ADR-0044). So a Tender is its Owner's to hand over and nobody else's, until they are
**Disabled**, when an Org Admin can (ADR-0044). Said here because two documents have
now called the edit surface "the Owner's screen" on the strength of the glossary not saying
otherwise.
_Label_: en "Owner" · zh 负责人 — held for this term alone.
_Avoid_: manager, admin, lead

**Mine**:
A Tender you own, or one holding an Item you are an Assignee on. Spans both roles
deliberately: an Owner does not
stop working a Tender because a colleague is sourcing it, and an Assignee's own suppliers
are their work whoever owns the Tender.
_Avoid_: my work — which is narrower and already taken, naming the Items you are Not Yet
Sourced on rather than the Tenders you are working; my tenders, assigned to me, involved

**Selected Quote**:
The Quote we chose to build our Bid from, per Tender Item. Different Tender Items on
the same Tender may be Selected from different suppliers.
_Label_: en "Choose", then "Chosen" · zh 选定, 已选定. An Item without one reads en "Not
chosen yet" · zh 尚未选定.
_Avoid_: chosen, winning quote, accepted

**Ruled Out Quote**:
A Quote the Owner has judged unsuitable — the wrong product, an Alternative that is not
near enough, photographs that do not show what the client described. Faces the opposite
way to the Selected Quote, and the Owner may rule out as many as they like on one Tender
Item. Ruled out on **fit**, never on price: it survives a correction to the price and is
cleared by one to the product, and the Quote leaves the ranking and the Item's banners
because a ranking is a statement about the offers still under consideration (ADR-0032).
The Assignee who sourced it is never told, and nothing they do with it gives it away.
Stands last under its Item and can be taken back, so nothing is hidden by price.
**Not No Supplier Found**, which is an Assignee saying they could not source the Item at
all. Every Quote on an Item being ruled out is a third thing again: offers arrived, and
none of them fit.
_Label_: en "Rule out" · zh 排除 — a plain instruction like "Choose" rather than the
first person No Supplier Found uses, because only the Owner ever sees it. The state reads
en "Ruled out" · zh 已排除, against 已选定.
Its own button undoes it: en "Reopen" · zh 重新纳入 — the
Quote is put back among the offers under consideration, and nothing is handed back to the
Item, which is why it is not "Choose".
_Avoid_: rejected, declined, passed — all three say the supplier was told, and nobody is;
discounted, which is money on a screen made of prices; unsuitable, which is a status where
this is an act.

### State

**Progress**:
Where a Tender has got to, derived entirely from its data — never stored, never
hand-maintained. Runs `new` → `sourcing` → `quoted` → `submitted`. The list filters by it
and is not grouped by it: see **Group**.
_Label_: en "New" · "Finding prices" · "With the owner" · "Sent"; zh 新询价 · 正在找价格 ·
等待负责人处理 · 已发给客户. The Owner's is worked out from everybody's Quotes. Anybody else's is
worked out from their own answers on the Items they hold, so that no filter tells them of a
colleague's (ADR-0020), and a Tender that asks nothing of them is "With the owner". The words
and the line that explains them say whose turn it is, and never who has entered a price.
_Avoid_: status, stage, state

**Next Step**:
The one thing a Tender asks of the person reading it: ask somebody for prices, add a price,
wait for a colleague, choose, make the quotation, write down the client's answers, order what was won. Derived
on every read from what that reader may already know, never stored, and therefore different
for two people looking at one Tender. The Owner's follows everybody's answers; an Item they
find prices for themselves and have not answered is said under it, as **Not Yet Sourced** is
each person's own. Never says to anybody but the Owner whether a colleague
has found a price (ADR-0020).
_Avoid_: action, task, to-do, status

**Group**:
Which part of the list a Tender stands in, decided by whose move the **Next Step** is. A
Tender is in exactly one. **Submission Missed** stands above the rest.
_Avoid_: section, stage, column

**Outcome**:
How a **Tender Item** ended: `won`, `lost`, `no_bid` (we chose not to bid), or
`cancelled` (the client pulled it). Human-set and stored per Item, because clients
can award part of a Tender to us and part to a competitor. Null until decided.
A Tender's overall outcome is derived from its Items' Outcomes, never stored.
_Label_: en "Client's answer" · zh 客户的答复; `no_bid` is en "Not offered" · zh 未报价.
_Avoid_: status, result, final status

**Internal Quote Deadline**:
When Assignees must have their suppliers' Quotes in, so the team can pick what to Bid.
Set per Tender. Ours to enforce.
_Label_: en "Prices needed by" · zh 价格截止日.
_Avoid_: deadline, quote deadline

**Client Submission Deadline**:
When our Bid must reach the client. Missing it kills the Tender outright.
_Label_: en "To the client by" · zh 答复客户截止日.
_Avoid_: deadline, submission deadline

**Sourcing Overdue**:
The Internal Quote Deadline has passed and an Assignee has neither a Quote nor No Supplier
Found on an Item they hold.
Derived, never stored. Still fixable; concerns that Assignee alone.
_Label_: en "Late" · zh 已逾期, on an Item under the heading en "Prices to find" · zh
要找的价格, which holds every Item still to be answered.
_Avoid_: late, overdue

**Submission Missed**:
The Client Submission Deadline has passed with nothing submitted. Derived, never
stored. The Tender is dead — this is the failure the product exists to prevent.

The *state* is derived on every read, and the *announcement* is a Reminder like any
other: one row, dated the day after the deadline, because a deadline has not been missed
until it has passed. That is what makes it said once rather than every morning after,
and what makes a client's extension re-arm it (ADR-0015).
_Label_: en "Past the client's date" · zh 已过答复客户截止日.
_Avoid_: expired, lapsed, overdue

**Awaiting Decision**:
Submitted, with Outcomes still unrecorded. Not a failure — the normal resting state of
a live Tender, and a prompt to chase the client.

Progress `submitted` draws this same set, which is why ADR-0007's 29 August 2026 amendment
demoted this from a heading to a term. The list's **Group** draws it too, since ADR-0045.
_Avoid_: pending, open, in progress

**Decision Chase**:
The Owner's own reminder to go and ask the client how it went, on a day they name
outright. Off unless set, because clients rarely state when they will decide and there is
no honest day to guess. The only Milestone with no offset, and the only one silenced by a
Tender *not* having been submitted — there is no decision coming on a Bid that never went.
_Avoid_: follow-up, chase-up reminder, decision reminder

**Outcome News**:
The message that follows an Item being recorded `won` or `lost`. It reaches **every
Assignee who quoted that Item**, not only the one whose Quote we bid, and says a different
thing to each: the losers' only feedback anywhere in this app on how their supplier
compared comes from this message. `no_bid` and `cancelled` are silent — neither is a
verdict on anybody's sourcing. The one message that fires on a write rather than on the
cron (ADR-0015).
_Avoid_: outcome notification, result announcement, win notification

**Email**:
The channel every organisation has without configuring anything, and the floor every
Reminder, Digest and piece of Outcome News reaches its people through (ADR-0034). Unlike
the Group Robot it has exactly one reader, which makes it the one outbound surface written
in the language that reader chose. It says no more than the group post does: a message
that would need a price is still a message that should be a link.
_Label_: not named on a screen as a channel — a Reminder is a Reminder, and which
transport carried it is not the reader's business.
_Avoid_: notification email, mail, transactional email, alerts

**Group Robot**:
The WeCom webhook a notification may *also* leave through — one URL, posting into one
group chat. The only WeCom surface this project is not gated out of, and an extra rather
than the floor: an organisation that sets none still gets everything by Email (ADR-0034).
What it says is deliberately narrow: never a price, a Margin or a supplier's name
(ADR-0012).
_Label_: en "WeCom group" · zh 企业微信群 — named for where the messages arrive. The one
sentence that keeps "robot" · 机器人 is the one walking somebody through WeCom's own interface to find the webhook: a wayfinding
instruction has to use the name the feature carries on the screen it is sending them to.
_Avoid_: bot, webhook, notifier, WeCom integration

**Reminder**:
A nudge that a Tender's deadline is coming, reaching its people by Email and, where an
organisation has one, through the Group Robot as well. One stored row per
Milestone per offset, carrying the day it comes due — so a run the cron missed catches
up rather than skipping, and moving the deadline re-dates the whole set.
_Avoid_: notification, alert, nag, ping

**Milestone**:
The dated thing a Reminder is counted from. Four of them: the Internal Quote Deadline,
the Client Submission Deadline, the Submission Missed announcement, and the Owner's own
decision-chase date. Which Milestone a Reminder is for decides three things — who it @s,
what its line says, and what makes it stop being worth posting. The Internal Quote
Deadline reaches only Assignees who have entered no Quote and still hold an Item they have
not answered with No Supplier Found; the other three reach the Owner. Two count *back* from
a date the Tender already holds; Submission Missed counts one day forward; the decision
chase fires on the absolute day the Owner set.
_Avoid_: event, trigger, deadline type

**Digest**:
The once-daily message listing every open Tender and its next
Milestone. Answers "what is going on right now"; distinct from a Reminder, which fires
only when a specific deadline approaches. Open means what the tender list means by it:
no Outcome recorded yet. It **@s nobody** — a daily mention is how a group learns to mute
the robot it also hears the Reminders through — and it is **silent on a morning with
nothing open**, because a daily message with no work in it is the same lesson by a
slower route. It is stateless: nothing records that one went out, and a Digest missed is
answered by tomorrow's rather than caught up.
_Label_: en "daily summary" · zh 每日摘要. "Digest" is ours; a capitalised proper noun
for a thing the reader has no screen for is the worst string in the app.
_Avoid_: summary, daily report, standup

### Money

**Reporting Currency**:
The one currency an organisation's comparison and dashboard figures are displayed in.
Thai Baht for a Thai trading company, and the organisation's own answer rather than the
product's — a second customer reporting in THB because Taihue does would read every total
on every screen in a currency they do not trade in. Quotes are always stored in the
currency the supplier quoted; conversion is for display only and is always marked as
derived — which is a claim about provenance and not about prominence, so which of the two
figures a given screen leads with is that screen's decision to make.

An Org Admin sets it, and **a Tender is stamped with it when it opens**. Changing the
setting changes what the next Tender opens in and nothing about one that already exists —
a total that stayed put while its label moved would break the **Frozen Rate**'s guarantee
as surely as one that moved, and re-deriving the old rows is refused by ADR-0018 in as
many words (ADR-0036). Every figure under one Tender is therefore in one currency, which
is what lets a Working Sheet rank a column at all; money is never summed across two of
them, and a figure spanning Tenders is broken out per currency rather than added up.
_Not built yet_: an Org Admin cannot change it. Signing Up asks it, so a new organisation
reports in what it answered rather than in the column's THB default (ADR-0039) — but once
answered, the only way to change it is SQL, because the Settings picker is not built.
_Avoid_: base currency, home currency, display currency

**FX Buffer**:
How much is added to the ECB mid-market rate before a foreign price is converted, held on
the organisation as a percentage rather than in code — the real spread Taihue's bank
charges on THB↔CNY and THB↔USD was outstanding when the spec was written, so it is a
setting an Org Admin changes rather than a deploy (buildspec_2 A3). It errs toward
*overstating* cost on purpose: mid-market is not what a bank charges, and a Bid built on
an understated cost is one that wins and loses money. **Changing it changes what the next
Quote freezes** — nothing walks existing Quotes to re-price them, and a change that did
would be a bug rather than a feature. The one already-frozen pair that moves moves for a
different reason: correcting the day a Quote *claims* re-runs the freeze against that
date, at the buffer as it then stands, because the re-frozen row has to be one the create
path could produce (ADR-0018).
_Label_: en "Foreign prices" · zh 外币价格 — named for what it is about, because "buffer" is
a word only we would have used for it. On its own screen it is what is "added to the market
rate".
_Avoid_: spread, markup, fx margin, safety factor

**Frozen Rate**:
The pair of exchange rates a Quote stores at the moment it is entered — ECB mid-market
and the buffered rate actually applied — together with the day ECB published them. Never
re-fetched by a clock, a cron or a backfill, so a ranking somebody saw is reproducible
from the row a year later and no dashboard total moves because a currency did. Both are
kept so the buffer stays visible and cannot be applied twice. A Quote already in its
Tender's **Reporting Currency** stores both as 1 and is not converted at all.

The one thing that re-freezes it is a human correcting the day the Quote *claims*: the
rate has always belonged to the quoted date rather than to the day somebody typed it in,
so a corrected `quoted_at` gets the rate for the new date and a corrected price keeps the
rate it had (ADR-0018).
_Avoid_: exchange rate, fx rate, conversion rate

**Stale Rate**:
A Frozen Rate taken from the last one this app stored, because the rate service could not
be reached. Recorded rather than refused: an Assignee holding a price the supplier just
gave them must never be stopped by a service in Frankfurt. It is shown as stale wherever
the converted figure is, because two Quotes frozen on different days can differ by more
than the gap the comparison is claiming to show.
_Label_: en "Last known rate" · zh 最近已知汇率 — it can be the price's own day's, so no
screen says that it is another day's.
_Avoid_: old rate, cached rate, fallback rate

**Landed Cost**:
What a Tender Item actually costs us — the Selected Quote's price converted to the
Tender's **Reporting Currency**, plus shipping, duty and handling. Pre-filled from the Quote, then edited, because
supplier prices often exclude freight.
_Label_: en "Cost to us" · zh 到岸成本, which is the ordinary trade term and needs no
softening.
_Avoid_: cost, cost price, ex-works price

**Unconfirmed**:
A Landed Cost still sitting at its pre-filled value, which nobody has yet added shipping,
duty or handling to. Any Margin derived from one is understated in cost and overstated in
profit, so it is shown as provisional rather than as a number. Nothing is blocked and
nobody is nagged — the figure simply does not pretend to be final. Writing the figure by
hand is what confirms it: touched and vouched-for are one fact, not two (ADR-0014).
_Label_: **"Provisional"**, one word, everywhere it appears — it says what the figure is
rather than what somebody failed to do. The app shipped two labels for this one state,
"Unconfirmed" and "Provisional"; the second wins and the first leaves the interface.
_Avoid_: unedited, draft, estimated, incomplete, unconfirmed *as a label*

**Margin**:
Selling price minus Landed Cost, on a Tender Item. Always computed, never entered.
Internal-only — and internal now means the Owner, not the org (ADR-0020).
The one figure on the sheet that is a *change* rather than an amount, so the one that
says which way it went: a triangle, an explicit sign, and a hue decided by the language
the screen is rendered in — red for a gain in `zh-Hans`, green for a gain in `en`
(ADR-0023). A Margin that is **Provisional**, or that cannot be computed at all, carries
none of the three: there is no direction to claim until the figure is a figure.
_Label_: en "Profit" · zh 毛利.
_Direction_: a screen reader hears words in place of the triangle (`money.direction`).

**Working Sheet**:
The Owner's surface for deciding a Tender: every Tender Item with the competing Quotes
ranked beneath it, the Selected Quote, and the pricing that turns it into a Bid. The act
performed on it is a judgement about *fit* before price — the Owner is the client's
direct contact and decides which Quote satisfies what the client asked for — so a ranking
orders it and does not settle it (ADR-0030). Not drawn for an Assignee.
_Label_: en "Items" · zh 产品项 — the screen names the parts, never the sheet. It is the
items table of the client request's page (ADR-0045).
_Avoid_: comparison table, quote list — it is a table only from 1024px up

**Coverage**:
How many Tender Items carry a selling price, out of those we offer: an Item that is no-bid
or cancelled is left out. Sits at the head of the
Working Sheet's totals, at the foot of the items, because the three money figures beside it mean nothing without
it: a Bid total across two of four Items must not be read as the Tender's.
_Avoid_: completeness, progress, fill rate

**Bids Out**:
The money still riding on Bids the client has not ruled on — selling price × quantity
across Tender Items with no Outcome, on submitted Tenders. An Item already won is
money banked, not money at stake, and drops out. Replaces the deleted "total quoted
value", which summed competing Quotes for the same goods and so overstated by ~7×.
_Not built yet_: no screen shows it.
_Avoid_: pipeline, total quoted value, open value

### Purchasing

Everything in this section is settled language and unwritten code: ADR-0042 opened the
module on 21 October 2026, and the ticket that builds it will take the `_Not built yet_`
lines off.

**Supplier**:
A company we buy from, held once per organisation and pointed at by every Quote they
give us. Named here for the first time because a Purchase Order is addressed to one, and
a document needs a recipient with a contact person, a way to reach them and an address —
which a name and a country are not. A trading company's supplier list is an asset of its
own, not a side effect of its Quotes.
Everybody in the company sees and corrects its names, its contact, what it sells and what is good to
know; what it charges stays with the Quote (ADR-0050). It is still created in passing from a Quote,
and has one **other name**, in Thai or Chinese, by which it is the same supplier.
Somebody finding prices may note that they **asked** one for an Item. That is their own note, told
to the Owner as well: nothing is sent, and the Item goes on needing a price.
_Label_: en "Supplier" · zh 供应商; the note en "I asked them" / "Asked, no price yet" · zh 我已询问 /
已询问，还没有价格.
_Avoid_: vendor, source, manufacturer — the last may be true and is not what the word
means here

**Quotation**:
The document a client is given for one Tender: its Items with a selling price, the discount, the
VAT, the last day it is good until and a note. Its Owner's alone. A **Draft** follows the Tender's
prices; one marked as **Sent** is kept as it was, and changing it makes a new one with a new number,
which marks the old one as **Replaced** once it is sent itself. Sent is the human's record; the app
sends nothing. It says what was offered and is no sales order: the sale is the won Item (ADR-0042,
ADR-0047). What a supplier told us is a **Quote**, and the two are never called by each other's name.
_Label_: en "Quotation" · zh 报价书; the states en "Draft" / "Sent" / "Replaced" · zh 草稿 / 已发送 /
已取代.
_Avoid_: quote, offer, price sheet (that is the file with prices in it), 报价单

**Client Details**:
A client's legal name, address, tax number and branch as they stand on its papers. Typed once on a
Quotation and used again for every Tender under the same client name.
_Avoid_: customer, client record, contact

**Company Details**:
What the organisation's own papers say of it: its name, address, tax number, logo and stamp, and the
bank details that a Tax Invoice carries. An Org Admin's to change, in Settings. A member's signature is
beside them and is that member's alone.
_Label_: en "Papers" · zh 单据, in Settings.
_Avoid_: seller, letterhead, company profile

**Purchase Order**:
One order to one Supplier, under one Tender, listing the won Tender Items whose Selected
Quote is theirs. Raised by the Owner after the win; a Tender won across three suppliers
raises three. It is the first link in the chain after "won", and there is no Sales Order
before it: the sale *is* the won Item, which already says the client, the quantity and
the selling price (ADR-0042). Priced in the Supplier's currency and derived into the
Reporting Currency at the Quote's Frozen Rate, never at a fresh one.
Its states are facts — **Draft**, **Sent**, **Confirmed**, **Cancelled** — read off
dates the way Progress is, not a column somebody sets. Sent is the human's record that
the Supplier was given the document, by whatever channel; the app does not send it.
Confirmed carries the day the Supplier promised. A Draft may be deleted; a Sent order is
only ever Cancelled, because the Supplier has seen it. Confirmed and Cancelled are not built
yet, and until they are a Sent order stays as it is (ADR-0048).
_Label_: en "Purchase order" · zh 采购单; the states en "Draft" / "Sent" / "Confirmed" /
"Cancelled" · zh 草稿 / 已发出 / 已确认 / 已取消.
_Avoid_: PO as a label (it is fine in conversation), order, sales order, requisition

**Purchase Line**:
One Tender Item on one Purchase Order: quantity, unit price and currency, pre-filled
from the Selected Quote and then edited, because clients award fewer than they asked for
and suppliers move on price once the order is real. Keeps a pointer to the Quote it came
from, and **never writes back to it or to Landed Cost** — what was quoted, what the Bid
was costed on and what we actually bought at are three facts (ADR-0042). It carries the name of what the Supplier offered, which on an
Alternative is not the name the client asked for.
_Label_: the document shows items, not "lines"; the word is ours.
_Avoid_: line item, order item, PO line

**Not Yet Ordered**:
A won Tender Item whose ordered quantity — summed over its Purchase Lines on orders not
Cancelled — is short of what was won. Derived, never stored. The purchasing counterpart
of Not Yet Sourced: the finishable list of what the win still obliges us to buy, which
empties by raising orders and refills when one is Cancelled or an Outcome is cleared. For now an
Item is on one order at most, and one that is on a Draft or a Sent order is off the list whatever
its quantity (ADR-0048).
_Label_: named by what is owed rather than by its condition — en "To order" · zh 待采购.
_Avoid_: unordered, pending purchase, open, backlog

**Supplier Details**:
A Supplier's legal name, address, tax number and branch as they stand on a paper, and the contact
person and how to reach them, which do not. Typed once on a Purchase Order and used again for
every order to them.
_Avoid_: vendor record, supplier profile

### Invoicing

What was delivered, the paper a client pays on, what they paid, what we pay our Suppliers, and what of it
goes to the accountant each month. Only an Org Admin and the Accountant have these pages, which are in
Thai for everyone (ADR-0049, ADR-0051, ADR-0052, ADR-0053).

**Accounting**:
The place in the menu where all of this is. Its tabs are the parts that exist: **Money In**, which is
who has not paid, **Money Out**, which is the **Supplier Bills**, the **Tax Invoices** and **Month End**.
_Label_: th "บัญชี", for every reader, with "เก็บเงิน", "จ่ายเงิน", "ใบกำกับภาษี" and "สิ้นเดือน".
_Avoid_: finance, billing, bookkeeping

**Client PO**:
The order a client sends us, kept as its number, its day, its VAT and its lines. It is read from the
client's PDF or typed, a person checks it, and it stands alone: a Tender may be behind it and need not
be. Rows from a spreadsheet are not pasted into it for now, because they can contradict their own sheet
about VAT and prices and no rule covers every sheet (ADR-0049). The same number from the same client is
the same one. It points the opposite way to a **Purchase Order**, which is ours to a Supplier.
_Label_: th "PO" · "PO ของลูกค้า".
_Avoid_: purchase order, sales order, client order

**Tax Invoice**:
The paper for what was delivered of one Client PO: delivery order, invoice and tax invoice in one, as
an original and a copy. A **Draft** has no number. An **Issued** one has the next number of its series
and never changes. What is invoiced of a PO is worked out from the issued ones, never stored.
_Label_: th "ใบกำกับภาษี"; the states "ร่าง" / "ออกแล้ว". Where the rest of the app names it: en "tax
invoice" · zh 税务发票.
_Avoid_: bill, receipt, invoice number for a draft

**Item Name**:
What an Org calls a client's item on its invoices, remembered by the exact words in the PO once a
person has checked it. A Tender Item's own name is another thing and is never read for it.
_Avoid_: translation, dictionary, product

**Payment**:
Money that one Client paid for one Tax Invoice or several, on one day. The money that reached the bank
and the **Tax Held Back** come to exactly what it pays of them. What is **Left** on an invoice is its
total less its payments, worked out and never stored. A wrong one is **Undone** with a reason, and is
never corrected or deleted (ADR-0051). One that goes out is to one Supplier for one **Supplier Bill**
or several, by the same rules. It is a person's record of what they paid at the bank: the app pays
nobody (ADR-0052).
_Label_: th "รับเงิน" · "ค้างจ่าย" · "ยกเลิกการรับเงิน"; out "จ่ายแล้ว" · "รอจ่าย".
_Avoid_: transaction, settlement, a "paid" mark

**Tax Held Back**:
What a client keeps of an invoice and pays to the tax office for us, worked out on the value before
VAT. It counts as paid. Of a **Supplier Bill** it is what we keep. The rate is suggested by what the
bill is for, and a person says it.
_Label_: th "ลูกค้าหัก ณ ที่จ่าย"; on a bill "หัก ณ ที่จ่าย".
_Avoid_: withholding, discount, deduction

**Receipt**:
The paper for one **Payment**, as an original and a copy, for the money and the Tax Held Back together.
It has the next number of its own series, is made with its payment or not at all, and never changes.
When the payment is undone the receipt is cancelled and keeps its number.
_Label_: th "ใบเสร็จรับเงิน".
_Avoid_: Tax Invoice, slip (a slip is what the client sends)

**Imported Invoice**:
The record of a tax invoice that was made elsewhere, brought in from a sales list kept in Excel. It can
be paid like any other, and has no PDF and no Receipt. An **Import** is the rows of one file that went
in together, and can be undone while nothing in it was changed.
_Label_: th "จากรายการเดิม" · "นำเข้าจาก Excel".
_Avoid_: Tax Invoice for one of these, migration, legacy invoice

**Supplier Bill**:
What a Supplier asks us to pay, kept as its number, its day, when it is due, its amounts and the files it
came as. It is there once a person has saved it, and the same number from the same Supplier is the same
one. It can come before its tax invoice, and can name the **Purchase Order** it is for. It is changed only
while nothing is paid on it, and a wrong one is cancelled with a reason (ADR-0052). Its tax invoice can be
added later, paid or not, where the amounts are the same (ADR-0053).
_Label_: th "บิลซัพพลายเออร์".
_Avoid_: Tax Invoice (that is ours to a client), expense, payable, purchase invoice

**Waiting File**:
A file that was brought in and is not a Supplier Bill yet. It stands with what was **read** from it, which
nobody has verified, or with why nothing was. It counts nowhere, and can be removed.
_Label_: th "รอตรวจ".
_Avoid_: draft bill, upload, inbox

**Month End**:
What the papers of one month come to, and what is left to do before they go to the accountant. Our Tax
Invoices are in it by their day, Supplier Bills by their **Tax Month**, and payments by theirs. Each figure
is the sum of the papers listed behind it, worked out and never stored (ADR-0053). It is not a tax return:
the app files nothing.
_Label_: th "สิ้นเดือน"; a list is "รายการขาย", "รายการซื้อ" and so on.
_Avoid_: closing, period, tax report, "รายงานภาษีขาย", "รายงานภาษีซื้อ"

**Tax Month**:
The month that the VAT of a Supplier Bill is used in, as a person said it: that of its tax invoice or one
of the six after. A bill without one counts in no month, and the list of its own month says why.
_Label_: th "ใช้ภาษีซื้อในเดือน".
_Avoid_: claim period, accounting period

**Missing Number**:
A number that is not there between the first and the last of an invoice series in one month. An Imported
Invoice counts as there. Somebody can say why it is missing, and the words go into the list.
_Label_: th "เลขที่ไม่มีในรายการ" · "ใส่เหตุผล".
_Avoid_: gap, skipped invoice, lost invoice

**Pack**:
The one zip file of a month: an Excel file with its lists, and its papers, each named by its number. It is
made in the browser, and not at all when a file cannot be had.
_Label_: th "ชุดเอกสาร".
_Avoid_: export, archive, report

**Sent Month**:
A month that a person marked as sent to the accountant, kept with who, when and what each paper said then.
The app sends nothing and the mark holds nobody back. A paper that is different since is listed with what
changed, and the month can be marked again.
_Label_: th "ทำเครื่องหมายว่าส่งแล้ว" · "เปลี่ยนไปหลังจากส่ง".
_Avoid_: closed month, locked, filed, submitted

### Identity

**Settings**:
The one place a member changes what is theirs and an Org Admin changes what is the
organisation's. It has two parts, and which part a thing is in is the whole of what the
division says. **The reader's own** is what affects them alone — which company they are
looking at, the language they read in and the **Theme** they read it in — and every member
has one. **The company's** is what affects everybody, and only an **Org Admin** has one: People, the Group Robot,
Foreign prices and the **Plan** — the first three had been three loose rows in
a menu with no collective name until this term existed, and the fourth is where the
organisation pays (ADR-0041).

The two are named apart so that an Org Admin can tell at a glance which of their changes
land on their colleagues' screens. Where the parts sit and what is drawn for whom is
[ADR-0045](docs/adr/0045-the-app-looks-the-way-the-owner-chose.md)'s, not this entry's.
_Label_: en "Settings" · zh 设置 · the parts are headed by the reader's own name and the
company's name. An organisation is en "company" · zh 公司 on every screen.
_Avoid_: admin, admin area, console, configuration, options

**Theme**:
Whether a member's app is painted light, dark, or whatever their device is currently asking
for. Three answers — System, light and dark — with System the default, so nobody is blinded
at night without having asked for anything and nobody is asked a question that has a good
answer already. It is the reader's own and is remembered on their user record rather than
on the handset, so it follows them to the next device
([ADR-0024](docs/adr/0024-the-theme-is-the-readers-not-the-devices.md)) — the same posture
the language has, and the opposite of an organisation-level setting, which changes what a
colleague sees.
_Avoid_: dark mode, night mode, colour scheme, skin

**Org Admin**:
A user who may invite others into one organisation. A capability, not a rank — an Org
Admin has no extra visibility and no say over Tenders they don't own, save handing over
the Tender of an Owner who has been **Disabled** (ADR-0044). The company's Client POs,
Tax Invoices, Supplier Bills and Payments are theirs and the **Accountant**'s alone (ADR-0049, ADR-0051,
ADR-0052). Still a boolean and
deliberately not a role enum, but it is a property of a **Membership** rather than of a
person: admin of one organisation says nothing about any other. An organisation must
always have at least one, so the last one cannot be Disabled (ADR-0017).

Beyond inviting and that handover, the capability governs only the company's part of
**Settings**. Paying is in it: only an Org Admin starts a Trial, goes out to Stripe to
subscribe, or opens the billing portal (ADR-0041).
_Label_: en "Administrator" · zh 组织管理员.
_Avoid_: admin, owner, superuser, manager

**Accountant**:
A user who has the Client POs, Tax Invoices, Supplier Bills and Payments of one organisation, with the
client and company details those need, and nothing else of it: no Tender, price, cost or profit, and no
signature or stamp. To record a bill they are told a Supplier's name, legal name, tax number and branch,
and the number, day and total of the Purchase Orders sent to it, and no more of either (ADR-0052). A
capability on the **Membership**, like the
Org Admin's and never together with it. Only an Org Admin gives it or takes it away, and nobody who
still owns a Tender or is an Assignee can be given it (ADR-0049).
_Label_: en "Accountant" · zh 会计.
_Avoid_: bookkeeper, finance, external user, read-only

**Invite**:
The email an Org Admin sends to bring someone into *their* organisation. The only way a
Membership of an existing organisation is ever created. It leaves through Supabase
Auth's own mailer rather than the app's Email transport — the one email that does,
since ADR-0034 made Email the floor for Reminders, the Digest and Outcome News.
Scanning a WeCom QR code never creates an account. Signing up creates a new, empty
organisation and never joins an existing one — so no stranger can put themselves inside
another org's prices (ADR-0017, ADR-0039). An Invite grants Membership only; becoming an Org Admin
is a separate deliberate act by an existing one. It can make the person the **Accountant** from
the start.
_Avoid_: signup, registration, onboarding link, join request

**Signing Up**:
How an organisation comes to exist: one person fills in a form, opens the link in the email
it sends and sets a password, and only then does a new, empty organisation appear with them
as its first Org Admin. It never joins an existing one —
there is no organisation to choose on the form and no lookup by name — because inside an
org a member reads every Tender and every client, so a self-chosen "join" would hand over
the business. Bringing somebody into an organisation that already exists is an Invite's
job and nobody else's (ADR-0039). During the closed beta the form also asks for the
**Beta Code**.
_Label_: en "Create your company" · zh 创建公司.
_Avoid_: registration, onboarding, join, setup — the last was the guarded screen this
replaced

**Beta Code**:
The one string the operator hands an invited client during the closed beta, and the whole
of what makes Signing Up invitation-only. Held on the deployment rather than in the
database, and unset means nobody can sign up. It is the guest list, not the org boundary:
somebody holding it gets an empty organisation of their own and nothing of anybody else's
(ADR-0039). Not an Invite, which is an Org Admin's act and opens an organisation that
already exists. Open self-serve signup, when it comes, is this entry leaving.
_Label_: en "Invitation code" · zh 邀请码 — the words the client's email used, and not a
domain term.
_Avoid_: setup secret, access code, invite code, promo code

**Connected WeCom**:
A user who has linked their WeCom identity to their existing account, and may thereafter
log in by scanning instead of typing a password. Linking happens once, while already
signed in — never inferred at login. A user who is not Connected loses nothing but
convenience.
_Not built yet_: put off in ADR-0008.
_Avoid_: WeCom user, linked account, SSO user

**Chat Link**:
What lets one member read their own open work by sending a word to the private bot in a chat
app, which is WeChat today:
their chat ID, tied to one **Membership**. They make it themselves in Settings and can
take it away there. It names its own organisation and does not follow the **Active Org**, and
it stops answering the moment the Membership or the account behind it ends; once it has refused
them, it is gone, and they need a new **Connect Code**. The bot shows the link's own secret each
time it asks. What comes back
is the prices they still owe and the Tenders they own, by reference and date and nothing else
([ADR-0046](docs/adr/0046-a-member-may-read-their-own-list-in-a-chat.md)). It has nothing to
do with the **Group Robot**, which posts to everybody, nor with **Connected WeCom**, which is
a way of logging in.
_Label_: en "WeChat" · zh 微信.
_Avoid_: WeChat account, WeChat login, binding, subscription

**Connect Code**:
The short code a member sends the bot to make a **Chat Link**. Works once, for ten minutes,
and a new one ends the older. Not a **Beta Code** and not an **Invite**: it lets nobody in, and
only says whose chat ID this is.
_Label_: zh 连接码; en says "code".
_Avoid_: PIN, token, password, verification code

**Test Mention**:
A message an Org Admin posts to the group @ing one colleague, to find out whether their
`wecom_userid` actually reaches them. The only verification that exists: WeCom accepts a
wrong userid without complaint, so a colleague replying is the sole evidence. Done once
per person, by hand.
_Avoid_: test message, ping, verification, delivery check

**Disabled**:
A user whose access has been revoked but whose row remains, because they own Tenders and
entered Quotes that must stay readable. Users are never deleted. Disabling is a manual
step — nothing checks WeCom membership automatically. An organisation's last Org Admin
cannot be Disabled, because nobody could then ever invite anyone into it again.
_Avoid_: deleted, removed, deactivated, archived user

**Membership**:
One person's place in one organisation, and where their Org Admin or Accountant capability lives. A
person may hold several. It is the Membership rather than the person that an Invite
creates, that Disabling ends, and that RLS reads — which is why admin of one organisation
grants nothing anywhere else. Nothing in the app yet creates a second one: the model
permits it and no act produces it (ADR-0038).
_Avoid_: role, org user, user_org, seat

**Active Org**:
The one organisation a session is currently looking at. Everything on every screen is
scoped to it, and a person holding several Memberships changes it deliberately rather
than seeing two organisations' Tenders in one list. Somebody with one Membership sees its
name as a line and no button, because there is nothing to switch to.
It is a column on the person rather than a claim or a cookie, and it selects among
Memberships actually held rather than granting anything itself (ADR-0037).
_Avoid_: current org, selected org, workspace, tenant

**Plan**:
What an organisation may do, as a row it points at: how many open Tenders it may hold
at once, how many live Memberships, how many photos per Tender Item, and whether the
money layer is drawn at all. The values are data rather than code — changing what the
free tier allows is an update, not a deploy — and what is code is the mechanism: **a cap
refuses the next act and never destroys data**. An organisation over a cap, lapsed from
paid to free with six open Tenders, keeps all six readable and loses only the ability to
open a seventh until one is decided. Counts are derived from the rows each time — open
means no Outcome recorded, live means not Disabled — and a Disabled colleague occupies
nothing (ADR-0040).

The money layer is the ADR-0020 seam drawn per plan rather than per role: without it the
Owner keeps the ranked Quotes, the conversion, selection and ruling out, and loses Landed
Cost, Selling price, Margin, Coverage and the FX Buffer setting. Prices, tier names and
trial terms are not here and not in the repo; they are Stripe's, which is what moves an
organisation between plans.

**Stripe is the source of truth and the organisation's plan is a read model of it**
(ADR-0041). An Org Admin subscribes through Stripe Checkout and changes the subscription
in Stripe's Customer Portal; the app never sees a card. Stripe's webhook is the one thing
that moves an organisation onto the paid plan or off it, and it also records how many
live Memberships the subscription pays for — a second cap on the same count an Invite
already makes, and the tighter of the two wins. A subscription whose last payment failed
stays paid for as long as Stripe keeps retrying it; the day Stripe gives up, the
organisation lapses to free, with everything readable and nothing deleted. The one plan
state Stripe does not own is the **Trial**.
_Label_: the screen: en "Plan" · zh 套餐. Stripe's "seats" are live Memberships here.
_Avoid_: tier, subscription, seat, quota, licence

**Trial**:
The paid plan without a card, for a fixed time. A state of the organisation — the paid
plan and a day it ends — rather than a Stripe subscription, because the point is that no
card was asked for: Checkout happens the day the organisation converts, if it does. An
Org Admin starts it from the Plan screen, once; how long it runs is Stripe's to say, read
off the price at the moment it starts, and never a figure in this repo. It ends when the
morning run finds its day has passed and puts the organisation back on free — lapsing,
exactly as a cancelled subscription lapses: nothing is deleted and the surplus is
read-only. Subscribing before then converts it, and the end date goes. An organisation
whose Trial has ended is not offered another (ADR-0041).
_Label_: en "Free trial" · zh 免费试用.
_Avoid_: demo, evaluation, grace period — the last is what Stripe's retries are, and it
is not a plan state
