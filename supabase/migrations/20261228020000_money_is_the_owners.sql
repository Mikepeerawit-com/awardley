-- Selecting, the money, ruling out and handing a Tender over are the Owner's. ADR-0044
-- records the decision, and which sentences of ADR-0020 and ADR-0040 it replaces.
--
-- **Nothing in the app may still read a hidden column through a session**: it has asked the
-- functions of 20261228000000 since the app's own change, and `hidden-columns.test.ts` holds
-- it to that. Code older than that change fails on this database. No row is written.

-- For this file only, as in 20261228000000: give up rather than queue with every read
-- behind. A failure rolls the whole file back.
select set_config('before_225.lock_timeout', current_setting('lock_timeout'), false),
  set_config('before_225.statement_timeout', current_setting('statement_timeout'), false);
set lock_timeout = '3s';
set statement_timeout = '15s';

-- ---------------------------------------------------------------------------------
-- What a member's session may read
-- ---------------------------------------------------------------------------------

-- Column by column, because a grant on the table covers every column whatever is revoked
-- after it. Reading, filtering by and sorting by a column left out are all refused, and so
-- is `select *`.
--
-- Left out: the four columns of a decision, the three of a ruling, and both `updated_at`s,
-- which nothing in the app reads.
--
-- **A column added to either table is unreadable until a migration grants it.**
-- `viewer.test.ts` fails until somebody has decided. `material_code` and
-- `client_request_number` are the client's own words about an Item and everybody's to read.
-- They come from 20261226000000, so on a database without that file this one fails whole.
revoke select on table public.tender_items, public.quotes from anon, authenticated;

grant select (
  id, org_id, tender_id, ordinal, product_name, description, quantity, unit,
  outcome, outcome_at, created_at, material_code, client_request_number
) on table public.tender_items to authenticated;

grant select (
  id, org_id, tender_item_id, supplier_id, created_by_user_id, unit_price, currency,
  quoted_unit, fx_rate_mid, fx_rate_applied, fx_rate_as_of, fx_rate_is_stale,
  unit_price_reporting, lead_time_days, match_type, alternative_product_name, detail_notes,
  quoted_at, created_at
) on table public.quotes to authenticated;

-- ---------------------------------------------------------------------------------
-- What a member's session may write
-- ---------------------------------------------------------------------------------

-- Every guard below has `current_user` in its WHEN, which is asked before the function
-- becomes its owner. So it holds a member's own statement and not what the database does
-- because of one: a foreign key's `on delete set null` runs as the table's owner, and an
-- Assignee can still delete their own Selected Quote. The service role is left alone too.
--
-- Each function is SECURITY DEFINER and asks about the row's own Tender and organisation,
-- never the Active Org, which somebody in two can switch while a write runs. Where a row is
-- updated it goes by the old one: these fire before the triggers that pin a row to its parent.

-- A decision on an Item. Three triggers, because a trigger is not told which columns a
-- statement named, only that one of its own was.
--
-- A write that names one and is not the caller's to make is refused, whether or not it
-- changes anything.
create function public.guard_item_decision()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
declare
  item  tender_items := case when tg_op = 'INSERT' then new else old end;
  owns  boolean;
  money boolean;
begin
  select t.owner_user_id = auth.uid(), p.money_layer into owns, money
  from tenders t
  join orgs o on o.id = t.org_id
  join plans p on p.id = o.plan_id
  where t.id = item.tender_id and t.org_id = item.org_id;

  if owns is not true then
    raise exception using errcode = '42501', message = 'this is the Tender''s Owner''s to decide';
  end if;

  if money or tg_argv[0] = 'selection' then return new; end if;

  -- Without the money layer one write is left: the cost that follows a change of selection,
  -- over one nobody confirmed. It is the Selected Quote's own price, as `prefillLandedCost`
  -- has it, or nothing.
  if tg_argv[0] = 'cost'
    and old.landed_cost_confirmed_at is null
    and new.selected_quote_id is distinct from old.selected_quote_id
    and (
      new.landed_cost_per_unit is null
      or new.landed_cost_per_unit = (
        select round(q.unit_price_reporting, 4) from quotes q
        where q.id = new.selected_quote_id and q.tender_item_id = old.id
      )
    )
  then
    return new;
  end if;

  raise exception using errcode = '42501', message = 'cost and price are not on this plan';
end
$$;

create trigger tender_items_guard_selection
  before update of selected_quote_id on public.tender_items
  for each row when (current_user in ('authenticated', 'anon'))
  execute function public.guard_item_decision('selection');

create trigger tender_items_guard_cost
  before update of landed_cost_per_unit on public.tender_items
  for each row when (current_user in ('authenticated', 'anon'))
  execute function public.guard_item_decision('cost');

create trigger tender_items_guard_money
  before update of landed_cost_confirmed_at, selling_price_per_unit on public.tender_items
  for each row when (current_user in ('authenticated', 'anon'))
  execute function public.guard_item_decision('money');

