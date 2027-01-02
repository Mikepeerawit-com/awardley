-- Suppliers are the company's to see and correct, and who has been asked is marked (ADR-0050).
--
-- A name, a contact and what they sell are everybody's in the Org. A price, its Item and its
-- Tender stay its sourcer's and the Tender's Owner's (ADR-0044), and so does everything here that
-- is worked out from one: those functions run as the caller, or ask the same rule.

select set_config('before_suppliers.lock_timeout', current_setting('lock_timeout'), false);
set lock_timeout = '3s';

-- ---------------------------------------------------------------------------------
-- One rule for comparing names
-- ---------------------------------------------------------------------------------

-- What two ways of writing one supplier have in common: no capitals, no spaces, no full stops and
-- none of the words that only say that it is a company. A name made of nothing else keeps them.
create function public.supplier_key(name text)
returns text
language plpgsql immutable set search_path = public, pg_temp
as $$
declare
  -- The thin spaces that come along when Thai is copied from a page count as nothing.
  plain constant text := lower(normalize(
    translate(coalesce(name, ''), U&'\200B\200C\200D\FEFF\00AD', ''), nfkc
  ));
  words text := btrim(regexp_replace(
    plain, U&'[[:space:].,;:()''"\2018\2019\201C\201D\3001\3002\3010\3011]+', ' ', 'g'
  ));
  bare text := words;
begin
  bare := regexp_replace(
    bare, '^(' || normalize('บริษัท|ห้างหุ้นส่วนจำกัด|ห้างหุ้นส่วน|หจก|บจก|บมจ', nfkc) || ') ?', ''
  );
  bare := regexp_replace(bare, '( ?(' || normalize('จำกัด|มหาชน', nfkc) || '))+$', '');
  bare := regexp_replace(bare, '(股份有限公司|有限责任公司|有限責任公司|有限公司)$', '');
  bare := regexp_replace(
    bare, '( (public company|co|company|ltd|limited|inc|corp|corporation|llc|plc|pcl))+$', ''
  );

  return coalesce(
    nullif(replace(bare, ' ', ''), ''), nullif(replace(words, ' ', ''), ''), btrim(plain)
  );
end
$$;

comment on function public.supplier_key(text) is
  'The one rule for whether two names are the same supplier (ADR-0050).';

-- Nearly the same: one is the beginning of the other, or a letter or two is different.
create function public.names_look_alike(one text, other text)
returns boolean
language plpgsql immutable set search_path = public, pg_temp
as $$
declare
  short  constant text := case when char_length(one) <= char_length(other) then one else other end;
  long   constant text := case when char_length(one) <= char_length(other) then other else one end;
  size   constant integer := char_length(short);
  apart  integer := 0;
  shared integer;
begin
  if size < 3 then return false; end if;
  if starts_with(long, short) then return true; end if;

  if char_length(long) = size then
    for at in 1..size loop
      if substr(short, at, 1) <> substr(long, at, 1) then apart := apart + 1; end if;
    end loop;
    if apart = 1 then return true; end if;
  end if;

  -- Pairs of letters that both have.
  select coalesce(sum(least(s.times, l.times)), 0) into shared
  from (
    select substr(short, at, 2) as pair, count(*) as times
    from generate_series(1, size - 1) at group by 1
  ) s
  join (
    select substr(long, at, 2) as pair, count(*) as times
    from generate_series(1, char_length(long) - 1) at group by 1
  ) l using (pair);

  return 2.0 * shared / (size + char_length(long) - 2) >= 0.8;
end
$$;

-- ---------------------------------------------------------------------------------
-- What is kept of a supplier
-- ---------------------------------------------------------------------------------

alter table public.suppliers
  add column other_name         text not null default '',
  add column sells              text not null default '',
  add column line_id            text not null default '',
  add column wechat_id          text not null default '',
  add column good_to_know       text not null default '',
  -- The two names by `supplier_key`, written by a trigger. The second is empty without one.
  add column name_key           text not null default '',
  add column other_name_key     text not null default '',
  -- Who last corrected it. Null until somebody has: nobody is told who added it, or when.
  add column changed_by_user_id uuid,
  add column changed_at         timestamptz,
  add constraint suppliers_words_are_short check (
    char_length(other_name) <= 200 and char_length(sells) <= 300
    and char_length(line_id) <= 80 and char_length(wechat_id) <= 80
    and char_length(good_to_know) <= 2000
  ),
  add constraint suppliers_changed_by_membership_fkey
    foreign key (org_id, changed_by_user_id) references public.memberships (org_id, user_id),
  add constraint suppliers_changed_says_when check ((changed_at is null) = (changed_by_user_id is null));

comment on column public.suppliers.phone is
  'A phone number. What was typed here before LINE, WeChat and email had a place of their own stays as it was typed until somebody sorts it.';

-- `phone` was "a way to reach them" until now. What says by itself what it is goes to its own
-- place. Everything else stays where it is, as it was typed: "line@sales.example" may be an email
-- and may be a LINE account. No page is out of date for it.
alter table public.suppliers disable trigger suppliers_count_changes;

