-- A quotation: what the client was offered, kept as it was sent. ADR-0047 records the
-- decision. This file only adds.
--
-- A draft holds only what its Owner types. Everything else on it is read live, by
-- `quotation_now`, until `send_quotation` copies it down. From then on the row, its lines and
-- what they say cannot be changed by anybody.
--
-- The counter, the company's details, the clients and the pictures are for every paper the
-- company makes, not for the quotation alone.

-- Gives up on a lock rather than queue for it, as 20261229000000 does.
select set_config('before_papers.lock_timeout', current_setting('lock_timeout'), false);
set lock_timeout = '3s';

-- ---------------------------------------------------------------------------------
-- Who is asking
-- ---------------------------------------------------------------------------------

-- `current_org_id()` already answers only from a live Membership and a live account.
create function public.i_am_org_admin()
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1 from memberships m
    where m.org_id = (select public.current_org_id())
      and m.user_id = auth.uid()
      and m.is_org_admin
      and m.disabled_at is null
  )
$$;

-- ---------------------------------------------------------------------------------
-- The number on a paper
-- ---------------------------------------------------------------------------------

-- One counter for each company, kind of paper and day. Nobody signed in may read or move it.
create table public.document_counters (
  org_id      uuid    not null references public.orgs(id),
  kind        text    not null,
  day         date    not null,
  last_number integer not null,

  primary key (org_id, kind, day),
  constraint document_counters_kind_is_two_letters check (kind ~ '^[A-Z]{2}$'),
  constraint document_counters_counts_from_one check (last_number >= 1)
);

comment on table public.document_counters is
  'How many papers of a kind a company has numbered on a day. A number is given once: deleting a draft leaves a gap.';

-- The day is the company's own. Two people at the same moment wait for one another on the row.
create function public.next_document_number(org uuid, paper_kind text, at timestamptz)
returns table (given_number text, given_day date)
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  its_day date;
  counted integer;
begin
  select (at at time zone o.timezone)::date into strict its_day from orgs o where o.id = org;

  insert into document_counters as c (org_id, kind, day, last_number)
  values (org, paper_kind, its_day, 1)
  on conflict (org_id, kind, day) do update set last_number = c.last_number + 1
  returning c.last_number into counted;

  return query select
    paper_kind || to_char(its_day, 'YYYYMMDD')
      || lpad(counted::text, greatest(4, length(counted::text)), '0'),
    its_day;
end
$$;

-- ---------------------------------------------------------------------------------
-- The company, its clients, and the pictures
-- ---------------------------------------------------------------------------------

create table public.org_paper_details (
  org_id     uuid primary key references public.orgs(id),
  name_th    text not null default '',
  name_en    text not null default '',
  address_th text not null default '',
  address_en text not null default '',
  tax_number text not null default '',
  branch     text not null default '',
  logo_path  text,

  constraint org_paper_details_are_short check (
    char_length(name_th) <= 200 and char_length(name_en) <= 200
    and char_length(address_th) <= 500 and char_length(address_en) <= 500
    and char_length(tax_number) <= 40 and char_length(branch) <= 80
  ),
  constraint org_paper_details_logo_is_its_own check (
    logo_path ~ ('^' || org_id::text || '/logo/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(png|jpg)$')
  )
);

comment on table public.org_paper_details is
  'What the company''s papers say of the company. Everybody in the Org reads it; an Org Admin writes it.';

-- Tables of their own, because fewer people may read them than may read the details.
create table public.org_stamps (
  org_id       uuid primary key references public.orgs(id),
  storage_path text not null,

  constraint org_stamps_path_is_its_own check (
    storage_path ~ ('^' || org_id::text || '/stamp/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(png|jpg)$')
  )
);

comment on table public.org_stamps is
  'The picture of the company stamp. An Org Admin''s to read, use and change.';

create table public.signatures (
  org_id       uuid not null,
  user_id      uuid not null,
  storage_path text not null,

  primary key (org_id, user_id),
  constraint signatures_membership_fkey
    foreign key (org_id, user_id) references public.memberships (org_id, user_id),
  constraint signatures_path_is_its_persons check (
    storage_path ~ (
      '^' || org_id::text || '/signatures/' || user_id::text
      || '/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(png|jpg)$'
    )
  )
);

