-- A Purchase Order: won Items of one Tender, bought from one supplier (ADR-0042, ADR-0048).
-- This file only adds.
--
-- A line is copied from the Selected Quote when the order is first saved, and says by itself
-- what was offered and what is ordered. The supplier, the company and the buyer are read live
-- until `send_purchase_order` copies them down. Nothing here writes to a Quote or an Item.
--
-- The numbers, the company's details and the pictures are the ones of 20270101040000.

select set_config('before_orders.lock_timeout', current_setting('lock_timeout'), false);
set lock_timeout = '3s';

alter table public.plans add column purchasing boolean not null default false;
update public.plans set purchasing = true where id = 'paid';

comment on column public.plans.purchasing is
  'Whether a Purchase Order may be raised. Without it the ones there are stay readable (ADR-0042).';

-- ---------------------------------------------------------------------------------
-- What a paper says of a supplier
-- ---------------------------------------------------------------------------------

alter table public.suppliers
  add column legal_name     text not null default '',
  add column address        text not null default '',
  add column tax_number     text not null default '',
  add column branch         text not null default '',
  add column contact_person text not null default '',
  add column phone          text not null default '',
  add column email          text not null default '',
  -- Counts the changes of these, as a client's do.
  add column version        integer not null default 1,
  add constraint suppliers_paper_details_are_short check (
    char_length(legal_name) <= 200 and char_length(address) <= 500
    and char_length(tax_number) <= 40 and char_length(branch) <= 80
    and char_length(contact_person) <= 200 and char_length(phone) <= 80
    and char_length(email) <= 200
  );

create trigger suppliers_count_changes
  before update on public.suppliers
  for each row execute function public.count_client_change();

-- Who may see a supplier is unchanged. Its details are changed by whoever orders from it: the
-- Owner of a request with a Quote of theirs.
create policy suppliers_changed_by_an_owner on public.suppliers
  as restrictive for update to authenticated
  using (
    id in (
      select q.supplier_id from public.quotes q
      where q.tender_item_id in (select public.items_i_own())
    )
  );

grant select (legal_name, address, tax_number, branch, contact_person, phone, email, version),
  update (legal_name, address, tax_number, branch, contact_person, phone, email)
on table public.suppliers to authenticated;

-- ---------------------------------------------------------------------------------
-- The order and its lines
-- ---------------------------------------------------------------------------------

create table public.purchase_orders (
  id                  uuid primary key default gen_random_uuid(),
  org_id              uuid not null references public.orgs(id),
  tender_id           uuid not null,
  supplier_id         uuid not null,
  created_by_user_id  uuid not null,
  created_at          timestamptz not null default now(),

  number              text not null,
  ordered_on          date not null,
  currency            text not null,

  -- What its Owner types.
  deliver_by          date,
  supplier_reference  text not null default '',
  note                text not null default '',
  delivery_place      text not null default '',
  vat                 text not null,
  -- Hundredths of a per cent, as on a quotation.
  vat_rate            integer not null default 700,
  -- Counts the changes of a draft, its lines included, as on a quotation.
  version             integer not null default 1,

  -- Written once, by `send_purchase_order`.
  sent_at             timestamptz,
  buyer_name          text,
  supplier_name       text,
  supplier_address    text,
  supplier_tax_number text,
  supplier_branch     text,
  company_name_th     text,
  company_name_en     text,
  company_address_th  text,
  company_address_en  text,
  company_tax_number  text,
  company_branch      text,
  company_logo_path   text,

  constraint purchase_orders_org_and_number_key unique (org_id, number),
  constraint purchase_orders_org_tender_and_id_key unique (org_id, tender_id, id),
  constraint purchase_orders_tender_id_fkey
    foreign key (org_id, tender_id) references public.tenders (org_id, id) on delete cascade,
  constraint purchase_orders_supplier_id_fkey
    foreign key (org_id, supplier_id) references public.suppliers (org_id, id),
  constraint purchase_orders_created_by_membership_fkey
    foreign key (org_id, created_by_user_id) references public.memberships (org_id, user_id),

  constraint purchase_orders_words_are_short check (
    char_length(supplier_reference) <= 200 and char_length(note) <= 2000
    and char_length(delivery_place) <= 500
  ),
  constraint purchase_orders_vat_is_known check (vat in ('before', 'included', 'none')),
  constraint purchase_orders_vat_rate_is_a_rate check (vat_rate between 0 and 10000),
  constraint purchase_orders_sent_says_who check (
    (sent_at is null) = (buyer_name is null) and (sent_at is null) = (supplier_name is null)
  )
);

