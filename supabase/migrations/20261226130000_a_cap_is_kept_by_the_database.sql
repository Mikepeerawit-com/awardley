-- A plan's caps are kept by the database as well as the app.
--
-- These triggers ask ADR-0040's question as the rows are written, so two people acting at
-- once cannot both take the last place.
--
-- **This goes past two sentences of ADR-0040**, which is not edited here: the caps are now
-- triggers beside the policies, and recording an upload is checked as well as signing it.
--
-- **A cap still refuses the next act and never destroys data.** Rows already over one stay,
-- readable and editable, and this file writes to no row.
--
-- **Which organisation is asked about is read off the rows, never off the Active Org.** The
-- Active Org can change while a long write runs. So inserts are asked *after* the policy has accepted the row. Another
-- organisation's row never gets that far, and nothing about that one is locked or learned.

-- Each `create trigger` locks its table against writes until the file commits, so it gives up
-- rather than queue behind a long transaction with every write behind it. For this file only,
-- as in 20261228000000. A failure rolls the whole file back.
select set_config('before_225.lock_timeout', current_setting('lock_timeout'), false),
  set_config('before_225.statement_timeout', current_setting('statement_timeout'), false);
set lock_timeout = '3s';
set statement_timeout = '15s';

-- Whether this write is held to a cap at all. The service role and direct superuser work are
-- exempt, as they are from RLS, and it is the database role that says so: the one RLS itself
-- goes by, fixed for the request, and nothing the Active Org can change. A signed-in person
-- is capped whatever the role says, so a mismatch refuses rather than exempts.
create function public.write_is_capped()
returns boolean language sql stable set search_path = public, pg_temp
as $$
  select coalesce(current_setting('role', true), '') in ('authenticated', 'anon')
    or auth.uid() is not null
$$;

-- "Open" as `tenderOutcome()` means it (ADR-0001): any Item undecided, or no Items at all,
-- which the outer join turns into one row with no Outcome.
create function public.open_tender_ids(org uuid)
returns setof uuid language sql
security definer set search_path = public, pg_temp
as $$
  select t.id
  from tenders t
  left join tender_items i on i.tender_id = t.id and i.org_id = org
  where t.org_id = org
  group by t.id
  having bool_or(i.outcome is null)
$$;

-- Volatile, which is the default and is load-bearing: each statement below sees what was
-- committed before it began and the earlier rows of the insert it is part of, so a batch
-- that crosses a cap is refused whole.
create function public.keep_plan_cap()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
declare
  on_tenders constant boolean := tg_table_name in ('tenders', 'tender_items');
  org     uuid := new.org_id;
  allowed bigint;
  held    bigint;
begin
  if not public.write_is_capped() then return new; end if;

  -- An update is asked before the policy has seen the new row, so it goes by the old one,
  -- which the policy let this member reach.
  if tg_op = 'UPDATE' then org := old.org_id; end if;

  select case when on_tenders then p.open_tender_cap else p.photos_per_item_cap end
  into allowed
  from orgs o join plans p on p.id = o.plan_id
  where o.id = org;

  -- No plan at all allows nothing, like every other plan read (ADR-0040). A null cap on a
  -- plan that was found is no cap.
  if not found then
    allowed := 0;
  elsif allowed is null then
    return new;
  end if;

  -- Held until the transaction ends, so a second add waits here and then counts the first.
  -- NO KEY UPDATE, so the foreign key checks other inserts make on this row do not wait.
  perform 1 from orgs where id = org for no key update;

  if on_tenders then
    -- An inserted Tender has no Items yet and is always an addition. Clearing an Outcome is
    -- one only when the Tender was decided: an organisation on its cap must stay able
    -- to correct a mistake on a Tender that is already open. `old`, because the pin below
    -- fires after this and keeps the Item there whatever Tender the update names.
    if tg_op = 'UPDATE' then
      if old.tender_id in (select public.open_tender_ids(org)) then return new; end if;
    end if;

    -- An insert is asked after its row is in, so the count has it. An update is asked before.
    select count(*) + case when tg_op = 'UPDATE' then 1 else 0 end into held
    from public.open_tender_ids(org);
  elsif tg_table_name = 'quote_photos' then
    -- Per Tender Item across every Quote on it, as `countQuotePhotosOnItem` counts. A Quote
    -- that does not exist matches nothing and is left to its foreign key.
    select count(*) into held
    from quote_photos p join quotes q on q.id = p.quote_id
    where p.org_id = org
      and q.tender_item_id = (select tender_item_id from quotes where id = new.quote_id);
  else
    -- Per Tender, placed and Unassigned alike, against the cap times its Items, as
    -- `referenceImageCap` has it. A Tender that does not exist is left to its foreign key.
    if not exists (select 1 from tenders where id = new.tender_id) then return new; end if;

    select allowed * count(*) into allowed
    from tender_items where tender_id = new.tender_id and org_id = org;

    select count(*) into held
    from reference_images where tender_id = new.tender_id and org_id = org;
  end if;

  -- One SQLSTATE for every cap; `plan-cap-refusal.ts` turns it into `plan_limit`.
  if held > allowed then
    raise exception using errcode = 'PLCAP', message = 'plan limit reached';
  end if;

  return new;