update public.suppliers s set
  name_key = public.supplier_key(s.name),
  line_id = case when is_line then way[3] else '' end,
  wechat_id = case when is_wechat then way[3] else '' end,
  email = case when is_email then btrim(s.phone) else s.email end,
  phone = case when is_line or is_wechat or is_email then '' else s.phone end
from (
  select o.id, w.way,
    not looks.like_email and coalesce(w.way[1] ~* '^(line|ไลน์)$', false) as is_line,
    not looks.like_email and coalesce(w.way[1] !~* '^(line|ไลน์)$', false) as is_wechat,
    looks.like_email and w.way is null and o.email = '' as is_email
  from public.suppliers o
  cross join lateral (
    select o.phone ~ '^\s*[^\s@,;:：/]+@[^\s@,;/]+\.[^\s@,;/]+\s*$' as like_email
  ) looks
  left join lateral (
    select regexp_match(
      o.phone, '^\s*(line|ไลน์|wechat|weixin|微信)(\s*(?:id)?\s*[:：]\s*|\s+id\s+|\s+|(?=@))(@?[a-z0-9._-]{4,})\s*$', 'i'
    ) as way
  ) w on true
) sorted
where sorted.id = s.id;

alter table public.suppliers enable trigger suppliers_count_changes;

create index suppliers_name_key_idx on public.suppliers (org_id, name_key);
create index suppliers_other_name_key_idx on public.suppliers (org_id, other_name_key)
  where other_name_key <> '';
-- For the newest price of each.
create index quotes_supplier_idx on public.quotes (org_id, supplier_id, quoted_at desc);

-- The supplier that has one of these names already, by either of its own.
create function public.supplier_with_key(org uuid, keys text[], except_for uuid)
returns uuid
language sql stable security definer set search_path = public, pg_temp
as $$
  select s.id
  from suppliers s
  where s.org_id = org and s.id is distinct from except_for
    and (s.name_key = any (keys) or (s.other_name_key <> '' and s.other_name_key = any (keys)))
  order by s.name_key <> all (keys), s.created_at, s.id
  limit 1
$$;

-- Nobody can add one that is there, also when two people do at the same moment: the second waits
-- here and then sees the first. Two that were there before this rule stay as they are, and only a
-- name that is changed is asked about.
create function public.keep_supplier_names()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
declare
  anew text[];
begin
  new.name_key := public.supplier_key(new.name);
  new.other_name_key := case when btrim(new.other_name) = '' then '' else public.supplier_key(new.other_name) end;
  anew := array_remove(array[new.name_key, new.other_name_key], '');

  if tg_op = 'UPDATE' then
    anew := array_remove(array_remove(anew, old.name_key), old.other_name_key);

    if auth.uid() is not null
      and to_jsonb(new) - array['version', 'changed_at', 'changed_by_user_id']
        <> to_jsonb(old) - array['version', 'changed_at', 'changed_by_user_id']
    then
      new.changed_by_user_id := auth.uid();
      new.changed_at := now();
    end if;
  end if;

  if cardinality(anew) = 0 then return new; end if;

  perform 1 from orgs o where o.id = new.org_id for no key update;

  if public.supplier_with_key(new.org_id, anew, new.id) is not null then
    raise exception using errcode = '23505', message = 'this supplier is there already';
  end if;

  return new;
end
$$;

create trigger suppliers_keep_names
  before insert or update on public.suppliers
  for each row execute function public.keep_supplier_names();

-- `org_members_full_access` holds a supplier to the reader's Active Org, and that is the whole
-- rule now. What was read from a price before is read from `quotes`, by the rule of that table.
drop policy suppliers_read_from_visible_quotes on public.suppliers;

grant select (other_name, sells, country, line_id, wechat_id, good_to_know, name_key, other_name_key)
on table public.suppliers to authenticated;

-- A sent order never changes, and the pages name its supplier by the short name. That one can be
-- corrected from now on, so the order keeps it too, beside the name on the paper. Until now nobody
-- could correct it, so the orders sent before are given the one they had.
alter table public.purchase_orders add column supplier_known_as text;

alter table public.purchase_orders disable trigger purchase_orders_keep_sent;

update public.purchase_orders o set supplier_known_as = s.name
from public.suppliers s
where s.id = o.supplier_id and s.org_id = o.org_id and o.sent_at is not null;

alter table public.purchase_orders enable trigger purchase_orders_keep_sent;

create function public.keep_ordered_supplier_name()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
begin
  select s.name into new.supplier_known_as
  from suppliers s where s.id = new.supplier_id and s.org_id = new.org_id;

  return new;
end
$$;

create trigger purchase_orders_keep_supplier_name
  before update on public.purchase_orders
  for each row when (old.sent_at is null and new.sent_at is not null)
  execute function public.keep_ordered_supplier_name();

