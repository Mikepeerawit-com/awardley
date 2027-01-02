# Test review, January 2027

Which tests never catch anything, or repeat another test. **This is a list only: no test was deleted or changed.**

All 221 test files were read at commit `7481cd8`, along with the code behind each claim. Nothing was proved by breaking the code and watching, so do that for an entry before deleting it. Line numbers are from that commit.

| Group | Entries | Test runs | Advice |
| --- | --- | --- | --- |
| A. Safe to delete | 98 | 136 | Delete when convenient |
| B. Probably safe | 40 | 64 | Look again first |
| C. Same check in another language or theme | 21 | 454 | Mostly keep |
| D. Duplicates that guard access or money | 17 | 60 | Keep |
| **Total** | **176** | **714** | |

The last full CI run had 7,359 test runs, not counting the landing site's. By kind, 162 entries are duplicates, 6 cannot fail, and 8 only copy the code.

**If you delete one, keep every test named under "Covered by".** Some of them cover several entries.

## Tests to fix, not delete

These look like guards but are weaker than their names. They are not in the count above unless they also appear below.

- `src/lib/supabase/rls.test.ts:291`, `:371`, `:426`: they accept any error, and a different rule gives one anyway. They should ask for the permission error, `42501`, and `:371` needs a table members can write to.
- `src/app/actions/auth.test.ts:158`, `:294`, `:325`, `:332`, `:371`: `toThrow("redirect:/")` matches any redirect, so a wrong destination passes.
- `src/lib/reminders/send.exclusive.test.ts:2529`: stays green if the run posts nothing at all.
- `.github/scripts/probe-health.test.ts:179`: checks that a secret is not sent, but never sets one.
- `src/lib/calendar-date.test.ts:46`, `:64`, `:85`: meant to catch timezone faults, but no test run sets a timezone with clock changes.
- `src/lib/tenders/tenders.test.ts:643`: named for a quantity of zero, but sends -1.
- `src/lib/messaging/messages.test.ts:635`: named "once each", but never passes the same person twice.
- `src/components/price-sheet/price-sheet-step.test.tsx:85`: looks for "no price" where the screen says "no selling price".
- `src/components/panel/panel.test.tsx:146`: checks that page scrolling comes back, but nothing checks that it was stopped.
- `src/components/admin/membership-controls.test.tsx:57`: draws the control without the menu the real page always gives it.

## Code only its own tests use

Delete the code and its tests together, or neither.

- `landing/components/quotes-sheet.tsx` (six of the seven tests in its file; the seventh draws the real page)
- `PriceSheetStep` in `src/components/price-sheet/price-sheet-step.tsx`
- `src/components/ui/screen-header.tsx`
- `winRate` in `src/lib/tenders/outcome.ts` (its four tests are not listed below)

## A. Safe to delete

98 entries, 136 test runs. Another test fails for the same faults, or nothing can make it fail.

### .github/scripts/probe-health.test.ts

- **Line 451**, cannot fail, 1 run: the six faults stay apart > reports `readable: false` as unreadable rather than as unknown
  - Why: The script never prints the value of `readable`. If the jq mistake it describes came back, the run would fall through to the catch-all sentence, which has no "unknown" in it, so this stays green. The table row does go red, because the word "grants" disappears.
  - Covered by: .github/scripts/probe-health.test.ts:439 "the six faults stay apart > names a schema it cannot read"

- **Line 572**, duplicate, 1 run: a deployment with no APP_ORIGIN > goes red rather than passing on an otherwise healthy body
  - Why: Same fault body (only the version numbers differ) and the same exit-code check as the table row, which also checks the sentence.
  - Covered by: .github/scripts/probe-health.test.ts:439 "the six faults stay apart > names a deployment that does not know its own public URL"

- **Line 582**, duplicate, 1 run: a deployment with no APP_ORIGIN > names the variable and the redeploy, which is the whole fix
  - Why: The "redeploy" check is the table row's own. "APP_ORIGIN" is always in the output because the script echoes the body, and the catch-all sentence and the "redeploy" sentence can never both be printed.
  - Covered by: .github/scripts/probe-health.test.ts:439 "the six faults stay apart > names a deployment that does not know its own public URL"

- **Line 606**, cannot fail, 1 run: a deployment with no APP_ORIGIN > reports it as unconfigured rather than as unknown
  - Why: As with `readable`: the value is never printed, so the jq mistake it describes would not put "unknown" in the output. The table row goes red on that mistake.
  - Covered by: .github/scripts/probe-health.test.ts:439 "the six faults stay apart > names a deployment that does not know its own public URL"

- **Line 637**, duplicate, 1 run: a deployment with no APP_ORIGIN > passes a deployment that does know its URL
  - Why: Identical server answer and identical run to the first test in the file, which checks the same exit code and more.
  - Covered by: .github/scripts/probe-health.test.ts:142 "a production probe > passes, and names the migration production is level at"

### landing/test/quotes-sheet.keyboard.test.tsx

