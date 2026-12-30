# Writing a Landed Cost by hand is what confirms it

Ticket 28 ([#28](https://github.com/Mikepeerawit-com/tender-tracker/issues/28)) asks for two things that look separate and are not. Selecting a different Quote must **re-prefill the Landed Cost unless it has been hand-edited**, and a Margin derived from an **Unconfirmed** Landed Cost must render as provisional until `landed_cost_confirmed_at` is set. The first needs a stored answer to "has a human touched this figure?"; the second needs a stored answer to "has a human vouched for this figure?".

**They are the same question, and `landed_cost_confirmed_at` answers both.** Writing a Landed Cost — from the row, in the one field there is — stamps it. Emptying the field takes the stamp off with it.

## Why one fact rather than two

`CONTEXT.md` already defines Unconfirmed as *"a Landed Cost still sitting at its pre-filled value, which nobody has yet added shipping, duty or handling to"*. That is a definition of **untouched**, not of some further ceremony beyond touching it. Splitting the two apart would mean a third state — edited but unvouched — that the glossary has no word for and that nothing on the screen could act on differently.

The alternative was a separate confirm control beside the field, plus a `landed_cost_edited_at` column (or a heuristic) to keep an edited-but-unconfirmed cost from being overwritten by the next selection. That buys one thing: the ability to type a number and explicitly not stand behind it. It costs a migration, a second control in the densest row on the screen, and a nag — and ticket 28 is explicit that **nothing is blocked and nobody is nagged**.

**Confirming an unchanged pre-fill still works, and is the case this has to get right.** When freight genuinely is zero, the person tabs into the field, leaves the digits alone, and presses Enter: the figure is written back identical and the stamp lands. That is why the check is "did this field change since it was last saved?" rather than "does this value differ from the Quote's". Inferring untouched by comparing against the frozen Quote price is the thing the ticket rules out, and this is why: it is wrong precisely when shipping is genuinely nothing.

## What follows from it

- **`setLandedCost` stamps; `setSellingPrice` does not.** The selling price is not a claim about cost and confirms nothing.
- **`prefillLandedCost` reads `landed_cost_confirmed_at` as "hand-edited".** An Unconfirmed cost is by definition one still sitting at a pre-filled value, so overwriting it loses nothing.
- **Deselecting a Quote clears an Unconfirmed cost.** The basis for the number has gone, and a cost pre-filled from a Quote nobody chose is worse than an empty field.
- **A pre-fill never stamps.** It writes `landed_cost_per_unit` and never `landed_cost_confirmed_at`, which is what keeps the Margin provisional until a human has been near it.
- **The row shows the Margin as a number the moment the cost is edited**, before the save lands. That is what the pending write is about to record, and it is the figure the person is watching as they type.
- **A Quote priced in a unit the Item is not counted in pre-fills nothing.** The sheet refuses to rank that Item at all (ADR-0009, ticket 09); a Landed Cost quietly out by a pack size would be the same sin with none of the noise.

## Amended 28 December 2026: an Unconfirmed cost follows its Quote

The rules above were about the moment of selecting. The Selected Quote can also change afterwards, and an Unconfirmed cost changes with it.

- **When the Selected Quote's converted price is corrected, an Unconfirmed cost becomes the new amount.** When its unit and the Item's stop agreeing, whichever of them changed, the cost is empty; when they agree again it is filled in again.
- **When the selection goes, for any reason, an Unconfirmed cost is empty.** Deleting the Quote and ruling it out count as much as deselecting it.
- **A Confirmed cost is never touched by any of this**, and nothing on the screen says yet that the price behind it has moved. That is left open.
- **An emptied cost is Unconfirmed, so it follows too.** The next correction of the Selected Quote's price fills it in again, as the next selection always did.
- **The database does it, in the same transaction as the change.** An Assignee may correct or delete their own Selected Quote and may neither write the cost nor learn of it ([ADR-0044](0044-the-database-keeps-prices-to-the-owner.md)), so it cannot be a second write of theirs. Selecting works the same way: `selectQuote` sends the selection and no cost, and an Unconfirmed cost sent beside a selection is replaced by the Selected Quote's.
- **The amount is the stored converted price, rounded to the four places a Landed Cost has.** `prefilled_landed_cost` in SQL is what decides it. A test holds it to `prefillLandedCost` on which units are the same. A price too long for a Landed Cost to hold, or a unit of more than 1,000 bytes, fills nothing.
- **A Quote that is Ruled Out cannot be Selected** ([ADR-0032](0032-the-owner-rules-a-quote-out-and-the-sheet-shortens-because-they-did.md)), so its price fills nothing. Selecting and ruling out each hold the Item, and the later of the two finds what the earlier one decided. A Quote stored as both before this stays as it is, and its price fills nothing until it is reopened.
- **A correction or a ruling that meets its Item being removed is refused at once.**
- **Every correction of what is offered holds the Item and writes it once**, whether the Quote is Selected, Ruled Out or neither, and whether the cost is Confirmed. So an Assignee's correction waits for the same things whatever the Owner has decided ([ADR-0044](0044-the-database-keeps-prices-to-the-owner.md)). The cost moves only with the price or the unit, or when the Quote is reopened.
- **Costs stored before this are left as they were** until something about their Quote, selection or unit changes.