-- ---------------------------------------------------------------------------------
-- Who has been asked
-- ---------------------------------------------------------------------------------

create table public.supplier_asks (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references public.orgs(id),
  tender_item_id   uuid not null,
  supplier_id      uuid not null,
  asked_by_user_id uuid not null,
  asked_at         timestamptz not null default now(),

  ended_at         timestamptz,
  ended_why        text,
  -- The price that answered it. The mark goes with it.
  quote_id         uuid,

  constraint supplier_asks_tender_item_id_fkey
    foreign key (org_id, tender_item_id) references public.tender_items (org_id, id) on delete cascade,
  constraint supplier_asks_supplier_id_fkey
    foreign key (org_id, supplier_id) references public.suppliers (org_id, id),
  constraint supplier_asks_asked_by_membership_fkey
    foreign key (org_id, asked_by_user_id) references public.memberships (org_id, user_id),
  constraint supplier_asks_quote_id_fkey
    foreign key (org_id, quote_id) references public.quotes (org_id, id) on delete cascade,

  constraint supplier_asks_ended_says_why check (
    (ended_at is null) = (ended_why is null)
    and (quote_id is not null) = (ended_why is not distinct from 'price')
  ),
  constraint supplier_asks_ended_why_is_known check (
    ended_why in ('price', 'undone', 'item_closed', 'no_supplier')
  )
);

comment on table public.supplier_asks is
  'Somebody''s own note that they asked a supplier for the price of an Item (ADR-0050). It never says that an Item is Sourced. Written by `ask_supplier` and `take_back_ask`.';

create unique index supplier_asks_waiting_key
  on public.supplier_asks (org_id, tender_item_id, supplier_id, asked_by_user_id)
  where ended_at is null;
create index supplier_asks_item_idx on public.supplier_asks (org_id, tender_item_id);
create index supplier_asks_supplier_idx on public.supplier_asks (org_id, supplier_id);
create index supplier_asks_asked_by_idx on public.supplier_asks (org_id, asked_by_user_id);
create index supplier_asks_quote_idx on public.supplier_asks (org_id, quote_id);

alter table public.supplier_asks enable row level security;

-- The asker's and the Tender's Owner's. One that a price answered is read by who reads the price.
create policy askers_and_owners_read on public.supplier_asks
  for select to authenticated
  using (
    org_id = (select public.current_org_id())
    and (
      asked_by_user_id = (select auth.uid())
      or tender_item_id in (select public.items_i_own())
    )
    and (quote_id is null or exists (select 1 from public.quotes q where q.id = supplier_asks.quote_id))
  );

revoke all on table public.supplier_asks from anon, authenticated;
grant select on table public.supplier_asks to authenticated;
grant select, insert, update, delete on table public.supplier_asks to service_role;

-- An open Item, its Assignee, and no price of theirs that the caller can see. The Item is held, so
-- a price, an Outcome or a No Supplier Found saved at the same moment finds the mark or is found.
create function public.ask_supplier(item uuid, supplier uuid)
returns text
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  org uuid := public.current_org_id();
  its tender_items;
begin
  if org is null then
    raise exception using errcode = '42501', message = 'not yours to mark';
  end if;

  select * into its from tender_items i where i.id = item and i.org_id = org for update;

  if its.id is null or not exists (select 1 from suppliers s where s.id = supplier and s.org_id = org) then
    return 'not_found';
  end if;

  if its.outcome is not null then return 'closed'; end if;

  if not exists (
    select 1 from tender_item_assignees a
    where a.org_id = org and a.tender_item_id = item and a.user_id = auth.uid()
  ) or exists (
    select 1 from no_supplier_found n
    where n.org_id = org and n.tender_item_id = item and n.user_id = auth.uid()
  ) then
    return 'not_finding';
  end if;

  if exists (
    select 1 from quotes q
    where q.org_id = org and q.tender_item_id = item and q.supplier_id = supplier
      and (q.created_by_user_id = auth.uid() or item in (select public.items_i_own()))
  ) then
    return 'priced';
  end if;

  insert into supplier_asks (org_id, tender_item_id, supplier_id, asked_by_user_id)
  values (org, item, supplier, auth.uid())
  on conflict (org_id, tender_item_id, supplier_id, asked_by_user_id) where ended_at is null
  do nothing;

  return 'asked';
end
$$;

-- Their own, and the same answer where there is none any more.
create function public.take_back_ask(item uuid, supplier uuid)
returns text
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  org uuid := public.current_org_id();
begin
  if org is null then
    raise exception using errcode = '42501', message = 'not yours to mark';
  end if;

  update supplier_asks a set ended_at = now(), ended_why = 'undone'
  where a.org_id = org and a.tender_item_id = item and a.supplier_id = supplier
    and a.asked_by_user_id = auth.uid() and a.ended_at is null;

  return 'taken_back';
end
$$;