comment on table public.purchase_orders is
  'One order to one supplier under one Tender. A sent one never changes (ADR-0042, ADR-0048). Written by the Tender''s Owner.';

create index purchase_orders_tender_idx on public.purchase_orders (org_id, tender_id);
create index purchase_orders_supplier_idx on public.purchase_orders (org_id, supplier_id);

create table public.purchase_lines (
  org_id            uuid not null,
  tender_id         uuid not null,
  purchase_order_id uuid not null,
  line              integer not null,

  -- Where it came from. Emptied when that is deleted, and the copy below stays.
  tender_item_id    uuid,
  quote_id          uuid,

  product_name      text not null,
  unit              text not null,
  offered_price     numeric(14,4) not null,
  -- The Quote's own frozen applied rate into the Tender's Reporting Currency, never a fresh one.
  fx_rate_applied   numeric(18,8) not null,

  quantity          numeric(14,3) not null,
  unit_price        numeric(14,4) not null,

  primary key (org_id, purchase_order_id, line),
  constraint purchase_lines_purchase_order_id_fkey
    foreign key (org_id, tender_id, purchase_order_id)
    references public.purchase_orders (org_id, tender_id, id) on delete cascade,
  constraint purchase_lines_tender_item_id_fkey
    foreign key (org_id, tender_item_id) references public.tender_items (org_id, id)
    on delete set null (tender_item_id),
  constraint purchase_lines_quote_id_fkey
    foreign key (org_id, quote_id) references public.quotes (org_id, id)
    on delete set null (quote_id),
  constraint purchase_lines_quantity_is_something check (quantity > 0),
  constraint purchase_lines_price_is_not_negative check (unit_price >= 0)
);

comment on table public.purchase_lines is
  'A won Item on a Purchase Order: what was offered, and what is ordered. Never written back to the Quote or the Landed Cost.';

-- An Item is ordered once, also by two saves at the same moment.
create unique index purchase_lines_item_is_ordered_once
  on public.purchase_lines (org_id, tender_item_id);
create index purchase_lines_quote_idx on public.purchase_lines (org_id, quote_id);

-- ---------------------------------------------------------------------------------
-- What an order says now
-- ---------------------------------------------------------------------------------

-- Who it is from and to. No client, Tender, selling price or Landed Cost is named in this
-- file's answers, so none can end up on the paper.
create function public.purchase_parties(org uuid, tender uuid, supplier uuid)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'buyer', u.name,
    'supplier', jsonb_build_object(
      'name', coalesce(nullif(s.legal_name, ''), s.name), 'address', s.address,
      'tax_number', s.tax_number, 'branch', s.branch
    ),
    'company', jsonb_build_object(
      'name_th', coalesce(d.name_th, ''), 'name_en', coalesce(d.name_en, ''),
      'address_th', coalesce(d.address_th, ''), 'address_en', coalesce(d.address_en, ''),
      'tax_number', coalesce(d.tax_number, ''), 'branch', coalesce(d.branch, ''),
      'logo_path', d.logo_path
    )
  )
  from tenders t
  join users u on u.id = t.owner_user_id
  join suppliers s on s.id = supplier and s.org_id = t.org_id
  left join org_paper_details d on d.org_id = t.org_id
  where t.id = tender and t.org_id = org
$$;

-- A mark of what the order is made from: who it is from and to, in which currency, and the price
-- that each Item was won with. What is typed has the order's `version`. The same before the first
-- save and after it.
create function public.purchase_mark(supplier uuid, currency text, parties jsonb, lines jsonb)
returns text
language sql immutable set search_path = public, pg_temp
as $$
  select md5(jsonb_build_array(supplier, currency, parties, coalesce(jsonb_agg(
    jsonb_build_array(
      l.says -> 'item_id', l.says -> 'quote_id', l.says -> 'name', l.says -> 'unit',
      l.says -> 'price', l.says -> 'rate'
    )
    order by l.n
  ), '[]'::jsonb))::text)
  from jsonb_array_elements(lines) with ordinality as l (says, n)
