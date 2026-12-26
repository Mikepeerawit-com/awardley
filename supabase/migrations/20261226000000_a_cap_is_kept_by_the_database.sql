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
-- **A cap still refuses the next act and never destroys data.** We check additions and
-- changes that can reopen a Tender. Rows already over a cap stay, readable and editable,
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
  candidate record;
  allowed bigint;
  held    bigint;
begin
  if tg_op = 'DELETE' then
    candidate := old;
  else
    candidate := new;
  end if;

  if candidate.org_id is distinct from public.current_org_id() then return candidate; end if;

  select case when on_tenders then p.open_tender_cap else p.photos_per_item_cap end
  into allowed
  from orgs o join plans p on p.id = o.plan_id
  where o.id = candidate.org_id;

  -- No plan at all allows nothing, like every other plan read (ADR-0040). A null cap on a
  -- plan that was found is no cap.
  if not found then
    allowed := 0;
  elsif allowed is null then
    return candidate;
  end if;

  -- Held until the transaction ends, so a second add waits here and then counts the first.
  -- NO KEY UPDATE, so the foreign key checks other inserts make on this row do not wait.
  perform 1 from orgs where id = candidate.org_id for no key update;

  if on_tenders then
    if tg_table_name = 'tender_items' then
      -- A cascading Tender delete leaves no parent to reopen. A missing parent
      -- on insert is for the foreign key to reject.
      if not exists (select 1 from tenders where id = candidate.tender_id
                     and org_id = candidate.org_id) then return candidate; end if;

      -- Deleting a decided Item can reopen only by leaving no Items at all.
      if tg_op = 'DELETE' and exists (
        select 1 from tender_items where tender_id = candidate.tender_id
          and org_id = candidate.org_id and id <> candidate.id
      ) then return candidate; end if;

      -- Includes the first Item on a newly created (already open) Tender.
      if candidate.tender_id in (select public.open_tender_ids(candidate.org_id)) then
        return candidate;
      end if;
    end if;

    select count(*) into held from public.open_tender_ids(candidate.org_id);
  elsif tg_table_name = 'quote_photos' then
    -- Per Tender Item across every Quote on it, as `countQuotePhotosOnItem` counts. A Quote
    -- that does not exist matches nothing and is left to its foreign key.
    select count(*) into held
    from quote_photos p join quotes q on q.id = p.quote_id
    where p.org_id = candidate.org_id
      and q.tender_item_id = (select tender_item_id from quotes where id = candidate.quote_id);
  else
    -- Per Tender, placed and Unassigned alike, against the cap times its Items, as
    -- `referenceImageCap` has it. A Tender that does not exist is left to its foreign key.
    if not exists (select 1 from tenders where id = candidate.tender_id) then return candidate; end if;

    select allowed * count(*) into allowed
    from tender_items where tender_id = candidate.tender_id and org_id = candidate.org_id;

    select count(*) into held
    from reference_images where tender_id = candidate.tender_id and org_id = candidate.org_id;
  end if;

  -- One SQLSTATE for every cap; `plan-cap-refusal.ts` turns it into `plan_limit`.
  if held + 1 > allowed then
    raise exception using errcode = 'PLCAP', message = 'plan limit reached';
  end if;

  return candidate;
end
$$;

create trigger tenders_keep_plan_cap
  before insert on tenders
  for each row execute function public.keep_plan_cap();

create trigger tender_items_check_addition
  before insert on tender_items
  for each row when (new.outcome is null)
  execute function public.keep_plan_cap();

create trigger tender_items_check_removal
  before delete on tender_items
  -- Serialize all removals so concurrent deletes cannot each see a sibling.
  for each row
  execute function public.keep_plan_cap();

-- Recording an Outcome never increases the open count.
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

-- The app edits each row in place. Moving it would change which Tender or
-- Item consumes capacity without an insert. Reference Image placement within
-- the same Tender (tender_item_id) remains editable.
create function public.reject_cap_parent_change()
returns trigger language plpgsql
set search_path = public, pg_temp
as $$
begin
  if old.org_id = public.current_org_id() then
    raise exception using errcode = '23514', message = 'cannot change parent';
  end if;
  return new;
end
$$;

revoke all on function public.reject_cap_parent_change() from public, anon, authenticated;

create trigger tender_items_keep_parent
  before update of tender_id on tender_items
  for each row when (old.tender_id is distinct from new.tender_id)
  execute function public.reject_cap_parent_change();

create trigger quotes_keep_parent
  before update of tender_item_id on quotes
  for each row when (old.tender_item_id is distinct from new.tender_item_id)
  execute function public.reject_cap_parent_change();

create trigger quote_photos_keep_parent
  before update of quote_id on quote_photos
  for each row when (old.quote_id is distinct from new.quote_id)
  execute function public.reject_cap_parent_change();

create trigger reference_images_keep_parent
  before update of tender_id on reference_images
  for each row when (old.tender_id is distinct from new.tender_id)
  execute function public.reject_cap_parent_change();