-- A price ends the marks of the two who can see it: whoever entered it, and the Tender's Owner.
-- A colleague who asked the same supplier keeps theirs, because a mark that went by itself would
-- tell them that there is a price. The Owner is not shown it: see `asks_waiting`.
--
-- Corrected to another supplier, a price no longer answers the one it was typed for. Another price
-- of theirs that the mark's writer can see answers it from then on, and without one the mark waits
-- again where it still can.
create function public.end_asks_with_a_price()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
begin
  if tg_op = 'UPDATE' then
    if new.supplier_id = old.supplier_id then return null; end if;

    -- The Item is held, as every correction of a price holds it: of two at the same moment the
    -- second finds what the first has left.
    perform refuse_if_item_is_going(new.tender_item_id);
    perform 1 from tender_items i where i.id = new.tender_item_id for no key update;

    update supplier_asks a set
      quote_id = m.other,
      ended_at = case when m.other is not null then a.ended_at end,
      ended_why = case when m.other is not null then a.ended_why end
    from (
      select its.id, (
        select q.id from quotes q
        where q.org_id = its.org_id and q.tender_item_id = its.tender_item_id and q.supplier_id = its.supplier_id
          and (q.created_by_user_id = its.asked_by_user_id or exists (
            select 1 from tender_items i join tenders t on t.id = i.tender_id and t.org_id = i.org_id
            where i.id = its.tender_item_id and i.org_id = its.org_id and t.owner_user_id = its.asked_by_user_id
          ))
        order by q.created_at, q.id
        limit 1
      ) as other
      from supplier_asks its
      where its.org_id = new.org_id and its.quote_id = new.id
    ) m
    where a.id = m.id
      and (m.other is not null or (
        exists (
          select 1 from tender_items i
          where i.id = a.tender_item_id and i.org_id = a.org_id and i.outcome is null
        )
        and not exists (
          select 1 from no_supplier_found n
          where n.org_id = a.org_id and n.tender_item_id = a.tender_item_id and n.user_id = a.asked_by_user_id
        )
        -- One of theirs waits at most.
        and not exists (
          select 1 from supplier_asks w
          where w.org_id = a.org_id and w.tender_item_id = a.tender_item_id
            and w.supplier_id = a.supplier_id and w.asked_by_user_id = a.asked_by_user_id
            and (w.ended_at is null or (w.quote_id = a.quote_id and w.id < a.id))
        )
      ));

    delete from supplier_asks a where a.org_id = new.org_id and a.quote_id = new.id;
  end if;

  update supplier_asks a set ended_at = now(), ended_why = 'price', quote_id = new.id
  where a.org_id = new.org_id and a.tender_item_id = new.tender_item_id
    and a.supplier_id = new.supplier_id and a.ended_at is null
    and a.asked_by_user_id in (
      select new.created_by_user_id
      union all
      select t.owner_user_id
      from tender_items i join tenders t on t.id = i.tender_id and t.org_id = i.org_id
      where i.id = new.tender_item_id and i.org_id = new.org_id
    );

  return null;
end
$$;

create trigger quotes_end_asks
  after insert or update of supplier_id on public.quotes
  for each row execute function public.end_asks_with_a_price();

-- Answered or cancelled, an Item has nothing to wait for.
create function public.end_asks_with_the_item()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
begin
  update supplier_asks a set ended_at = now(), ended_why = 'item_closed'
  where a.org_id = new.org_id and a.tender_item_id = new.id and a.ended_at is null;

  return null;
end
$$;

create trigger tender_items_end_asks
  after update of outcome on public.tender_items
  for each row when (old.outcome is null and new.outcome is not null)
  execute function public.end_asks_with_the_item();

-- No Supplier Found ends that person's own.
create function public.end_asks_without_a_supplier()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
begin
  update supplier_asks a set ended_at = now(), ended_why = 'no_supplier'
  where a.org_id = new.org_id and a.tender_item_id = new.tender_item_id
    and a.asked_by_user_id = new.user_id and a.ended_at is null;

  return null;
end
$$;

create trigger no_supplier_found_end_asks
  after insert or update on public.no_supplier_found
  for each row execute function public.end_asks_without_a_supplier();

-- ---------------------------------------------------------------------------------
-- Adding, correcting and deleting one
-- ---------------------------------------------------------------------------------

-- Found by either name or created, for the price panel and its server.
create function public.supplier_for_name(org uuid, supplier_name text)
returns uuid
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  trimmed constant text := btrim(supplier_name, E' \t\r\n');
  keys    constant text[] := array[public.supplier_key(trimmed)];
  found_id uuid;
begin
  if coalesce(trimmed, '') = '' then return null; end if;

  -- Exactly this name first, for the two that were there before names were compared this way.
  select s.id into found_id
  from suppliers s where s.org_id = org and lower(s.name) = lower(trimmed);

  found_id := coalesce(found_id, public.supplier_with_key(org, keys, null));
  if found_id is not null then return found_id; end if;

  insert into suppliers (org_id, name) values (org, trimmed) returning id into found_id;

  return found_id;
