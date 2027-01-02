-- The accountant: a role on a Membership that opens the tax invoices and nothing else (ADR-0049).
--
-- `current_org_id()` answers nobody's Org to an accountant. Every policy and function of the
-- requests, prices, suppliers, orders and quotations asks it, so all of them refuse an
-- accountant, and so does a later one that asks it. `invoice_org_id()` is the one that answers.

select set_config('before_accountants.lock_timeout', current_setting('lock_timeout'), false);
set lock_timeout = '3s';

alter table public.memberships
  add column is_accountant boolean not null default false,
  add constraint memberships_accountant_is_no_admin check (not (is_org_admin and is_accountant));

comment on column public.memberships.is_accountant is
  'Uses the tax invoices and nothing else. Given and taken away by an Org Admin, through `set_accountant` or an Invite.';

-- Members go on reading what they read before, column by column.
revoke select on table public.memberships from authenticated;
grant select (id, user_id, org_id, is_org_admin, disabled_at, created_at)
on table public.memberships to authenticated;

-- ---------------------------------------------------------------------------------
-- Whose Org
-- ---------------------------------------------------------------------------------

-- The caller's Membership of their Active Org, or of the only one they hold. None for a Disabled
-- Membership or account, and none when they hold several and the Active Org is not among them.
create function public.my_place()
returns table (org_id uuid, is_org_admin boolean, is_accountant boolean)
language sql stable security definer set search_path = public, pg_temp
as $$
  with live as (
    select m.org_id, m.is_org_admin, m.is_accountant,
      m.org_id = u.active_org_id as chosen, count(*) over () as places
    from memberships m
    join users u on u.id = m.user_id
    where m.user_id = auth.uid() and m.disabled_at is null and u.disabled_at is null
  )
  select l.org_id, l.is_org_admin, l.is_accountant
  from live l
  where l.chosen or l.places = 1
$$;

-- The place is found first and the role asked after, so an accountant here is not taken for a
-- member somewhere else. The policies ask this for every row, and a function inside it is planned
-- anew each time, so it finds the place for itself, as `my_place` does.
create or replace function public.current_org_id()
returns uuid
language sql stable security definer set search_path = public, pg_temp
as $$
  with live as (
    select m.org_id, m.is_accountant,
      m.org_id = u.active_org_id as chosen, count(*) over () as places
    from memberships m
    join users u on u.id = m.user_id
    where m.user_id = auth.uid() and m.disabled_at is null and u.disabled_at is null
  )
  select l.org_id from live l where (l.chosen or l.places = 1) and not l.is_accountant
$$;

create or replace function public.invoice_org_id()
returns uuid
language sql stable security definer set search_path = public, pg_temp
as $$
  select p.org_id from public.my_place() p where p.is_org_admin or p.is_accountant
$$;

-- ---------------------------------------------------------------------------------
-- Giving the role
-- ---------------------------------------------------------------------------------

-- An Org Admin gives the role or takes it away. The answer is a word, and for somebody who
-- still has work, the requests it is on.
create function public.set_accountant(person uuid, accountant boolean)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  org      uuid := public.current_org_id();
  its      memberships;
  owned    jsonb;
  assigned jsonb;
begin
  if org is null or not public.i_am_org_admin() then
    raise exception using errcode = '42501', message = 'an Administrator gives this role';
  end if;

  select * into its from memberships m where m.org_id = org and m.user_id = person for update;

  if its.id is null then return jsonb_build_object('answer', 'not_found'); end if;
  if its.is_org_admin then return jsonb_build_object('answer', 'is_admin'); end if;

  if accountant and not its.is_accountant then
    select coalesce(jsonb_agg(t.reference order by t.reference), '[]'::jsonb) into owned
    from tenders t where t.org_id = org and t.owner_user_id = person;

    select coalesce(jsonb_agg(distinct t.reference), '[]'::jsonb) into assigned
    from tender_item_assignees a
    join tender_items i on i.id = a.tender_item_id and i.org_id = a.org_id
    join tenders t on t.id = i.tender_id and t.org_id = i.org_id
    where a.org_id = org and a.user_id = person;

    if owned || assigned <> '[]'::jsonb then
      return jsonb_build_object('answer', 'has_work', 'owned', owned, 'assigned', assigned);
    end if;
  end if;

  update memberships m set is_accountant = accountant where m.id = its.id;

  return jsonb_build_object('answer', 'saved');
end
$$;