$$;

-- The names that a Tender's client goes by, for the page to warn of in what is typed for the
-- supplier: on the request, on its papers, and on the quotations that were sent.
create function public.tender_client_names(org uuid, tender uuid)
returns text[]
language sql stable security definer set search_path = public, pg_temp
as $$
  select array(
    select t.client_name from tenders t where t.id = tender and t.org_id = org
    union
    select c.legal_name from tenders t
    join clients c on c.org_id = t.org_id and lower(btrim(c.name)) = lower(btrim(t.client_name))
    where t.id = tender and t.org_id = org and c.legal_name <> ''
    union
    select unnest(array[q.request_client, q.client_name]) from quotations q
    where q.tender_id = tender and q.org_id = org and q.sent_at is not null
    order by 1
  )
$$;

-- A mark of what the boxes of a new order are filled in from, which the order then has in its
-- Owner's words: the quantity and the unit that the client asked for, and the days it takes.
create function public.purchase_source(lines jsonb)
returns text
language sql immutable set search_path = public, pg_temp
as $$
  select md5(coalesce(jsonb_agg(
    jsonb_build_array(
      l.says -> 'item_id', l.says -> 'quantity', l.says -> 'asked_unit',
      l.says -> 'lead_time_days'
    )
    order by l.n
  ), '[]'::jsonb)::text)
  from jsonb_array_elements(lines) with ordinality as l (says, n)
$$;

-- What is still to be ordered on a Tender, by supplier and currency, and the won Items that have
-- no price chosen to order them at. Worked out on every read. Null for everybody but the Tender's
-- Owner, and empty on a plan without purchasing.
create function public.purchasing_now(tender uuid)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  with its as (
    select t.id, t.org_id, p.purchasing
    from tenders t
    join orgs o on o.id = t.org_id
    join plans p on p.id = o.plan_id
    where t.id = tender
      and t.org_id = (select public.current_org_id())
      and t.owner_user_id = auth.uid()
  ), won as (
    select i.*
    from its
    join tender_items i on i.tender_id = its.id and i.org_id = its.org_id
    where its.purchasing
      and i.outcome = 'won'
      and not exists (
        select 1 from purchase_lines l where l.org_id = i.org_id and l.tender_item_id = i.id
      )
  ), owed as (
    select i.id, i.ordinal, i.org_id, i.quantity, i.unit as asked_unit,
      q.id as quote_id, q.supplier_id, q.currency, q.unit_price, q.fx_rate_applied,
      q.quoted_unit, q.lead_time_days,
      case when q.match_type = 'alternative' then q.alternative_product_name else i.product_name
      end as name
    from won i
    join quotes q
      on q.id = i.selected_quote_id and q.tender_item_id = i.id and q.org_id = i.org_id
  ), grouped as (
    select o.org_id, o.supplier_id, o.currency,
      row_number() over (order by min(o.ordinal), o.supplier_id, o.currency) as place,
      jsonb_agg(
        jsonb_build_object(
          'item_id', o.id, 'name', o.name, 'quantity', o.quantity, 'unit', o.quoted_unit,
          'asked_unit', o.asked_unit, 'price', o.unit_price, 'lead_time_days', o.lead_time_days,
          'quote_id', o.quote_id, 'rate', o.fx_rate_applied
        ) order by o.ordinal, o.id
      ) as lines
    from owed o
    group by o.org_id, o.supplier_id, o.currency
  )
  select jsonb_build_object('without_price', coalesce((
    select jsonb_agg(w.id order by w.ordinal, w.id)
    from won w
    where w.selected_quote_id is null
  ), '[]'::jsonb), 'groups', coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'supplier_id', g.supplier_id, 'supplier', s.name, 'currency', g.currency,
        'lines', g.lines, 'parties', says.parties,
        'mark', public.purchase_mark(g.supplier_id, g.currency, says.parties, g.lines),
        'client_names', public.tender_client_names(g.org_id, tender),
        'source', public.purchase_source(g.lines)
      ) order by g.place
    )
    from grouped g
    join suppliers s on s.id = g.supplier_id and s.org_id = g.org_id
    cross join lateral (
      select public.purchase_parties(g.org_id, tender, g.supplier_id) as parties
    ) says
  ), '[]'::jsonb))
  from its