exception when unique_violation then
  -- Somebody else added it between the two.
  return public.supplier_with_key(org, keys, null);
end
$$;

-- As before, and by the other name too.
create or replace function public.find_or_create_supplier(supplier_name text)
returns uuid
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  -- Asked once, so that a switch of Active Org half way cannot split the two statements.
  org uuid := public.current_org_id();
begin
  if org is null then return null; end if;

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

  return public.supplier_for_name(org, supplier_name);
end
$$;

-- Adds a supplier (`supplier` null) or corrects the one a page showed, `known` being its version.
-- One that is there already is answered with its name, and one that looks like another asks first,
-- unless `sure`. `in_org` is the Org the page was of, and nothing is read or saved in another one.
create function public.save_supplier(supplier uuid, known integer, says jsonb, sure boolean, in_org uuid)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  org   uuid := public.current_org_id();
  it    suppliers;
  its   suppliers;
  anew  text[];
  other uuid;
  alike jsonb;
begin
  if org is null then
    raise exception using errcode = '42501', message = 'not yours to change';
  end if;
  if org is distinct from in_org then return jsonb_build_object('answer', 'other_org'); end if;

  -- The names are compared and written in one go.
  perform 1 from orgs o where o.id = org for no key update;

  if supplier is not null then
    select * into its from suppliers s where s.id = supplier and s.org_id = org for update;

    if its.id is null then return jsonb_build_object('answer', 'not_found'); end if;
    if its.version is distinct from known then return jsonb_build_object('answer', 'changed'); end if;
  end if;

  it := jsonb_populate_record(its, (
    select jsonb_object_agg(k.key, btrim(coalesce(says ->> k.key, ''), E' \t\r\n'))
    from unnest(array[
      'name', 'other_name', 'sells', 'contact_person', 'phone', 'line_id', 'wechat_id', 'email',
      'good_to_know', 'legal_name', 'address', 'tax_number', 'branch', 'country'
    ]) as k (key)
  ));
  it.country := nullif(it.country, '');

  if it.name = '' then return jsonb_build_object('answer', 'name_missing'); end if;
  if char_length(it.name) > 200 or char_length(it.country) > 80 then
    return jsonb_build_object('answer', 'too_long');
  end if;
  if it is not distinct from its then return jsonb_build_object('answer', 'saved', 'id', its.id); end if;

  anew := array_remove(array_remove(array_remove(array[
    public.supplier_key(it.name), case when it.other_name = '' then '' else public.supplier_key(it.other_name) end
  ], ''), its.name_key), its.other_name_key);
  other := public.supplier_with_key(org, anew, its.id);

  if other is not null then
    return (
      select jsonb_build_object('answer', 'already', 'id', s.id, 'name', s.name)
      from suppliers s where s.id = other
    );
  end if;

  if not coalesce(sure, false) then
    select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name) order by s.name) into alike
    from (
      select s.id, s.name from suppliers s
      where s.org_id = org and s.id is distinct from its.id
        and exists (
          select 1 from unnest(anew) as typed (key)
          where public.names_look_alike(typed.key, s.name_key)
            or public.names_look_alike(typed.key, s.other_name_key)
        )
      order by s.name, s.id
      limit 3
    ) s;

    if alike is not null then return jsonb_build_object('answer', 'alike', 'suppliers', alike); end if;
  end if;

  if its.id is null then
    insert into suppliers (
      org_id, name, other_name, sells, contact_person, phone, line_id, wechat_id, email,
      good_to_know, legal_name, address, tax_number, branch, country
    ) values (
      org, it.name, it.other_name, it.sells, it.contact_person, it.phone, it.line_id, it.wechat_id,
      it.email, it.good_to_know, it.legal_name, it.address, it.tax_number, it.branch, it.country
    ) returning * into it;
  else
    update suppliers s set (
      name, other_name, sells, contact_person, phone, line_id, wechat_id, email,
      good_to_know, legal_name, address, tax_number, branch, country
    ) = (
      it.name, it.other_name, it.sells, it.contact_person, it.phone, it.line_id, it.wechat_id,
      it.email, it.good_to_know, it.legal_name, it.address, it.tax_number, it.branch, it.country
    ) where s.id = its.id;
  end if;

  return jsonb_build_object('answer', 'saved', 'id', it.id);
exception
  when check_violation then
    return jsonb_build_object('answer', 'too_long');
  when unique_violation then
    -- Two that were there before names were compared, and now one is to be written as the other.
    return (
      select jsonb_build_object('answer', 'already', 'id', s.id, 'name', s.name)
      from suppliers s where s.org_id = org and lower(s.name) = lower(it.name)
    );
end
$$;

-- Only one that nothing is about. What it is about is never said: the answer is the same for what
-- the caller may see and for what they may not.
create function public.delete_supplier(supplier uuid, known integer)
returns text
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  org uuid := public.current_org_id();
  its suppliers;