comment on table public.signatures is
  'The picture of a person''s signature. Theirs alone to read, use and change.';

-- A client request goes on naming its client in words. This is what a paper adds to the name.
create table public.clients (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.orgs(id),
  name       text not null,
  legal_name text not null default '',
  address    text not null default '',
  tax_number text not null default '',
  branch     text not null default '',
  -- Counts its changes, so that a page can say which it was filled in from.
  version    integer not null default 1,

  constraint clients_name_is_text check (btrim(name) <> ''),
  constraint clients_are_short check (
    char_length(legal_name) <= 200 and char_length(address) <= 500
    and char_length(tax_number) <= 40 and char_length(branch) <= 80
  )
);

comment on table public.clients is
  'A client''s legal name, address, tax number and branch, found by the name on the client request.';

create unique index clients_org_name_key on public.clients (org_id, lower(btrim(name)));

create function public.count_client_change()
returns trigger language plpgsql set search_path = public, pg_temp
as $$
begin
  new.version := old.version + 1;

  return new;
end
$$;

create trigger clients_count_changes
  before update on public.clients
  for each row execute function public.count_client_change();

-- ---------------------------------------------------------------------------------
-- The quotation
-- ---------------------------------------------------------------------------------

create table public.quotations (
  id                 uuid primary key default gen_random_uuid(),
  org_id             uuid not null references public.orgs(id),
  tender_id          uuid not null,
  created_by_user_id uuid not null,
  created_at         timestamptz not null default now(),

  number             text not null,
  quoted_on          date not null,
  currency           text not null,

  -- What its Owner types.
  discount           numeric(14,2) not null default 0,
  good_until         date not null,
  note               text not null default '',
  vat                text not null,
  -- Whom that was typed for: the client on the request, as `clients` is found by. Each save names
  -- the one that its page had. The paper may have a legal name instead.
  request_client     text not null,
  -- Hundredths of a per cent, as src/lib/price-sheet/price-sheet.ts has it.
  vat_rate           integer not null default 700,
  -- Counts the changes of a draft. A page saves, downloads and sends the one that it shows.
  version            integer not null default 1,

  -- Written once, by `send_quotation`.
  sent_at            timestamptz,
  sent_by_user_id    uuid,
  seller_name        text,
  client_name        text,
  client_address     text,
  client_tax_number  text,
  client_branch      text,
  company_name_th    text,
  company_name_en    text,
  company_address_th text,
  company_address_en text,
  company_tax_number text,
  company_branch     text,
  company_logo_path  text,
  -- The one thing that is written on a sent quotation, when the one after it is sent.
  replaced_by_id     uuid,

  constraint quotations_org_and_number_key unique (org_id, number),
  constraint quotations_org_tender_and_id_key unique (org_id, tender_id, id),
  constraint quotations_org_and_id_key unique (org_id, id),
  constraint quotations_tender_id_fkey
    foreign key (org_id, tender_id) references public.tenders (org_id, id) on delete cascade,
  constraint quotations_created_by_membership_fkey
    foreign key (org_id, created_by_user_id) references public.memberships (org_id, user_id),
  constraint quotations_sent_by_membership_fkey
    foreign key (org_id, sent_by_user_id) references public.memberships (org_id, user_id),
  constraint quotations_replaced_by_id_fkey
    foreign key (org_id, tender_id, replaced_by_id)
    references public.quotations (org_id, tender_id, id),

  constraint quotations_discount_is_not_negative check (discount >= 0),
  constraint quotations_note_is_short check (char_length(note) <= 2000),
  constraint quotations_vat_is_known check (vat in ('before', 'included', 'none')),
  constraint quotations_vat_rate_is_a_rate check (vat_rate between 0 and 10000),
  constraint quotations_sent_says_who check (
    (sent_at is null) = (seller_name is null) and (sent_at is null) = (client_name is null)
    and (sent_at is null) = (sent_by_user_id is null)
  ),
  constraint quotations_only_sent_is_replaced check (replaced_by_id is null or sent_at is not null)
);

comment on table public.quotations is
  'What a client was offered. A draft follows the request; a sent one never changes (ADR-0047). The Tender''s Owner''s alone.';

-- One draft at a time on a Tender, and one sent quotation that stands.
create unique index quotations_one_draft on public.quotations (org_id, tender_id)
  where sent_at is null;
