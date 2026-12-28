-- A child row belongs to its parent's Org (#226).
--
-- Every business table carries its own `org_id`, and RLS checks it. Nothing checked that it
-- *agreed* with the parent's: each foreign key named the parent's `id` alone, so a row could
-- carry one Org's id while pointing at another Org's Tender, Item or colleague. Nothing
-- could be read across Orgs that way, but the service role reads Items and sourcing rows by
-- their parent, and would have counted such a row as the parent's Org's.
--
-- Pairing `org_id` into the key closes it, the way `tender_items_selected_quote_fk` already
-- ties a Selected Quote to its own Item.
--
-- ## Two shapes, and why
--
-- **A parent that carries `org_id` has its key replaced, under the same name.** The app
-- embeds through some of these names (`tender_items!quotes_tender_item_id_fkey`), and a
-- second key between the same two tables would make PostgREST refuse every unnamed embed
-- between them as ambiguous.
--
-- **A person has a second key added beside the first.** `users` has no `org_id` — belonging
-- is the Membership's sentence (ADR-0037) — so the pair is checked against `memberships`.
-- The key to `users` stays because the app embeds names through it. Disabling keeps the
-- Membership row and only sets `disabled_at`, so everything a departed colleague did still
-- fits. What no longer can happen is deleting a Membership that rows still point at.
--
-- `users.active_org_id` is left alone on purpose: ADR-0037 allows it to be stale.
-- `tender_items_selected_quote_fk` is too: it names a Quote on this very Item, and that
-- Quote's Org is tied to the Item's below.

-- Each `alter table` below locks its tables until the file commits, so it gives up rather
-- than queue behind a long transaction with every request queued behind it. For this file
-- only, as in 20261226130000. A failure rolls the whole file back.
--
-- The statement limit covers checking the rows already there. With 600,000 Quotes on a
-- laptop the slowest statement took 0.15 seconds, so 15 leaves ample room.
select set_config('before_226.lock_timeout', current_setting('lock_timeout'), false),
  set_config('before_226.statement_timeout', current_setting('statement_timeout'), false);
set lock_timeout = '3s';
set statement_timeout = '15s';

-- ---------------------------------------------------------------------------------
-- Rows that already disagree
-- ---------------------------------------------------------------------------------
--
-- First, before anything is altered. If a row does not fit, this migration fails and says
-- where; it never moves, changes or deletes one, because which of the two Orgs is the
-- right one is not something a migration can know. The constraints below would refuse the
-- same rows, but one table at a time and naming only the first.
do $$
declare
  relation  record;
  misfits   bigint;
  complaint text := '';
begin
  for relation in
    select * from (values
      ('tender_items',          'tender_id',            'tenders',      'id'),
      ('quotes',                'tender_item_id',       'tender_items', 'id'),
      ('quotes',                'supplier_id',          'suppliers',    'id'),
      ('tender_item_assignees', 'tender_item_id',       'tender_items', 'id'),
      ('no_supplier_found',     'tender_item_id',       'tender_items', 'id'),
      ('quote_photos',          'quote_id',             'quotes',       'id'),
      ('reference_images',      'tender_id',            'tenders',      'id'),
      ('reference_images',      'tender_item_id',       'tender_items', 'id'),
      ('reminders',             'tender_id',            'tenders',      'id'),
      ('reminder_deliveries',   'reminder_id',          'reminders',    'id'),
      ('notifications',         'tender_id',            'tenders',      'id'),
      ('notifications',         'tender_item_id',       'tender_items', 'id'),
      ('tenders',               'owner_user_id',        'memberships',  'user_id'),
      ('quotes',                'created_by_user_id',   'memberships',  'user_id'),
      ('quotes',                'ruled_out_by_user_id', 'memberships',  'user_id'),
      ('tender_item_assignees', 'user_id',              'memberships',  'user_id'),
      ('no_supplier_found',     'user_id',              'memberships',  'user_id'),
      ('quote_photos',          'uploaded_by_user_id',  'memberships',  'user_id'),
      ('reference_images',      'uploaded_by_user_id',  'memberships',  'user_id'),
      ('notifications',         'user_id',              'memberships',  'user_id'),
      ('group_robots',          'updated_by',           'memberships',  'user_id')
    ) as r (child, child_column, parent, parent_column)
  loop
    execute format(
      'select count(*) from public.%1$I c
        where c.%2$I is not null
          and not exists (
            select 1 from public.%3$I p where p.org_id = c.org_id and p.%4$I = c.%2$I
          )',
      relation.child, relation.child_column, relation.parent, relation.parent_column
    ) into misfits;

    if misfits > 0 then
      complaint := complaint || format(
        E'\n  %s.%s: %s row(s) with no match in %s for the same org_id',
        relation.child, relation.child_column, misfits, relation.parent
      );
    end if;
  end loop;

  if complaint <> '' then
    raise exception 'Some rows do not belong to their parent''s Org. Nothing was changed.%', complaint
      using errcode = 'foreign_key_violation';
  end if;
end
$$;

