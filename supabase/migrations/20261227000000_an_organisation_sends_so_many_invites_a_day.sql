-- An organisation sends at most twenty Invites in any 24 hours (#227).
--
-- The plan caps live Memberships, and on a trial that cap is open, so nothing of the
-- app's own stood between one Org Admin and any number of emails to strangers. This is
-- the log `invite()` counts. The twenty lives there and not here: it guards the mailer,
-- and is not a commercial term of any plan (ADR-0040).
--
-- It names no address, because the count is the only question asked of it.
--
-- The key to `orgs` locks that table against writes until the file commits, so this gives
-- up rather than queue behind a long transaction with every request queued behind it. For
-- this file only, as in 20261226120000. A failure rolls the whole file back.
select set_config('before_invite_sends.lock_timeout', current_setting('lock_timeout'), false);
set lock_timeout = '3s';

create table invite_sends (
  id      uuid        primary key default gen_random_uuid(),
  org_id  uuid        not null references orgs(id) on delete cascade,
  -- No default: the run instant is the caller's to choose (ADR-0010).
  sent_at timestamptz not null
);

create index invite_sends_org_sent_idx on invite_sends (org_id, sent_at);

comment on table invite_sends is
  'One row per Invite email an organisation sent, counted to refuse the twenty-first in 24 hours. Reached by the service role only.';

-- Two locks, as `group_robots` has: RLS with no policy, and the revoke that turns a
-- silent empty read into a permission error.
alter table invite_sends enable row level security;
revoke all on table public.invite_sends from anon, authenticated;
grant select, insert, delete on table public.invite_sends to service_role;

select set_config('lock_timeout', current_setting('before_invite_sends.lock_timeout'), false);