begin
  if org is null then
    raise exception using errcode = '42501', message = 'not yours to delete';
  end if;

  select * into its from suppliers s where s.id = supplier and s.org_id = org for update;

  if its.id is null then return 'not_found'; end if;
  if its.version is distinct from known then return 'changed'; end if;

  if exists (select 1 from supplier_asks a where a.org_id = org and a.supplier_id = supplier and a.ended_at is null)
    or exists (select 1 from quotes q where q.org_id = org and q.supplier_id = supplier)
    or exists (select 1 from purchase_orders o where o.org_id = org and o.supplier_id = supplier)
  then
    return 'in_use';
  end if;

  -- What is left are marks that ended without a price.
  delete from supplier_asks a where a.org_id = org and a.supplier_id = supplier;
  delete from suppliers s where s.id = its.id;

  return 'deleted';
end
$$;

-- Who corrected it last, for an Org Admin. Null for everybody else.
create function public.supplier_last_change(supplier uuid)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object('name', u.name, 'at', s.changed_at)
  from suppliers s join users u on u.id = s.changed_by_user_id
  where s.id = supplier and s.org_id = (select public.current_org_id())
    and (select public.i_am_org_admin())
$$;

-- ---------------------------------------------------------------------------------
-- What the pages read, each with one question
-- ---------------------------------------------------------------------------------

-- These run as the caller, so a price and a mark are in them only where its own table shows it.

-- What is asked and has no price that the reader can see, oldest first. Two who asked the same
-- supplier for one Item are one row, and the day is the first one's.
create function public.asks_waiting(of_supplier uuid default null, on_tender uuid default null)
returns jsonb
language sql stable set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(to_jsonb(w) order by w.asked_at, w.supplier, w.item_id), '[]'::jsonb)
  from (
    select a.tender_item_id as item_id, i.product_name as item, t.id as tender_id, t.reference,
      s.id as supplier_id, s.name as supplier, min(a.asked_at) as asked_at
    from supplier_asks a
    join tender_items i on i.id = a.tender_item_id and i.org_id = a.org_id
    join tenders t on t.id = i.tender_id and t.org_id = i.org_id
    join suppliers s on s.id = a.supplier_id and s.org_id = a.org_id
    where a.ended_at is null
      and (of_supplier is null or a.supplier_id = of_supplier)
      and (on_tender is null or i.tender_id = on_tender)
      and not exists (
        select 1 from quotes q
        where q.org_id = a.org_id and q.tender_item_id = a.tender_item_id and q.supplier_id = a.supplier_id
      )
    group by a.tender_item_id, i.product_name, t.id, t.reference, s.id, s.name
  ) w
$$;

-- Every supplier, with the newest price of theirs that the reader can see. A search goes through
-- the names, what they sell, the contact and the Items of those prices.
create function public.suppliers_listed(search text default '')
returns jsonb
language sql stable set search_path = public, pg_temp
as $$
  with asked as (
    select lower(normalize(btrim(search), nfkc)) as words,
      nullif(public.supplier_key(search), '') as key
  ), prices as materialized (
    select q.id, q.supplier_id, q.unit_price, q.currency, q.quoted_at, q.created_at,
      i.product_name, coalesce(q.alternative_product_name, '') as offered,
      case when q.match_type = 'alternative' then q.alternative_product_name else i.product_name end as item
    from quotes q join tender_items i on i.id = q.tender_item_id and i.org_id = q.org_id
  ), newest as (
    select distinct on (p.supplier_id) p.*
    from prices p order by p.supplier_id, p.quoted_at desc, p.created_at desc, p.id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id, 'name', s.name, 'sells', s.sells, 'contact_person', s.contact_person,
    'phone', s.phone, 'line_id', s.line_id, 'wechat_id', s.wechat_id, 'email', s.email,
    'price', case when n.id is not null then jsonb_build_object(
      'amount', n.unit_price, 'currency', n.currency, 'item', n.item, 'on', n.quoted_at
    ) end
  )), '[]'::jsonb)
  from suppliers s
  cross join asked
  left join newest n on n.supplier_id = s.id
  where asked.words = ''
    or position(asked.words in lower(normalize(
      concat_ws(E'\n', s.name, s.other_name, s.sells, s.contact_person), nfkc
    ))) > 0
    or position(asked.key in s.name_key) > 0 or position(asked.key in s.other_name_key) > 0
    or s.id in (
      select p.supplier_id from prices p
      where position(asked.words in lower(normalize(p.product_name || E'\n' || p.offered, nfkc))) > 0
    )
$$;

-- For the Tender's Owner alone: which of the supplier's prices was ordered, chosen or passed over
-- for another. Null where there is none.
create function public.supplier_standings(supplier uuid)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_object_agg(r.id, r.standing)
  from (
    select q.id,
      case
        when exists (
          select 1 from purchase_lines l
          join purchase_orders o on o.id = l.purchase_order_id and o.org_id = l.org_id
          where l.org_id = q.org_id and l.quote_id = q.id and o.sent_at is not null
        ) then 'ordered'
        when i.selected_quote_id = q.id then 'chosen'
        when i.selected_quote_id is not null then 'not_chosen'
      end as standing
    from quotes q join tender_items i on i.id = q.tender_item_id and i.org_id = q.org_id
    where q.supplier_id = supplier
      and q.org_id = (select public.current_org_id())
      and q.tender_item_id in (select public.items_i_own())
  ) r
  where r.standing is not null
