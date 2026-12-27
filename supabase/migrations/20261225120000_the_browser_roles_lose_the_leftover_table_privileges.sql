-- The browser's roles give up the table privileges nobody chose to give them.
--
-- 20260825010000 wrote down the DML each role needs and described what the platform's
-- default privileges still hand out underneath it: `truncate, references, trigger`, to
-- `anon` and `authenticated`, on nearly every table here. Nothing in the app uses them,
-- and neither the REST nor the GraphQL API can reach them today, so this is tidying rather
-- than a hole being closed. It is still worth doing: **`truncate` is not subject to RLS**,
-- so it is the one privilege here that no policy beside it would narrow.
--
-- Select, insert, update and delete grants, every policy, and the service role are all
-- untouched.
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;

-- And the same for tables that do not exist yet, or the next migration to add one would
-- bring all three back. Migrations create tables as `postgres`, so its defaults are the
-- ones that apply. `supabase_admin` has a matching set, left alone on purpose: `postgres`
-- is not a member of that role and may not alter its defaults, and they never apply to a
-- table created by a migration.
alter default privileges for role postgres in schema public
  revoke truncate, references, trigger on tables from anon, authenticated;
