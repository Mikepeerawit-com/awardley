-- What a member may read, as questions the database answers itself.
--
-- The app shows a non-Owner their own Quotes and no money (ADR-0020). These functions answer
-- each screen with the parts its reader is due, so that the rule is written in one place.
--
-- **This file only adds.** No row of an existing table changes.
--
-- **Who is asking is decided the way every policy here decides it.** Each row must carry the
-- caller's `current_org_id()`, which answers only from a live Membership: a Disabled member,
-- somebody signed out, and an organisation the caller is in but not looking at (ADR-0037)
-- all match no row. The Tender and the Item are held to the same organisation.
-- Everything after that is per Tender: `is_org_admin` is never
-- asked. An unauthorised caller gets the answer for a row that does not exist.
--
-- `(select public.current_org_id())` rather than a bare call, so it is asked once a query
-- instead of once a row.

-- The indexes at the foot of this file block writes to their tables until it commits. So it
-- gives up rather than queue behind a long transaction, with every write queued behind it.
-- The live tables are small and each build takes moments. A large database would need
-- `create index concurrently`, which cannot run in a transaction, in a migration of its own.
--
-- For this file only. The old values are kept in the session and put back at the end, because
-- `set local` does nothing outside a transaction and `reset` would lose a value the CLI had
-- set. A failure rolls the whole file back; `or replace` and `if not exists` let it be run
-- again even if it was sent a statement at a time.
select set_config('before_225.lock_timeout', current_setting('lock_timeout'), false),
  set_config('before_225.statement_timeout', current_setting('statement_timeout'), false);
set lock_timeout = '3s';
set statement_timeout = '15s';

-- The Items on Tenders the caller is the Owner of. A set, so that a policy can ask
-- `tender_item_id in (select public.items_i_own())` once a query.
create or replace function public.items_i_own()
returns setof uuid
language sql stable security definer set search_path = public, pg_temp
as $$
  select i.id
  from tenders t
  join tender_items i on i.tender_id = t.id and i.org_id = t.org_id
  where t.owner_user_id = auth.uid()
    and t.org_id = (select public.current_org_id())
$$;

-- The Owner gets a row for every Item. Anybody else gets one only where the Selected Quote
-- is their own, which is what warns them before they delete it, and no other column of it.
--
-- `landed_cost_is_confirmed` is null for them, and is for the Owner on every plan. It
-- carries no figure.
--
-- The Selected Quote is joined rather than read off the Item, so that
-- another organisation's Quote reads as none.
create or replace function public.tender_item_decisions(tender uuid)
returns table (
  tender_item_id           uuid,
  selected_quote_id        uuid,
  landed_cost_is_confirmed boolean,
  landed_cost_per_unit     numeric,
  landed_cost_confirmed_at timestamptz,
  selling_price_per_unit   numeric
)
language sql stable security definer set search_path = public, pg_temp
as $$
  select
    i.id,
    chosen.id,
    case when reader.owns then i.landed_cost_confirmed_at is not null end,
    case when reader.owns and p.money_layer then i.landed_cost_per_unit end,
    case when reader.owns and p.money_layer then i.landed_cost_confirmed_at end,
    case when reader.owns and p.money_layer then i.selling_price_per_unit end
  from tenders t
  join tender_items i on i.tender_id = t.id and i.org_id = t.org_id
  join orgs o on o.id = t.org_id
  join plans p on p.id = o.plan_id
  left join quotes chosen
    on chosen.id = i.selected_quote_id
    and chosen.tender_item_id = i.id
    and chosen.org_id = i.org_id
  cross join lateral (select t.owner_user_id = auth.uid() as owns) reader
  where t.id = tender
    and t.org_id = (select public.current_org_id())
    and (reader.owns or chosen.created_by_user_id = auth.uid())
  order by i.ordinal, i.id
$$;

