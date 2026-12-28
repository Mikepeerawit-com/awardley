-- A Quote is its sourcer's and the Tender's Owner's.
--
-- These policies hold the rows to ADR-0020's rule. ADR-0044 records the decision, and which
-- sentences of ADR-0020 and ADR-0040 it replaces.
--
-- **This file changes access and rewrites no row.** It adds policies, functions and two
-- triggers, and takes some privileges on suppliers and notifications away. The triggers are
-- for the row before a change and for what a whole statement left behind. Every policy is
-- RESTRICTIVE, so it ANDs with the one already on
-- its table, as `users_edit_only_your_own_row` does. `org_members_full_access` and
-- `images_org_members_full_access` stay as they are and go on being what holds a row to the
-- caller's Active Org and shows a Disabled member nothing.
--
-- The columns of a decision and of a ruling, and who a Tender's Owner is, are in
-- 20261228020000.
--
-- **The app must already be asking `20261228000000_what_a_member_may_read.sql`'s functions**
-- for what everybody is told alike. Code older than that would read the worklist as though
-- other people's Items were not Quoted. `createTender` must be undoing as the service role
-- too, or a Tender it could not finish for somebody else would stay.
--
-- `(select auth.uid())` and `in (select public.items_i_own())` are asked once a query, not
-- once a row. Deleting an Item takes its Quotes with it, as before.

-- Each `create policy` and trigger locks its table until the file commits, so it gives up rather than
-- queue with every read behind it. For this file only, as in 20261228000000. A failure
-- rolls the whole file back.
select set_config('before_225.lock_timeout', current_setting('lock_timeout'), false),
  set_config('before_225.statement_timeout', current_setting('statement_timeout'), false);
set lock_timeout = '3s';
set statement_timeout = '15s';

-- ---------------------------------------------------------------------------------
-- Quotes, and what hangs off one
-- ---------------------------------------------------------------------------------

create policy quotes_read_own_or_owned on public.quotes
  as restrictive for select to authenticated
  using (
    created_by_user_id = (select auth.uid())
    or tender_item_id in (select public.items_i_own())
  );

-- Whether a supplier is the caller's organisation's. A Quote and its supplier belong to the
-- same organisation.
-- SECURITY DEFINER, because a supplier is not readable until it is on a Quote the caller sees.
create function public.supplier_is_ours(supplier uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1 from suppliers s
    where s.id = supplier and s.org_id = (select public.current_org_id())
  )
$$;

revoke all on function public.supplier_is_ours(uuid)
from public, anon, authenticated, service_role;
grant execute on function public.supplier_is_ours(uuid) to authenticated;

-- The Owner too: they enter a Quote only by holding the Item, like anybody else.
--
-- Here and further down the Item has to be the row's own organisation's, as the composite
-- foreign keys of 20261226120000 ask too.
create policy quotes_insert_as_assignee on public.quotes
  as restrictive for insert to authenticated
  with check (
    created_by_user_id = (select auth.uid())
    and exists (
      select 1 from public.tender_item_assignees a
      where a.tender_item_id = quotes.tender_item_id and a.user_id = (select auth.uid())
    )
    and exists (
      select 1 from public.tender_items i
      where i.id = quotes.tender_item_id and i.org_id = quotes.org_id
    )
    and public.supplier_is_ours(supplier_id)
  );

create policy quotes_update_own_or_owned on public.quotes
  as restrictive for update to authenticated
  using (
    created_by_user_id = (select auth.uid())
    or tender_item_id in (select public.items_i_own())
  )
  with check (
    (
      created_by_user_id = (select auth.uid())
      or tender_item_id in (select public.items_i_own())
    )
    and public.supplier_is_ours(supplier_id)
  );

create policy quotes_delete_own_or_owned on public.quotes
  as restrictive for delete to authenticated
  using (
    created_by_user_id = (select auth.uid())
    or tender_item_id in (select public.items_i_own())
  );

-- The three below ask `quotes` as the caller, so `quotes_read_own_or_owned` answers them.
create policy quote_photos_follow_the_quote on public.quote_photos
  as restrictive for all to authenticated
  using (exists (select 1 from public.quotes q where q.id = quote_photos.quote_id))
  with check (exists (select 1 from public.quotes q where q.id = quote_photos.quote_id));

-- A Quote's files are filed under its id, so the database chooses that id and it never changes.
--
-- Silent, as `pin_cap_parents` is. Not SECURITY DEFINER, so that `current_user` is the role
-- that is writing, and the service role is left alone.
create function public.keep_quote_id()
returns trigger language plpgsql set search_path = public, pg_temp
as $$
begin
  if current_user in ('authenticated', 'anon') then
    new.id := case when tg_op = 'INSERT' then gen_random_uuid() else old.id end;
  end if;

  return new;
end
$$;

create trigger quotes_keep_id before insert or update on public.quotes
  for each row execute function public.keep_quote_id();