$$;

-- Every line is still what its Item was won with: nobody has taken back the win, chosen
-- another price, or corrected that one or the rate it was costed with.
create function public.purchase_order_stands(purchase_order uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select not exists (
    select 1
    from purchase_lines l
    join purchase_orders o on o.id = l.purchase_order_id and o.org_id = l.org_id
    left join tender_items i on i.id = l.tender_item_id and i.org_id = l.org_id
    left join quotes q on q.id = l.quote_id and q.org_id = l.org_id
    where o.id = purchase_order
      and (
        i.outcome, i.selected_quote_id, q.supplier_id, q.currency, q.unit_price,
        q.fx_rate_applied, q.quoted_unit,
        case when q.match_type = 'alternative' then q.alternative_product_name
          else i.product_name end
      ) is distinct from (
        'won', l.quote_id, o.supplier_id, o.currency, l.offered_price,
        l.fx_rate_applied, l.unit, l.product_name
      )
  )
$$;

-- What is not on a draft's own rows. Null for everybody but the Tender's Owner.
create function public.purchase_order_now(purchase_order uuid)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'parties', says.parties,
    'mark', public.purchase_mark(o.supplier_id, o.currency, says.parties, (
      select coalesce(jsonb_agg(
        jsonb_build_object(
          'item_id', l.tender_item_id, 'quote_id', l.quote_id, 'name', l.product_name,
          'unit', l.unit, 'price', l.offered_price, 'rate', l.fx_rate_applied
        ) order by l.line
      ), '[]'::jsonb)
      from purchase_lines l where l.purchase_order_id = o.id and l.org_id = o.org_id
    )),
    'stands', public.purchase_order_stands(o.id),
    'client_names', public.tender_client_names(o.org_id, o.tender_id)
  )
  from purchase_orders o
  join tenders t on t.id = o.tender_id and t.org_id = o.org_id
  cross join lateral (
    select public.purchase_parties(o.org_id, o.tender_id, o.supplier_id) as parties
  ) says
  where o.id = purchase_order
    and o.org_id = (select public.current_org_id())
    and t.owner_user_id = auth.uid()
$$;

-- ---------------------------------------------------------------------------------
-- Writing one
-- ---------------------------------------------------------------------------------

-- The number, the day and the author are the database's to say. Raising one is what the plan
-- is asked about, and nothing after it.
create function public.begin_purchase_order()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
declare
  given record;
begin
  if not exists (
    select 1 from orgs o join plans p on p.id = o.plan_id
    where o.id = new.org_id and p.purchasing
  ) then
    raise exception using errcode = '23514', message = 'the plan has no purchasing';
  end if;

  select * into given from public.next_document_number(new.org_id, 'PO', now());

  new.number := given.given_number;
  new.ordered_on := given.given_day;
  new.created_at := now();
  new.created_by_user_id := coalesce(auth.uid(), new.created_by_user_id);
  new.vat := coalesce(new.vat, case when new.currency = 'THB' then 'before' else 'none' end);
  new.sent_at := null;

  return new;
end
$$;

create trigger purchase_orders_begin
  before insert on public.purchase_orders
  for each row execute function public.begin_purchase_order();

-- For every role, the service role included: the supplier has it.
create function public.keep_sent_purchase_order()
returns trigger language plpgsql
set search_path = public, pg_temp
as $$
begin
  if old.sent_at is not null then
    raise exception using errcode = '42501', message = 'a sent order is kept as it was sent';
  end if;

  if tg_op = 'DELETE' then return old; end if;

  if (new.id, new.org_id, new.tender_id, new.supplier_id, new.number, new.ordered_on,
      new.currency, new.created_by_user_id, new.created_at)
    is distinct from
    (old.id, old.org_id, old.tender_id, old.supplier_id, old.number, old.ordered_on,
      old.currency, old.created_by_user_id, old.created_at)
  then
    raise exception using errcode = '42501',
      message = 'an order keeps its number, its supplier and its Tender';
  end if;

  new.version := old.version + 1;

  return new;
end
$$;