-- ---------------------------------------------------------------------------------
-- What the pairs point at
-- ---------------------------------------------------------------------------------
--
-- Redundant with each primary key and required anyway: a foreign key can only reference a
-- unique constraint. `memberships` already has its own, `unique (user_id, org_id)`.
alter table tenders      add constraint tenders_org_id_id_key      unique (org_id, id);
alter table tender_items add constraint tender_items_org_id_id_key unique (org_id, id);
alter table quotes       add constraint quotes_org_id_id_key       unique (org_id, id);
alter table suppliers    add constraint suppliers_org_id_id_key    unique (org_id, id);
alter table reminders    add constraint reminders_org_id_id_key    unique (org_id, id);

-- ---------------------------------------------------------------------------------
-- Parents that carry an Org: replaced, same name, same delete rule
-- ---------------------------------------------------------------------------------

alter table tender_items
  drop constraint tender_items_tender_id_fkey,
  add  constraint tender_items_tender_id_fkey
    foreign key (org_id, tender_id) references tenders (org_id, id) on delete cascade;

alter table quotes
  drop constraint quotes_tender_item_id_fkey,
  add  constraint quotes_tender_item_id_fkey
    foreign key (org_id, tender_item_id) references tender_items (org_id, id) on delete cascade,
  drop constraint quotes_supplier_id_fkey,
  add  constraint quotes_supplier_id_fkey
    foreign key (org_id, supplier_id) references suppliers (org_id, id);

alter table tender_item_assignees
  drop constraint tender_item_assignees_tender_item_id_fkey,
  add  constraint tender_item_assignees_tender_item_id_fkey
    foreign key (org_id, tender_item_id) references tender_items (org_id, id) on delete cascade;

alter table no_supplier_found
  drop constraint no_supplier_found_tender_item_id_fkey,
  add  constraint no_supplier_found_tender_item_id_fkey
    foreign key (org_id, tender_item_id) references tender_items (org_id, id) on delete cascade;

alter table quote_photos
  drop constraint quote_photos_quote_id_fkey,
  add  constraint quote_photos_quote_id_fkey
    foreign key (org_id, quote_id) references quotes (org_id, id) on delete cascade;

-- The column list on SET NULL is load-bearing: unqualified, deleting an Item would try to
-- null the image's `org_id` as well, and the delete would fail.
alter table reference_images
  drop constraint reference_images_tender_id_fkey,
  add  constraint reference_images_tender_id_fkey
    foreign key (org_id, tender_id) references tenders (org_id, id) on delete cascade,
  drop constraint reference_images_tender_item_id_fkey,
  add  constraint reference_images_tender_item_id_fkey
    foreign key (org_id, tender_item_id) references tender_items (org_id, id)
    on delete set null (tender_item_id);

alter table reminders
  drop constraint reminders_tender_id_fkey,
  add  constraint reminders_tender_id_fkey
    foreign key (org_id, tender_id) references tenders (org_id, id) on delete cascade;

alter table reminder_deliveries
  drop constraint reminder_deliveries_reminder_id_fkey,
  add  constraint reminder_deliveries_reminder_id_fkey
    foreign key (org_id, reminder_id) references reminders (org_id, id) on delete cascade;

alter table notifications
  drop constraint notifications_tender_id_fkey,
  add  constraint notifications_tender_id_fkey
    foreign key (org_id, tender_id) references tenders (org_id, id) on delete cascade,
  drop constraint notifications_tender_item_id_fkey,
  add  constraint notifications_tender_item_id_fkey
    foreign key (org_id, tender_item_id) references tender_items (org_id, id) on delete cascade;

-- ---------------------------------------------------------------------------------
-- People: a second key, to the Membership
-- ---------------------------------------------------------------------------------

alter table tenders
  add constraint tenders_owner_membership_fkey
    foreign key (org_id, owner_user_id) references memberships (org_id, user_id);

alter table quotes
  add constraint quotes_created_by_membership_fkey
    foreign key (org_id, created_by_user_id) references memberships (org_id, user_id),
  add constraint quotes_ruled_out_by_membership_fkey
    foreign key (org_id, ruled_out_by_user_id) references memberships (org_id, user_id);

alter table tender_item_assignees
  add constraint tender_item_assignees_membership_fkey
    foreign key (org_id, user_id) references memberships (org_id, user_id);

alter table no_supplier_found
  add constraint no_supplier_found_membership_fkey
    foreign key (org_id, user_id) references memberships (org_id, user_id);

alter table quote_photos
  add constraint quote_photos_uploaded_by_membership_fkey
    foreign key (org_id, uploaded_by_user_id) references memberships (org_id, user_id);

alter table reference_images
  add constraint reference_images_uploaded_by_membership_fkey
    foreign key (org_id, uploaded_by_user_id) references memberships (org_id, user_id);

alter table notifications
  add constraint notifications_membership_fkey
    foreign key (org_id, user_id) references memberships (org_id, user_id);

-- `updated_by` has always been let go when the person is, and here `org_id` is the primary
-- key, so the column list matters as it does above.
alter table group_robots
  add constraint group_robots_updated_by_membership_fkey
    foreign key (org_id, updated_by) references memberships (org_id, user_id)
    on delete set null (updated_by);

select set_config('lock_timeout', current_setting('before_226.lock_timeout'), false),
  set_config('statement_timeout', current_setting('before_226.statement_timeout'), false);
