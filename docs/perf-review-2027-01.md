# What costs money and what makes people wait, January 2027

Measured on 3 January 2027 at `dev` `7481cd8`. Worst first, by what it costs a person today or as
the company's list grows. Nothing here changes sign-in, prices, the database schema or billing;
where a fix needs one of those, it is marked **Needs Mike**.

## How it was measured

- A production build on one computer, against a local database with made-up data: 300 Tenders, 50
  of them open, 8 Items each, 3 Quotes an Item. 5 ms was added to every database call to stand in
  for the network. Times are the server's answer for a whole page, so real ones differ; the
  before and after were measured the same way. My work was measured again in its final version, on a
  busier computer: 172–175 ms before and 121–129 ms after, with the same number of calls.
- "Calls" are requests from the app to the database for one page.
- Code size is JavaScript sent on a first visit, gzipped.
- The live project was read and not changed: its slowest queries and Supabase's own advice.
- The live database is still small. Today people wait for round trips and for code to download.
  The findings about growth show what 300 Tenders do, not what anybody feels now.

## The list

| # | What | Evidence | State |
| --- | --- | --- | --- |
| 1 | Every screen that can take a file downloads sign-in, live updates and table reads it never uses | 15 routes; the Tender page is 307 kB, the price form 343 kB | Fix open in #289: about 47 kB less on each |
| 2 | My work asks about every Item a person was ever assigned | 57 calls, 130–133 ms, 310 kB from the database | Fix open in #293: 13 calls, 76–77 ms, 54 kB |
| 3 | The home list asks about the prices of finished Tenders it does not show | Assignee 58 calls, 141–143 ms; Owner 87 calls, 188–209 ms | Fix open in #290: Assignee 18 calls, 93–96 ms; Owner 65 calls, 149–158 ms |
| 4 | The database works out "which organisation am I in" again for every row | The home list's Item query: 21.6 ms, and 2.2 ms with the rule written the other way | **Needs Mike**: database schema |
| 5 | Every page waits for sign-in to be checked, and then for the profile, before anything else | 2 round trips one after the other on every page | **Needs Mike**: sign-in |
| 6 | The home list asks 2 to 3 questions for each Tender that waits for a choice | 25 such Tenders make about 50 of the Owner's remaining calls | **Needs Mike**: database schema and prices |
| 7 | The Tender page waits for three reads in a row where one wait is enough | 26 calls, 72–74 ms | Fix open in #292: 25 calls, 65–71 ms. A small gain |
| 8 | Every first visit downloads all the words of the app | 17–18 kB; the sign-in screen needs about 0.4 kB | Left: needs a split by page, which is not a small change |
| 9 | The home list reads every Tender there ever was | About 700 kB of Item rows at 300 Tenders; the page is 453 kB, 38 kB gzipped | Left: ADR-0025 chose this, and says to think again near a thousand live Tenders |
| 10 | Small pictures are the full picture, downloaded again on every visit | Up to 1600 px for a 40×30 box, with a new signed link each time. Read from the code, not measured in a browser | Left: almost no pictures yet, and it touches who may open one |
| 11 | Every pull request is built by Vercel on its branch and again on `dev` | 30 deployments in about 30 hours | Left: no charge for it today |
| 12 | Supabase's own advice | 41 links between tables without an index, 3 file rules that check the reader for every row | **Needs Mike**: database schema. No effect at today's size |

## What needs a yes

**4. The organisation rule.** The access rules say `org_id = current_org_id()`. Written as
`org_id = (select public.current_org_id())`, Postgres asks once for a query and not once for a row.
Tried in a transaction that was rolled back: the home list's Item query went from 21.6 to 2.2 ms, and
a count of Quotes from 1.1 to 0.5 ms. A count of Tenders did not gain (0.11 to 0.18 ms). The meaning is
the same, but it touches the rules that keep companies apart, so it wants its own pull request with
the database tests and both reviews. **This is the one to do first.** The 3 file rules in 12 are the same
mistake and can go with it.

**5. Sign-in.** `auth.getUser()` asks Supabase on every page, and the profile is read after it. Checking
the signed token locally would save one round trip on each page, and would notice an account that was
closed a little later. That is a question of safety before it is one of speed.

**6. The choosing step.** One database function could answer for all waiting Tenders at once. It has to
keep what ADR-0044 says about who may see a price.

## Looked at and fine

- The other pages answer in about 33 to 76 ms with 4 to 26 calls.
- The Excel reader (355 kB before gzip) is downloaded only when somebody opens a file with it.
- Opening the home list did not load other pages ahead of time.
- On the live project the app's own most expensive query in total is the health check: 2,368 calls of
  14.6 ms. Nobody waits for it.
- Supabase lists 6 indexes as unused. With this little data that says nothing, so they stay.

## Not measured

- How fast the PDFs are made. The Chinese font they read is 8.3 MB.
- Real phones on a real network, and the time a page takes to draw after it arrives.
- The preview project, which this account cannot see.