-- Not to the Assignee whose Quote it is: they are not told (ADR-0032, #168).
create or replace function public.quote_rulings(tender uuid)
returns table (
  quote_id             uuid,
  ruled_out_by_user_id uuid,
  ruled_out_at         timestamptz,
  ruled_out_note       text
)
language sql stable security definer set search_path = public, pg_temp
as $$
  select q.id, q.ruled_out_by_user_id, q.ruled_out_at, q.ruled_out_note
  from tenders t
  join tender_items i on i.tender_id = t.id and i.org_id = t.org_id
  join quotes q on q.tender_item_id = i.id and q.org_id = t.org_id
  where t.id = tender
    and t.org_id = (select public.current_org_id())
    and t.owner_user_id = auth.uid()
    and q.ruled_out_at is not null
  order by q.id
$$;

-- Everybody in the organisation, because Progress and Sourcing Overdue read the same for
-- everybody. It says that an Item is Quoted, never by whom or how many times. One call
-- answers at most `max_rows` (1,000) Items, so a caller with more asks in batches.
create or replace function public.items_with_quotes(items uuid[])
returns setof uuid
language sql stable security definer set search_path = public, pg_temp
as $$
  select i.id
  from tender_items i
  where i.id = any (items)
    and i.org_id = (select public.current_org_id())
    and exists (select 1 from quotes q where q.tender_item_id = i.id and q.org_id = i.org_id)
$$;

-- Everybody in the organisation, because the cap is per Item across every Quote on it. No
-- more than the allowance the picker shows: it stops at the cap, and is null on a plan with
-- none, where the app shows no allowance at all. Null is also the answer for an Item the
-- caller cannot see, and `photoAllowanceOf` reads null as no room wherever there is a cap.
create or replace function public.quote_photo_count(item uuid)
returns integer
language sql stable security definer set search_path = public, pg_temp
as $$
  select least(
    p.photos_per_item_cap,
    (
      select count(*)
      from quotes q
      join quote_photos f on f.quote_id = q.id and f.org_id = q.org_id
      where q.tender_item_id = i.id and q.org_id = i.org_id
    )
  )::integer
  from tender_items i
  join orgs o on o.id = i.org_id
  join plans p on p.id = o.plan_id
  where i.id = item
    and i.org_id = (select public.current_org_id())
    and p.photos_per_item_cap is not null
$$;

-- The one function here that writes. It is for somebody who may write a Quote, so it asks
-- for the same standing: they hold an Item, they sourced a Quote, or they own a Tender that
-- has one. It answers an id, and does not say whether the supplier was already there.
create or replace function public.find_or_create_supplier(supplier_name text)
returns uuid
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  -- Asked once, so that a switch of Active Org half way cannot split the two statements.
  org     uuid := public.current_org_id();
  trimmed text := btrim(supplier_name, E' \t\r\n');
  found_id uuid;
begin
  if org is null or coalesce(trimmed, '') = '' then return null; end if;

  if not exists (
    select 1 from tender_item_assignees a where a.org_id = org and a.user_id = auth.uid()
  ) and not exists (
    select 1 from quotes q
    where q.org_id = org
      and (
        q.created_by_user_id = auth.uid()
        or q.tender_item_id in (select public.items_i_own())
      )
  ) then
    return null;
  end if;

  -- `suppliers_org_name_key` settles two people ringing a new supplier at once: the second
  -- waits here, inserts nothing, and then finds the first one's row.
  insert into suppliers (org_id, name) values (org, trimmed)
  on conflict (org_id, lower(name)) do nothing;

  select s.id into found_id
  from suppliers s
  where s.org_id = org and lower(s.name) = lower(trimmed);

  return found_id;
end
$$;

-- The local image grants EXECUTE on a new function to every API role, so the floor is
-- stated as well as the ceiling, as 20260919000000 does for a table.
revoke all on function
  public.items_i_own(), public.tender_item_decisions(uuid), public.quote_rulings(uuid),
  public.items_with_quotes(uuid[]), public.quote_photo_count(uuid),
  public.find_or_create_supplier(text)
from public, anon, authenticated, service_role;

grant execute on function
  public.items_i_own(), public.tender_item_decisions(uuid), public.quote_rulings(uuid),
  public.items_with_quotes(uuid[]), public.quote_photo_count(uuid),
  public.find_or_create_supplier(text)
to authenticated;

-- What the functions above look rows up by. None of the four foreign keys had one.
create index if not exists quotes_tender_item_id_idx on quotes (tender_item_id);
create index if not exists quotes_created_by_user_id_idx on quotes (created_by_user_id);
create index if not exists quote_photos_quote_id_idx on quote_photos (quote_id);
create index if not exists tenders_owner_user_id_idx on tenders (owner_user_id);

select set_config('lock_timeout', current_setting('before_225.lock_timeout'), false),
  set_config('statement_timeout', current_setting('before_225.statement_timeout'), false);

notify pgrst, 'reload schema';