create unique index quotations_one_stands on public.quotations (org_id, tender_id)
  where sent_at is not null and replaced_by_id is null;

create table public.quotation_lines (
  org_id          uuid not null,
  quotation_id    uuid not null,
  line            integer not null,
  product_name    text not null,
  offered_instead text,
  quantity        numeric(14,3) not null,
  unit            text not null,
  unit_price      numeric(14,4) not null,

  primary key (org_id, quotation_id, line),
  constraint quotation_lines_quotation_id_fkey
    foreign key (org_id, quotation_id) references public.quotations (org_id, id) on delete cascade
);

comment on table public.quotation_lines is
  'The Items of a sent quotation, as they were offered. A copy on purpose, and written once.';

-- ---------------------------------------------------------------------------------
-- What a quotation says now
-- ---------------------------------------------------------------------------------

-- Everything on a draft that its Owner does not type, in one read, with a mark of what the
-- client would be told. Null for everybody but the Tender's Owner.
--
-- Nothing of a Landed Cost, a supplier, a note or a colleague is named here, so none can
-- end up on the paper.
create function public.quotation_now(tender uuid)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  with its as (
    select t.id, t.org_id, t.client_name, u.name as seller, p.money_layer
    from tenders t
    join users u on u.id = t.owner_user_id
    join orgs o on o.id = t.org_id
    join plans p on p.id = o.plan_id
    where t.id = tender
      and t.org_id = (select public.current_org_id())
      and t.owner_user_id = auth.uid()
  ), offered as (
    select
      i.ordinal, i.id, i.product_name, i.quantity, i.unit,
      case when its.money_layer then i.selling_price_per_unit end as unit_price,
      case when q.match_type = 'alternative' then q.alternative_product_name end as offered_instead
    from its
    join tender_items i on i.tender_id = its.id and i.org_id = its.org_id
    left join quotes q
      on q.id = i.selected_quote_id and q.tender_item_id = i.id and q.org_id = i.org_id
    where i.outcome is null or i.outcome not in ('no_bid', 'cancelled')
  ), paper as (
    select jsonb_build_object(
      'seller', its.seller,
      'client', jsonb_build_object(
        'name', coalesce(nullif(c.legal_name, ''), its.client_name),
        'address', coalesce(c.address, ''),
        'tax_number', coalesce(c.tax_number, ''),
        'branch', coalesce(c.branch, '')
      ),
      'company', jsonb_build_object(
        'name_th', coalesce(d.name_th, ''), 'name_en', coalesce(d.name_en, ''),
        'address_th', coalesce(d.address_th, ''), 'address_en', coalesce(d.address_en, ''),
        'tax_number', coalesce(d.tax_number, ''), 'branch', coalesce(d.branch, ''),
        'logo_path', d.logo_path
      ),
      'lines', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'product_name', o.product_name, 'offered_instead', o.offered_instead,
            'quantity', o.quantity, 'unit', o.unit, 'unit_price', o.unit_price
          ) order by o.ordinal, o.id
        )
        from offered o where o.unit_price is not null
      ), '[]'::jsonb)
    ) as says, c.id as client_id, c.version as client_version
    from its
    left join org_paper_details d on d.org_id = its.org_id
    left join clients c
      on c.org_id = its.org_id and lower(btrim(c.name)) = lower(btrim(its.client_name))
  )
  select paper.says || jsonb_build_object(
    'mark', md5(paper.says::text),
    'client_id', paper.client_id,
    'client_version', paper.client_version,
    'left_off', coalesce((
      select jsonb_agg(o.product_name order by o.ordinal, o.id)
      from offered o where o.unit_price is null
    ), '[]'::jsonb)
  )
  from paper
$$;

-- Each line is rounded before it is added up, half up, as `lineCents` does it.
create function public.quotation_subtotal(lines jsonb)
returns numeric
language sql immutable set search_path = public, pg_temp
as $$
  select coalesce(sum(round((l ->> 'unit_price')::numeric * (l ->> 'quantity')::numeric, 2)), 0)
  from jsonb_array_elements(lines) l
$$;

