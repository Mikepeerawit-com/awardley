# The app looks the way the owner chose from drawings

Decided 28 December 2026. The owner looked at drawings of every screen, chose the ones named
"Like Linear", and asked for them to be built in three parts: the shared basics, the work list
with the page for one client request, and adding a price. **This record starts with the shared
basics; each later part adds its own section.** The second part is under
[The work list and the page for one client request](#the-work-list-and-the-page-for-one-client-request),
the third under [Adding and correcting a price](#adding-and-correcting-a-price).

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

**People are picked once for every Item with no price yet** (31 December 2026). "Ask colleagues"
opens one box for all of them where there are two or more, and the page's "···" has it as long as
there is one. It only adds people, and which Items it is for is read when it saves, by the next
step's own rule: "No supplier found", an answered Item and a Tender that went out are not in it.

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
A refused tick pressed again is taken back, and nothing is sent. Where no answer came it is sent,
because the first press may be saved.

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
- **A key or a menu line that got no answer says so where it was pressed**, and that it may be done
  already. The page stays as it was.
- **A name and a unit wrap and are never cut** in the page for one client request, because the end
  is often what tells two apart.

## Adding and correcting a price

_The third part, built 29 December 2026._

**Replaces:** the page a price was typed on and the page it was corrected on (their place in
ADR-0021 and ADR-0022, not what they do), the list of the reader's saved prices on it, and the
hints under its fields. **ADR-0018, ADR-0020, ADR-0033, ADR-0040 and ADR-0044 are untouched**: what
is checked, who may save, what a photo costs and what a loader returns are as they were.

### Decision

**A price is typed over the page it was asked for on.** From 1024px up it is a panel over the
middle of the client request or of My work; below that it is the whole screen. The page under it
stays where it was, and closing leads back to it. It is one form wherever it is opened from.

**The panel has an address, and it is the one the reminders have always sent.** Pressed inside
the app, that address opens over the page the reader is on (`@panel`, an intercepted route).
Opened from a reminder, or loaded again, it has the client request under it, open at the Item,
and closing leads there. Back closes it, and Forward opens it again.

**Three things are asked for: supplier, price and currency.** The currencies in sight are the
Tender's Reporting Currency and CNY, and Other lists every one the app takes. A different
product, the unit, the date, the delivery time, photos and the note are behind More, which opens by
itself when one of them is what was refused.

**The button says what will be saved**, amount and currency, with the decimals the database keeps:
a wrong digit is read once more before it is a price.

**Saving closes the panel.** The price is in the request behind it, and a second supplier is "Add
another price" there. The page used to stay open for the next one, because it was also the only
place an Assignee saw what they had saved.

**After a refusal every field of it shows what was last typed or chosen**, the currency and what is
behind More too.

**What is saved is what the screen shows when Save is pressed.** The fields are the only place an
answer is kept, whether it was filled in before the scripts arrived or after, and the currency is
read out of its two fields at every save. The amount on the button and the unit in the label are
read from the same fields, and name nothing until they can be. "Other" with no currency chosen
sends nothing and asks for one.

**Save and the photos are switched off until the page can answer.** Until its scripts have arrived
nothing is sent, by a press or by Enter, and no press is kept for later. What is typed by then
stays, and the first Save after that sends it. Whoever is typing at that moment types on: the panel
sets the first focus only where nobody is in it yet, or where it turns to another view, and the
caret stays where it was.

**No supplier found is the other face of the same panel**, with its note, and turning either way
loses nothing that was typed. Saving it closes the panel, except over photos that were picked for a
price: then the price comes back, with them in it. An Assignee who has said it finds "I found one after all" in the same
place.

**Correcting a price is the same form**, filled in, with the old amount said beside the new one,
and its unit too once another is typed.
It says that the currency cannot be changed there (ADR-0018), and deleting asks what it asked
before: only where the price is the one chosen. For a price in another currency it also says what
it came to, at which rate and of which day, and when that was only the last known rate: the row in
the request says that to the Owner alone, and the one who found the price read it on the old page.

**Somebody who is not on the Item is given the way in**: one button that puts them on it, and the
form then takes its place (ADR-0033). They are not sent what the others on the Item wrote until
they are on it, as before.

### Where this differs from the drawings, on purpose

- **"6 × piece needed"**, because a unit is free text and has no plural.
- **My work has no quantity and no group of answered Items.** Neither is in what its loader
  returns, and this part changed no loader.
- **What the client said about the Item is in the panel**: its description, codes and pictures,
  and, for somebody who is on the Item, a colleague's "No supplier found" with its note. They
  were on the old page, and the person on the phone to a supplier needs them.
- **Over My work, and from a reminder, the panel names the client and the day**, because the page
  behind it does not say them.
- **What may already have happened is not called undone.** Where the connection was lost before the
  answer came, the panel says that the price may be saved, corrected or deleted already, or the
  answer given, and says what to do about each. Photos that may be with their price already are not
  called missing, also after another try was refused. "Nothing was sent" is said only where nothing was.
  That something may be saved stays said until a press is answered with success, whatever the presses
  between are told, with a link that opens the Item in a tab of its own: the page under the panel is
  as old as the panel, and closing it would lose the draft.
- **"Take a photo" stands beside "Choose photos" at every width.** The drawing has the one button on
  a computer, and a tablet on its side is as wide as one.
- **Photos on a saved price are added and removed at once**, as before, and not with Save.
- **No undo and no new question**, on closing or on deleting.

### What was turned down

- **A panel without an address.** It is less to build, and Back on a phone would have left the
  page, with everything typed.
- **Asking before closing with something typed.** The page before this one did not ask, and a new
  question is a new rule.

### What must not be quietly undone

- **The page under the panel is out of reach**: of the keyboard, of a screen reader and of a
  wheel. Focus goes into the panel, stays there, and comes back to what opened it. It starts in the
  first field on a computer, and at the panel itself where that field is scrolled out of sight.
- **An address that names a price the reader may not see says "Not found"**, and so does one
  that names no price at all. The page answers it, from the prices that reader was given.
- **A refusal and a lost connection leave every field as it was typed**, the pickers and the
  photos too, whichever button in the panel it was that got no answer.
- **The panel does not close over a photo.** One picked while something else was on its way may be
  the only copy, and so what is held is looked at when the answer comes and not when it was asked,
  also when it is the answer to "No supplier found".
- **An answer closes the panel it was asked in, and no other.** Left with Back, that panel is gone,
  and the one that is open since may have the very same address.
- **An opened picture has the keyboard to itself**, also after a press beside its buttons, and gives
  it back to what opened it. The form behind it has buttons that remove things. The photos of a
  price open as one set.
- **No refusal and no question comes to a place nobody is looking at.** Each brings itself into
  sight above the buttons. Closed while something in it is being
  saved, the panel waits for the answer and stays for a refusal. The browser's own Back does not
  stay for one: during a save the panel goes when the answer comes, whatever it is, and at once
  while only photos are tried again. It does not turn to its other face meanwhile, a price is not saved beside a
  photo that is on its way, and More opens for a photo that was refused.
- **The keyboard is handed on in the panel as on the page behind it**: from a removed photo to the
  next, from a question to the answer that costs nothing, and from a row that leaves My work to
  the one after it.
- **No name is cut short in My work**, and its links and buttons are read out with the reference,
  because two clients ask for the same product.

## Asking before something is lost or sent

_Added 31 December 2026._

**What cannot be taken back is asked first, in one way everywhere** (`Question`): where the press
was made, with what goes and who is told, and the keyboard on the answer that costs nothing. That
is removing an Item, a photo of a price or a client's picture, and recording a win or a loss.

- **A win and a loss name who gets the email**, by the rule the emails are sent by. Where nobody
  would be told nothing is asked, and the other Outcomes save at once. The answer carries whom
  the question named, and where that is not so any more nothing is saved and it is asked anew.
  Whoever was looked up for that is also the most that is told: who comes after hears nothing.
- **An Outcome is written only over the one the page showed.** Of two answers at once one is saved
  and told of, and the other one reads what is saved now.
- **An Item goes only with what the question named**, looked up again by what that reader may know.
- **Going through a picker with the arrow keys saves nothing.** What it stops at has the question
  or a Save button beside it.
- **Whose prices go with an Item is said to the Owner alone.** Anybody else reads of their own.
- **A question is shut when what it says has changed**, and the second half of a double-click is
  not an answer. It names its photo or picture where there are several, and takes the keyboard
  from nobody who has gone on to another field.
- **The picker waits for its scripts**, because it could not ask before. A browser that runs none
  has a plain form instead, which asks nothing.

## Settings

People now puts the test mention and Disable in each person's menu, replacing the earlier
choice to keep them in the row. Restore and saving a WeCom ID stay in the row. Plan shows
the limits already read for the company. Invitations still say when a limit is reached
after the press, and removing a group address still takes one press.

## Recording a client request and correcting its Items

The client's list stays in its own order, with a box where a value needs correcting.
The client, what the request is for and the day it is due stand above it. More holds
the other dates, the Owner and notes. The first field that needs attention takes the
keyboard. A refusal or a lost reply leaves the draft and its file in place.

From the request, adding Items and editing one open in a panel. The edit page keeps
its folds, people and pictures. Both ways in use the same actions and the same
reader's view of what goes with an Item when it is removed.

## The price sheet

The Owner opens the same page from the next step and More. The client's columns come
first, then the Owner's, with each supplier's own saved conversion. Enter saves and moves
down the column. Leaving an untouched cost confirms nothing. Each box keeps its own draft
until the reply and the redrawn amount agree, and the file waits for every box. The file
still has its own read and checks the mark of the lines shown.