end
$$;

create trigger tenders_keep_plan_cap after insert on tenders
  for each row execute function public.keep_plan_cap();

-- Only clearing an Outcome. Recording one is never asked.
create trigger tender_items_keep_plan_cap
  before update of outcome on tender_items
  for each row when (old.outcome is not null and new.outcome is null)
  execute function public.keep_plan_cap();
create trigger quote_photos_keep_plan_cap after insert on quote_photos
  for each row execute function public.keep_plan_cap();
create trigger reference_images_keep_plan_cap after insert on reference_images
  for each row execute function public.keep_plan_cap();

-- Two acts on Items reopen a decided Tender as surely as clearing an Outcome does, and one
-- reopened counts as open again: an undecided Item added to it, and its last Item deleted.
-- Asked once per statement, after it, because one insert may carry hundreds of Items.
create function public.keep_open_tender_cap()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
declare
  org      uuid;
  allowed  integer;
  reopened boolean;
begin
  if not public.write_is_capped() then return null; end if;

  -- In one order, so that two writes across the same organisations cannot deadlock.
  for org in select distinct n.org_id from touched n order by n.org_id loop
    select p.open_tender_cap into allowed
    from orgs o join plans p on p.id = o.plan_id
    where o.id = org;

    if not found then
      allowed := 0;
    elsif allowed is null then
      continue;
    end if;

    -- Before anything is read, for the reason `keep_plan_cap` gives.
    perform 1 from orgs where id = org for no key update;

    if tg_op = 'INSERT' then
      -- Decided until now: it had Items, and every one of them was decided. A Tender that had
      -- none was open, which is how a new one takes its first Items. An Item this same
      -- request has written is no evidence that the Tender was open: an upsert can add one
      -- and clear another's Outcome together, each pointing at the other.
      select exists (
        select 1
        from tender_items i join tenders t on t.id = i.tender_id and t.org_id = org
        where i.org_id = org
          and i.tender_id in (select n.tender_id from touched n where n.outcome is null)
          and not exists (select 1 from touched n where n.id = i.id)
        group by i.tender_id
        having bool_and(i.outcome is not null or i.xmin = pg_current_xact_id()::xid)
      ) into reopened;
    else
      -- Emptied by this statement, and decided until it. A Tender that is itself being
      -- deleted is already gone when its Items follow it, so it matches nothing here.
      select exists (
        select 1
        from touched d join tenders t on t.id = d.tender_id and t.org_id = org
        where not exists (
          select 1 from tender_items i where i.tender_id = t.id and i.org_id = org
        )
        group by t.id
        having bool_and(d.outcome is not null)
      ) into reopened;
    end if;

    -- The reopened Tender is already in this count, so there is no one to add.
    if reopened and (select count(*) from public.open_tender_ids(org)) > allowed then
      raise exception using errcode = 'PLCAP', message = 'plan limit reached';
    end if;
  end loop;

  return null;
end
$$;

create trigger tender_items_added_keep_plan_cap after insert on tender_items
  referencing new table as touched
  for each statement execute function public.keep_open_tender_cap();
create trigger tender_items_deleted_keep_plan_cap after delete on tender_items
  referencing old table as touched
  for each statement execute function public.keep_open_tender_cap();

-- What a cap counts stays where it was counted. The app moves none of these: placing a Reference Image sets
-- `tender_item_id`, which is not pinned. Silent, as `pin_tender_immutables` is.
create function public.pin_cap_parents()
returns trigger language plpgsql set search_path = public, pg_temp
as $$
begin
  case tg_table_name
    when 'tender_items' then new.tender_id := old.tender_id;
    when 'quote_photos' then new.quote_id := old.quote_id;
    when 'quotes' then new.tender_item_id := old.tender_item_id;
    when 'reference_images' then new.tender_id := old.tender_id;
  end case;

  return new;
end
$$;

create trigger tender_items_pin_parent before update on tender_items
  for each row execute function public.pin_cap_parents();
create trigger quote_photos_pin_parent before update on quote_photos
  for each row execute function public.pin_cap_parents();
create trigger quotes_pin_parent before update on quotes
  for each row execute function public.pin_cap_parents();
create trigger reference_images_pin_parent before update on reference_images
  for each row execute function public.pin_cap_parents();

-- A trigger fires without its caller holding EXECUTE, so nobody needs it.
revoke all on function public.write_is_capped(), public.open_tender_ids(uuid), public.keep_plan_cap(),
  public.keep_open_tender_cap(), public.pin_cap_parents()
from public, anon, authenticated;

select set_config('lock_timeout', current_setting('before_225.lock_timeout'), false),
  set_config('statement_timeout', current_setting('before_225.statement_timeout'), false);