create trigger purchase_orders_keep_sent
  before update or delete on public.purchase_orders
  for each row execute function public.keep_sent_purchase_order();

-- A line names an Item, and the database fills in the rest from its Selected Quote. Anything
-- but a won Item of this Tender, chosen from this supplier in this currency, is refused to
-- every role. The Item and the Quote are held until the order is saved.
create function public.begin_purchase_line()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
declare
  its     purchase_orders;
  offered record;
begin
  select * into its from purchase_orders o
  where o.id = new.purchase_order_id and o.org_id = new.org_id
  for update;

  if its.sent_at is not null then
    raise exception using errcode = '42501', message = 'a sent order is kept as it was sent';
  end if;

  select q.id, q.unit_price, q.quoted_unit, q.fx_rate_applied,
    case when q.match_type = 'alternative' then q.alternative_product_name else i.product_name
    end as name
  into offered
  from tender_items i
  join quotes q
    on q.id = i.selected_quote_id and q.tender_item_id = i.id and q.org_id = i.org_id
  where i.id = new.tender_item_id
    and i.org_id = its.org_id and i.tender_id = its.tender_id
    and i.outcome = 'won'
    and q.supplier_id = its.supplier_id and q.currency = its.currency
  for share of i, q;

  if not found then
    raise exception using errcode = '23514', message = 'this Item is not to be ordered here';
  end if;

  new.tender_id := its.tender_id;
  new.quote_id := offered.id;
  new.product_name := offered.name;
  new.unit := offered.quoted_unit;
  new.offered_price := offered.unit_price;
  new.fx_rate_applied := offered.fx_rate_applied;
  new.unit_price := coalesce(new.unit_price, offered.unit_price);

  return new;
end
$$;

create trigger purchase_lines_begin
  before insert on public.purchase_lines
  for each row execute function public.begin_purchase_line();

-- On a draft the quantity and the price can change. What a line points back to may always be
-- deleted, and then only the pointer goes.
create function public.keep_purchase_line()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
declare
  free text[] := array['tender_item_id', 'quote_id'];
begin
  if not exists (
    select 1 from purchase_orders o
    where o.id = old.purchase_order_id and o.org_id = old.org_id and o.sent_at is not null
  ) then
    free := free || array['quantity', 'unit_price'];
    if tg_op = 'DELETE' then return old; end if;
  end if;

  if tg_op = 'DELETE'
    or to_jsonb(new) - free is distinct from to_jsonb(old) - free
    or (new.tender_item_id is not null and new.tender_item_id is distinct from old.tender_item_id)
    or (new.quote_id is not null and new.quote_id is distinct from old.quote_id)
  then
    raise exception using errcode = '42501', message = 'a line is kept as it was ordered';
  end if;

  return new;
end
$$;

create trigger purchase_lines_keep
  before update or delete on public.purchase_lines
  for each row execute function public.keep_purchase_line();

-- The one way a member writes an order: its words, and the quantity and the price of each line.
-- Without `purchase_order` it is the first save, which takes the supplier and the currency from
-- the first Item, and is refused where `shown` and `source` are not the marks of what was taken:
-- the page was filled in from that, and the terms typed for it. After that `known` is the version
-- that they were typed over. All of it is saved or none, the number included.
create function public.save_purchase_order(
  tender uuid, purchase_order uuid, known integer, shown text, source text, terms jsonb, lines jsonb
)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  org     uuid;
  saved   uuid;
  changes integer;