$$;

-- One supplier: what is kept of it, the prices and orders the reader can see, and the middle number
-- of days it took to answer them, from three answers on.
create function public.supplier_now(supplier uuid)
returns jsonb
language sql stable set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', s.id, 'version', s.version, 'name', s.name, 'other_name', s.other_name, 'sells', s.sells,
    'country', coalesce(s.country, ''), 'contact_person', s.contact_person, 'phone', s.phone,
    'line_id', s.line_id, 'wechat_id', s.wechat_id, 'email', s.email, 'good_to_know', s.good_to_know,
    'legal_name', s.legal_name, 'address', s.address, 'tax_number', s.tax_number, 'branch', s.branch,
    'usual_days', (
      select case when count(*) >= 3 then round(percentile_cont(0.5) within group (order by d.days)) end
      from (
        -- Two who asked got one answer. A price of the day before they asked took no days.
        select greatest(0, q.quoted_at - min((a.asked_at at time zone o.timezone)::date)) as days
        from supplier_asks a
        join quotes q on q.id = a.quote_id and q.org_id = a.org_id
        join orgs o on o.id = a.org_id
        where a.supplier_id = s.id and a.org_id = s.org_id
        group by q.id, q.quoted_at
      ) d
    ),
    'prices', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', q.id,
        'item', case when q.match_type = 'alternative' then q.alternative_product_name else i.product_name end,
        'amount', q.unit_price, 'currency', q.currency, 'unit', q.quoted_unit,
        'lead_time_days', q.lead_time_days, 'on', q.quoted_at,
        'tender_id', t.id, 'reference', t.reference, 'standing', standings.of_each ->> q.id::text
      ) order by q.quoted_at desc, q.created_at desc, q.id), '[]'::jsonb)
      from quotes q
      join tender_items i on i.id = q.tender_item_id and i.org_id = q.org_id
      join tenders t on t.id = i.tender_id and t.org_id = i.org_id
      cross join (select public.supplier_standings(supplier) as of_each) standings
      where q.supplier_id = s.id and q.org_id = s.org_id
    ),
    -- The Owner's with its lines, for the total. Whoever found a price on it is told once it is sent.
    'orders', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'number', p.number, 'currency', p.currency, 'on', p.ordered_on,
        'sent', p.sent_at is not null, 'deliver_by', p.deliver_by, 'tender_id', t.id,
        'reference', t.reference, 'is_owner', t.owner_user_id = (select auth.uid()),
        'vat', p.vat, 'vat_rate', p.vat_rate,
        'lines', case when t.owner_user_id = (select auth.uid()) then (
          select jsonb_agg(jsonb_build_object('quantity', l.quantity, 'unit_price', l.unit_price) order by l.line)
          from purchase_lines l where l.purchase_order_id = p.id and l.org_id = p.org_id
        ) end
      ) order by p.ordered_on desc, p.created_at desc, p.id), '[]'::jsonb)
      from purchase_orders p
      join tenders t on t.id = p.tender_id and t.org_id = p.org_id
      where p.supplier_id = s.id and p.org_id = s.org_id
        and (p.sent_at is not null or t.owner_user_id = (select auth.uid()))
    )
  )
  from suppliers s
  where s.id = supplier
$$;

-- The words of an Item's name or of what somebody sells. English ones without their endings, and
-- without those that are on any Item.
create function public.words_of(says text)
returns text[]
language sql immutable set search_path = public, pg_temp
as $$
  select coalesce(array_agg(distinct w.word), '{}')
  from (
    select case when m[1] ~ '^[a-z]' then (ts_lexize('pg_catalog.english_stem', m[1]))[1] else m[1] end as word
    from regexp_matches(
      lower(normalize(coalesce(says, ''), nfkc)),
      U&'[a-z]{3,}|[\0E00-\0E7F]{3,}|[\3400-\9FFF]{2,}', 'g'
    ) as m
  ) w
  where w.word <> all (array[
    'box', 'kit', 'new', 'pack', 'pair', 'part', 'pcs', 'piec', 'set', 'size', 'spare', 'type', 'unit'
  ])
$$;

-- Thai and Chinese put no spaces between words, so there one has to be within the other.
create function public.share_a_word(one text[], other text[])
returns boolean
language sql immutable set search_path = public, pg_temp
as $$
  select one && other or exists (
    select 1 from unnest(one) a, unnest(other) b
    where a !~ '^[a-z]' and b !~ '^[a-z]' and (position(a in b) > 0 or position(b in a) > 0)
  )
$$;