-- What the caller last told this client, to begin the next one with. The note alone, and only from
-- a quotation that they marked as sent, on a Tender that is still theirs. Which client it is goes by
-- the name on the request that it was made for, as `clients` does.
create function public.last_quotation_note(tender uuid)
returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select q.note
  from tenders t
  join quotations q on q.org_id = t.org_id and q.sent_at is not null
  join tenders its on its.id = q.tender_id and its.org_id = q.org_id
  where t.id = tender
    and t.org_id = (select public.current_org_id())
    and t.owner_user_id = auth.uid()
    and its.owner_user_id = auth.uid()
    and q.sent_by_user_id = auth.uid()
    and lower(btrim(q.request_client)) = lower(btrim(t.client_name))
  order by q.sent_at desc, q.id
  limit 1
$$;

-- ---------------------------------------------------------------------------------
-- Writing one
-- ---------------------------------------------------------------------------------

-- The request is for this client, and stays so until the write it is asked in is done. PostgREST
-- answers `PT409` with a 409.
create function public.hold_request_client(org uuid, tender uuid, client text)
returns void language plpgsql
set search_path = public, pg_temp
as $$
begin
  perform 1 from tenders t
  where t.id = tender and t.org_id = org
    and lower(btrim(t.client_name)) = lower(btrim(client))
  for share;

  if not found then
    raise exception using errcode = 'PT409', message = 'the request is for another client';
  end if;
end
$$;

-- The number, the day, the author and the currency are the database's to say.
create function public.begin_quotation()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
declare
  given record;
begin
  -- Before anything of the Tender is read or held: the row's own policy is asked only after this.
  if auth.uid() is not null and not exists (
    select 1 from tenders t
    where t.id = new.tender_id and t.org_id = new.org_id
      and t.org_id = public.current_org_id()
      and t.owner_user_id = auth.uid()
  ) then
    raise exception using errcode = '42501', message = 'a quotation is its Tender''s Owner''s';
  end if;

  select t.reporting_currency into new.currency
  from tenders t where t.id = new.tender_id and t.org_id = new.org_id;

  -- Another company's Tender, which the foreign key would refuse as well.
  if new.currency is null then
    raise exception using errcode = '23503', message = 'there is no such Tender in this organisation';
  end if;

  perform public.hold_request_client(new.org_id, new.tender_id, new.request_client);

  select * into given from public.next_document_number(new.org_id, 'QT', now());

  new.number := given.given_number;
  new.quoted_on := given.given_day;
  new.created_at := now();
  new.created_by_user_id := coalesce(auth.uid(), new.created_by_user_id);
  new.vat := coalesce(new.vat, case when new.currency = 'THB' then 'before' else 'none' end);
  new.sent_at := null;
  new.sent_by_user_id := null;
  new.replaced_by_id := null;

  return new;
end
$$;

create trigger quotations_begin
  before insert on public.quotations
  for each row execute function public.begin_quotation();

-- A change of what was typed names the client that it is for as well.
create function public.guard_quotation_client()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
begin
  perform public.hold_request_client(new.org_id, new.tender_id, new.request_client);

  return new;
end
$$;

create trigger quotations_client_named
  before update of request_client on public.quotations
  for each row when (old.sent_at is null)
  execute function public.guard_quotation_client();

-- A discount is checked where it is typed and again when the quotation is sent, because the
-- prices under it can move in between.
create function public.guard_quotation_discount()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
declare
  says constant jsonb := public.quotation_now(new.tender_id);
begin
  -- Asked before the row's own policy is, and answers the same.
  if says is null then
    raise exception using errcode = '42501', message = 'a quotation is its Tender''s Owner''s';
  end if;

  if new.discount > public.quotation_subtotal(says -> 'lines') then
    raise exception using errcode = '23514', message = 'the discount is larger than the subtotal';
  end if;

  return new;
end
$$;

create trigger quotations_discount_on_a_new_one
  before insert on public.quotations
  for each row when (new.discount > 0)
  execute function public.guard_quotation_discount();

create trigger quotations_discount_changed
  before update of discount on public.quotations
  for each row when (new.discount is distinct from old.discount)
  execute function public.guard_quotation_discount();

