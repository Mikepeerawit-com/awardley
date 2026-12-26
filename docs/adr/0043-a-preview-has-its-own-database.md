# A preview has its own database, and says so

Decided 26 December 2026. **Replaces the shared-database part of
[ADR-0016](0016-a-check-must-be-able-to-fail.md)** — the bullet that begins "Previews are
checkable at all only because preview and production share one Supabase project", and the
consequence drawn from it. The rest of 0016 stands, and is what this is held to.

Every preview used the live Supabase project. A branch nobody had reviewed could read and
write customers' Tenders, holding the live service role key while it did.

## Decision

**Previews get a free Supabase project of their own, with made-up data, and hold no live
keys.** The separation is a set of environment variables in a dashboard, which nothing in a
repository can see drift, so it is proved three times:

- **At build time.** `next.config.ts` refuses a preview that points at the live project,
  has no Supabase variables, or holds a credential that is another project's, live, or
  able to send or trigger anything. It refuses a production build that points anywhere but the live project.
- **At run time.** `/api/health` says `databaseKind`: `live`, `preview`, or `null` when it
  cannot tell. Never the address.
- **On the pull request.** "Preview schema" requires `preview`, by name.

All three compare against one constant, `LIVE_SUPABASE_PROJECT_REF`. It is a project's
public ref and not a secret. Empty, it fails every Vercel build: a guard that does not know
what it is guarding must not pass.

## "Preview schema" keeps its name and changes its meaning

0016 said the check must be removed once previews had their own database, because it would
go on passing about the wrong one. That was right about the check as it stood. It now fails
unless the preview says it is on the preview database **and** that database holds every
migration of the branch. It goes red on a real fault again: a preview wired to the live
database, or a branch whose migrations were never applied where it is being tried. The name
stays because the ruleset on `main` requires that exact string.

**A green preview now says nothing about the live database.** So a second check, "Live
migrations", fails a pull request into `main` that adds a migration production does not
list as applied. Like 0016's, it needs no credential: `/api/health` is public and already
knew the answer.

## What must not be quietly undone

- **`null` is never read as `preview`.** "Cannot tell" and "not the live one" are different
  answers, and treating the first as the second is how the live database gets a green tick.
- **The live check reads the whole list, never `schema.applied`.** That is only the newest
  version. With two pull requests open, the later migration landing would pass the earlier.
- **The live database is named before any schema fault on a preview.** Those faults end in
  "run `supabase db push`", which is the wrong advice to somebody standing on it.
- **On a preview, `no-email-config` is not a fault.** The guard forbids the key, so calling
  its absence unhealthy would leave every correct preview red.

- **A credential that does not say whose it is, is not let through.** Supabase's newer keys
  are opaque, so the build asks the preview project whether they are its own, and first
  shows it a made-up key, because a yes from something that says yes to everything proves
  nothing. A setting that cannot be asked about, such as a bare Postgres password, is
  refused.
- **"Live migrations" runs `main`'s script, on `deployment_status`.** The pull request's
  commit is only ever listed, never checked out or run. Its answer is posted as a status on
  that commit, and the job has another name so that only one thing matches.

  **Amended 27 December 2026.** This was `pull_request_target`, which also took the workflow
  file from `main`. GitHub does not start that event on a public repository by default, so the
  check never ran. `deployment_status` takes the workflow file from the deployed commit and
  the script still comes from `main`. The owner reads changes under `.github/workflows/`, and
  fork deployments, before approving them, and no secret belongs in this check. The status is
  posted once the app's preview succeeds, and the ruleset on `main` is what requires it.
- **A migration version is used once.** The database records versions, not files: a second
  file under an applied version never runs and reads as applied. For the same reason an
  existing migration is never changed, renamed or deleted.
- **A Vercel build is known by its folder as well as its variables.** With Vercel's system
  variables switched off nothing in the environment says Vercel, and a guard that only read
  the environment would go quiet exactly there.
- **`ok` is not taken as evidence.** Both probes ask for the database's kind, reachability,
  versions and table read by name, on production as on a preview.

## Consequences

- **A migration is pushed twice**, to the preview project and then to the live one, before
  the merge. That is the cost, and it buys a place to try a migration first.
- **All branches share one preview database.** An abandoned branch can leave a migration
  behind; the data is made up, so the answer is to reset and seed it again.
- **A preview build depends on the preview project answering.** A Free project pauses itself
  when unused, and until it is resumed no preview builds.
- **A branch can fake its own health answer.** A preview runs the branch's code, and
  `/api/health` is part of it: a branch that hard-codes `preview` and an empty `behind`
  passes "Preview schema", and one that removes the guard builds. No check here catches
  that. Reading the change to `src/app/api/health/`, `src/lib/deploy/` and `next.config.ts`
  before merging does.
- **What a branch's author can already do is out of reach.** Somebody with write access can
  add a workflow that posts a status or reads a secret. These checks are against mistakes,
  and against pull requests from people without it.

Two more limits, known and accepted:

- **"Live migrations" compares versions, not SQL.** Supabase records which versions ran, not what was in them. A migration that has been pushed to the live database is never edited, not even in the pull request that adds it; a correction is a new migration.
- **`SIGNUP_CODE` is not compared with production's**, because a build cannot see production's. The owner gives previews a different one.