begin
  select t.org_id into org
  from tenders t
  where t.id = tender
    and t.org_id = (select public.current_org_id())
    and t.owner_user_id = auth.uid();

  if org is null then
    raise exception using errcode = '42501', message = 'an order is its Tender''s Owner''s';
  end if;

  if purchase_order is null then
    insert into purchase_orders
      (org_id, tender_id, supplier_id, currency, created_by_user_id, number, ordered_on,
       deliver_by, supplier_reference, note, delivery_place, vat)
    select org, tender, q.supplier_id, q.currency, auth.uid(), '', current_date,
      (terms ->> 'deliver_by')::date, terms ->> 'supplier_reference', terms ->> 'note',
      terms ->> 'delivery_place', terms ->> 'vat'
    from tender_items i
    join quotes q on q.id = i.selected_quote_id and q.tender_item_id = i.id
    where i.id = (lines -> 0 ->> 'item_id')::uuid and i.org_id = org and i.tender_id = tender
    returning id, version into saved, changes;

    if saved is null then
      raise exception using errcode = '23514', message = 'this Item is not to be ordered here';
    end if;

    insert into purchase_lines
      (org_id, tender_id, purchase_order_id, line, tender_item_id, quantity, unit_price)
    select org, tender, saved, l.n, (l.says ->> 'item_id')::uuid,
      (l.says ->> 'quantity')::numeric, (l.says ->> 'unit_price')::numeric
    from jsonb_array_elements(lines) with ordinality as l (says, n)
    order by l.n;

    -- The Items and their prices are held by now, so this is what the order says.
    if public.purchase_order_now(saved) ->> 'mark' is distinct from shown or source is distinct from (
      select public.purchase_source(jsonb_agg(
        jsonb_build_object(
          'item_id', i.id, 'quantity', i.quantity, 'asked_unit', i.unit,
          'lead_time_days', q.lead_time_days
        ) order by l.line
      ))
      from purchase_lines l
      join tender_items i on i.id = l.tender_item_id and i.org_id = l.org_id
      join quotes q on q.id = l.quote_id and q.org_id = l.org_id
      where l.purchase_order_id = saved and l.org_id = org
    ) then
      raise exception using errcode = '40001', message = 'this order has changed';
    end if;

    return jsonb_build_object('id', saved, 'version', changes);
  end if;

  update purchase_orders o set
    deliver_by = (terms ->> 'deliver_by')::date,
    supplier_reference = terms ->> 'supplier_reference',
    note = terms ->> 'note',
    delivery_place = terms ->> 'delivery_place',
    vat = terms ->> 'vat'
  where o.id = purchase_order and o.org_id = org and o.tender_id = tender and o.sent_at is null
    and o.version = known
  returning o.id, o.version into saved, changes;

  -- Changed, sent or deleted in another tab, or not the lines that are on it.
  if saved is null or jsonb_array_length(lines) <> (
    select count(*) from purchase_lines l where l.purchase_order_id = saved and l.org_id = org
  ) then
    raise exception using errcode = '40001', message = 'this order has changed';
  end if;

  update purchase_lines l set
    quantity = (typed.says ->> 'quantity')::numeric,
    unit_price = (typed.says ->> 'unit_price')::numeric
  from jsonb_array_elements(lines) with ordinality as typed (says, n)
  where l.purchase_order_id = saved and l.org_id = org and l.line = typed.n;

  return jsonb_build_object('id', saved, 'version', changes);
end
$$;

-- The Owner's record that it went out. It saves what the page has and marks that, in one step, so
-- nothing can come between. The answer is a word, and the draft as it was saved.
create function public.send_purchase_order(
  tender uuid, purchase_order uuid, known integer, shown text, source text, terms jsonb, lines jsonb
)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  kept jsonb;
  its  purchase_orders;
  live jsonb;
  says jsonb;
begin
  kept := public.save_purchase_order(tender, purchase_order, known, shown, source, terms, lines);

  select o.* into strict its from purchase_orders o where o.id = (kept ->> 'id')::uuid;

  -- Nobody takes a win back or corrects a price while this is being recorded.
  perform 1 from tender_items i
  where i.org_id = its.org_id and i.id in (
    select l.tender_item_id from purchase_lines l
    where l.purchase_order_id = its.id and l.org_id = its.org_id
  )
  order by i.id for share;
  perform 1 from quotes q
  where q.org_id = its.org_id and q.id in (
    select l.quote_id from purchase_lines l
    where l.purchase_order_id = its.id and l.org_id = its.org_id
  )
  order by q.id for share;

  live := public.purchase_order_now(its.id);

  if not (live ->> 'stands')::boolean then
    return kept || jsonb_build_object('answer', 'out_of_date');
  end if;
  if live ->> 'mark' is distinct from shown then
    return kept || jsonb_build_object('answer', 'changed');
  end if;

  says := live -> 'parties';

  update purchase_orders o set
    sent_at = now(),
    buyer_name = says ->> 'buyer',
    supplier_name = says #>> '{supplier,name}',
    supplier_address = says #>> '{supplier,address}',
    supplier_tax_number = says #>> '{supplier,tax_number}',
    supplier_branch = says #>> '{supplier,branch}',
    company_name_th = says #>> '{company,name_th}',
    company_name_en = says #>> '{company,name_en}',
    company_address_th = says #>> '{company,address_th}',
    company_address_en = says #>> '{company,address_en}',
    company_tax_number = says #>> '{company,tax_number}',
    company_branch = says #>> '{company,branch}',
    company_logo_path = says #>> '{company,logo_path}'
  where o.id = its.id;

  return jsonb_build_object('answer', 'sent');