-- The same for every role: nobody becomes an accountant while they still have work. The chat
-- answers with requests, so a connection they have ends here too.
create function public.keep_accountant_without_work()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
begin
  if exists (
    select 1 from tenders t where t.org_id = new.org_id and t.owner_user_id = new.user_id
  ) or exists (
    select 1 from tender_item_assignees a where a.org_id = new.org_id and a.user_id = new.user_id
  ) then
    raise exception using errcode = '23514', message = 'their requests and Items go to somebody else first';
  end if;

  delete from chat_links l where l.org_id = new.org_id and l.user_id = new.user_id;
  delete from chat_link_codes c where c.org_id = new.org_id and c.user_id = new.user_id;

  return new;
end
$$;

create trigger memberships_accountant_without_work
  before insert or update of is_accountant on public.memberships
  for each row when (new.is_accountant)
  execute function public.keep_accountant_without_work();

-- And nobody gives an accountant work, or the chat that lists it. The Membership is held while it is asked, so the role and
-- the work cannot be given at the same moment.
create function public.keep_work_from_accountant()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
declare
  person uuid := to_jsonb(new) ->> tg_argv[0];
begin
  perform 1 from memberships m
  where m.org_id = new.org_id and m.user_id = person for share;

  if exists (
    select 1 from memberships m
    where m.org_id = new.org_id and m.user_id = person and m.is_accountant
  ) then
    raise exception using errcode = '23514', message = 'an accountant has no requests or Items';
  end if;

  return new;
end
$$;

create trigger tenders_keep_from_accountant
  before insert or update of owner_user_id, org_id on public.tenders
  for each row execute function public.keep_work_from_accountant('owner_user_id');
create trigger tender_item_assignees_keep_from_accountant
  before insert or update of user_id, org_id on public.tender_item_assignees
  for each row execute function public.keep_work_from_accountant('user_id');
create trigger chat_links_keep_from_accountant
  before insert or update of user_id, org_id on public.chat_links
  for each row execute function public.keep_work_from_accountant('user_id');
create trigger chat_link_codes_keep_from_accountant
  before insert or update of user_id, org_id on public.chat_link_codes
  for each row execute function public.keep_work_from_accountant('user_id');

-- ---------------------------------------------------------------------------------
-- What an accountant reads besides the invoices
-- ---------------------------------------------------------------------------------

-- Themselves and their own place, to sign in and for their name, language and theme. The columns
-- that may be changed are the ones everybody may change.
create policy invoice_people_read_themselves on public.users
  for select to authenticated
  using (id = (select auth.uid()) and (select public.invoice_org_id()) is not null);
create policy invoice_people_change_themselves on public.users
  for update to authenticated
  using (id = (select auth.uid()) and (select public.invoice_org_id()) is not null)
  with check (id = (select auth.uid()));
create policy invoice_people_read_their_place on public.memberships
  for select to authenticated
  using (user_id = (select auth.uid()) and org_id = (select public.invoice_org_id()));

-- The logo on the paper. Never a stamp or a signature.
create policy papers_logo_on_an_invoice on storage.objects
  for select to authenticated
  using (
    bucket_id = 'papers'
    and (storage.foldername(name))[1] = public.invoice_org_id()::text
    and (storage.foldername(name))[2] = 'logo'
  );

-- ---------------------------------------------------------------------------------
-- What does not ask `current_org_id()`
-- ---------------------------------------------------------------------------------

create or replace function public.paper_picture_is_kept(path text)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select (select public.current_org_id()) is not null and (
    exists (select 1 from org_paper_details d where d.logo_path = path)
    or exists (select 1 from org_stamps s where s.storage_path = path)
    or exists (select 1 from signatures s where s.storage_path = path)
    or exists (select 1 from quotations q where q.company_logo_path = path)
  )
$$;

create or replace function public.picture_is_on_an_order(path text)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select (select public.current_org_id()) is not null
    and exists (select 1 from purchase_orders o where o.company_logo_path = path)
$$;

revoke all on function
  public.my_place(), public.set_accountant(uuid, boolean),
  public.keep_accountant_without_work(), public.keep_work_from_accountant()
from public, anon, authenticated, service_role;

grant execute on function public.set_accountant(uuid, boolean) to authenticated;

select set_config('lock_timeout', current_setting('before_accountants.lock_timeout'), false);
select set_config('before_accountants.lock_timeout', '', false);

notify pgrst, 'reload schema';