create trigger tender_items_guard_new
  before insert on public.tender_items
  for each row when (
    current_user in ('authenticated', 'anon')
    and num_nonnulls(
      new.selected_quote_id, new.landed_cost_per_unit,
      new.landed_cost_confirmed_at, new.selling_price_per_unit
    ) > 0
  )
  execute function public.guard_item_decision('money');

-- A ruling is the Owner's, and anybody else's write to one is dropped rather than refused.
-- `updateQuote` clears the ruling when a correction changes what is on offer, whoever is
-- correcting, and a correction reads the same whether or not there is a ruling (ADR-0032).
-- So the database does that clearing itself, by the rule the app has.
--
-- Whose Quote it is does not change, not even in the Owner's hands. That is refused aloud:
-- everybody who can reach the row can read whose it is.
--
-- By name it fires before `quotes_ruled_out_clears_selection`, which therefore sees only a
-- mark that is really going on.
create function public.guard_quote_ruling()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
begin
  -- A new Quote is under consideration.
  if tg_op = 'INSERT' then
    new.ruled_out_by_user_id := null;
    new.ruled_out_at := null;
    new.ruled_out_note := null;

    return new;
  end if;

  if new.created_by_user_id is distinct from old.created_by_user_id then
    raise exception using errcode = '42501', message = 'a Quote stays its sourcer''s';
  end if;

  if (new.supplier_id, new.quoted_unit, new.match_type, new.alternative_product_name)
    is distinct from
    (old.supplier_id, old.quoted_unit, old.match_type, old.alternative_product_name)
  then
    new.ruled_out_by_user_id := null;
    new.ruled_out_at := null;
    new.ruled_out_note := null;
  elsif not exists (
    select 1
    from tender_items i join tenders t on t.id = i.tender_id and t.org_id = i.org_id
    where i.id = old.tender_item_id and i.org_id = old.org_id and t.owner_user_id = auth.uid()
  ) then
    new.ruled_out_by_user_id := old.ruled_out_by_user_id;
    new.ruled_out_at := old.ruled_out_at;
    new.ruled_out_note := old.ruled_out_note;
  elsif new.ruled_out_at is not null and
    (new.ruled_out_by_user_id, new.ruled_out_at, new.ruled_out_note) is distinct from
    (old.ruled_out_by_user_id, old.ruled_out_at, old.ruled_out_note)
  then
    -- Nobody rules one out in a colleague's name.
    new.ruled_out_by_user_id := auth.uid();
  end if;

  return new;
end
$$;

create trigger quotes_guard_ruling
  before insert or update on public.quotes
  for each row when (current_user in ('authenticated', 'anon'))
  execute function public.guard_quote_ruling();

-- It runs as its owner, like the other functions here. What it does is unchanged.
alter function public.clear_selection_of_ruled_out_quote() security definer;

-- Who may hand a Tender over: its Owner, and an Org Admin of its organisation once the
-- Owner is Disabled there. Never to somebody who is Disabled or not in the organisation,
-- which is what the app says of the picker too, under another code because it is another
-- refusal: `tenders.ts` reads 42501 as "not yours to hand over".
create function public.guard_tender_owner()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
declare
  caller constant uuid := auth.uid();
  live   uuid[];
begin
  -- Live as `current_org_id()` has it: the Membership and the account, both.
  select array_agg(m.user_id) into live
  from memberships m join users u on u.id = m.user_id
  where m.org_id = old.org_id
    and m.user_id in (old.owner_user_id, new.owner_user_id, caller)
    and m.disabled_at is null and u.disabled_at is null;

  if old.owner_user_id is distinct from caller and (
    old.owner_user_id = any (live)
    or not exists (
      select 1 from memberships m
      where m.org_id = old.org_id and m.user_id = caller and m.is_org_admin
        and m.user_id = any (live)
    )
  ) then
    raise exception using errcode = '42501', message = 'a Tender is its Owner''s to hand over';
  end if;

  if new.owner_user_id = any (live) then return new; end if;

  raise exception using errcode = '23514', message = 'a Tender''s Owner is a live member';
end
$$;

create trigger tenders_guard_owner
  before update of owner_user_id on public.tenders
  for each row when (
    current_user in ('authenticated', 'anon')
    and new.owner_user_id is distinct from old.owner_user_id
  )
  execute function public.guard_tender_owner();

-- A trigger fires without its caller holding EXECUTE.
revoke all on function public.guard_item_decision(), public.guard_quote_ruling(),
  public.guard_tender_owner(), public.clear_selection_of_ruled_out_quote()
from public, anon, authenticated;

select set_config('lock_timeout', current_setting('before_225.lock_timeout'), false),
  set_config('statement_timeout', current_setting('before_225.statement_timeout'), false);

notify pgrst, 'reload schema';
