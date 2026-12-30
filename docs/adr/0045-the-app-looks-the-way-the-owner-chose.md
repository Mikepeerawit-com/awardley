# The app looks the way the owner chose from drawings

Decided 28 December 2026. The owner looked at drawings of every screen, chose the ones named
"Like Linear", and asked for them to be built in three parts: the shared basics, the work list
with the page for one client request, and adding a price. **This record starts with the shared
basics; each later part adds its own section.** The second part is under
[The work list and the page for one client request](#the-work-list-and-the-page-for-one-client-request).

**Replaces the look, and only the look, of** ADR-0019 (typeface and hues), ADR-0021 (where the
navigation is), ADR-0022 (the 1280px region), ADR-0024 (where the theme is chosen), ADR-0025
(how the filter is drawn), ADR-0026 (the top of the Tender detail) and ADR-0028 (pills and
cards), and the words on the screens. Who sees what, prices, reminders, stored data and every
rule about them are as they were.

## Decision

**One ink, one accent, one colour for late.** Black in three strengths on a plain ground, blue
for what can be pressed or where the reader is, red for time that has run out and for what
could not be saved or is being removed. Amber is gone: an Alternative or a Provisional cost is
said in words. The two money hues of ADR-0023 stay, on a change figure only, and red still
never marks an amount. Both themes are the drawings' own values, in `globals.css` and nowhere
else.

**Inter for Latin and figures.** The Chinese stack stays the device's own, for ADR-0019's
reason. There is no second typeface for figures: they line up because they are tabular.

**Lines instead of boxes.** A hairline divides, a button has an edge, and only what floats has
a shadow. Nothing is a pill: something chosen from a set sits on a quiet ground, and a count is
a word. There is one filled button on a screen.

**One frame, changing once, at 1024px.**

- From 1024px up, a menu at the side: the app and the company, New client request, Client
  requests, My work, Settings, and at the foot the reader's name, which opens company,
  language, theme and signing out. The page is a panel beside it and scrolls inside itself.
- Below that, a bar at the thumb with Client requests, My work and Settings.
- Every page has one line of its own at the top: the name of the place, or the way back and
  what is open. It never takes a second row.

**Settings is the reader's own part under their name, and the company's under the company's.**
The company's pages are still drawn for an Org Admin only, and each still refuses anybody else.
On a computer they are the tabs of the Settings line.

**The measure of ADR-0022 stays.** Every page starts at the same edge, 16px in on a phone and
48px on a computer, and a form keeps the narrower column. Settings runs its rows to the edges
of the panel and starts their words at that same edge.

**One name for one thing, on every screen.** A Tender is a client request, a Quote is a price,
Assignees are the people finding prices, an organisation is a company, an Outcome is the
client's answer. `CONTEXT.md` keeps the domain terms and its `_Label_` lines have the words in
both languages. The email, the reminders and the WeCom messages keep the words they had.

## Where this differs from the drawings, on purpose

- **A field's edge is darker than drawn**, because it is held to 3:1 as before (WCAG 1.4.11).
- **A strip of choices is 48px tall on a phone**, so that what is pressed inside it is 44px.
- **The inside of the price form** has the new colours, type and words and its old arrangement,
  until its own part is built.
- **Nothing the drawings show that would be a new rule is built**: no undo of 8 seconds, no new
  question before deleting, no invitation limits.
- **People keeps its controls in the row**, where the drawing has a menu.

## What was turned down

- **The earlier objection to a side menu** (ADR-0021: a container for ten items holding two).
  It now also holds the company, the one main action and the reader's own menu, and it costs
  216px on screens of 1024px and more. The working sheet's columns were measured beside it.
- **Leaving Settings out of the phone's bar.** With no menu at the top of the phone's screen
  there is nowhere else for the language, the company and signing out.
- **Renaming in code.** Keys, tables and ADRs keep the domain terms; the words on a button are
  free to change again.

## What must not be quietly undone

- **At 1024px and up the window itself never scrolls.** The panel is `relative` for that
  reason: hidden words for a screen reader are positioned, and without it they lengthen the
  window behind the page.
- **The browser does not put a reader back in a panel that scrolls**, so `Scroller` does.
- **A size is as tall as what presses it.** `Button` and `Input` state 44px below 1024px and the
  smaller size above it, once, and phone fields stay at 16px so that nothing zooms.
- **The words are guarded.** `messages.test.ts` fails when a screen says "tender", "quote" or
  "assignee" again, in either language.

## The work list and the page for one client request

_The second part, built 28 and 29 December 2026._

**Replaces:** the grouping of the list by date (ADR-0007), where its filter stands
(ADR-0025), the breakpoint of the sheet (ADR-0009), the parts, folds and jump bar of the Tender
detail (ADR-0026), which figure leads on the Owner's rows (ADR-0029), which Items start open
(ADR-0030), the stub of a Ruled Out Quote (ADR-0032) and where people are assigned (ADR-0033).
**ADR-0020 and ADR-0044 are untouched**: nobody is told more than they were, and nor did who may
do what change. The list asks for less, because it reads a Tender somebody else owns from the
reader's own answers.

### Decision

**The list is grouped by whose move it is.** Past the client's date, Needs you, Waiting for
others, With the client, Finished. Every Tender is still in exactly one group and Submission
Missed is still pinned on top (ADR-0007). A date is a column now, and red when it has gone by
with the work undone.

**Every row says its next step, and the rule is written once.** `lib/tenders/next-step` works
out the group, the step, the count, the date and the ring from what the reader was already
given. The list and the head of the request's page both draw it. A step that the reader can take
is a link to the place where it is taken; one that belongs to somebody else is only words. The
row's link is named by the client, what it is for and the reference, and a phone shows all three.

**What somebody still owes themselves is said beside the step.** An Owner may be finding prices
too, and a colleague's answer moves the request on without giving theirs. The page then says both:
the request's step, and the Items it still wants this reader's own price for, as My work does. Where
those are several, a line under it opens to a link for each, because a row says what the team has
and not whose answer is missing.

**Only somebody who is still in the company is waited for.** An Item whose finders have all left
asks the Owner for somebody new, and the ones who left stay in its box of people to be taken off.

**The Owner's count is everybody's work, and anybody else's is their own.** Somebody who is not
the Owner reads how many of *their* Items have *their* price, and a Tender they have finished
their part of says whose it is now. They cannot tell from the group, the ring, the count or the
step whether a colleague has found a price. Nor from the filters: Progress and "Needs prices"
read their own Items and their own answers too, on every Tender they do not own, so neither what
a filter keeps nor how many it counts moves with somebody else's price.

**The four views are Mine, Needs prices, Sent and Everything.** "Needs prices" is short for what
ADR-0025 defined, an Item with neither a Quote nor a No Supplier Found, and the view says so in a
line under itself whenever it is applied, alone or with something else, and over an empty list too.
Progress and the way back to a hidden missed Tender are one
press away, beside the search, and on a phone stay beside it while a search is in use. Finished
Tenders stand in Everything and are found by the search; the list draws the latest fifty.

**The request's page is read from the top down:** the client and what it is for, the dates and
the Owner, the note, one next step with the screen's one filled button, Details, and the Items.
Details holds what is looked up: the dates, the files, the client's pictures.

**The Items are a table, and one stands open on arrival.** A row says what the Item came to: the
price chosen, with its unit under it where that is not the Item's, or in words why there is none.
Opened, it shows its Quotes, cheapest first, each on a row whose decimal points stand under one
another. The page arrives with one Item open: the one the address names, or the first with a
price to choose. From there on the reader opens as many as they like, to compare them, and nothing
folds by itself. This is what replaces reading every Quote on one long sheet: the owner chose a
page that shows the whole request at once over one that shows every offer at once.

**What is folded is hidden and not taken away.** Prices save as their field is left, and the press
that leaves one is often the press that folds its Item. So an Item once opened keeps what was
typed in it, and a save that is refused opens it again beside the reason. The same goes for
Details, and a menu that is closed while it saves waits for its answer.

**After a refusal every field shows what was last chosen**, and the next save sends that: the
client's answer, the Item a picture is of, and the tick beside a person. Picking what is already
picked saves nothing, so the two lists get a "Save" beside the reason until the choice is saved.
A refused tick pressed again is taken back, and nothing is sent.

**A price is said in the supplier's own currency first**, with the converted amount after it.
The order is still the converted one's, so the rule of ADR-0029 that it is marked as derived
stands, and so do its rate and its age.

**What is done seldom is behind one ··· for the page, one for each Item and one for each
price.** Everything in them is a word, never an icon alone. Who finds prices is not one of them:
the names in the row open it, on a phone once the Item is open.

### Where this differs from the drawings, on purpose

- **The money stays on this page.** Cost, selling price and profit are in the opened Item and the
  totals are under the Items, until the price sheet has a page of its own. Mark as sent, taking
  that back, the price sheet and editing are in the page's ···, and the client's answers are in
  the opened Item.
- **Removing an Item stays on its form.** The drawing has it in the menu with a question before
  it, and that question does not exist.
- **Delivery, a note, photos and a different product are one quiet line under a price**, because
  nothing the Owner decides on may be a press further away than it was.
- **A step nobody can take on a screen has no button**: asking a colleague again, waiting for
  one, and an Item nobody found a supplier for.
- **"Awardley sends no more reminders for this date"** names the date for prices, because the
  reminder of the client's date still goes out.
- **The limits on files and who can open them stay in sight** beside the button that adds one.
- **A client's picture has no name**, because none is stored: it is "Picture 1".

### What was turned down

- **A column for rank and a mark on the lowest.** The order says the first and the first row
  says the second. The line total has no column either. It is said in words beside each price of an
  opened Item, because the totals under the Items cannot say it of a price nobody has chosen.
- **Telling a colleague who else has answered.** It would make the row more useful and is what
  ADR-0020 exists to prevent.
- **A side-scrolling table on a phone.** Below 1024px a row is its name with its words beneath,
  as ADR-0009 wanted.

### What must not be quietly undone

- **The step is worked out once.** A second place that decides what a Tender needs will
  disagree with the first one, on the day an Item is cancelled.
- **`priced` and `noSupplier` mean something else for each reader.** They are everybody's for the
  Owner and the reader's own for anybody else, and `chosen` and `sold` are absent rather than
  false. Hand a colleague's row to the rule, never the Owner's (ADR-0020).
- **Nobody is told to make a price sheet that their plan does not have.** Where the plan or the
  prices could not be read, or two reads of one request do not agree, nobody is told that it is
  ready to send either. That goes for the product offered too: a price sheet with another
  substitute than the page shows as chosen is a read that does not agree. Marking it as sent by hand stays in the page's ···.
- **Ready means every Item on offer**, which is every one but "Not offered" and "Cancelled": the
  price sheet has a line for a won one too. A price that is ruled out is recorded and cannot be
  chosen, and a step that asks for a choice names only Items that have one. An Item won or lost
  with no price recorded for it holds the request back like any other.
- **An Item is shown with the quantity and the unit its prices were counted with**, both from the
  read the prices came in. Where the request itself says something else, nothing is ready.
- **The latest fifty finished are the latest by the day they were finished**, whoever owns them.
  The day itself is said to the Owner alone, in the list and on the request's own page.
- **The filter is still a link** and works before the page's scripts arrive (ADR-0025).
- **A Progress and a view never share a name.** Both are in the box that filters the list, so the
  Progress is "Finding prices" beside the view "Needs prices", which is another set.
- **A button that is saving stays under the keyboard**, and what goes away with its act hands the
  keyboard to the nearest thing left. Never `disabled` while it saves.
- **A name and a unit wrap and are never cut** in the page for one client request, because the end
  is often what tells two apart.