-- Whom to ask about an Item: at most three who gave the reader a price for something like it or who
-- say that they sell it, the newest such price first, and whom the reader has asked already. With
-- something typed, every supplier of that name instead.
create function public.suppliers_for_item(item uuid, typed text default '')
returns jsonb
language sql stable set search_path = public, pg_temp
as $$
  with its as (
    select i.id, public.words_of(i.product_name) as words,
      lower(normalize(btrim(typed), nfkc)) as looked_for,
      nullif(public.supplier_key(typed), '') as key
    from tender_items i where i.id = item
  ), gave as (
    select distinct on (q.supplier_id)
      q.supplier_id, q.unit_price, q.currency, q.quoted_at, q.created_at
    from its
    cross join quotes q
    join tender_items i on i.id = q.tender_item_id and i.org_id = q.org_id
    where public.share_a_word(its.words, public.words_of(
      case when q.match_type = 'alternative' then q.alternative_product_name else i.product_name end
    ))
    order by q.supplier_id, q.quoted_at desc, q.created_at desc, q.id
  ), known as (
    select s.id, its.looked_for, a.asked_at,
      exists (select 1 from quotes q where q.tender_item_id = its.id and q.supplier_id = s.id) as is_priced,
      case when its.looked_for <> '' then
        position(its.looked_for in lower(normalize(s.name || E'\n' || s.other_name, nfkc))) > 0
        or position(its.key in s.name_key) > 0 or position(its.key in s.other_name_key) > 0
      else g.supplier_id is not null or public.share_a_word(its.words, public.words_of(s.sells)) end as fits,
      -- What begins with what was typed first, and then the newest price.
      its.looked_for <> ''
        and not (starts_with(s.name_key, its.key) or starts_with(s.other_name_key, its.key)) as is_within,
      g.unit_price, g.currency, g.quoted_at, g.created_at, lower(s.name) as by_name
    from its
    cross join suppliers s
    left join gave g on g.supplier_id = s.id
    left join supplier_asks a
      on a.supplier_id = s.id and a.tender_item_id = its.id and a.ended_at is null
      and a.asked_by_user_id = (select auth.uid())
  ), placed as (
    select k.*, row_number() over (
      order by k.is_within, k.quoted_at desc nulls last, k.created_at desc nulls last, k.by_name, k.id
    ) as place
    from known k
    where k.fits and (k.looked_for <> '' or not k.is_priced)
      or k.looked_for = '' and k.asked_at is not null and not k.is_priced
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id, 'name', s.name, 'sells', s.sells, 'contact_person', s.contact_person,
    'phone', s.phone, 'line_id', s.line_id, 'wechat_id', s.wechat_id, 'email', s.email,
    'price', case when p.quoted_at is not null then jsonb_build_object(
      'amount', p.unit_price, 'currency', p.currency, 'on', p.quoted_at
    ) end,
    'asked_at', p.asked_at, 'is_priced', p.is_priced
  ) order by p.place), '[]'::jsonb)
  from placed p
  join suppliers s on s.id = p.id
  where p.place <= case when p.looked_for = '' then 3 else 5 end
    or (p.looked_for = '' and p.asked_at is not null)
$$;

-- ---------------------------------------------------------------------------------
-- Who may call what
-- ---------------------------------------------------------------------------------

revoke all on function
  public.supplier_key(text), public.names_look_alike(text, text),
  public.supplier_with_key(uuid, text[], uuid), public.keep_supplier_names(),
  public.keep_ordered_supplier_name(),
  public.ask_supplier(uuid, uuid), public.take_back_ask(uuid, uuid),
  public.end_asks_with_a_price(), public.end_asks_with_the_item(), public.end_asks_without_a_supplier(),
  public.supplier_for_name(uuid, text), public.save_supplier(uuid, integer, jsonb, boolean, uuid),
  public.delete_supplier(uuid, integer), public.supplier_last_change(uuid),
  public.asks_waiting(uuid, uuid), public.suppliers_listed(text), public.supplier_standings(uuid),
  public.supplier_now(uuid), public.words_of(text), public.share_a_word(text[], text[]),
  public.suppliers_for_item(uuid, text)
from public, anon, authenticated, service_role;

grant execute on function
  public.supplier_key(text), public.words_of(text), public.share_a_word(text[], text[]),
  public.ask_supplier(uuid, uuid), public.take_back_ask(uuid, uuid),
  public.save_supplier(uuid, integer, jsonb, boolean, uuid), public.delete_supplier(uuid, integer),
  public.supplier_last_change(uuid), public.asks_waiting(uuid, uuid), public.suppliers_listed(text),
  public.supplier_standings(uuid), public.supplier_now(uuid), public.suppliers_for_item(uuid, text)
to authenticated;

-- The server says whose Org: the one of the Item that the caller was let write on.
grant execute on function public.supplier_for_name(uuid, text) to service_role;

select set_config('lock_timeout', current_setting('before_suppliers.lock_timeout'), false);
select set_config('before_suppliers.lock_timeout', '', false);

notify pgrst, 'reload schema';