- **Line 58**, cannot fail, 6 runs: the Quotes sheet's keyboard > every test EXCEPT "is one stop between the hero and the form, on the page itself" (is one tab stop, not twelve; moves between cells with the arrow keys, and stops at the edges; carries the one tab stop with the focused cell; still chooses a Quote from the keyboard; keeps the labels and the pressed state the sheet already had; draws a focus ring inside the frame, on the chosen cell as well as a plain one)
  - Why: They draw `QuotesSheet`, which no page has rendered since the new home page (#266): only this test imports landing/components/quotes-sheet.tsx. Nothing a visitor can reach could turn them red. They should go together with the unused component; the seventh test draws the real page and must stay.
  - Covered by: none

### src/app/api/health/route.exclusive.test.ts

- **Line 377**, duplicate, 1 run: GET /api/health > rejects an unparseable run instant instead of guessing one
  - Why: Same bad header and same 400, returned before the database is asked. It does not need the run-alone suite.
  - Covered by: src/app/api/health/public-answer.test.ts:177 "asked by a stranger > does not repeat a run instant it could not read"

- **Line 383**, duplicate, 1 run: GET /api/health > calls a misconfigured deployment misconfigured, not unreachable
  - Why: Same blanked key, same 500 and same `misconfigured` status, returned before the database is asked.
  - Covered by: src/app/api/health/database-kind.test.ts:78 "still says which when it has no key to ask with"; also the SUPABASE_SERVICE_ROLE_KEY row at src/app/api/health/public-answer.test.ts:160

- **Line 421**, duplicate, 1 run: GET /api/health > refuses to call itself ok when the build lost its expected versions
  - Why: Same blanked variable, same 500 and same `misconfigured` status, returned before the database is asked.
  - Covered by: src/app/api/health/public-answer.test.ts:160 "asked by a stranger > names a bad EXPECTED_SCHEMA_MIGRATIONS by its status, not its text"

### src/app/api/health/route.test.ts

- **Line 62**, duplicate, 1 run: GET /api/health, on a deployment that does not know its own URL > refuses to call itself ok
  - Why: The next test makes the same request and requires the exact status `no-app-origin`. The route works out the 503 from that status, and the refused-origin test checks the 503.
  - Covered by: src/app/api/health/route.test.ts:71 "gives the fault its own name rather than folding it into misconfigured", with src/app/api/health/route.test.ts:96 "reports an origin it refused as unconfigured, not as configured" for the 503

- **Line 156**, duplicate, 1 run: GET /api/health, on a deployment that cannot send email > refuses a sender the transport would refuse — configured has to mean sendable
  - Why: The EMAIL_FROM row sends the same malformed sender and checks the same 503, status and named variable, both with and without the secret. The database plays no part in this fault.
  - Covered by: src/app/api/health/public-answer.test.ts:160 "asked by a stranger > names a bad EMAIL_FROM by its status, not its text"

- **Line 181**, duplicate, 1 run: GET /api/health, on a deployment that cannot send email > names the sender on the healthy answer, so a wrong one is visible too
  - Why: The other test checks the same 200 and the same `configured` and `from` values on the healthy answer.
  - Covered by: src/app/api/health/public-answer.test.ts:190 "GET /api/health, asked with the secret > gives the detail"

### src/app/spacing.layout.test.tsx

- **Line 60**, duplicate, 1 run: the spacing scale > ascends, tightest first, in the order it is stated
  - Why: The next test requires every step to be at least 1.6 times the one below it, which already forces ascending order. A missing step (NaN) fails that one too.
  - Covered by: src/app/spacing.layout.test.tsx:66 "the spacing scale > takes a real step at every rung"

### src/app/theme.layout.test.tsx

- **Line 96**, duplicate, 1 run: the two grounds > are different colours at all, whatever the device says
  - Why: It sets the device to light and expects the light and dark grounds to differ. The test six lines above does exactly the same under the same device setting.
  - Covered by: src/app/theme.layout.test.tsx:90 "a device asking for light > is overruled by a reader who pinned dark"

### src/app/type.layout.test.tsx

- **Line 140**, duplicate, 2 runs: the half of the scale that is a second rule per script > reads %s differently in zh-Hans than in en (only the rows `type-display` and `field-label`)
  - Why: These two rows only ask that the two languages differ. Another test asks that the display size is smaller and the label size larger in Chinese, so it fails whenever either pair is equal. Keep the other rows.
  - Covered by: src/app/type.layout.test.tsx:152 "the half of the scale that is a second rule per script > comes down at the top of the scale and up at the bottom"

### src/components/files/tender-files.layout.test.tsx

- **Line 304**, duplicate, 4 runs: tender files in the %s theme at 390×844 > read in %s > holds without sideways scroll, clears 44px and stays legible: no files (only the "no files" row)
  - Why: The screen "tender files, no files" in src/test/screens.tsx draws the same empty box inside the real request page. The three app-wide sweeps already check its sideways scroll, 44px targets and contrast, in both languages and, where colour matters, both themes.
  - Covered by: src/components/screens.layout.test.tsx:53 "does not scroll sideways: tender files, no files", src/app/target.layout.test.tsx:125 "gives every control on tender files, no files a thumb-sized target", src/app/contrast.layout.test.tsx:118 "is legible on tender files, no files"

- **Line 304**, duplicate, 8 runs: tender files in the %s theme at 390×844 > read in %s > holds without sideways scroll, clears 44px and stays legible: %s (rows "a very long name with no spaces" and "a long Chinese name" only)
  - Why: The "ten files" row of the same test draws these exact two files first in its list and runs the same three checks over the whole list. A name that overflows, a small control or a faint word in either row also turns "ten files" red.
  - Covered by: src/components/files/tender-files.layout.test.tsx:304 "holds without sideways scroll, clears 44px and stays legible: ten files"

### src/components/files/tender-files.test.tsx

- **Line 134**, duplicate, 1 run: adding files > takes plan.pdf when the browser calls it '' (only the row with the empty type)
  - Why: Other tests in the file already drop a .pdf with no type and need it to be signed and recorded. That the reported type is passed on is checked by the other four rows.
  - Covered by: src/components/files/tender-files.test.tsx:150 "keeps what landed and names what did not, in singular and plural"

- **Line 305**, duplicate, 2 runs: the list and display > formats the date in the organisation's timezone (rows "en, Asia/Bangkok -> 3 Aug" and "zh-Hans, America/New_York -> 8月2日" only)
  - Why: The first row draws the same file, language and timezone as the test at line 250, which checks the whole line including "3 Aug". The last row only combines the timezone of row 2 with the language of row 3, and the two do not affect each other.
  - Covered by: src/components/files/tender-files.test.tsx:250 "shows the name, the size, who added it and the day it was where they are", and rows 2 and 3 of the same it.each

### src/components/locale-switcher.test.tsx

- **Line 60**, duplicate, 1 run: switching language > keeps both languages on offer while one is being switched to
  - Why: After the same press, the first test in the file already looks up both buttons by name, and that lookup throws if either is gone.
  - Covered by: src/components/locale-switcher.test.tsx:43 "switching language > spins the button that was pressed, and not the other one"

### src/components/price-sheet/price-sheet-step.layout.test.tsx

- **Line 184**, cannot fail, 2 runs: price-sheet step at 390×844 in %s > holds at the link
  - Why: It draws only `PriceSheetStep`, a component that no screen uses any more (only its two test files import it). Whatever happens to the real link to the price sheet, in `request-menu.tsx`, this stays green.
  - Covered by: none (the real menu is not what it draws)

- **Line 191**, duplicate, 2 runs: price-sheet step at 390×844 in %s > holds at the foot of the sheet
  - Why: The wrong-VAT test draws the same foot with the same summary, language and width, and makes the same two checks with one more line on the page. A fault in the resting foot is there as well.
  - Covered by: src/components/price-sheet/price-sheet-step.layout.test.tsx:224 "holds with a wrong VAT value"

### src/components/price-sheet/price-sheet-step.test.tsx

- **Line 54**, duplicate, 1 run: the step > links to the sheet and back to the request
  - Why: The first half tests `PriceSheetStep`, which no screen uses. The second half, the address of the Back link in `PriceSheetFoot`, is asserted on the same component elsewhere.
  - Covered by: src/components/price-sheet/price-sheet-step.layout.test.tsx:297 "tabs through link, VAT box, Download, Back in order with visible focus rings" (line 335)

### src/components/quotes/edit-quote-form.test.tsx

- **Line 221**, duplicate, 1 run: correcting a price > keeps a correction that was typed before the page could answer, saved after it and refused
  - Why: The row "before the page could answer and after it" does the same early typing, early press, refusal and re-read, over every field and not two, and then saves a second time.
  - Covered by: src/components/quotes/edit-quote-form.test.tsx:260 "says and saves what was typed by then: every field, pressed %s", row "before the page could answer and after it"

- **Line 364**, duplicate, 2 runs: correcting a price > names the amount %s will be stored as (rows 1e-3 and 1.23456 only; keep 201.500)
  - Why: The label is made by the shared `useSaveLabel`, and the add form's test has the same two inputs. The row that stays proves that the edit form uses it.
  - Covered by: src/components/quotes/quote-form.test.tsx:697 "names the amount %s will be stored as, and posts what was typed"

### src/components/quotes/quote-form.test.tsx

- **Line 171**, duplicate, 1 run: photos picked while the Quote is being entered > holds them in the browser rather than uploading as they are picked
  - Why: Signing at the moment of picking would put a `sign` before `create` in the log, and the other test asserts the whole log in order. That test and its neighbours also need the picked photo to be held.
  - Covered by: src/components/quotes/quote-form.test.tsx:183 "writes the Quote before it signs a single photo"

- **Line 303**, duplicate, 1 run: photos picked while the Quote is being entered > caps nothing at the picker on a plan with no cap
  - Why: The other test also picks two photos at once with no cap, and then needs both to have been held. A null cap read as a number would stop it too.
  - Covered by: src/components/quotes/quote-form.test.tsx:207 "never uploads one that was picked and then taken off again"

### src/components/request/people-for-all.test.tsx

- **Line 199**, duplicate, 2 runs: the box for every item with no price yet > keeps the ticks when it is refused: %s (rows "nothing_to_price" and "failed" only)
  - Why: The box treats these refusals exactly alike and only looks up the sentence by name. The row "someone_unassignable" goes red for the same faults, and a missing sentence is caught by the messages test.
  - Covered by: src/components/request/people-for-all.test.tsx:199 "keeps the ticks when it is refused: someone_unassignable", src/messages/messages.test.ts "has wording for every reason a write can be refused"

### src/components/tenders/my-work-list.test.tsx

- **Line 79**, duplicate, 1 run: a row on My work > links at a path this app actually serves
  - Why: It checks that one hardcoded file exists on disk and does not look at the row's link. Another test checks the same file the same way; the link itself is checked at line 53 of this file.
  - Covered by: src/lib/app-links.test.ts:128 "resolves %s to a route that exists on disk" (row /tenders/[id]/items/[itemId]/quote)

### src/components/tenders/new-tender-form.test.tsx

- **Line 333**, duplicate, 1 run: which organisation a new Tender is for > is the one the form was drawn for
  - Why: The next test makes the same save and expects the same organisation, after also switching the page away and back.
  - Covered by: src/components/tenders/new-tender-form.test.tsx:342 "stays the one it was begun in when the page is drawn for another"

### src/components/tenders/outcome-controls.test.tsx

- **Line 160**, duplicate, 1 run: the Outcome picker > posts an empty Outcome when the decision is taken back off
  - Why: Another test also starts from a won Item, picks the empty choice and checks that an empty Outcome is posted.
  - Covered by: src/components/tenders/outcome-controls.test.tsx:331 "saves the other answers at once"

### src/components/tenders/tender-item-forms.test.tsx

- **Line 150**, duplicate, 1 run: an existing Item's form > is shut on arrival when the Tender has more than one Item
  - Why: Two other tests draw the same two Items and check that the untouched one is shut, so a fold that opens by default turns them red too.
  - Covered by: src/components/tenders/tender-item-forms.test.tsx:163 "opens the Item a save was refused on, with the typing still in it" and :229 "leaves a fold the reader opened by hand open across a save that succeeds"

### src/components/ui/screen-header.layout.test.tsx

- **Line 71**, cannot fail, 8 runs: a screen header at 390×844 > does not push the page sideways: %s (all 4 headers, both languages)
  - Why: No page draws `ScreenHeader` any more; only this test imports it (the other mention is a leftover stub in src/app/actions/shown-org.test.ts:80). Nothing that breaks for a reader can turn it red. The component itself is dead code and could go with it.
  - Covered by: none (the headers pages really draw are measured by src/components/screens.layout.test.tsx:53)

### src/lib/accounting/old-list.test.tsx

- **Line 254**, duplicate, 2 runs: an old sales list in %s > is refused when it is damaged
  - Why: It calls only the shared file readers and nothing of the old list. Their own tests cut a file short in the same way and expect the same answer from the same code.
  - Covered by: src/lib/item-list/read-xls.test.ts:37 "is refused like an .xlsx when it is damaged, cut short, locked, empty or too long" and src/lib/item-list/read-xlsx.test.tsx:150 "is refused when it is half a zip"

### src/lib/app-links.test.ts

- **Line 91**, duplicate, 1 run: the links themselves > carries no locale segment (ADR-0011)
  - Why: Runs the same three builders with the same ids that the test just above pins to exact full URLs. Any locale segment breaks those exact matches first.
  - Covered by: src/lib/app-links.test.ts:83 "points at the Tenders list, one Tender, and one Tender Item"

- **Line 137**, duplicate, 1 run: the links themselves > builds each of those three paths and no others
  - Why: Exact-match check of the same three builders, only with different ids. "And no others" is not tested: it lists the three builders by hand.
  - Covered by: src/lib/app-links.test.ts:83 "points at the Tenders list, one Tender, and one Tender Item"

### src/lib/auth/invite.test.ts

- **Line 257**, duplicate, 1 run: invite > lets an Org Admin invite a colleague
  - Why: Only checks that an Org Admin's invite succeeds. The next test sends the same invite, throws if it did not succeed, and then checks the rows it made.
  - Covered by: src/lib/auth/invite.test.ts:271 "invite > gives the invitee a profile in the inviter's org, with no locale yet"

- **Line 757**, duplicate, 1 run: invite > the plan's cap on Memberships > counts the live Memberships only, so Disabling somebody frees their place
  - Why: Cap of two, one colleague Disabled, invite succeeds. The second half of the test before it stages exactly that and expects the same success.
  - Covered by: src/lib/auth/invite.test.ts:728 "invite > the plan's cap on Memberships > mints no account when it refuses, so the address is still invitable"

- **Line 775**, duplicate, 1 run: invite > the plan's cap on Memberships > refuses nothing on a plan with no cap
  - Why: The suite's plan is uncapped by default, so this is the ordinary successful invite again, in the same state and with a weaker check.
  - Covered by: src/lib/auth/invite.test.ts:271 "invite > gives the invitee a profile in the inviter's org, with no locale yet"

### src/lib/auth/session.test.ts

- **Line 146**, duplicate, 1 run: currentUser > reports a null locale rather than guessing one
  - Why: Signs in a member whose row has no locale and expects null from currentUser. The other test does the same steps through the same function with the same expected value.
  - Covered by: src/lib/auth/preferences.test.ts:91 "chooseLocale > starts with no answer, so the app has to ask"

### src/lib/auth/signup.test.ts

- **Line 143**, duplicate, 1 run: the door > is open when a code is configured
  - Why: signUp itself refuses with closed unless signupIsOpen() is true, so every successful signup in the file already goes red if this one would.
  - Covered by: src/lib/auth/signup.test.ts:218 "the emailed link > survives being opened, so a mail scanner cannot use it up"

### src/lib/billing/trial.test.ts

- **Line 333**, duplicate, 1 run: lapseExpiredTrials > does nothing a second time, because there is nothing left in that state
  - Why: Only checks that the expired organisation is on free, which the first test checks after the same call. The job can only ever write free, so a wrong second run could not show here.
  - Covered by: src/lib/billing/trial.test.ts:302 "lapseExpiredTrials > lapses the trial that has passed and leaves the three that have not"

### src/lib/calendar-date.test.ts

- **Line 46**, cannot fail, 1 run: calendarDate > is one day early the moment the UTC pin is dropped
  - Why: It formats with a hardcoded America/Los_Angeles and never reads the product's `timeZone: "UTC"`, so removing that pin does not turn it red, although its comment says it would. It only shows how Intl works.
  - Covered by: src/lib/calendar-date.test.ts:42 "renders the day it was given" (the part that reads the real setting)

### src/lib/chat/list.test.ts

- **Line 295**, duplicate, 1 run: what is on it > is one sentence when nothing is waiting
  - Why: Someone with no work, in an organisation where others have some, must get the exact "Nothing is waiting" sentence. The covering test ends with that same exact check for Nok.
  - Covered by: src/lib/chat/list.test.ts:332 "is only ever the person's own, in the company they connected"

### src/lib/comparison/ranking.test.ts

- **Line 305**, duplicate, 1 run: the banner for an Item every offer of which was ruled out > is not raised on an Item nobody has quoted
  - Why: Literally the same single assertion, `itemBanners(item, [], [])` equals `[]`, as the test of the same name earlier in the file.
  - Covered by: src/lib/comparison/ranking.test.ts:170 "is not raised on an Item nobody has quoted"

### src/lib/comparison/sheet.test.ts

- **Line 346**, duplicate, 1 run: selecting the winning Quote > records it in one call, with nothing to confirm
  - Why: The second half of the other test makes the same call by the Owner, expects the same ok and reads the same selection from the sheet, and the cost as well.
  - Covered by: src/lib/comparison/sheet.test.ts:609 "neither pre-fills nor undoes for a member who is not the Owner"

- **Line 360**, duplicate, 1 run: selecting the winning Quote > moves the selection when a different Quote wins
  - Why: The other test ends by selecting a second Quote over the first with the same call, and checks the selection and the cost.
  - Covered by: src/lib/comparison/sheet.test.ts:1197 "is not filled in from a Quote that is Ruled Out, which cannot be Selected"

- **Line 378**, duplicate, 1 run: selecting the winning Quote > takes the selection back off the Quote already carrying it
  - Why: The row presses the Selected Quote again with the same call and checks that the selection, the cost and the confirmation are all gone.
  - Covered by: src/lib/comparison/sheet.test.ts:1171 "follows when it %s", row "is no longer selected"

- **Line 662**, duplicate, 1 run: pricing an Item inline > pre-fills the landed cost from the Quote just selected
  - Why: The `beforeEach` at line 1075 of "a landed cost, once its Quote is Selected" selects the same 620 Quote and asserts cost 620 and not confirmed, from the row and the sheet, before every test there.
  - Covered by: src/lib/comparison/sheet.test.ts:1171 "follows when it %s" (through its beforeEach); src/lib/comparison/sheet.test.ts:609 "neither pre-fills nor undoes for a member who is not the Owner"

- **Line 678**, duplicate, 1 run: pricing an Item inline > re-prefills when a different Quote wins
  - Why: The other test selects a second Quote over the first at an Unconfirmed cost and expects the second one's price as the cost.
  - Covered by: src/lib/comparison/sheet.test.ts:1197 "is not filled in from a Quote that is Ruled Out, which cannot be Selected"

- **Line 718**, duplicate, 1 run: pricing an Item inline > clears an unconfirmed pre-fill when the selection comes back off
  - Why: The same two presses and the same two nulls as the row.
  - Covered by: src/lib/comparison/sheet.test.ts:1171 "follows when it %s", row "is no longer selected"

- **Line 733**, duplicate, 1 run: pricing an Item inline > keeps a hand-edited cost even when the selection comes back off
  - Why: The row does the same: select, write 688, press again, and expects no selection with 688 still there, and still Confirmed.
  - Covered by: src/lib/comparison/sheet.test.ts:1177 "stays as the Owner confirmed it when it %s", row "is no longer selected"

- **Line 942**, duplicate, 1 run: a plan without the money layer > still lets the Owner select a Quote, because deciding is not money
  - Why: The "without the money" row selects a Quote as the Owner on the same plan, requires ok, and checks the stored selection and the cost.
  - Covered by: src/lib/comparison/sheet.test.ts:1368 "is filled in to the last place on a plan %s", row "without the money"

### src/lib/fx/rates.test.ts

- **Line 82**, duplicate, 1 run: the daily rate fetch > skips a currency the response did not carry rather than storing nothing
  - Why: The first test sends the same response and expects exactly 5 rows stored. A missing currency that was stored, or that took the others down, changes that answer.
  - Covered by: src/lib/fx/rates.test.ts:46 "stores every convertible currency the response carried, from one request"

- **Line 100**, duplicate, 1 run: the daily rate fetch > dates the rows the day ECB published, not the day it was asked
  - Why: The first test makes the same call and asserts the whole result, this `asOf` included. The stored rows are also read back by that day in the other tests.
  - Covered by: src/lib/fx/rates.test.ts:46 "stores every convertible currency the response carried, from one request"

### src/lib/images/reference-images.test.ts

- **Line 286**, duplicate, 1 run: signing an upload > refuses an image over the 10 MB cap
  - Why: The next test sends the same oversized image after a good one and expects the same refusal from the same check, which looks at each image in turn.
  - Covered by: src/lib/images/reference-images.test.ts:297 "refuses the whole batch when one image is over the cap"

### src/lib/item-list/read.test.ts

- **Line 301**, duplicate, 1 run: headings > says nothing of row numbers alone under "" (only the row with the empty heading)
  - Why: The row "counts the rows" of a later test reads the same kind of list, a first column with no heading that counts 1, 2, 3, and expects the same result from a longer list.
  - Covered by: src/lib/item-list/read.test.ts:307 "reads a first column with no heading that counts the rows"

- **Line 363**, duplicate, 1 run: headings > says nothing of rows that are empty but for their number
  - Why: It is the same list and expectation as the it.each at line 301 with the heading "No." instead. That "No." means row numbers is checked by the test at line 790, which goes red if rows 1 and 2 are reported as unread.
  - Covered by: src/lib/item-list/read.test.ts:301 "says nothing of row numbers alone under %j" and src/lib/item-list/read.test.ts:790 "finds nothing in a total and row numbers"

### src/lib/messaging/messages.test.ts

- **Line 451**, duplicate, 1 run: the rules themselves > passes the message the app actually sends
  - Why: Builds testMentionMessage with the same userid as the shared fixture and runs the same rules. The introspecting block already runs every rule on that identical message.
  - Covered by: src/lib/messaging/messages.test.ts:338 "$name", run for testMentionMessage in "the messages the group robot posts"

- **Line 557**, duplicate, 1 run: the outcome news > differs from what the selected Assignee is told
  - Why: The selected Assignee's builder is never given the name Nok, so the two texts cannot be equal while the covering test still finds Nok in the other one.
  - Covered by: src/lib/messaging/messages.test.ts:543 "tells everybody else whose quote we went with instead"

- **Line 602**, duplicate, 1 run: reminderMessage > names the deadline, not the day the nudge fell due
  - Why: The builder is never given the day the nudge fell due, so the titled fault cannot happen. What remains, that the client deadline is printed, is already asserted for the same line.
  - Covered by: src/lib/messaging/messages.test.ts:595 "carries every milestone the Tender owes in one message"

- **Line 928**, duplicate, 4 runs: the link into the app > %s carries it
  - Why: All four rows check that the content contains the link. The next test requires the last line of the same four messages to be exactly that link.
  - Covered by: src/lib/messaging/messages.test.ts:932 "%s puts it alone on the last line, so WeCom autolinks it"

- **Line 941**, duplicate, 4 runs: the link into the app > %s says nothing extra around it
  - Why: Checks that the message minus its link line has no "http". The covering test requires that same stripped text to equal the linkless message, and the linkless message to have no "http".
  - Covered by: src/lib/messaging/messages.test.ts:957 "%s is exactly the message it was before when there is none"

### src/lib/money/direction.test.ts

- **Line 96**, duplicate, 1 run: the magnitude is formatted separately > leaves the sign out of the figure, so a loss is never signed twice
  - Why: It only checks that a loss has the sign "-" and the direction "loss", both asserted above. It never formats a figure, so it cannot catch the double sign it is named for.
  - Covered by: src/lib/money/direction.test.ts:64 "gives a gain and a loss a glyph and a sign of their own, in every locale"; src/lib/money/direction.test.ts:54 row -80 in en

- **Line 107**, copies the code, 1 run: the direction catalogue > holds every direction a figure can be, and nothing else
  - Why: It restates the constant `moneyDirections`. The type is derived from that list, so a missing entry does not compile, and messages.test.ts walks the list for the words.
  - Covered by: none

- **Line 113**, duplicate, 1 run: the direction catalogue > gives every locale the app ships an answer
  - Why: The table already has a gain in both locales with its exact tone. A third locale without one does not compile, because the map is a `Record<Locale, ...>`.
  - Covered by: src/lib/money/direction.test.ts:54 "$amount in $locale", rows 80 in en and 80 in zh-Hans

### src/lib/org/members.test.ts

- **Line 373**, duplicate, 1 run: setMembershipDisabled > takes them out of the pickers a Tender is staffed from
  - Why: Checks that listMembers no longer holds the Disabled person. The next test does the same Disabling and read, and its former: true option appears only if listMembers left them out.
  - Covered by: src/lib/org/members.test.ts:383 "setMembershipDisabled > still names them on the Tender they own, rather than handing it over"

### src/lib/papers/figures.test.ts

- **Line 62**, duplicate, 1 run: writes %s in Thai (only the row "6912.20")
  - Why: The Purchase Order test expects the same words for the same amount from the same function. The rules in it (twelve, twenty, satang) are also in the other rows and in the tax invoice's 6,933.60.
  - Covered by: src/lib/orders/orders.test.ts:121 "goes to the supplier with a changed price, and with nothing of the client" (line 155)

### src/lib/plan/plan.test.ts

- **Line 52**, duplicate, 1 run: capReached > lets an org two under its cap add two, and not three
  - Why: Its two assertions, capReached(5, 3, 2) and capReached(5, 3, 3), are repeated word for word in the other test.
  - Covered by: src/lib/plan/plan.test.ts:75 "remainingUnderCap > is what is left, and agrees with capReached on the act after it"

### src/lib/price-sheet/write-xlsx.test.tsx

- **Line 194**, duplicate, 2 runs: has a different word over every column in %s
  - Why: Its second check is word for word in the messages tests, for both languages. Its first is the VAT heading with a rate in it, and both the heading and the writing of 7.25 are asserted elsewhere. It does not check what its title says, that the words differ.
  - Covered by: src/messages/messages.test.ts:587 "has wording for every price-sheet problem, empty state, status and file heading"; src/lib/price-sheet/price-sheet.test.ts:197 "is written as somebody would write it"; src/lib/price-sheet/download.test.ts:327 and :384 for "VAT 7%" and "增值税 7%"

### src/lib/quotes/quotes.test.ts

- **Line 584**, duplicate, 1 run: the frozen rate > reads the buffer from the org, so changing it needs no deploy
  - Why: The other test changes the organisation's buffer to the same 3.5% through the real setting, writes the same kind of Quote at 5, and expects 5 x 1.035.
  - Covered by: src/lib/org/fx-buffer.test.ts:412 "re-prices the next Quote and leaves the ones already frozen alone"

- **Line 1062**, duplicate, 1 run: what a Tender knows about its own sourcing > leaves an untouched Item out, because Not Yet Sourced is an absence
  - Why: The other test makes the same read of the same Item once its only record is cleared, so the database is in the same state, and expects the same `undefined`.
  - Covered by: src/lib/quotes/quotes.test.ts:1028 "is cleared by the Assignee who left it"

### src/lib/reminders/reminders.test.ts

- **Line 186**, duplicate, 1 run: creating a Tender > writes no decision chase until the Owner names a date
  - Why: Creates the same default Tender as the test above, which pins its complete list of eight rows. A decision chase row would be a ninth and fail there.
  - Covered by: src/lib/reminders/reminders.test.ts:163 "writes the whole escalation, counted back from each deadline"

- **Line 216**, duplicate, 1 run: creating a Tender > anchors every row on an offset, never on an absolute date
  - Why: The covering test pins every days_before value on the same Tender. The database rule anchor_exactly_one then refuses any remind_on beside it, so the creation itself would fail.
  - Covered by: src/lib/reminders/reminders.test.ts:163 "writes the whole escalation, counted back from each deadline"

### src/lib/reminders/schedule.test.ts

- **Line 36**, copies the code, 1 run: the schedule a Tender is created with > escalates the client submission at 7, 3 and 1 days, plus the morning of
  - Why: Compares the constant reminderOffsets.client_submission with a copy of itself. The stored rows with the same offsets are already pinned.
  - Covered by: src/lib/reminders/reminders.test.ts:163 "writes the whole escalation, counted back from each deadline"

- **Line 40**, copies the code, 1 run: the schedule a Tender is created with > ramps the internal quote deadline at 3 and 1 days, plus the morning of
  - Why: Compares the constant with a copy of itself; its own comment says changing it means editing "this line and the constant". The stored rows are already pinned.
  - Covered by: src/lib/reminders/reminders.test.ts:163 "writes the whole escalation, counted back from each deadline"

- **Line 92**, duplicate, 1 run: the missed submission > counts from the client deadline and never from the internal one
  - Why: The test above pins the exact day for deadlines a week apart. Counting from the internal deadline would already give the wrong day there.
  - Covered by: src/lib/reminders/schedule.test.ts:82 "comes due the day after the client deadline, not on it"

- **Line 104**, duplicate, 1 run: the decision chase > is off until the Owner names a date
  - Why: Same input as the covering test, which requires the exact set of milestones without decision_chase.
  - Covered by: src/lib/reminders/schedule.test.ts:26 "covers the three milestones that need no decision date"

### src/lib/supabase/plan-caps.test.ts

- **Line 235**, duplicate, 1 run: opening a Tender > holds the service role to nothing
  - Why: It only stages two open Tenders past the cap. Other tests stage the same two with the same helper, which throws if the database refuses.
  - Covered by: src/lib/supabase/plan-caps.test.ts:295 "an Item's Outcome > can be recorded while over the cap"

### src/lib/supabase/schema.test.ts

- **Line 421**, duplicate, 1 run: tender_item_assignees > left no tender_assignees table behind
  - Why: The full table list must match exactly, so a table of this name coming back turns it red.
  - Covered by: src/lib/supabase/accountant.test.ts:129 "everything in the database is decided for the accountant > every table and view"

- **Line 646**, duplicate, 1 run: the Ruled Out Quote > clears the Item's selection as the mark goes on
  - Why: The next test makes the same selection and mark, then takes the mark off and requires the selection to be empty; if the mark had not cleared it, that is red. The viewer suite checks the same clearing as a signed-in Owner. Keep both of those.
  - Covered by: src/lib/supabase/schema.test.ts:674 "the Ruled Out Quote > hands nothing back to the Item when the mark comes off"; also src/lib/supabase/viewer.test.ts:1078 "the decisions and the rulings > are the Owner's, in the organisation they own the Tender in"

- **Line 1587**, duplicate, 1 run: the columns that must stay absent > never stores margin — it is selling price less landed cost
  - Why: The other test reads every column of `tender_items` and refuses any with "margin" in its name, which includes this one.
  - Covered by: src/lib/supabase/schema.test.ts:836 "tender_items > has nowhere to store a Margin, on any column"

### src/lib/tenders/outcome-news.test.ts

- **Line 245**, duplicate, 1 run: who hears about a won Item > tells every Assignee who quoted it, not only the one we bid
  - Why: The next test has the same setup and checks the words of both messages, which cannot pass if either message is missing.
  - Covered by: src/lib/tenders/outcome-news.test.ts:266 "words it differently for the Assignee we bid than for the others"

- **Line 366**, duplicate, 1 run: what stays quiet > says nothing when we chose not to bid
  - Why: Another test records no_bid and checks that the group gets nothing, and email too.
  - Covered by: src/lib/tenders/outcome-news.test.ts:486 "stays silent on every channel for no_bid and cancelled"

- **Line 379**, duplicate, 1 run: what stays quiet > says nothing when the client pulled the Item
  - Why: Another test records cancelled and checks that the group gets nothing, and email too.
  - Covered by: src/lib/tenders/outcome-news.test.ts:486 "stays silent on every channel for no_bid and cancelled"

### src/lib/tenders/outcome.test.ts

- **Line 68**, copies the code, 1 run: the Tender-level Outcome > is never storable, because `partial` is not an Item Outcome
  - Why: It repeats the constant list of four values word for word. The picker test pins the same list, and a database test checks that `partial` is refused.
  - Covered by: src/components/tenders/outcome-controls.test.tsx:172 "offers the four stored values and nothing else" and src/lib/tenders/tenders.test.ts:1610 "never writes `partial` to a row"

### src/lib/tenders/progress.test.ts

- **Line 128**, duplicate, 1 run: notYetSourcedCount > is zero once every Item has been answered for, either way
  - Why: The test above has both kinds of answered Item beside two open ones and expects exactly 2, so counting an answered Item wrongly fails there too.
  - Covered by: src/lib/tenders/progress.test.ts:113 "counts only Items with neither a Quote nor a No Supplier Found"

### src/lib/tenders/tender-form.test.ts

- **Line 103**, copies the code, 1 run: refused > carries the reason and what was typed
  - Why: The function is one line that returns its two arguments, and the test repeats that line. The edit form's tests use the real function and need both parts.
  - Covered by: src/components/tenders/edit-tender-form.test.tsx:64 "keeps every edit through a refused save and retries with the chosen Owner"

### src/lib/tenders/tender-screen.test.ts

- **Line 763**, duplicate, 1 run: what each viewer is handed > a plan without the money layer > writes nothing, so the figures are there again on a plan that has them
  - Why: A later test reads the same Tender, after the same loads on the smaller plan, and checks the same three values. If a load wiped the figures, that one would go red too.
  - Covered by: src/lib/tenders/tender-screen.test.ts:781 "hands the Owner the whole sheet, exactly as before"

### src/lib/tenders/tenders.test.ts

- **Line 517**, duplicate, 1 run: Tender Items > keeps the Items in the order they were entered
  - Why: Another test starts from the same three Items and checks the same order, with a fourth at the end.
  - Covered by: src/lib/tenders/tenders.test.ts:560 "puts an Item added later at the end"

- **Line 941**, duplicate, 1 run: Assignees > lets anyone add themselves to an Item without waiting to be asked
  - Why: Another test has the same colleague add themselves twice, and checks the answer and that they are on the Item. A refusal would fail it.
  - Covered by: src/lib/tenders/tenders.test.ts:988 "is idempotent, so a second add is not an error"

- **Line 1001**, duplicate, 1 run: Assignees > scopes assignment to the one Item, not the Tender
  - Why: Another test makes the same two Items, puts the same person on the first, and checks both Items, with the name as well.
  - Covered by: src/lib/tenders/tenders.test.ts:1384 "hands the Assignees back on the Item, and an Item with none says so"

- **Line 1491**, duplicate, 1 run: recording what happened > takes the submission back off, because it can be recorded in error
  - Why: Another file makes the same call as the Owner and checks that the stored date is empty again.
  - Covered by: src/lib/tenders/outcome-owner.test.ts:333 "the Owner $does" (by the function, row "takes that back")

- **Line 1595**, duplicate, 1 run: recording what happened > takes an Outcome back off, clearing the date with it
  - Why: Another file makes the same call as the Owner and checks that both the Outcome and its date are empty.
  - Covered by: src/lib/tenders/outcome-owner.test.ts:333 "the Owner $does" (by the function, row "clears an Outcome")

### src/lib/tenders/worklist-filter.test.ts

- **Line 67**, duplicate, 1 run: mine > does not consult the reader at all when it is off
  - Why: The text tests run with Mine off and no reader and expect a match, so they fail if the reader is asked about.
  - Covered by: src/lib/tenders/worklist-filter.test.ts:73 "finds a reference"

- **Line 106**, duplicate, 1 run: progress and sourcing > treats an empty Progress list as every Progress, never as none
  - Why: The filter it builds is exactly the one line 67 builds. The text tests also run with an empty Progress list and expect a match.
  - Covered by: src/lib/tenders/worklist-filter.test.ts:73 "finds a reference"

### src/messages/messages.test.ts

- **Line 404**, duplicate, 2 runs: %s wording > says when a row of My work is due, and how far off that is
  - Why: Both keys are typed as plain literals in the components, so the source scan already requires each of them in every locale.
  - Covered by: src/messages/messages.test.ts:1130 "resolves every one of them in %s"

- **Line 542**, duplicate, 2 runs: %s wording > names an Alternative where it is entered and where it is read
  - Why: All three keys are typed as plain literals in quote-fields.tsx and item-prices.tsx, so the source scan already requires each of them in every locale.
  - Covered by: src/messages/messages.test.ts:1130 "resolves every one of them in %s"

## B. Probably safe

40 entries, 64 test runs. Same judgement with a small doubt, such as needing two tests together to cover one. Worth a second look at the time.

### src/components/admin/membership-controls.test.tsx

- **Line 76**, duplicate, 1 run: the control on a member's row > draws one direction at a time, so neither can be pressed by mistake
  - Why: Checks that an active member has no Restore button. The list test has one active and one Disabled person and asks for the single Restore button, which fails if the active one has it too.
  - Covered by: src/components/admin/settings-pages.test.tsx:36 "names each person's controls and keeps the ID when the row moves, in %s"

- **Line 82**, duplicate, 1 run: the control on a member's row > shows why the last Administrator was not Disabled
  - Why: The list test presses Disable, gets the same last_admin refusal and looks for the same sentence, in the menu the product really draws. This one draws the control without its menu, which no screen does; the status role it also reads is checked by the test after it.
  - Covered by: src/components/admin/settings-pages.test.tsx:36 "names each person's controls and keeps the ID when the row moves, in %s" together with src/components/admin/membership-controls.test.tsx:94 "the control on a member's row > says so when the Membership really ended"

### src/components/density.layout.test.tsx

- **Line 147**, duplicate, 2 runs: the control-row budgets at 390×844 > holds the Tender detail somebody else owns to its budget: in %s
  - Why: The wider-letters test counts the same rows on the same screen against the same number. An added or lost control changes both counts, and a row that wraps with normal letters wraps with wider ones.
  - Covered by: src/components/density.layout.test.tsx:190 "keeps the Tender detail's rows with wider letters: in %s"

- **Line 174**, duplicate, 2 runs: the control-row budgets at 390×844 > holds the panel for a price to its budgets: in %s
  - Why: Same as above: the wider-letters test draws the same two panels and holds them to the same budgets under a harder condition.
  - Covered by: src/components/density.layout.test.tsx:206 "keeps the rows of the panel for a price with wider letters: in %s"

### src/components/files/tender-files.layout.test.tsx

- **Line 319**, duplicate, 4 runs: tender files in the %s theme at 390×844 > read in %s > holds with the confirm step open on long unbroken and Chinese names
  - Why: The screen "tender files, confirm remove open" opens the same question on a long unbroken name, above a Chinese one, and the three sweeps make the same checks there. That the two buttons exist is checked by the jsdom test. The names differ slightly in length, hence medium.
  - Covered by: src/components/screens.layout.test.tsx:53 "does not scroll sideways: tender files, confirm remove open", src/app/target.layout.test.tsx:125 and src/app/contrast.layout.test.tsx:118 (same screen), src/components/files/tender-files.test.tsx:338 "asks once, manages focus on Remove and Keep it, and shows its working word"

### src/components/price-sheet/price-sheet-step.layout.test.tsx

- **Line 248**, duplicate, 4 runs: price-sheet step at 390×844 in %s > holds in the %s state (only the rows "unreadable" and "every item no bid or cancelled")
  - Why: Both states of the foot are drawn inside the whole price sheet screen, and every shared screen is already measured for sideways scroll and 44px targets in both languages at 390px. The shared check measures the area that answers a press, not the drawn box, which is the only difference.
  - Covered by: src/components/screens.layout.test.tsx:53 "does not scroll sideways: %s" and src/app/target.layout.test.tsx "gives every control on %s a thumb-sized target", rows "price sheet, unreadable" and "price sheet, nothing offered"

- **Line 248**, duplicate, 4 runs: price-sheet step at 390×844 in %s > holds in the %s state (only the rows "no priced items" and "one item")
  - Why: The controls are the same as in the ordinary state, and only one plain sentence that wraps is different. No likely layout fault would show here and not in the ordinary state.
  - Covered by: src/components/price-sheet/price-sheet-step.layout.test.tsx:224 "holds with a wrong VAT value"

### src/components/quotes/quote-form.test.tsx

- **Line 789**, duplicate, 1 run: a save that did not work > does not claim the price is unsaved when the connection went after it was sent
  - Why: The first half of the next test is the same fill, lost connection and sentence, and it checks the kept answers too. The exact text of the whole alert comes from the shared `SaveRefusal`, which the edit form's test pins.
  - Covered by: src/components/quotes/quote-form.test.tsx:806 "goes on saying that it may be saved when the next press finds no connection"; src/components/quotes/edit-quote-form.test.tsx:323 "does not claim it is unsaved when the connection went after it was sent"

- **Line 936**, duplicate, 1 run: a form that was there before its scripts were > names no unit and no amount while it could not follow what is typed
  - Why: Both forms take these words from the same `useAnswers`, `QuoteFieldInputs` and `useSaveLabel`. The edit form's test is the stronger one, because a stored amount is there to be named wrongly; here the price is blank, so the button could say nothing else.
  - Covered by: src/components/quotes/edit-quote-form.test.tsx:244 "names no unit and no amount while it could not follow what is typed"

### src/components/theme-switcher.layout.test.tsx

- **Line 48**, duplicate, 2 runs: choosing a theme at 390×844 > keeps every one of them thumb-sized, in %s
  - Why: The same buttons on the same Settings screen are held to 44px, in both languages, by the walk over every screen. This one measures after a press, but the button height comes from the strip round it and a press does not change it.
  - Covered by: src/app/target.layout.test.tsx:125 "read in %s > gives every control on Settings a thumb-sized target"

### src/components/theme-switcher.test.tsx

- **Line 93**, duplicate, 1 run: switching theme > keeps all three answers on screen while one is being switched to
  - Why: After the same press, the spinner test already looks up all three buttons by name and throws if one is gone. Their order and number are held at rest by another test; only an extra or reordered button appearing mid-press would be missed.
  - Covered by: src/components/theme-switcher.test.tsx:75 "switching theme > spins the option that was pressed, and not the others"; src/components/theme-switcher.test.tsx:42 "the theme control > offers System as well as the two pinned themes"

### src/lib/auth/invite-join.test.ts

- **Line 37**, duplicate, 1 run: pressing Join > signs in the person who was invited, once
  - Why: The end-to-end test makes the same two joinWithInvite calls with the same expected answers and the same empty second cookie jar. It then uses the first session to set a password, which proves the sign-in more strongly than counting cookies.
  - Covered by: src/lib/auth/invite-flow.test.ts:117 "invitation, end to end > carries someone from an emailed link to a working account"

### src/lib/auth/preferences.test.ts

- **Line 97**, duplicate, 1 run: chooseLocale > remembers the choice on the user's own row
  - Why: Saves zh-Hans and reads it back. The fresh-session test saves and reads the same value through the same session client, and the change-of-mind test covers the ok result and reading back on the same session. It takes both to cover this one.
  - Covered by: src/lib/auth/preferences.test.ts:107 "chooseLocale > survives a new session with an empty cookie jar" together with src/lib/auth/preferences.test.ts:117 "chooseLocale > lets a member change their mind"

- **Line 144**, duplicate, 1 run: chooseTheme > remembers a pinned theme on the user's own row
  - Why: Same shape as the locale one: the fresh-session test saves and reads back dark, and the return-to-system test covers the ok result and reading back on the same session. It takes both to cover this one.
  - Covered by: src/lib/auth/preferences.test.ts:154 "chooseTheme > survives a new session with an empty cookie jar" together with src/lib/auth/preferences.test.ts:165 "chooseTheme > lets a member come back to following their device"

### src/lib/calendar-date.test.ts

- **Line 64**, duplicate, 1 run: plusDays > survives a DST change, because it counts in UTC
  - Why: A local-time version would only differ on a machine whose own timezone changes its clocks. The tests set no timezone, and neither GitHub's UTC nor Bangkok changes clocks, so here it checks only "plus 7 days".
  - Covered by: src/lib/calendar-date.test.ts:55 "counts forward in whole days" and :59 "crosses a month, and a year"

- **Line 85**, duplicate, 1 run: daysBetween > counts a week across a clock change as seven days
  - Why: Same as the one above: on a UTC or Bangkok machine there is no clock change to catch, so it is another "seven days apart" check.
  - Covered by: src/lib/calendar-date.test.ts:73 "counts forward to a later day"

### src/lib/email/send.test.ts

- **Line 79**, duplicate, 1 run: sendEmails > reports an accepted email as sent
  - Why: An accepted send reported as anything but ok also breaks the batch test, which expects ok true for its first and last emails.
  - Covered by: src/lib/email/send.test.ts:136 "keeps sending the batch after one message fails, outcomes aligned by index"

- **Line 161**, duplicate, 1 run: sendEmails > does not wait at all to send a single message
  - Why: The covering test sends three and expects exactly two waits, so a wait before the first or after the last send already turns it red.
  - Covered by: src/lib/email/send.test.ts:149 "paces sends to sit under the provider's documented rate limit"

### src/lib/images/reference-images.test.ts

- **Line 466**, duplicate, 1 run: assigning an image to an Item > assigns an unassigned image to an Item on its own Tender
  - Why: The next test starts from the same unassigned image, assigns it twice and expects the same final Item. The ok answer is asserted by the test after that.
  - Covered by: src/lib/images/reference-images.test.ts:482 "moves an image from one Item to another"; src/lib/images/reference-images.test.ts:495 "takes an image back off an Item"

### src/lib/item-list/read.test.ts

- **Line 179**, duplicate, 1 run: headings > reads headings written in two rows
  - Why: The test at line 122 also reads a Chinese heading row with an English one under it, and checks the unit in the heading as well. The joined headings this one makes, such as "数量 Qty", are read by the row "two languages in one cell".
  - Covered by: src/lib/item-list/read.test.ts:122 "reads a second row of headings in another language, with its unit" and src/lib/item-list/read.test.ts:51 "reads two languages in one cell"

### src/lib/messaging/messages.test.ts

- **Line 986**, duplicate, 1 run: the link into the app > the Digest, which is the one message with a budget > still arrives short and still says how many it left out, with a link on it
  - Why: The same 60-Tender linked Digest is held to a tighter 1,800 bytes elsewhere, the omission line and link are pinned together, and the header count is checked on the linkless one.
  - Covered by: src/lib/messaging/messages.test.ts:996 "charges the link against the budget rather than posting it on top" with src/lib/messaging/messages.test.ts:1017 "keeps the omission line, which can never be the line that did not fit" and src/lib/messaging/messages.test.ts:811 "arrives short and says so rather than being refused whole"

### src/lib/org/members.test.ts

- **Line 727**, duplicate, 1 run: ownerOptions > marks that Owner as former, so the form can say so
  - Why: Same call and input as the test above it, which already requires former: true on that Owner. That active members are not marked former is checked with exact lists in the first ownerOptions test.
  - Covered by: src/lib/org/members.test.ts:721 "ownerOptions > keeps an Owner who is no longer an active member" together with src/lib/org/members.test.ts:714 "ownerOptions > offers the active members when the Owner is one of them"

### src/lib/plan/plan.test.ts

- **Line 84**, duplicate, 1 run: remainingUnderCap > is nothing left when the count is on the line
  - Why: Expects 0 for a count equal to the cap. The failed-read test is also a count equal to its cap (0 of 0), and the over-cap test expects 0 as well, so no realistic slip in the one-line subtraction turns only this red.
  - Covered by: src/lib/plan/plan.test.ts:88 "remainingUnderCap > is never negative for an org already over its cap" together with src/lib/plan/plan.test.ts:95 "remainingUnderCap > allows nothing on the plan a failed read falls back to"

### src/lib/price-sheet/download.test.ts

- **Line 366**, duplicate, 1 run: what is in the file > is not the Items we did not bid or the client cancelled
  - Why: Both Items have a price in the fixture, so a file with either of them as a line has other totals, and the test of the exact totals of the same file goes red. Only a file that named them without a line would pass that one.
  - Covered by: src/lib/price-sheet/download.test.ts:327 "is the Tender, its Items and their selling prices" and src/lib/price-sheet/price-sheet.test.ts:119 "is every one but the not bid and the cancelled, numbered without a gap"

### src/lib/reminders/schedule.test.ts

- **Line 45**, duplicate, 1 run: the schedule a Tender is created with > counts each due date back from its own deadline
  - Why: Checks four due dates for the same two deadlines. The covering test pins all eight, those four included, as written by this function. It does need the database, and this one does not.
  - Covered by: src/lib/reminders/reminders.test.ts:163 "writes the whole escalation, counted back from each deadline"

- **Line 68**, duplicate, 1 run: the schedule a Tender is created with > plans a nudge that is already overdue rather than dropping it
  - Why: Same two deadlines and the same assertion (some row dated before 2026-08-10) as the covering test, which reads the rows back from the database. It does need the database, and this one does not.
  - Covered by: src/lib/reminders/reminders.test.ts:225 "leaves every row unsent, however near the deadline is"

### src/lib/reminders/send.exclusive.test.ts

- **Line 1098**, duplicate, 1 run: the decision chase > is off entirely until the Owner names a date
  - Why: Its first half, that no chase row exists, is pinned by the full row list at creation. Its second half, silence on a submitted Tender whose deadlines passed, is the covering missed-submission case.
  - Covered by: src/lib/reminders/reminders.test.ts:163 "writes the whole escalation, counted back from each deadline" with src/lib/reminders/send.exclusive.test.ts:1042 "says nothing about a Tender whose Bid went out in time"

### src/lib/run-instant.test.ts

- **Line 63**, duplicate, 1 run: a request that pins one where that is allowed > resolves the same way from headers alone, which is all a page is given
  - Why: `runInstantFrom(request)` only calls `runInstantFromHeaders(request.headers)`, so the test just above already runs the same code with the same input.
  - Covered by: src/lib/run-instant.test.ts:57 "runs at the pinned instant"

### src/lib/supabase/schema.test.ts

- **Line 170**, duplicate, 12 runs: the v1 schema > has a %s table (only the rows orgs, users, suppliers, tenders, tender_item_assignees, tender_items, quotes, quote_photos, reference_images, fx_rates, reminders, notifications)
  - Why: A missing table turns the full table list red. A missing service-role grant on these 12 breaks tests that read them back with the same client. The other rows stay: for some of them nothing else checks that grant.
  - Covered by: src/lib/supabase/accountant.test.ts:129 "everything in the database is decided for the accountant > every table and view"; for the grant, the setup and tests of src/lib/supabase/schema.test.ts, src/lib/supabase/viewer.test.ts (quote_photos, notifications) and src/lib/supabase/rls.test.ts:772 (fx_rates)

### src/lib/tenders/next-step.test.ts

- **Line 315**, duplicate, 1 run: what a client request asks of its Owner > is not missed once one of the client's answers is recorded
  - Why: The every-combination test includes this exact state and checks that "missed" needs both Items undecided. That a late request needs the Owner is checked at line 138.
  - Covered by: src/lib/tenders/next-step.test.ts:402 "puts every client request in one group, over every combination there is" and :138 "is late the day after prices were needed, not on the day"

### src/lib/tenders/outcome-news.test.ts

- **Line 391**, duplicate, 1 run: what stays quiet > says nothing when nobody quoted the Item at all
  - Why: Another test records an Outcome on an Item with no price and checks both the group and email. It uses a loss where this uses a win, but the code treats both the same there.
  - Covered by: src/lib/tenders/outcome-news.test.ts:674 "has nobody to name where nobody gave a price, and then nobody is told"

### src/lib/tenders/tenders.test.ts

- **Line 356**, duplicate, 1 run: createTender > creates nothing when it refuses
  - Why: That an empty list is refused is checked at line 254. That a refused list leaves no Tender behind is checked for nine bad lists, which go through the same check.
  - Covered by: src/lib/tenders/tenders.test.ts:769 "saves nothing at all when one line has %s" and :254 "refuses a Tender with no Items, because a Tender always asks for something"

- **Line 589**, duplicate, 1 run: Tender Items > adds another Item to an existing Tender
  - Why: Needs two tests to cover it: one checks that an added Item is saved, the other that a colleague who is not the Owner may add one.
  - Covered by: src/lib/tenders/tenders.test.ts:560 "puts an Item added later at the end" and src/lib/tenders/outcome-owner.test.ts:680 "is still a colleague's to correct, once recorded: %s"

- **Line 1478**, duplicate, 1 run: recording what happened > records that the Bid went out
  - Why: Another test records the same instant, and checks that exactly that instant is stored, before going on.
  - Covered by: src/lib/tenders/tenders.test.ts:1504 "keeps the first day recorded, until the submission is taken back"

- **Line 1536**, duplicate, 1 run: recording what happened > records an Outcome per Item, with the day it was decided
  - Why: Needs two tests to cover it: one checks won and lost on two Items of one Tender, the other checks the exact stored date.
  - Covered by: src/lib/tenders/tenders.test.ts:1610 "never writes `partial` to a row" and :1574 "does not re-date an Outcome that has not changed"

- **Line 1795**, duplicate, 1 run: the plan's cap on open Tenders > refuses nothing at all on a plan with no cap
  - Why: The whole file runs on a plan with no cap. If "no cap" began to refuse, the many tests that open two or more Tenders would go red.
  - Covered by: src/lib/tenders/tenders.test.ts:239 "hands out a reference from the org's sequence"

### src/lib/tenders/worklist.test.ts

- **Line 237**, duplicate, 1 run: listWorklist > returns all five groups in order, empty ones included
  - Why: It compares the groups with the same constant the code builds them from. The next test checks all five places by position, two of them empty, so a dropped or moved group fails there.
  - Covered by: src/lib/tenders/worklist.test.ts:247 "puts every Tender in exactly one group, and sorts each by the date it states"

### src/lib/wecom/robot.test.ts

- **Line 79**, duplicate, 1 run: sendGroupMessages > reports a send accepted by WeCom as sent
  - Why: An accepted send reported as anything but ok also breaks the batch test, which expects ok true for its second and third messages.
  - Covered by: src/lib/wecom/robot.test.ts:128 "keeps sending the batch after one message fails"

- **Line 147**, duplicate, 1 run: sendGroupMessages > does not wait at all to send a single message
  - Why: The covering test sends three and expects exactly two waits, so a wait before the first or after the last send already turns it red.
  - Covered by: src/lib/wecom/robot.test.ts:137 "paces sends to stay inside the 20-per-minute cap"

### src/messages/messages.test.ts

- **Line 1397**, duplicate, 2 runs: %s hints > carries no hint for a quote field that lost one
  - Why: Checks that six deleted key names stay deleted. An unused string harms nobody, and a hint drawn on the form again, under any key, fails the covering test in both languages.
  - Covered by: src/components/quotes/quote-hints.test.tsx:58 "asks nobody to read a sentence first, whatever is ticked"

## C. The same check run again in another language or theme

21 entries, 454 test runs. The page does the same thing in each, so the second run rarely tells anything new. It is not worthless: it would catch an English word typed straight into the code, or a later dark-only border. My advice is to keep the language rows, and to treat the dark half of `screens.layout` as a choice about speed.

### src/app/contrast.layout.test.tsx

- **Line 118**, duplicate, 138 runs: the %s theme > is legible on %s, in en (only the `en` rows of the 69 screens that do not draw a client request; keep every `en` row whose screen uses `requestScreen(...)` or `lampLine(...)` in src/test/screens.tsx)
  - Why: On these screens no colour depends on the language, and no text in either language is large enough for the easier limit, so the en and zh-Hans rows compare the same colours. Client-request screens are left out because a gain is green in English and red in Chinese there (ADR-0023).
  - Covered by: src/app/contrast.layout.test.tsx:118 "the %s theme > is legible on %s, in zh-Hans"

- **Line 144**, duplicate, 8 runs: the %s theme > is legible on %s, in en (the `en` rows of the 4 signed-out screens)
  - Why: Same as above: nothing on the signed-out screens takes a different colour by language.
  - Covered by: src/app/contrast.layout.test.tsx:144 "the %s theme > is legible on %s, in zh-Hans"

### src/app/pending.layout.test.tsx

- **Line 278**, duplicate, 15 runs: read in en at 390px > says what it is doing, rather than only going dim, on %s (only the 15 accounting and tax-invoice screens made with `inThai(...)` in src/test/screens.tsx)
  - Why: These pages are always in Thai, so the en and zh-Hans rows press the same buttons and read the same words. Only small type differences remain, and the size and width of these screens are measured in both languages elsewhere.
  - Covered by: src/app/pending.layout.test.tsx:278 "read in zh-Hans at 390px > says what it is doing, rather than only going dim, on %s"

### src/components/frame/frame.test.tsx

- **Line 113**, duplicate, 1 run: the frame, in zh-Hans > opens an Administrator's Settings on the company's people, at the side alone (zh-Hans row only)
  - Why: It checks only two link addresses, which do not depend on the language. The en row runs the same code.
  - Covered by: src/components/frame/frame.test.tsx:113 "the frame, in en > opens an Administrator's Settings on the company's people, at the side alone"

- **Line 139**, duplicate, 1 run: the frame, in zh-Hans > has no way to WeChat under anybody else's name (zh-Hans row only)
  - Why: It checks that the menu holds no link at all, which does not depend on the language.
  - Covered by: src/components/frame/frame.test.tsx:139 "the frame, in en > has no way to WeChat under anybody else's name"

- **Line 192**, duplicate, 1 run: the frame, in zh-Hans > closes that menu with Escape and gives the keyboard back to the name (zh-Hans row only)
  - Why: It checks the keyboard only; the button is found by the person's name, which is the same in both rows.
  - Covered by: src/components/frame/frame.test.tsx:192 "the frame, in en > closes that menu with Escape and gives the keyboard back to the name"

- **Line 236**, duplicate, 1 run: the frame, in zh-Hans > marks nothing on an address that is none of them (zh-Hans row only)
  - Why: It checks that nothing is marked for an unknown address. The address rule does not know the language.
  - Covered by: src/components/frame/frame.test.tsx:236 "the frame, in en > marks nothing on an address that is none of them"

### src/components/price-sheet/price-sheet-step.test.tsx

- **Line 134**, copies the code, 1 run: empty and single-item states > offers no download of what it could not read, in %s (only the zh-Hans row)
  - Why: That there is no form is held by the "en" row, whatever the language. The rest is a copy of the Chinese sentence.
  - Covered by: src/components/price-sheet/price-sheet-step.test.tsx:134 the "en" row, with src/messages/messages.test.ts:140 "translates every key, and invents none"

- **Line 151**, copies the code, 1 run: empty and single-item states > shows its own sentence when every Item is marked No bid or Cancelled in Chinese
  - Why: The choice of sentence does not depend on the language and the English test before it holds it. What is left is a copy of the Chinese sentence, and a missing or untranslated one is caught by the messages tests.
  - Covered by: src/components/price-sheet/price-sheet-step.test.tsx:142 "shows its own sentence when every Item is marked No bid or Cancelled", with src/messages/messages.test.ts:140 "translates every key, and invents none"

- **Line 167**, copies the code, 1 run: empty and single-item states > shows its own sentence when there is exactly one Item in Chinese
  - Why: The same branch as the English test before it, plus a copy of the Chinese sentence. It goes red only when somebody rewords it.
  - Covered by: src/components/price-sheet/price-sheet-step.test.tsx:159 "shows its own sentence when there is exactly one Item", with src/messages/messages.test.ts:140 "translates every key, and invents none"

### src/components/request/request-screen.test.tsx

- **Line 1549**, duplicate, 11 runs: a press without a connection, in zh-Hans > sends nothing offline on %s, and says that (the zh-Hans half only)
  - Why: Sending nothing offline does not depend on language, and the English half checks it for each press. The Chinese button names are found by the same code in the Chinese "says so on %s" test, and the "offline" sentence is drawn by the same line of code as the one checked there.
  - Covered by: src/components/request/request-screen.test.tsx:1549 (en rows) and src/components/request/request-screen.test.tsx:1532 "says so on %s, and goes on saying it offline" (zh-Hans rows)

- **Line 1578**, duplicate, 1 run: the totals under the items (zh-Hans) > leave out an item that is cancelled (only this row in zh-Hans)
  - Why: The English row checks that a cancelled item is left out, and the Chinese "no_bid" row checks the same Chinese words and figures.
  - Covered by: src/components/request/request-screen.test.tsx:1578 "leave out an item that is cancelled" (en) and "leave out an item that is no_bid" (zh-Hans)

- **Line 1593**, duplicate, 1 run: the totals under the items (zh-Hans) > are not drawn where every item is left out
  - Why: Whether the totals are drawn does not depend on language, and the English run goes red for the same fault.
  - Covered by: src/components/request/request-screen.test.tsx:1593 "the totals under the items (en) > are not drawn where every item is left out"

- **Line 1612**, duplicate, 1 run: the totals under the items (zh-Hans) > say a confirmed cost of nothing as nothing
  - Why: Treating a cost of 0 as a real cost does not depend on language, and the English run checks it. The Chinese labels and money format are checked by the Chinese "no_bid" row.
  - Covered by: src/components/request/request-screen.test.tsx:1612 (en) and src/components/request/request-screen.test.tsx:1578 "leave out an item that is no_bid" (zh-Hans)

- **Line 1677**, duplicate, 3 runs: a choice that was changed on another device > in zh-Hans > "is shown, and said on the item where it was to be taken back" and both rows of "is said when the price is gone too, and %s"
  - Why: Where the sentence stands and where the keyboard goes do not depend on language, and the English run checks both. The Chinese names of the same buttons are already needed by the Chinese presses "choosing a price" and "taking the choice back".
  - Covered by: src/components/request/request-screen.test.tsx:1677 (the "in en" run) and src/components/request/request-screen.test.tsx:1532 (zh-Hans rows "choosing a price" and "taking the choice back")

### src/components/screens.layout.test.tsx

- **Line 53**, duplicate, 220 runs: a whole dark screen at 390×844 > does not scroll sideways: %s (the whole `dark` half; keep `light`)
  - Why: The dark theme changes only colours and shadow colours in globals.css, and no component has a `dark:` class, so every box measures the same as in the light row. Only a future dark-only border, padding or size would be caught here alone. The file header says both themes were chosen on purpose, so this is the owner's call; target.layout.test.tsx argues the opposite for the same reason given here.
  - Covered by: src/components/screens.layout.test.tsx:53 "a whole light screen at 390×844 > does not scroll sideways: %s"

### src/components/tenders/new-tender-form.test.tsx

- **Line 413**, duplicate, 1 run: which organisation a new Tender is for > is said, and nothing is sent, while the page is of another, in %s (row zh-Hans only)
  - Why: The form does not branch on language, and the expected words come from the same Chinese file the screen reads. The English row catches the behaviour; missing keys or arguments are caught in the messages test.
  - Covered by: src/components/tenders/new-tender-form.test.tsx:413 (row en), and src/messages/messages.test.ts:140 "translates every key, and invents none" and :144 "keeps the arguments each message is given"

- **Line 462**, duplicate, 1 run: which organisation a new Tender is for > is said when it was turned down for it, and every field keeps what was typed, in %s (row zh-Hans only)
  - Why: Same reason: same form, same steps, expected words read from the file under test. Only the language differs, and the code does not depend on it.
  - Covered by: src/components/tenders/new-tender-form.test.tsx:462 (row en), and src/messages/messages.test.ts:140 "translates every key, and invents none"

### src/components/tenders/outcome-controls.test.tsx

- **Line 262**, duplicate, 23 runs: a win or a loss that people are told of, read in zh-Hans > every test outside "whatever comes in which order", except "promises no email to people it could not read..." (:438) and "names %s" (:756) (zh-Hans run only)
  - Why: Clicks, focus, double-click and saving are the same code in both languages. Only the two tests left out here compare with Chinese sentences written in the test.
  - Covered by: src/components/tenders/outcome-controls.test.tsx:262 same tests, en run; src/messages/messages.test.ts:140 and :144 for the Chinese words

- **Line 598**, duplicate, 19 runs: a win or a loss that people are told of, read in zh-Hans > whatever comes in which order (all tests in this block, zh-Hans run only)
  - Why: These test the order of picks, refusals and refreshes. The picker does not branch on language, and the expected words come from the same file the screen reads, so the English run goes red for the same faults.
  - Covered by: src/components/tenders/outcome-controls.test.tsx:598 same block, en run; the Chinese sentences stay checked by :756 "names %s" and :438 "promises no email to people it could not read..."

### src/components/tenders/tender-item-forms.test.tsx

- **Line 275**, duplicate, 5 runs: removing an Item, read in zh-Hans > the five behaviour tests at lines 366, 381, 390, 404 and 430 (zh-Hans run only)
  - Why: Double-click, shutting and asking again do not depend on language. The Chinese sentences are checked by the table of cases at line 308, which is not listed.
  - Covered by: src/components/tenders/tender-item-forms.test.tsx:275 same five tests, en run; :358 "%s" for the Chinese sentences

## D. Exact duplicates that guard access or money

17 entries, 60 test runs. True duplicates, listed for completeness. My advice is to keep them: they are cheap, and a second lock here does no harm.

### src/lib/chat/connection.test.ts

- **Line 336**, duplicate, 1 run: somebody who is no longer answered > has an account that was switched off
  - Why: Sets users.disabled_at and expects not_connected through the same address and the same callTool helper. The covering row does exactly that, then also checks the connection stays ended.
  - Covered by: src/lib/chat/mcp.test.ts:184 "a connection that has ended > because %s stays so until there is a new code", row "their account is Disabled"

- **Line 369**, duplicate, 1 run: somebody who is no longer answered > is no longer named in the setting
  - Why: Points the setting at another person and expects not_connected, through the same helper. The covering row does the same and more.
  - Covered by: src/lib/chat/mcp.test.ts:184 "a connection that has ended > because %s stays so until there is a new code", row "the setting names somebody else"

- **Line 397**, duplicate, 1 run: somebody who is no longer answered > was never connected
  - Why: For an unknown chat ID the helper sends a random secret, so this is the same request as the covering test, which also checks the text and the HTTP status.
  - Covered by: src/lib/chat/mcp.test.ts:150 "tell a secret that is nobody's what an ended connection is told"

### src/lib/chat/mcp.test.ts

- **Line 208**, duplicate, 1 run: a connection that has ended > because they disconnected is over at once
  - Why: disconnectChat returns true and the old secret then gets not_connected. The covering test makes both assertions through the same functions, and also checks the unused code.
  - Covered by: src/lib/chat/connection.test.ts:361 "disconnected, which also ends a code they had not used"

### src/lib/comparison/sheet.test.ts

- **Line 572**, duplicate, 1 run: selecting the winning Quote > refuses an Assignee, because choosing is the Owner's
  - Why: An exact duplicate of a permission check: the same Assignee, Quote, call and `not_owner`. The other test also checks that nothing was written.
  - Covered by: src/lib/comparison/sheet.test.ts:609 "neither pre-fills nor undoes for a member who is not the Owner"

### src/lib/price-sheet/download.test.ts

- **Line 670**, duplicate, 1 run: who gets it > is not an Assignee, who sees no money (ADR-0020)
  - Why: The refusal test makes the same download as the same Assignee and expects the same 404 and the same sentence, and more. This is a permission guard, so it may only go while the other stays.
  - Covered by: src/lib/price-sheet/download.test.ts:651 "is one sentence in the reader's language (%s)", the "en" row

### src/lib/quotes/quotes.test.ts

- **Line 1419**, duplicate, 1 run: who may correct a Quote > lets the Assignee who sourced it
  - Why: The row corrects a price as a sourcer who is not the Owner through the same `updateQuote`, requires ok, and also checks what it did.
  - Covered by: src/lib/comparison/sheet.test.ts:1171 "follows when it %s", row "is corrected by its sourcer"

- **Line 1651**, duplicate, 1 run: taking a Quote back > is done by the Assignee who sourced it
  - Why: The same person makes the same unconfirmed delete in the first other test, and the second checks that the Quote is gone. That person also owns the Tender, so this does not prove the sourcer's right its name claims; the sheet row does.
  - Covered by: src/lib/quotes/quotes.test.ts:1751 "asks for no confirmation when the Quote is not the Selected one"; src/lib/quotes/quotes.test.ts:1728 "goes ahead once the Selected Quote's deletion is confirmed, clearing the selection"; src/lib/comparison/sheet.test.ts:1171 row "is deleted"

### src/lib/supabase/rls.test.ts

- **Line 251**, duplicate, 1 run: row-level security > hides another org's row even when asked for it by id
  - Why: Security test, exact duplicate: the test before it, as the same person, requires the whole list of visible Tenders to be exactly their own one, so any policy that leaks the other row turns it red too.
  - Covered by: src/lib/supabase/rls.test.ts:242 "row-level security > shows a member only their own org's rows"

- **Line 924**, duplicate, 1 run: the Group Robot's webhook > cannot be read across the org boundary either
  - Why: Security test. The only row belongs to org A, and org A's own member must already see nothing; any realistic rule that showed it to org B would show it to org A's member as well.
  - Covered by: src/lib/supabase/rls.test.ts:912 "the Group Robot's webhook > cannot be read by a member of the org that owns it"

### src/lib/supabase/schema.test.ts

- **Line 1487**, duplicate, 1 run: the Tender's Reporting Currency > stamps the organisation's currency onto a Tender that asked for nothing
  - Why: One trigger overwrites the currency on every insert, whatever was sent. With the trigger broken or gone, the test that sends USD and expects SGD goes red too.
  - Covered by: src/lib/supabase/rls.test.ts:307 "row-level security > stamps a member's new Tender with their own org's currency"

- **Line 1493**, duplicate, 1 run: the Tender's Reporting Currency > overwrites a currency the caller supplied rather than honouring it
  - Why: Same insert (USD sent, SGD expected) as the member's version. Only the role differs, and the trigger does not look at the role.
  - Covered by: src/lib/supabase/rls.test.ts:307 "row-level security > stamps a member's new Tender with their own org's currency"

- **Line 1503**, duplicate, 1 run: the Tender's Reporting Currency > keeps the currency through an update that tries to change it
  - Why: Same update and same expected row as the member's version. Only the role differs, and the trigger does not look at the role.
  - Covered by: src/lib/supabase/rls.test.ts:335 "row-level security > keeps a Tender in the currency it opened in, whatever an update sends"

### src/lib/supabase/viewer.test.ts

- **Line 1297**, duplicate, 44 runs: the functions themselves > %s refuses somebody signed out
  - Why: Security test. The next test reads the permissions of the same 44 functions and requires `authenticated` to be the only caller, so a grant to `anon` or to everybody, or a missing function, turns it red. These rows ask the same thing through the API.
  - Covered by: src/lib/supabase/viewer.test.ts:1301 "the functions themselves > run with a fixed search_path, for `authenticated` alone"

### src/lib/tenders/my-work.test.ts

- **Line 300**, duplicate, 1 run: listMyWork > shows nobody the Items of a Tender they are not an Assignee on
  - Why: The next test checks the same rule more strictly: two people on one Tender each see only their own Item. A list that ignored who holds an Item would fail there too.
  - Covered by: src/lib/tenders/my-work.test.ts:308 "lists only the Items the reader holds, when an Owner divides"

### src/lib/tenders/tenders.test.ts

- **Line 437**, duplicate, 1 run: updateTender > says whose a Tender is to hand over, and saves nothing else either
  - Why: The hand-over file makes the same call as the same kind of colleague, expects the same refusal, and checks that the title and the Owner did not change. It does so for four kinds of people.
  - Covered by: src/lib/tenders/hand-over.test.ts:174 "is its Owner's, and nobody else's while they are there"

### src/proxy.test.ts

- **Line 76**, duplicate, 1 run: the cron endpoint in particular > is not defended by the session gate, and must not be
  - Why: Same request and same two assertions as the `/api/cron/daily` row of the table above it. Its own comment says it is stated twice on purpose; the explanation is worth keeping as a comment beside the row.
  - Covered by: src/proxy.test.ts:67 "what the session gate lets through > lets /api/cron/daily through — Vercel Cron, which carries a bearer token and no cookie"