end
$$;

-- ---------------------------------------------------------------------------------
-- Rows
-- ---------------------------------------------------------------------------------

alter table public.purchase_orders enable row level security;
alter table public.purchase_lines enable row level security;

-- The Owner reads every line. A colleague reads the ones made from a Quote of their own, and
-- through them the order they are on, as ADR-0042 has it.
create policy owners_and_sourcers_read on public.purchase_lines
  for select to authenticated
  using (
    org_id = public.current_org_id()
    and (
      exists (
        select 1 from public.tenders t
        where t.id = purchase_lines.tender_id and t.org_id = purchase_lines.org_id
          and t.owner_user_id = auth.uid()
      )
      or exists (
        select 1 from public.quotes q
        where q.id = purchase_lines.quote_id and q.org_id = purchase_lines.org_id
          and q.created_by_user_id = auth.uid()
      )
    )
  );

create policy owners_and_sourcers_read on public.purchase_orders
  for select to authenticated
  using (
    org_id = public.current_org_id()
    and (
      exists (
        select 1 from public.tenders t
        where t.id = purchase_orders.tender_id and t.org_id = purchase_orders.org_id
          and t.owner_user_id = auth.uid()
      )
      or exists (
        select 1 from public.purchase_lines l
        where l.purchase_order_id = purchase_orders.id and l.org_id = purchase_orders.org_id
      )
    )
  );

create policy owners_delete_a_draft on public.purchase_orders
  for delete to authenticated
  using (
    org_id = public.current_org_id()
    and sent_at is null
    and exists (
      select 1 from public.tenders t
      where t.id = purchase_orders.tender_id and t.org_id = purchase_orders.org_id
        and t.owner_user_id = auth.uid()
    )
  );

revoke all on table public.purchase_orders, public.purchase_lines from anon, authenticated;
grant select, delete on table public.purchase_orders to authenticated;
grant select on table public.purchase_lines to authenticated;
grant select, insert, update, delete on table public.purchase_orders, public.purchase_lines
to service_role;

-- The logo an order was sent with stays, as a sent quotation's does.
create function public.picture_is_on_an_order(path text)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (select 1 from purchase_orders o where o.company_logo_path = path)
$$;

create policy papers_on_an_order_stay on storage.objects
  as restrictive for delete to authenticated
  using (bucket_id <> 'papers' or not public.picture_is_on_an_order(name));

revoke all on function
  public.purchase_parties(uuid, uuid, uuid), public.purchase_mark(uuid, text, jsonb, jsonb),
  public.tender_client_names(uuid, uuid), public.purchase_source(jsonb),
  public.purchasing_now(uuid), public.purchase_order_stands(uuid),
  public.purchase_order_now(uuid),
  public.begin_purchase_order(), public.keep_sent_purchase_order(),
  public.begin_purchase_line(), public.keep_purchase_line(),
  public.save_purchase_order(uuid, uuid, integer, text, text, jsonb, jsonb),
  public.send_purchase_order(uuid, uuid, integer, text, text, jsonb, jsonb),
  public.picture_is_on_an_order(text)
from public, anon, authenticated, service_role;

grant execute on function
  public.purchasing_now(uuid), public.purchase_order_now(uuid),
  public.save_purchase_order(uuid, uuid, integer, text, text, jsonb, jsonb),
  public.send_purchase_order(uuid, uuid, integer, text, text, jsonb, jsonb),
  public.picture_is_on_an_order(text)
to authenticated;

select set_config('lock_timeout', current_setting('before_orders.lock_timeout'), false);
select set_config('before_orders.lock_timeout', '', false);

notify pgrst, 'reload schema';
