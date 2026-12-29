-- The Owner records the Outcome: that the Bid went out, and how each Item ended.
--
-- ADR-0044 holds the decision. The app asks first and says why in words; this holds a
-- member's own session to the same rule, whichever door it came through. Everything else
-- about a Tender and its Items stays anybody's to correct.
--
-- **Only a real change is asked about.** A write that names one of the three columns and
-- leaves it as it was goes through. Everybody may read them, so its silence tells nobody
-- anything, which is not so of a price (20261228020000).
--
-- As in that file, `current_user` is in each WHEN: the service role, the reminder run and what
-- the database does on its own account are not held to it. No row is written, and an app from
-- before this file works as it did for an Owner.
--
-- To take it off again: `drop function public.guard_outcome(), public.keep_item_id() cascade;`,
-- which drops the six triggers with them.

-- Gives up on a lock rather than queue for it, as 20261229000000 does.
select set_config('before_outcome.lock_timeout', current_setting('lock_timeout'), false);
set lock_timeout = '3s';

-- Asks about the row's own Tender and organisation, never the Active Org, and about the
-- Tender as it was before this write. So an Org Admin taking over from a Disabled Owner does
-- that first, and records afterwards.
--
-- The Owner is whoever it is when the write is made, as `guard_item_decision` has it. The
-- Tender is read and not locked: an Item's write has its Item already, and deleting a Tender
-- takes the two the other way round. An Owner's write beside a hand-over that has not
-- committed yet therefore counts as made before it.
create function public.guard_outcome()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
declare
  owner_id uuid;
begin
  if tg_table_name = 'tenders' then
    owner_id := case when tg_op = 'INSERT' then new.owner_user_id else old.owner_user_id end;
  else
    select t.owner_user_id into owner_id
    from tenders t
    where t.id = case when tg_op = 'INSERT' then new.tender_id else old.tender_id end
      and t.org_id = case when tg_op = 'INSERT' then new.org_id else old.org_id end;
  end if;

  if (owner_id = auth.uid()) is not true then
    raise exception using errcode = '42501', message = 'this is the Tender''s Owner''s to record';
  end if;

  return new;
end
$$;

-- An Outcome belongs to one Item, so the database chooses an Item's id and it never changes, as
-- `keep_quote_id` does for a Quote and as silently. A member's insert that names an id, an
-- upsert among them, is therefore always a new Item. The app names none, and changes an Item
-- with an update.
create function public.keep_item_id()
returns trigger language plpgsql set search_path = public, pg_temp
as $$
begin
  new.id := case when tg_op = 'INSERT' then gen_random_uuid() else old.id end;

  return new;
end
$$;

-- A trigger fires without its caller holding EXECUTE.
revoke all on function public.guard_outcome(), public.keep_item_id()
from public, anon, authenticated;

create trigger tenders_guard_outcome
  before update of submitted_at on public.tenders
  for each row when (
    current_user in ('authenticated', 'anon')
    and new.submitted_at is distinct from old.submitted_at
  )
  execute function public.guard_outcome();

create trigger tender_items_guard_outcome
  before update of outcome, outcome_at on public.tender_items
  for each row when (
    current_user in ('authenticated', 'anon')
    and (new.outcome, new.outcome_at) is distinct from (old.outcome, old.outcome_at)
  )
  execute function public.guard_outcome();

-- After the insert, not before it. An upsert that finds its Tender there is an update and is
-- asked as one, and another organisation's row has been refused by its policy already.
create trigger tenders_guard_new_outcome
  after insert on public.tenders
  for each row when (
    current_user in ('authenticated', 'anon') and new.submitted_at is not null
  )
  execute function public.guard_outcome();

create trigger tender_items_guard_new_outcome
  after insert on public.tender_items
  for each row when (
    current_user in ('authenticated', 'anon') and new.outcome is not null
  )
  execute function public.guard_outcome();

create trigger tender_items_keep_id
  before update of id on public.tender_items
  for each row when (
    current_user in ('authenticated', 'anon') and new.id is distinct from old.id
  )
  execute function public.keep_item_id();

create trigger tender_items_keep_new_id
  before insert on public.tender_items
  for each row when (current_user in ('authenticated', 'anon'))
  execute function public.keep_item_id();

select set_config('lock_timeout', current_setting('before_outcome.lock_timeout'), false);
-- The saved value is emptied, so nothing of it stays on a connection that is used again.
select set_config('before_outcome.lock_timeout', '', false);
