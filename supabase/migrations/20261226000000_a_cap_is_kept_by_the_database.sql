-- A cap is kept by the database, because the server action is not the only door.
--
-- A signed-in member's session is accepted by the database API directly, so inside their own
-- organisation they could pass every cap by not going through the app (#225). These
-- triggers ask ADR-0040's question of every member's write, whichever door it used.
--
-- **This knowingly goes past two sentences of ADR-0040**, which is not edited here:
--
--   * "Not enforced in RLS" is still true to the letter. No policy changes and none
--     counts a sibling row; org isolation stays one policy per table. The caps are
--     triggers beside the policies.
--   * "Recording an upload is not re-checked" is no longer true. Recording *is* the
--     insert, and a direct insert is the open door, so the insert has to be checked. The
--     app still refuses at signing, and meets this one only when two people act at once.
--
-- **A cap still refuses the next act and never destroys data.** Only inserts and the
-- clearing of an Outcome are asked. Rows already over a cap stay, readable and editable,
-- and this file writes to no row.
--
-- **Who is asked.** A member, writing to their own organisation. Another organisation's
-- row is waved through to the policy that refuses it, before any lock is taken or
-- anything about that organisation can be learned. The service role has no current
-- organisation and stays exempt, as it is from RLS.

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
  allowed bigint;
  held    bigint;
begin
  if new.org_id is distinct from public.current_org_id() then return new; end if;

  select case when on_tenders then p.open_tender_cap else p.photos_per_item_cap end
  into allowed
  from orgs o join plans p on p.id = o.plan_id
  where o.id = new.org_id;

  -- No plan at all allows nothing, like every other plan read (ADR-0040). A null cap on a
  -- plan that was found is no cap.
  if not found then
    allowed := 0;
  elsif allowed is null then
    return new;
  end if;

  -- Held until the transaction ends, so a second add waits here and then counts the first.
  -- NO KEY UPDATE, so the foreign key checks other inserts make on this row do not wait.
  perform 1 from orgs where id = new.org_id for no key update;

  if on_tenders then
    -- An inserted Tender has no Items yet and is always an addition. Clearing an Outcome
    -- is one only when the Tender was decided: an organisation on its cap must stay able
    -- to correct a mistake on a Tender that is already open.
    if tg_op = 'UPDATE' then
      if new.tender_id in (select public.open_tender_ids(new.org_id)) then return new; end if;
    end if;

    select count(*) into held from public.open_tender_ids(new.org_id);
  elsif tg_table_name = 'quote_photos' then
    -- Per Tender Item across every Quote on it, as `countQuotePhotosOnItem` counts. A Quote
    -- that does not exist matches nothing and is left to its foreign key.
    select count(*) into held
    from quote_photos p join quotes q on q.id = p.quote_id
    where p.org_id = new.org_id
      and q.tender_item_id = (select tender_item_id from quotes where id = new.quote_id);
  else
    -- Per Tender, placed and Unassigned alike, against the cap times its Items, as
    -- `referenceImageCap` has it. A Tender that does not exist is left to its foreign key.
    if not exists (select 1 from tenders where id = new.tender_id) then return new; end if;

    select allowed * count(*) into allowed
    from tender_items where tender_id = new.tender_id and org_id = new.org_id;

    select count(*) into held
    from reference_images where tender_id = new.tender_id and org_id = new.org_id;
  end if;

  -- One SQLSTATE for every cap; `plan-cap-refusal.ts` turns it into `plan_limit`.
  if held + 1 > allowed then
    raise exception using errcode = 'PLCAP', message = 'plan limit reached';
  end if;

  return new;
end
$$;

create trigger tenders_keep_plan_cap
  before insert on tenders
  for each row execute function public.keep_plan_cap();

-- Only clearing an Outcome. Recording one is never asked.
create trigger tender_items_keep_plan_cap
  before update of outcome on tender_items
  for each row when (old.outcome is not null and new.outcome is null)
  execute function public.keep_plan_cap();

create trigger quote_photos_keep_plan_cap
  before insert on quote_photos
  for each row execute function public.keep_plan_cap();

create trigger reference_images_keep_plan_cap
  before insert on reference_images
  for each row execute function public.keep_plan_cap();

-- A trigger fires without its caller holding EXECUTE, so nobody needs it — and
-- `open_tender_ids` would answer about any organisation if a member could call it.
revoke all on function public.open_tender_ids(uuid), public.keep_plan_cap()
from public, anon, authenticated;