-- For every role, the service role included: the client has it.
create function public.keep_sent_quotation()
returns trigger language plpgsql
set search_path = public, pg_temp
as $$
begin
  if old.sent_at is not null and (
    tg_op = 'DELETE'
    or old.replaced_by_id is not null
    or to_jsonb(new) - 'replaced_by_id' is distinct from to_jsonb(old) - 'replaced_by_id'
  ) then
    raise exception using errcode = '42501', message = 'a sent quotation is kept as it was sent';
  end if;

  if tg_op = 'DELETE' then return old; end if;

  if (new.id, new.org_id, new.tender_id, new.number, new.quoted_on, new.currency,
      new.created_by_user_id, new.created_at)
    is distinct from
    (old.id, old.org_id, old.tender_id, old.number, old.quoted_on, old.currency,
      old.created_by_user_id, old.created_at)
  then
    raise exception using errcode = '42501', message = 'a quotation keeps its number and its Tender';
  end if;

  if old.sent_at is null then new.version := old.version + 1; end if;

  return new;
end
$$;

create trigger quotations_keep_sent
  before update or delete on public.quotations
  for each row execute function public.keep_sent_quotation();

-- Lines are written by `send_quotation` while the quotation is still a draft, and never after.
create function public.keep_sent_quotation_lines()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
declare
  its quotation_lines := case when tg_op = 'INSERT' then new else old end;
begin
  if tg_op = 'UPDATE' or exists (
    select 1 from quotations q
    where q.id = its.quotation_id and q.org_id = its.org_id and q.sent_at is not null
  ) then
    raise exception using errcode = '42501', message = 'a sent quotation is kept as it was sent';
  end if;

  return its;
end
$$;

create trigger quotation_lines_keep_sent
  before insert or update or delete on public.quotation_lines
  for each row execute function public.keep_sent_quotation_lines();

-- The Owner's record that it went out. It copies down what the page showed, or nothing: with
-- another mark than `shown`, or another version of what was typed, something has changed since,
-- and its Owner has not seen it. The prices have then gone out, so the Tender is marked as sent
-- with it, both or neither, unless somebody had recorded a day for that already.
create function public.send_quotation(quotation uuid, shown text, typed integer)
returns text
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  its  quotations;
  says jsonb;
begin
  select q.* into its
  from quotations q
  join tenders t on t.id = q.tender_id and t.org_id = q.org_id
  where q.id = quotation
    and q.org_id = (select public.current_org_id())
    and t.owner_user_id = auth.uid()
  for update of q;

  if not found then return 'not_found'; end if;
  if its.sent_at is not null then return 'already_sent'; end if;
  if its.version is distinct from typed then return 'changed'; end if;

  -- Held, so that the client stays the one that it was typed for until this is done.
  perform 1 from tenders t
  where t.id = its.tender_id and t.org_id = its.org_id
    and lower(btrim(t.client_name)) = lower(btrim(its.request_client))
  for no key update;

  if not found then return 'changed'; end if;

  says := public.quotation_now(its.tender_id);

  if says is null then return 'not_found'; end if;
  if says ->> 'mark' is distinct from shown then return 'changed'; end if;
  if jsonb_array_length(says -> 'lines') = 0 then return 'nothing_on_it'; end if;
  if its.discount > public.quotation_subtotal(says -> 'lines') then return 'discount_too_large'; end if;

  insert into quotation_lines
    (org_id, quotation_id, line, product_name, offered_instead, quantity, unit, unit_price)
  select its.org_id, its.id, l.line, l.says ->> 'product_name', l.says ->> 'offered_instead',
    (l.says ->> 'quantity')::numeric, l.says ->> 'unit', (l.says ->> 'unit_price')::numeric
  from jsonb_array_elements(says -> 'lines') with ordinality as l (says, line);

  -- The one before it first, so that only one stands at any moment.
  update quotations q set replaced_by_id = its.id
  where q.org_id = its.org_id and q.tender_id = its.tender_id
    and q.sent_at is not null and q.replaced_by_id is null;

  update quotations q set
    sent_at = now(),
    sent_by_user_id = auth.uid(),
    seller_name = says ->> 'seller',
    client_name = says #>> '{client,name}',
    client_address = says #>> '{client,address}',
    client_tax_number = says #>> '{client,tax_number}',
    client_branch = says #>> '{client,branch}',
    company_name_th = says #>> '{company,name_th}',
    company_name_en = says #>> '{company,name_en}',
    company_address_th = says #>> '{company,address_th}',
    company_address_en = says #>> '{company,address_en}',
    company_tax_number = says #>> '{company,tax_number}',
    company_branch = says #>> '{company,branch}',
    company_logo_path = says #>> '{company,logo_path}'
  where q.id = its.id;

  update tenders t set submitted_at = now()
  where t.id = its.tender_id and t.org_id = its.org_id and t.submitted_at is null;

  return 'sent';