-- `{org}/quotes/{quote}/{file}`. Every other folder and bucket is let through to the policy
-- that was here before. The pattern is what makes the cast safe: a name that carries no
-- Quote's id is nobody's, rather than an error in the middle of a listing.
create policy quote_files_follow_the_quote on storage.objects
  as restrictive for all to authenticated
  using (
    bucket_id <> 'images'
    or (storage.foldername(name))[2] is distinct from 'quotes'
    or exists (
      select 1 from public.quotes q
      where q.id = case
        when (storage.foldername(name))[3] ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        then (storage.foldername(name))[3]::uuid
      end
    )
  )
  with check (
    bucket_id <> 'images'
    or (storage.foldername(name))[2] is distinct from 'quotes'
    or exists (
      select 1 from public.quotes q
      where q.id = case
        when (storage.foldername(name))[3] ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        then (storage.foldername(name))[3]::uuid
      end
    )
  );

-- The whole list would say whom everybody else rings. Suppliers are written by
-- `findOrCreateSupplier` as the service role and by the function of the same name.
create policy suppliers_read_from_visible_quotes on public.suppliers
  as restrictive for select to authenticated
  using (id in (select q.supplier_id from public.quotes q));

-- And of a supplier, only the name: when it was first rung is not a reader's to know.
revoke select, insert, update, delete on table public.suppliers from anon, authenticated;
grant select (id, org_id, name) on table public.suppliers to authenticated;

-- ---------------------------------------------------------------------------------
-- Who is on an Item, and what each of them said about it
-- ---------------------------------------------------------------------------------

-- Who holds what stays readable to everybody. Putting somebody else on an Item, or taking
-- them off, is the Owner's (ADR-0004, ADR-0033), and nobody outside the organisation is put
-- on one: they would be sent its reminders.
create policy assignees_insert_self_or_owner on public.tender_item_assignees
  as restrictive for insert to authenticated
  with check (
    (
      user_id = (select auth.uid())
      or tender_item_id in (select public.items_i_own())
    )
    and exists (
      select 1 from public.tender_items i
      where i.id = tender_item_assignees.tender_item_id and i.org_id = tender_item_assignees.org_id
    )
    and public.shares_current_org(user_id)
  );

create policy assignees_update_self_or_owner on public.tender_item_assignees
  as restrictive for update to authenticated
  using (
    user_id = (select auth.uid())
    or tender_item_id in (select public.items_i_own())
  )
  with check (
    (
      user_id = (select auth.uid())
      or tender_item_id in (select public.items_i_own())
    )
    and exists (
      select 1 from public.tender_items i
      where i.id = tender_item_assignees.tender_item_id and i.org_id = tender_item_assignees.org_id
    )
    and public.shares_current_org(user_id)
  );

create policy assignees_delete_self_or_owner on public.tender_item_assignees
  as restrictive for delete to authenticated
  using (
    user_id = (select auth.uid())
    or tender_item_id in (select public.items_i_own())
  );

-- One Assignee's statement about their own attempt, so not even the Owner's to write.
-- Reading stays open on purpose (#93).
create policy no_supplier_found_insert_own on public.no_supplier_found
  as restrictive for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.tender_items i
      where i.id = no_supplier_found.tender_item_id and i.org_id = no_supplier_found.org_id
    )
  );

create policy no_supplier_found_update_own on public.no_supplier_found
  as restrictive for update to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.tender_items i
      where i.id = no_supplier_found.tender_item_id and i.org_id = no_supplier_found.org_id
    )
  );

create policy no_supplier_found_delete_own on public.no_supplier_found
  as restrictive for delete to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------------
-- Notifications, and a whole Tender
-- ---------------------------------------------------------------------------------

-- `selected` and `not_selected` say whose Quote was picked. Only the service role writes one.
create policy notifications_read_own on public.notifications
  as restrictive for select to authenticated
  using (user_id = (select auth.uid()));

revoke insert, update, delete on table public.notifications from anon, authenticated;

-- The app has no act that deletes one. `createTender` undoes a Tender it could not finish,
-- whoever it names as the Owner, and does that as the service role.
create policy tenders_delete_owner on public.tenders
  as restrictive for delete to authenticated
  using (owner_user_id = (select auth.uid()));

-- A Tender keeps at least one Item. The app holds everybody to that; here the Owner, who may
-- delete the whole Tender, is let through. Asked after the statement, because one delete may
-- name several Items. SECURITY DEFINER, so that it asks about the Items' own Tender.
create function public.keep_last_item()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
begin
  if not public.write_is_capped() then return null; end if;

  -- Held first, so that two people removing the last two Items do not each see the other's.
  -- A Tender that is itself being deleted is already gone, and matches nothing.
  perform 1 from tenders t
  where exists (select 1 from touched d where d.tender_id = t.id and d.org_id = t.org_id)
  order by t.id
  for no key update;

  if exists (
    select 1 from tenders t
    where exists (select 1 from touched d where d.tender_id = t.id and d.org_id = t.org_id)
      and t.owner_user_id is distinct from auth.uid()
      and not exists (
        select 1 from tender_items i where i.tender_id = t.id and i.org_id = t.org_id
      )
  ) then
    raise exception using errcode = '42501', message = 'the last Item is the Owner''s to remove';
  end if;

  return null;
end
$$;

create trigger tender_items_deleted_keep_last_item after delete on public.tender_items
  referencing old table as touched
  for each statement execute function public.keep_last_item();

-- A trigger fires without its caller holding EXECUTE.
revoke all on function public.keep_quote_id(), public.keep_last_item()
from public, anon, authenticated;

select set_config('lock_timeout', current_setting('before_225.lock_timeout'), false),
  set_config('statement_timeout', current_setting('before_225.statement_timeout'), false);

notify pgrst, 'reload schema';
