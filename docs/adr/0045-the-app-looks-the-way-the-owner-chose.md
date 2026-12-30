# The app looks the way the owner chose from drawings

Decided 28 December 2026. The owner looked at drawings of every screen, chose the ones named
"Like Linear", and asked for them to be built in three parts: the shared basics, the work list
with the page for one client request, and adding a price. **This record starts with the shared
basics; each later part adds its own section.**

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
- **The inside of the list, the client request and the price form** has the new colours, type
  and words and its old arrangement, until its own part is built.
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