end
$$;

-- ---------------------------------------------------------------------------------
-- Rows
-- ---------------------------------------------------------------------------------

alter table public.document_counters enable row level security;
alter table public.org_paper_details enable row level security;
alter table public.org_stamps enable row level security;
alter table public.signatures enable row level security;
alter table public.clients enable row level security;
alter table public.quotations enable row level security;
alter table public.quotation_lines enable row level security;

create policy org_members_read on public.org_paper_details
  for select to authenticated
  using (org_id = public.current_org_id());
create policy org_admins_add on public.org_paper_details
  for insert to authenticated
  with check (org_id = public.current_org_id() and public.i_am_org_admin());
create policy org_admins_change on public.org_paper_details
  for update to authenticated
  using (org_id = public.current_org_id() and public.i_am_org_admin())
  with check (org_id = public.current_org_id() and public.i_am_org_admin());

create policy org_admins_only on public.org_stamps
  for all to authenticated
  using (org_id = public.current_org_id() and public.i_am_org_admin())
  with check (org_id = public.current_org_id() and public.i_am_org_admin());

create policy ones_own_only on public.signatures
  for all to authenticated
  using (org_id = public.current_org_id() and user_id = auth.uid())
  with check (org_id = public.current_org_id() and user_id = auth.uid());

create policy org_members_read on public.clients
  for select to authenticated
  using (org_id = public.current_org_id());

-- Whoever makes quotations for a client: the Owner of a request of theirs.
create policy owners_add on public.clients
  for insert to authenticated
  with check (
    org_id = public.current_org_id()
    and exists (
      select 1 from public.tenders t
      where t.org_id = clients.org_id and t.owner_user_id = auth.uid()
        and lower(btrim(t.client_name)) = lower(btrim(clients.name))
    )
  );
create policy owners_change on public.clients
  for update to authenticated
  using (
    org_id = public.current_org_id()
    and exists (
      select 1 from public.tenders t
      where t.org_id = clients.org_id and t.owner_user_id = auth.uid()
        and lower(btrim(t.client_name)) = lower(btrim(clients.name))
    )
  )
  with check (org_id = public.current_org_id());

create policy owners_read on public.quotations
  for select to authenticated
  using (
    org_id = public.current_org_id()
    and exists (
      select 1 from public.tenders t
      where t.id = quotations.tender_id and t.org_id = quotations.org_id
        and t.owner_user_id = auth.uid()
    )
  );
create policy owners_add on public.quotations
  for insert to authenticated
  with check (
    org_id = public.current_org_id()
    and exists (
      select 1 from public.tenders t
      where t.id = quotations.tender_id and t.org_id = quotations.org_id
        and t.owner_user_id = auth.uid()
    )
  );
create policy owners_change_a_draft on public.quotations
  for update to authenticated
  using (
    org_id = public.current_org_id()
    and sent_at is null
    and exists (
      select 1 from public.tenders t
      where t.id = quotations.tender_id and t.org_id = quotations.org_id
        and t.owner_user_id = auth.uid()
    )
  )
  with check (org_id = public.current_org_id());
create policy owners_delete_a_draft on public.quotations
  for delete to authenticated
  using (
    org_id = public.current_org_id()
    and sent_at is null
    and exists (
      select 1 from public.tenders t
      where t.id = quotations.tender_id and t.org_id = quotations.org_id
        and t.owner_user_id = auth.uid()
    )
  );

-- Goes by the quotation, whose own policy is asked by the read inside this one.
create policy owners_read on public.quotation_lines
  for select to authenticated
  using (
    org_id = public.current_org_id()
    and exists (
      select 1 from public.quotations q
      where q.id = quotation_lines.quotation_id and q.org_id = quotation_lines.org_id
    )
  );

revoke all on table
  public.document_counters, public.org_paper_details, public.org_stamps, public.signatures,
  public.clients, public.quotations, public.quotation_lines
from anon, authenticated;

