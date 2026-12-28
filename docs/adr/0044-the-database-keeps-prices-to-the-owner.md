# The database keeps prices to the Owner

Decided 27 December 2026.
**Replaces one sentence each** of [ADR-0020](0020-an-assignee-sees-their-own-quotes-and-no-money.md)
and [ADR-0040](0040-an-organisation-is-on-a-plan-and-a-cap-refuses-the-next-act.md), on where
their rules are held. Who sees what, and what a plan includes, are as those two decided.

## Decision

**The database holds the rule and the app goes on asking first.** The app's checks are what
say why in the reader's language.

- **Rows by restrictive policy.** A Quote, its photos, its files and its supplier are its
  sourcer's and the Owner's. These AND with the one organisation policy per table, which is
  unchanged. Organisations are kept apart by that policy and by the composite foreign keys.
- **Columns by grant.** No session reads the Selected Quote, the Landed Cost, its
  confirmation, the selling price or the three columns of a ruling, not even the Owner's.
  Small functions answer with the part the reader is due.
- **Writes by trigger.** Selection, money and rulings are the Owner's, and money needs the
  plan's money layer. Without it the one cost that may be written is the one that follows a
  change of selection. `created_by_user_id` never changes.

**Only the Owner hands a Tender over.** If they have been Disabled, an Org Admin can. The
Org Admin still sees nothing extra (ADR-0020), and a Tender is handed over only to a live
member. The rest of a Tender stays anybody's to correct.

`updateTender` asks the same question first and says why in words, and the edit form offers
the Owner picker only to whoever may use it. Everybody else reads the Owner's name there, and
their form sends no Owner at all, so saving a date cannot undo a hand-over made meanwhile. A
Tender always has an Owner: a blank one is refused, and Disabling somebody leaves their
Tenders in their name until an Org Admin hands them over.

## What was turned down

- **Money in a table of its own.** The cleanest end state, but selection and money follow
  different rules, so it is two tables, and two copies to keep in step during the release.
- **Views.** They go round row policies unless told not to, make PostgREST's embeds
  ambiguous, and leave the writes to be guarded anyway.

## What must not be quietly undone

- **A new column on `quotes` or `tender_items` is unreadable until it is granted.** That is
  the safe way to forget. `viewer.test.ts` fails until somebody decides, and `select *` on
  either table is refused.
- **A write that names a decision and is not the caller's to make is refused**, even when it
  changes nothing.
- **A non-Owner's write to a ruling is dropped, not refused.** An Assignee does not learn that
  their Quote was Ruled Out (ADR-0032), so correcting one must read the same either way. The
  database clears the ruling itself when the offer changes, by `updateQuote`'s rule. Neither
  table's `updated_at` is readable.
- **The guards ask `current_user`, and in the trigger's WHEN.** That is what lets a foreign
  key clear the selection when an Assignee deletes their own Selected Quote.
- **They ask about the row's own Tender and organisation, never the Active Org**, which
  somebody in two can switch while a write runs.