grant select, insert, update on table public.org_paper_details to authenticated;
grant select, insert, update, delete on table public.org_stamps, public.signatures to authenticated;
grant select on table public.clients, public.quotations, public.quotation_lines to authenticated;
grant insert (org_id, name, legal_name, address, tax_number, branch),
  update (legal_name, address, tax_number, branch) on table public.clients to authenticated;
grant insert (org_id, tender_id, discount, good_until, note, vat, request_client),
  update (discount, good_until, note, vat, request_client), delete on table public.quotations to authenticated;
grant select, insert, update, delete on table
  public.document_counters, public.org_paper_details, public.org_stamps, public.signatures,
  public.clients, public.quotations, public.quotation_lines
to service_role;

-- ---------------------------------------------------------------------------------
-- Objects
-- ---------------------------------------------------------------------------------
--
-- `{org}/logo/…`, `{org}/stamp/…` and `{org}/signatures/{person}/…`, in a bucket of their own
-- because fewer people may read them than may read an image. There is no `update`, so a
-- picture is changed by adding another.

do $$
declare
  -- 5 MB, and the two types a PDF can hold. Kept in step by hand with src/lib/papers/pictures.ts.
  largest constant bigint := 5242880;
  types constant text[] := array['image/png', 'image/jpeg'];
begin
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('papers', 'papers', false, largest, types)
  on conflict do nothing;

  if not exists (
    select 1 from storage.buckets b
    where b.id = 'papers' and b.name = 'papers' and b.public = false
      and b.file_size_limit = largest
      and b.allowed_mime_types @> types and b.allowed_mime_types <@ types
  ) then
    raise exception 'A storage bucket called "papers" already exists with other settings. Nothing was changed. Look at what it holds before going on.';
  end if;
end
$$;

-- In use: a row names it, or a quotation was sent with it.
create function public.paper_picture_is_kept(path text)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (select 1 from org_paper_details d where d.logo_path = path)
    or exists (select 1 from org_stamps s where s.storage_path = path)
    or exists (select 1 from signatures s where s.storage_path = path)
    or exists (select 1 from quotations q where q.company_logo_path = path)
$$;

create function public.may_change_paper_picture(path text)
returns boolean
language sql stable security definer set search_path = public, storage, pg_temp
as $$
  select coalesce(
    (storage.foldername(path))[1] = (select public.current_org_id())::text
    and case (storage.foldername(path))[2]
      when 'logo' then public.i_am_org_admin()
      when 'stamp' then public.i_am_org_admin()
      when 'signatures' then (storage.foldername(path))[3] = auth.uid()::text
      else false
    end,
    false
  )
$$;

create policy papers_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'papers'
    and (
      public.may_change_paper_picture(name)
      or (
        (storage.foldername(name))[1] = public.current_org_id()::text
        and (storage.foldername(name))[2] = 'logo'
      )
    )
  );
create policy papers_add on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'papers'
    and public.may_change_paper_picture(name)
    and not public.paper_picture_is_kept(name)
  );
create policy papers_remove on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'papers'
    and public.may_change_paper_picture(name)
    and not public.paper_picture_is_kept(name)
  );

-- The local image grants EXECUTE on a new function to every API role, so the floor is stated
-- as well as the ceiling. A trigger fires without its caller holding EXECUTE.
revoke all on function
  public.i_am_org_admin(), public.next_document_number(uuid, text, timestamptz),
  public.quotation_now(uuid), public.quotation_subtotal(jsonb), public.last_quotation_note(uuid),
  public.begin_quotation(), public.guard_quotation_discount(), public.keep_sent_quotation(),
  public.keep_sent_quotation_lines(), public.send_quotation(uuid, text, integer),
  public.count_client_change(), public.guard_quotation_client(),
  public.hold_request_client(uuid, uuid, text),
  public.paper_picture_is_kept(text), public.may_change_paper_picture(text)
from public, anon, authenticated, service_role;

grant execute on function
  public.i_am_org_admin(), public.quotation_now(uuid), public.last_quotation_note(uuid),
  public.send_quotation(uuid, text, integer), public.paper_picture_is_kept(text),
  public.may_change_paper_picture(text)
to authenticated;

select set_config('lock_timeout', current_setting('before_papers.lock_timeout'), false);
-- The saved value is emptied, so nothing of it stays on a connection that is used again.
select set_config('before_papers.lock_timeout', '', false);

notify pgrst, 'reload schema';
