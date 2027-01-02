-- A client's PO, and the tax invoices made from it (ADR-0049). This file only adds.
--
-- What is invoiced is worked out from the issued invoices on every read, and is stored nowhere.
-- A draft follows the PO, the client and the company; `issue_tax_invoice` gives the number and
-- copies everything down. From then on nobody can change or delete it.

select set_config('before_invoices.lock_timeout', current_setting('lock_timeout'), false);
set lock_timeout = '3s';

-- ---------------------------------------------------------------------------------
-- Who may use all of this
-- ---------------------------------------------------------------------------------

-- The Org whose invoices the caller may use, or null. Every rule in this file asks here, and so
-- do the menu, the pages and the actions.
create function public.invoice_org_id()
returns uuid
language sql stable security definer set search_path = public, pg_temp
as $$
  select public.current_org_id() where public.i_am_org_admin()
$$;

-- ---------------------------------------------------------------------------------
-- What an invoice needs of the company and the client
-- ---------------------------------------------------------------------------------

-- A table of its own, because fewer people read it than read `org_paper_details`.
create table public.org_bank_details (
  org_id  uuid primary key references public.orgs(id),
  bank_th text not null default '',
  bank_en text not null default '',

  constraint org_bank_details_are_short check (
    char_length(bank_th) <= 500 and char_length(bank_en) <= 500
  )
);

comment on table public.org_bank_details is
  'Where a client pays the company, in lines as they are printed. An Org Admin writes it; whoever may use the invoices reads it.';

alter table public.clients
  add column payment_days integer,
  add column is_vat_registered boolean not null default true,
  add constraint clients_payment_days_are_days check (payment_days between 0 and 365),
  add constraint clients_org_and_id_key unique (org_id, id);

comment on column public.clients.payment_days is
  'How many days the client has to pay. Read and written through the invoice functions.';
comment on column public.clients.is_vat_registered is
  'Taken as true until a person says otherwise. Read and written through the invoice functions.';

-- Members go on reading what they read before, column by column.
revoke select on table public.clients from authenticated;
grant select (id, org_id, name, legal_name, address, tax_number, branch, version)
on table public.clients to authenticated;

-- ---------------------------------------------------------------------------------
-- The client's PO
-- ---------------------------------------------------------------------------------

create table public.client_pos (
  id                 uuid primary key default gen_random_uuid(),
  org_id             uuid not null references public.orgs(id),
  client_id          uuid not null,
  created_by_user_id uuid not null,
  created_at         timestamptz not null default now(),

  number             text not null,
  ordered_on         date not null,
  -- Hundredths of a per cent, as src/lib/price-sheet/price-sheet.ts has it. In THB, always.
  vat_rate           integer not null,
  -- The client's own file. None on a PO that was typed in.
  file_path          text,
  -- A client request it belongs to, when there is one. Not granted to anybody below.
  tender_id          uuid,
  version            integer not null default 1,

  constraint client_pos_org_and_id_key unique (org_id, id),
  constraint client_pos_client_id_fkey
    foreign key (org_id, client_id) references public.clients (org_id, id),
  constraint client_pos_created_by_membership_fkey
    foreign key (org_id, created_by_user_id) references public.memberships (org_id, user_id),
  constraint client_pos_tender_id_fkey
    foreign key (org_id, tender_id) references public.tenders (org_id, id)
    on delete set null (tender_id),

  constraint client_pos_number_is_text check (
    btrim(number) <> '' and char_length(number) <= 60 and number !~ '[[:cntrl:]]'
  ),
  constraint client_pos_vat_rate_is_known check (vat_rate in (0, 700)),
  constraint client_pos_file_is_its_own check (
    file_path ~ ('^' || org_id::text || '/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.pdf$')
  )
);

comment on table public.client_pos is
  'A PO a client sent, typed in or read from its file. It stands alone, or belongs to a client request (ADR-0049).';

-- The same number for the same client is one PO, also when two people save at once.
create unique index client_pos_one_for_a_number
  on public.client_pos (org_id, client_id, lower(btrim(number)));
create index client_pos_tender_idx on public.client_pos (org_id, tender_id);
create index client_pos_file_idx on public.client_pos (file_path);

create table public.client_po_lines (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null,
  client_po_id uuid not null,
  line         integer not null,
  -- The PO's own line number, as "10". Blank on one that was typed in.
  label        text not null default '',
  po_name      text not null default '',
  name_th      text not null,
  name_en      text not null default '',
  quantity     numeric(14,3) not null,
  unit         text not null,
  -- Before VAT.
  unit_price   numeric(14,4) not null,

  constraint client_po_lines_org_po_and_id_key unique (org_id, client_po_id, id),
  constraint client_po_lines_client_po_id_fkey
    foreign key (org_id, client_po_id) references public.client_pos (org_id, id),
  constraint client_po_lines_have_a_name check (btrim(name_th) <> '' and btrim(unit) <> ''),
  constraint client_po_lines_are_short check (
    char_length(label) <= 20 and char_length(po_name) <= 500 and char_length(name_th) <= 500
    and char_length(name_en) <= 500 and char_length(unit) <= 40
  ),
  constraint client_po_lines_quantity_is_something check (quantity > 0),
  constraint client_po_lines_price_is_not_negative check (unit_price >= 0)
);

comment on table public.client_po_lines is
  'What a client ordered, and the name it has on an invoice. Never below what is invoiced.';

-- The name somebody checked for the exact words of a PO, offered when those words come back.
create table public.item_names (
  org_id             uuid not null references public.orgs(id),
  po_name            text not null,
  name_th            text not null,
  name_en            text not null default '',
  checked_by_user_id uuid not null,
  checked_at         timestamptz not null default now(),

  primary key (org_id, po_name),
  constraint item_names_checked_by_membership_fkey
    foreign key (org_id, checked_by_user_id) references public.memberships (org_id, user_id)
);

comment on table public.item_names is
  'The Thai and English name a company uses for the words of a client''s PO. Written when a PO is saved.';

-- ---------------------------------------------------------------------------------
-- The tax invoice
-- ---------------------------------------------------------------------------------

create table public.tax_invoices (
  id                 uuid primary key default gen_random_uuid(),
  org_id             uuid not null references public.orgs(id),
  client_po_id       uuid not null,
  created_by_user_id uuid not null,
  created_at         timestamptz not null default now(),
  version            integer not null default 1,

  -- On a draft, what its person typed in place of the number offered. It takes none.
  number             text,
  invoiced_on        date not null,
  due_on             date not null,
  language           text not null default 'th',
  with_po_names      boolean not null default true,

  -- Written once, by `issue_tax_invoice`.
  issued_at          timestamptz,
  po_number          text,
  vat_rate           integer,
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
  bank_th            text,
  bank_en            text,

  constraint tax_invoices_org_po_and_id_key unique (org_id, client_po_id, id),
  constraint tax_invoices_client_po_id_fkey
    foreign key (org_id, client_po_id) references public.client_pos (org_id, id),
  constraint tax_invoices_created_by_membership_fkey
    foreign key (org_id, created_by_user_id) references public.memberships (org_id, user_id),

  constraint tax_invoices_number_is_text check (
    btrim(number) <> '' and number = btrim(number) and char_length(number) <= 40
    and number !~ '[[:cntrl:]]'
  ),
  constraint tax_invoices_due_after_its_date check (due_on >= invoiced_on),
  constraint tax_invoices_language_is_known check (language in ('th', 'en')),
  constraint tax_invoices_issued_says_all check (
    issued_at is null or num_nulls(
      number, po_number, vat_rate, client_name, client_address, client_tax_number, client_branch,
      company_name_th, company_name_en, company_address_th, company_address_en,
      company_tax_number, company_branch, bank_th, bank_en
    ) = 0
  )
);

comment on table public.tax_invoices is
  'A tax invoice for goods of one client PO. An issued one never changes and is never deleted (ADR-0049).';

create unique index tax_invoices_one_number on public.tax_invoices (org_id, lower(number))
  where issued_at is not null;
create unique index tax_invoices_one_draft on public.tax_invoices (org_id, client_po_id)
  where issued_at is null;

create table public.tax_invoice_lines (
  org_id            uuid not null,
  client_po_id      uuid not null,
  tax_invoice_id    uuid not null,
  client_po_line_id uuid not null,
  quantity          numeric(14,3) not null,

  -- Copied from the PO's line when the invoice is issued.
  line              integer,
  label             text,
  po_name           text,
  name_th           text,
  name_en           text,
  unit              text,
  unit_price        numeric(14,4),

  primary key (org_id, tax_invoice_id, client_po_line_id),
  constraint tax_invoice_lines_tax_invoice_id_fkey
    foreign key (org_id, client_po_id, tax_invoice_id)
    references public.tax_invoices (org_id, client_po_id, id) on delete cascade,
  constraint tax_invoice_lines_client_po_line_id_fkey
    foreign key (org_id, client_po_id, client_po_line_id)
    references public.client_po_lines (org_id, client_po_id, id) on delete cascade,
  constraint tax_invoice_lines_quantity_is_something check (quantity > 0)
);

comment on table public.tax_invoice_lines is
  'How much of a PO''s line is on a tax invoice. What it says is a copy, written once.';

create index tax_invoice_lines_po_line_idx
  on public.tax_invoice_lines (org_id, client_po_id, client_po_line_id);

-- ---------------------------------------------------------------------------------
-- The number
-- ---------------------------------------------------------------------------------

create table public.invoice_series (
  org_id      uuid not null references public.orgs(id),
  series      text not null,
  -- What its numbers begin with, before the year and the month.
  prefix      text not null,
  last_number integer not null,
  used_at     timestamptz not null default now(),

  primary key (org_id, series),
  constraint invoice_series_counts_from_one check (last_number >= 1)
);

comment on table public.invoice_series is
  'How far each series of a company''s invoice numbers has come. Moved only when an invoice is issued.';

-- Whether the count begins again each month is decided here and nowhere else. As it stands it
-- does. Without the month in this key it would go on from one month to the next.
create function public.invoice_series_key(prefix text, day date)
returns text
language sql immutable set search_path = public, pg_temp
as $$
  select prefix || to_char(day, 'YYMM')
$$;

-- Which details of the two sides a tax invoice cannot go without is decided here and nowhere else:
-- the word for what is missing, or null. The company's own branch is always asked for. A client
-- who is registered for VAT needs their tax number and their branch as well.
create function public.missing_on_tax_invoice(company jsonb, client jsonb)
returns text
language sql immutable set search_path = public, pg_temp
as $$
  select case
    when company ->> 'tax_number' = '' or company ->> 'branch' = ''
      or (company ->> 'name_th') || (company ->> 'name_en') = ''
      or (company ->> 'address_th') || (company ->> 'address_en') = ''
      then 'company_missing'
    when client ->> 'address' = ''
      or ((client ->> 'is_vat_registered')::boolean
        and (client ->> 'tax_number' = '' or client ->> 'branch' = ''))
      then 'client_missing'
  end
$$;

-- The next free number for a date: the series used last, or INV- in a company without one.
create function public.next_in_invoice_series(org uuid, day date)
returns table (series text, prefix text, counted integer, number text)
language sql stable security definer set search_path = public, pg_temp
as $$
  with last_used as (
    select coalesce((
      select s.prefix from invoice_series s where s.org_id = org
      order by s.used_at desc, s.series limit 1
    ), 'INV-') as prefix
  ), so_far as (
    select l.prefix, public.invoice_series_key(l.prefix, day) as series, coalesce((
      select s.last_number from invoice_series s
      where s.org_id = org and s.series = public.invoice_series_key(l.prefix, day)
    ), 0) as last_number
    from last_used l
  )
  select f.series, f.prefix, n.counted, written.number
  from so_far f
  cross join lateral generate_series(f.last_number + 1, f.last_number + 1000) as n (counted)
  cross join lateral (
    select f.prefix || to_char(day, 'YYMM')
      || lpad(n.counted::text, greatest(3, length(n.counted::text)), '0') as number
  ) written
  where not exists (
    select 1 from tax_invoices i
    where i.org_id = org and i.issued_at is not null and lower(i.number) = lower(written.number)
  )
  order by n.counted
  limit 1
$$;

-- What the page offers for a date. Nothing is taken by asking.
create function public.next_invoice_number(day date)
returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select n.number
  from (select public.invoice_org_id() as id) o
  cross join lateral public.next_in_invoice_series(o.id, day) n
  where o.id is not null
$$;

-- Gives an invoice its number, or null when the one typed is used already. Two people at the
-- same moment wait for one another here. A typed number of the usual form, with the month of the
-- date in it, moves its series on, and never back; any other is taken as it is.
create function public.take_invoice_number(org uuid, day date, typed text)
returns text
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  next   record;
  parts  text[];
begin
  perform pg_catalog.pg_advisory_xact_lock(22805, pg_catalog.hashtext(org::text));

  if typed is null then
    select * into strict next from public.next_in_invoice_series(org, day);

    insert into invoice_series as s (org_id, series, prefix, last_number)
    values (org, next.series, next.prefix, next.counted)
    on conflict (org_id, series) do update
      set last_number = excluded.last_number, used_at = clock_timestamp();

    return next.number;
  end if;

  if exists (
    select 1 from tax_invoices i
    where i.org_id = org and i.issued_at is not null and lower(i.number) = lower(typed)
  ) then
    return null;
  end if;

  parts := regexp_match(typed, '^(.*)' || to_char(day, 'YYMM') || '([0-9]{3,6})$');

  if parts[2]::integer >= 1 then
    insert into invoice_series as s (org_id, series, prefix, last_number, used_at)
    values (
      org, public.invoice_series_key(parts[1], day), parts[1], parts[2]::integer, clock_timestamp()
    )
    on conflict (org_id, series) do update
      set last_number = greatest(s.last_number, excluded.last_number), used_at = excluded.used_at;
  end if;

  return typed;
end
$$;

-- ---------------------------------------------------------------------------------
-- What holds for every role
-- ---------------------------------------------------------------------------------

-- How much of a PO's line is on issued invoices.
create function public.invoiced_quantity(client_po_line uuid)
returns numeric
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(sum(l.quantity), 0)
  from tax_invoice_lines l
  join tax_invoices i on i.id = l.tax_invoice_id and i.org_id = l.org_id
  where l.client_po_line_id = client_po_line and i.issued_at is not null
$$;

-- Once something is invoiced, the PO says what it said. The request it points to may still go.
create function public.keep_client_po()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
begin
  if (new.id, new.org_id, new.created_by_user_id, new.created_at)
    is distinct from (old.id, old.org_id, old.created_by_user_id, old.created_at)
  then
    raise exception using errcode = '42501', message = 'a PO stays in its organisation';
  end if;

  if (new.client_id, new.number, new.ordered_on, new.vat_rate, new.file_path)
      is distinct from (old.client_id, old.number, old.ordered_on, old.vat_rate, old.file_path)
    and exists (
      select 1 from tax_invoices i
      where i.client_po_id = old.id and i.org_id = old.org_id and i.issued_at is not null
    )
  then
    raise exception using errcode = '23514', message = 'this PO has been invoiced';
  end if;

  new.version := old.version + 1;

  return new;
end
$$;

create trigger client_pos_keep
  before update on public.client_pos
  for each row execute function public.keep_client_po();

-- A line cannot go below what is invoiced of it, be deleted then, or change its price. The PO is
-- held first, as it is while an invoice is issued, so neither can pass the other.
create function public.keep_client_po_line()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
declare
  invoiced numeric;
begin
  perform 1 from client_pos p where p.id = old.client_po_id and p.org_id = old.org_id for update;

  invoiced := public.invoiced_quantity(old.id);

  if tg_op = 'DELETE' then
    if invoiced > 0 then
      raise exception using errcode = '23514', message = 'this line has been invoiced';
    end if;

    return old;
  end if;

  if (new.id, new.org_id, new.client_po_id) is distinct from (old.id, old.org_id, old.client_po_id)
  then
    raise exception using errcode = '42501', message = 'a line stays on its PO';
  end if;

  if new.quantity < invoiced
    or (invoiced > 0 and (new.unit, new.unit_price) is distinct from (old.unit, old.unit_price))
  then
    raise exception using errcode = '23514', message = 'this line has been invoiced';
  end if;

  return new;
end
$$;

create trigger client_po_lines_keep
  before update or delete on public.client_po_lines
  for each row execute function public.keep_client_po_line();

-- An invoice begins as a draft and is issued once. Issuing copies its lines from the PO and is
-- refused where they come to more than was ordered, whoever asks. The PO is held meanwhile, so
-- of two people issuing the last goods the second finds them gone.
create function public.keep_tax_invoice()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    if new.issued_at is not null then
      raise exception using errcode = '42501', message = 'an invoice begins as a draft';
    end if;

    new.version := 1;

    return new;
  end if;

  if old.issued_at is not null then
    raise exception using errcode = '42501', message = 'an issued invoice is kept as it was issued';
  end if;

  if tg_op = 'DELETE' then return old; end if;

  if (new.id, new.org_id, new.client_po_id, new.created_by_user_id, new.created_at)
    is distinct from
    (old.id, old.org_id, old.client_po_id, old.created_by_user_id, old.created_at)
  then
    raise exception using errcode = '42501', message = 'an invoice stays on its PO';
  end if;

  new.version := old.version + 1;

  if new.issued_at is null then return new; end if;

  perform 1 from client_pos p where p.id = new.client_po_id and p.org_id = new.org_id for update;

  update tax_invoice_lines l set
    line = o.line, label = o.label, po_name = o.po_name, name_th = o.name_th,
    name_en = o.name_en, unit = o.unit, unit_price = o.unit_price
  from client_po_lines o
  where l.tax_invoice_id = new.id and l.org_id = new.org_id
    and o.id = l.client_po_line_id and o.org_id = l.org_id;

  if not found then
    raise exception using errcode = '23514', message = 'nothing is on this invoice';
  end if;

  if exists (
    select 1
    from tax_invoice_lines l
    join client_po_lines o on o.id = l.client_po_line_id and o.org_id = l.org_id
    where l.tax_invoice_id = new.id and l.org_id = new.org_id
      and public.invoiced_quantity(o.id) + l.quantity > o.quantity
  ) then
    raise exception using errcode = '23514', message = 'more than was ordered';
  end if;

  return new;
end
$$;

create trigger tax_invoices_keep
  before insert or update or delete on public.tax_invoices
  for each row execute function public.keep_tax_invoice();

-- The lines of an issued invoice are as final as the invoice. It is held while they are written,
-- so none is added while it is being issued.
create function public.keep_tax_invoice_line()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
declare
  its tax_invoice_lines := case when tg_op = 'INSERT' then new else old end;
begin
  perform 1 from tax_invoices i
  where i.id = its.tax_invoice_id and i.org_id = its.org_id and i.issued_at is not null
  for update;

  if found then
    raise exception using errcode = '42501', message = 'an issued invoice is kept as it was issued';
  end if;

  if tg_op = 'DELETE' then return old; end if;

  if tg_op = 'UPDATE' and (new.org_id, new.client_po_id, new.tax_invoice_id, new.client_po_line_id)
    is distinct from (old.org_id, old.client_po_id, old.tax_invoice_id, old.client_po_line_id)
  then
    raise exception using errcode = '42501', message = 'a line stays on its invoice';
  end if;

  return new;
end
$$;

create trigger tax_invoice_lines_keep
  before insert or update or delete on public.tax_invoice_lines
  for each row execute function public.keep_tax_invoice_line();

-- ---------------------------------------------------------------------------------
-- What the screens read
-- ---------------------------------------------------------------------------------

-- No supplier, cost or client request is named in this file's answers, so none can end up on a
-- screen or on the paper.

-- The saved clients, to choose one from.
create function public.invoice_clients()
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', c.id, 'name', coalesce(nullif(c.legal_name, ''), c.name), 'address', c.address,
      'tax_number', c.tax_number, 'branch', c.branch, 'payment_days', c.payment_days,
      'is_vat_registered', c.is_vat_registered, 'version', c.version
    ) order by lower(coalesce(nullif(c.legal_name, ''), c.name)), c.id
  ), '[]'::jsonb)
  from clients c
  where c.org_id = (select public.invoice_org_id())
$$;

-- The names checked before for these exact words.
create function public.known_item_names(names text[])
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(jsonb_object_agg(
    n.po_name, jsonb_build_object('name_th', n.name_th, 'name_en', n.name_en)
  ), '{}'::jsonb)
  from item_names n
  where n.org_id = (select public.invoice_org_id()) and n.po_name = any (names)
$$;

-- The POs with something left to invoice, those with a draft first, and the latest invoices.
-- Quantities and prices, never an amount: src/lib/papers/figures.ts works those out.
create function public.tax_invoice_start()
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  with mine as (
    select public.invoice_org_id() as org_id
  ), ordered as (
    select p.id, p.created_at, p.number, coalesce(nullif(c.legal_name, ''), c.name) as client,
      exists (
        select 1 from tax_invoices i where i.client_po_id = p.id and i.issued_at is null
      ) as has_draft,
      (
        select jsonb_agg(jsonb_build_object(
          'quantity', o.quantity, 'invoiced', public.invoiced_quantity(o.id),
          'unit_price', o.unit_price
        ) order by o.line, o.id)
        from client_po_lines o where o.client_po_id = p.id and o.org_id = p.org_id
      ) as lines,
      -- Each delivery by itself, as each was rounded by itself on its invoice.
      (
        select jsonb_agg(jsonb_build_object('quantity', l.quantity, 'unit_price', l.unit_price))
        from tax_invoice_lines l
        join tax_invoices i on i.id = l.tax_invoice_id and i.org_id = l.org_id
        where l.client_po_id = p.id and l.org_id = p.org_id and i.issued_at is not null
      ) as issued
    from mine
    join client_pos p on p.org_id = mine.org_id
    join clients c on c.id = p.client_id and c.org_id = p.org_id
    where exists (
      select 1 from client_po_lines o
      where o.client_po_id = p.id and o.org_id = p.org_id
        and o.quantity > public.invoiced_quantity(o.id)
    )
  ), latest as (
    select i.id, i.number, i.client_name, i.po_number, i.invoiced_on, i.issued_at, (
      select jsonb_agg(
        jsonb_build_object('quantity', l.quantity, 'unit_price', l.unit_price)
        order by l.line, l.client_po_line_id
      )
      from tax_invoice_lines l where l.tax_invoice_id = i.id and l.org_id = i.org_id
    ) as lines
    from mine
    join tax_invoices i on i.org_id = mine.org_id and i.issued_at is not null
    order by i.issued_at desc, i.id
    limit 20
  )
  select jsonb_build_object(
    'open', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', o.id, 'number', o.number, 'client', o.client, 'has_draft', o.has_draft,
        'lines', o.lines, 'issued', coalesce(o.issued, '[]'::jsonb)
      ) order by o.has_draft desc, o.created_at desc, o.id)
      from ordered o
    ), '[]'::jsonb),
    'latest', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', l.id, 'number', l.number, 'client', l.client_name, 'po_number', l.po_number,
        'invoiced_on', l.invoiced_on, 'lines', l.lines
      ) order by l.issued_at desc, l.id)
      from latest l
    ), '[]'::jsonb)
  )
  from mine where mine.org_id is not null
$$;

-- One PO: what was ordered, what is invoiced, its draft, and what an invoice would say now, with
-- a mark of all but the draft. Once something is issued the mark is another, so the same press
-- sent twice issues once. Null for a PO that is not there or not the caller's to use.
create function public.client_po_now(client_po uuid)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  with its as (
    select p.*, (now() at time zone o.timezone)::date as today
    from client_pos p
    join orgs o on o.id = p.org_id
    where p.id = client_po and p.org_id = (select public.invoice_org_id())
  ), ordered as (
    select o.*, public.invoiced_quantity(o.id) as invoiced
    from its join client_po_lines o on o.client_po_id = its.id and o.org_id = its.org_id
  ), paper as (
    select jsonb_build_object(
      'po_number', its.number,
      'vat_rate', its.vat_rate,
      'client', jsonb_build_object(
        'name', coalesce(nullif(c.legal_name, ''), c.name), 'address', c.address,
        'tax_number', c.tax_number, 'branch', c.branch,
        'is_vat_registered', c.is_vat_registered
      ),
      'company', jsonb_build_object(
        'name_th', coalesce(d.name_th, ''), 'name_en', coalesce(d.name_en, ''),
        'address_th', coalesce(d.address_th, ''), 'address_en', coalesce(d.address_en, ''),
        'tax_number', coalesce(d.tax_number, ''), 'branch', coalesce(d.branch, ''),
        'logo_path', d.logo_path
      ),
      'bank_th', coalesce(b.bank_th, ''), 'bank_en', coalesce(b.bank_en, ''),
      'lines', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', o.id, 'label', o.label, 'po_name', o.po_name, 'name_th', o.name_th,
          'name_en', o.name_en, 'unit', o.unit, 'unit_price', o.unit_price
        ) order by o.line, o.id)
        from ordered o
      ), '[]'::jsonb),
      'quantities', coalesce((
        select jsonb_object_agg(
          o.id, jsonb_build_object('ordered', o.quantity, 'invoiced', o.invoiced)
        )
        from ordered o
      ), '{}'::jsonb)
    ) as says, c.id as client_id, c.version as client_version, c.payment_days
    from its
    join clients c on c.id = its.client_id and c.org_id = its.org_id
    left join org_paper_details d on d.org_id = its.org_id
    left join org_bank_details b on b.org_id = its.org_id
  )
  select paper.says || jsonb_build_object(
    'mark', md5(paper.says::text),
    'id', its.id,
    'version', its.version,
    'ordered_on', its.ordered_on,
    'has_file', its.file_path is not null,
    'today', its.today,
    'client_id', paper.client_id,
    'client_version', paper.client_version,
    'payment_days', paper.payment_days,
    'draft', (
      select jsonb_build_object(
        'id', i.id, 'version', i.version, 'number', i.number, 'invoiced_on', i.invoiced_on,
        'due_on', i.due_on, 'language', i.language, 'with_po_names', i.with_po_names,
        'quantities', coalesce((
          select jsonb_object_agg(l.client_po_line_id, l.quantity)
          from tax_invoice_lines l where l.tax_invoice_id = i.id and l.org_id = i.org_id
        ), '{}'::jsonb)
      )
      from tax_invoices i
      where i.client_po_id = its.id and i.org_id = its.org_id and i.issued_at is null
    )
  )
  from its cross join paper
$$;

-- ---------------------------------------------------------------------------------
-- What the screens write
-- ---------------------------------------------------------------------------------

-- Saves what the company's papers say of it and where its clients pay, both or neither. `known` is
-- what the form was given to begin with: where that is no longer what is stored, nothing is saved.
-- The caller's own rights hold in here, and only an Org Admin has them. The answer is a word.
create function public.save_company_details(known jsonb, says jsonb)
returns text
language plpgsql volatile set search_path = public, pg_temp
as $$
declare
  org    uuid := public.current_org_id();
  stored jsonb;
begin
  -- Whoever comes second waits here, and then finds what the first one saved.
  insert into org_paper_details (org_id) values (org) on conflict (org_id) do nothing;
  insert into org_bank_details (org_id) values (org) on conflict (org_id) do nothing;
  perform 1 from org_paper_details d where d.org_id = org for update;

  select jsonb_build_object(
    'name_th', d.name_th, 'name_en', d.name_en, 'address_th', d.address_th,
    'address_en', d.address_en, 'tax_number', d.tax_number, 'branch', d.branch,
    'bank_th', b.bank_th, 'bank_en', b.bank_en
  ) into strict stored
  from org_paper_details d join org_bank_details b on b.org_id = d.org_id
  where d.org_id = org;

  if known is distinct from stored then
    return 'changed';
  end if;

  update org_paper_details d set
    name_th = btrim(says ->> 'name_th'), name_en = btrim(says ->> 'name_en'),
    address_th = btrim(says ->> 'address_th'), address_en = btrim(says ->> 'address_en'),
    tax_number = btrim(says ->> 'tax_number'), branch = btrim(says ->> 'branch')
  where d.org_id = org;
  update org_bank_details b set
    bank_th = btrim(says ->> 'bank_th'), bank_en = btrim(says ->> 'bank_en')
  where b.org_id = org;

  return 'saved';
end
$$;

-- Adds a client, or corrects what a paper says of one. `known` is the version that was on the
-- page. The answer is a word.
create function public.save_invoice_client(client uuid, known integer, says jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  org   uuid := public.invoice_org_id();
  saved uuid;
begin
  if org is null then
    raise exception using errcode = '42501', message = 'not yours to change';
  end if;

  if client is null then
    insert into clients
      (org_id, name, legal_name, address, tax_number, branch, payment_days, is_vat_registered)
    values (
      org, btrim(says ->> 'name'), btrim(says ->> 'name'), btrim(says ->> 'address'),
      btrim(says ->> 'tax_number'), btrim(says ->> 'branch'), (says ->> 'payment_days')::integer,
      (says ->> 'is_vat_registered')::boolean
    )
    on conflict (org_id, lower(btrim(name))) do nothing
    returning id into saved;

    return jsonb_build_object(
      'answer', case when saved is null then 'taken' else 'saved' end, 'id', saved
    );
  end if;

  update clients c set
    legal_name = btrim(says ->> 'name'), address = btrim(says ->> 'address'),
    tax_number = btrim(says ->> 'tax_number'), branch = btrim(says ->> 'branch'),
    payment_days = (says ->> 'payment_days')::integer,
    is_vat_registered = (says ->> 'is_vat_registered')::boolean
  where c.id = client and c.org_id = org and c.version = known
  returning c.id into saved;

  return jsonb_build_object(
    'answer', case when saved is null then 'changed' else 'saved' end, 'id', saved
  );
end
$$;

-- Saves a PO with its lines and remembers the names that were checked. A new one with the number
-- of one that is there answers `already`, with the one that is there. After the first invoice
-- only the names may change.
create function public.save_client_po(client_po uuid, known integer, says jsonb, lines jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  org   uuid := public.invoice_org_id();
  saved uuid;
  its   client_pos;
begin
  if org is null then
    raise exception using errcode = '42501', message = 'not yours to change';
  end if;

  -- Whoever does not read the requests cannot point at one.
  if says ->> 'tender_id' is not null and not exists (
    select 1 from tenders t
    where t.id = (says ->> 'tender_id')::uuid and t.org_id = org
      and t.org_id = public.current_org_id()
  ) then
    raise exception using errcode = '42501', message = 'not a request of yours';
  end if;

  if client_po is null then
    insert into client_pos
      (org_id, client_id, created_by_user_id, number, ordered_on, vat_rate, file_path, tender_id)
    values (
      org, (says ->> 'client_id')::uuid, auth.uid(), btrim(says ->> 'number'),
      (says ->> 'ordered_on')::date, (says ->> 'vat_rate')::integer, says ->> 'file_path',
      (says ->> 'tender_id')::uuid
    )
    on conflict (org_id, client_id, lower(btrim(number))) do nothing
    returning id into saved;

    if saved is null then
      return jsonb_build_object('answer', 'already', 'id', (
        select p.id from client_pos p
        where p.org_id = org and p.client_id = (says ->> 'client_id')::uuid
          and lower(btrim(p.number)) = lower(btrim(says ->> 'number'))
      ));
    end if;
  else
    select * into its from client_pos p where p.id = client_po and p.org_id = org for update;

    if its.id is null or its.version is distinct from known then
      return jsonb_build_object('answer', 'changed');
    end if;

    if exists (
      select 1 from tax_invoices i
      where i.client_po_id = its.id and i.org_id = org and i.issued_at is not null
    ) and (
      (its.client_id, its.number, its.ordered_on, its.vat_rate) is distinct from (
        (says ->> 'client_id')::uuid, btrim(says ->> 'number'), (says ->> 'ordered_on')::date,
        (says ->> 'vat_rate')::integer
      )
      -- The PO that the invoices were made from stays with them.
      or says ->> 'file_path' <> coalesce(its.file_path, '')
      -- As many as there are and each of them among these, so none is here twice.
      or jsonb_array_length(lines) <> (
        select count(*) from client_po_lines o where o.client_po_id = its.id and o.org_id = org
      )
      or exists (
        select 1 from client_po_lines o
        where o.client_po_id = its.id and o.org_id = org and not exists (
          select 1 from jsonb_array_elements(lines) as typed (l)
          where (typed.l ->> 'id')::uuid = o.id
            and (typed.l ->> 'quantity')::numeric = o.quantity
            and btrim(typed.l ->> 'unit') = o.unit
            and (typed.l ->> 'unit_price')::numeric = o.unit_price
        )
      )
    ) then
      return jsonb_build_object('answer', 'invoiced');
    end if;

    if exists (
      select 1 from client_pos p
      where p.org_id = org and p.id <> its.id and p.client_id = (says ->> 'client_id')::uuid
        and lower(btrim(p.number)) = lower(btrim(says ->> 'number'))
    ) then
      return jsonb_build_object('answer', 'number_used');
    end if;

    update client_pos p set
      client_id = (says ->> 'client_id')::uuid,
      number = btrim(says ->> 'number'),
      ordered_on = (says ->> 'ordered_on')::date,
      vat_rate = (says ->> 'vat_rate')::integer,
      file_path = coalesce(says ->> 'file_path', p.file_path),
      tender_id = coalesce((says ->> 'tender_id')::uuid, p.tender_id)
    where p.id = its.id;

    saved := its.id;

    delete from client_po_lines o
    where o.client_po_id = saved and o.org_id = org and not exists (
      select 1 from jsonb_array_elements(lines) as typed (l) where (typed.l ->> 'id')::uuid = o.id
    );
  end if;

  update client_po_lines o set
    line = typed.n, label = btrim(typed.l ->> 'label'), po_name = btrim(typed.l ->> 'po_name'),
    name_th = btrim(typed.l ->> 'name_th'), name_en = btrim(typed.l ->> 'name_en'),
    quantity = (typed.l ->> 'quantity')::numeric, unit = btrim(typed.l ->> 'unit'),
    unit_price = (typed.l ->> 'unit_price')::numeric
  from jsonb_array_elements(lines) with ordinality as typed (l, n)
  where o.client_po_id = saved and o.org_id = org and o.id = (typed.l ->> 'id')::uuid;

  insert into client_po_lines
    (org_id, client_po_id, line, label, po_name, name_th, name_en, quantity, unit, unit_price)
  select org, saved, typed.n, btrim(typed.l ->> 'label'), btrim(typed.l ->> 'po_name'),
    btrim(typed.l ->> 'name_th'), btrim(typed.l ->> 'name_en'),
    (typed.l ->> 'quantity')::numeric, btrim(typed.l ->> 'unit'),
    (typed.l ->> 'unit_price')::numeric
  from jsonb_array_elements(lines) with ordinality as typed (l, n)
  where typed.l ->> 'id' is null
  order by typed.n;

  -- The last line with the words decides, and a blank English name takes none away.
  insert into item_names as n (org_id, po_name, name_th, name_en, checked_by_user_id)
  select distinct on (o.po_name) org, o.po_name, o.name_th, o.name_en, auth.uid()
  from client_po_lines o
  where o.client_po_id = saved and o.org_id = org and o.po_name <> ''
  order by o.po_name, o.line desc
  on conflict (org_id, po_name) do update set
    name_th = excluded.name_th,
    name_en = coalesce(nullif(excluded.name_en, ''), n.name_en),
    checked_by_user_id = excluded.checked_by_user_id, checked_at = now();

  return jsonb_build_object('answer', 'saved', 'id', saved);
end
$$;

-- Keeps the draft of a PO. It takes no number. `known` is the version that the page has, and no
-- `tax_invoice` is the first save.
create function public.save_tax_invoice(
  client_po uuid, tax_invoice uuid, known integer, says jsonb
)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  org     uuid := public.invoice_org_id();
  saved   uuid;
  changes integer;
begin
  -- Held until the end, as everything that issues or corrects holds it.
  perform 1 from client_pos p where p.id = client_po and p.org_id = org for update;

  if not found then
    raise exception using errcode = '42501', message = 'not yours to change';
  end if;

  if tax_invoice is null then
    insert into tax_invoices
      (org_id, client_po_id, created_by_user_id, number, invoiced_on, due_on, language,
       with_po_names)
    values (
      org, client_po, auth.uid(), btrim(says ->> 'number'), (says ->> 'invoiced_on')::date,
      (says ->> 'due_on')::date, says ->> 'language', (says ->> 'with_po_names')::boolean
    )
    on conflict (org_id, client_po_id) where issued_at is null do nothing
    returning id, version into saved, changes;
  else
    update tax_invoices i set
      number = btrim(says ->> 'number'),
      invoiced_on = (says ->> 'invoiced_on')::date,
      due_on = (says ->> 'due_on')::date,
      language = says ->> 'language',
      with_po_names = (says ->> 'with_po_names')::boolean
    where i.id = tax_invoice and i.org_id = org and i.client_po_id = client_po
      and i.issued_at is null and i.version = known
    returning i.id, i.version into saved, changes;
  end if;

  -- Another tab, or somebody else, came first.
  if saved is null then
    raise exception using errcode = '40001', message = 'this draft has changed';
  end if;

  delete from tax_invoice_lines l where l.tax_invoice_id = saved and l.org_id = org;

  insert into tax_invoice_lines
    (org_id, client_po_id, tax_invoice_id, client_po_line_id, quantity)
  select org, client_po, saved, q.key::uuid, q.value::numeric
  from jsonb_each_text(says -> 'quantities') as q
  where q.value::numeric > 0;

  return jsonb_build_object('id', saved, 'version', changes);
end
$$;

-- Saves what is on the page, gives it its number and copies everything down, in one step. The
-- answer is a word. Where the page is no longer as it was `shown`, nothing is saved, so a press
-- that is sent twice leaves no second draft. Short of `issued` otherwise, the draft is saved and
-- has no number.
create function public.issue_tax_invoice(
  client_po uuid, tax_invoice uuid, known integer, shown text, says jsonb
)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  kept    jsonb;
  its     tax_invoices;
  live    jsonb;
  missing text;
  given   text;
begin
  -- Held before it is looked at, so that what is found here still stands at the end.
  perform 1 from client_pos p
  where p.id = client_po and p.org_id = public.invoice_org_id() for update;

  if not found then
    raise exception using errcode = '42501', message = 'not yours to change';
  end if;

  live := public.client_po_now(client_po);

  if live ->> 'mark' is distinct from shown then
    return jsonb_build_object('answer', 'changed');
  end if;

  kept := public.save_tax_invoice(client_po, tax_invoice, known, says);

  select i.* into strict its from tax_invoices i where i.id = (kept ->> 'id')::uuid;

  missing := public.missing_on_tax_invoice(live -> 'company', live -> 'client');

  if missing is not null then
    return kept || jsonb_build_object('answer', missing);
  end if;
  -- An English invoice is all in English.
  if its.language = 'en' and (
    live #>> '{company,name_en}' = '' or live #>> '{company,address_en}' = ''
    or (live ->> 'bank_en' = '' and live ->> 'bank_th' <> '')
  ) then
    return kept || jsonb_build_object('answer', 'company_no_english');
  end if;
  if not exists (select 1 from tax_invoice_lines l where l.tax_invoice_id = its.id) then
    return kept || jsonb_build_object('answer', 'nothing_on_it');
  end if;
  if exists (
    select 1
    from tax_invoice_lines l
    join client_po_lines o on o.id = l.client_po_line_id and o.org_id = l.org_id
    where l.tax_invoice_id = its.id
      and public.invoiced_quantity(o.id) + l.quantity > o.quantity
  ) then
    return kept || jsonb_build_object('answer', 'too_many');
  end if;
  if its.language = 'en' and exists (
    select 1
    from tax_invoice_lines l
    join client_po_lines o on o.id = l.client_po_line_id and o.org_id = l.org_id
    where l.tax_invoice_id = its.id and o.name_en = ''
  ) then
    return kept || jsonb_build_object('answer', 'no_english');
  end if;

  given := public.take_invoice_number(its.org_id, its.invoiced_on, its.number);

  if given is null then
    return kept || jsonb_build_object('answer', 'number_used');
  end if;

  update tax_invoices i set
    number = given,
    issued_at = now(),
    po_number = live ->> 'po_number',
    vat_rate = (live ->> 'vat_rate')::integer,
    client_name = live #>> '{client,name}',
    client_address = live #>> '{client,address}',
    client_tax_number = live #>> '{client,tax_number}',
    client_branch = live #>> '{client,branch}',
    company_name_th = live #>> '{company,name_th}',
    company_name_en = live #>> '{company,name_en}',
    company_address_th = live #>> '{company,address_th}',
    company_address_en = live #>> '{company,address_en}',
    company_tax_number = live #>> '{company,tax_number}',
    company_branch = live #>> '{company,branch}',
    company_logo_path = live #>> '{company,logo_path}',
    bank_th = live ->> 'bank_th',
    bank_en = live ->> 'bank_en'
  where i.id = its.id;

  return jsonb_build_object('id', its.id, 'answer', 'issued', 'number', given);
end
$$;

-- ---------------------------------------------------------------------------------
-- Rows
-- ---------------------------------------------------------------------------------

alter table public.org_bank_details enable row level security;
alter table public.client_pos enable row level security;
alter table public.client_po_lines enable row level security;
alter table public.item_names enable row level security;
alter table public.tax_invoices enable row level security;
alter table public.tax_invoice_lines enable row level security;
alter table public.invoice_series enable row level security;

create policy invoice_people_read on public.org_bank_details
  for select to authenticated
  using (org_id = (select public.invoice_org_id()));
create policy org_admins_add on public.org_bank_details
  for insert to authenticated
  with check (org_id = public.current_org_id() and public.i_am_org_admin());
create policy org_admins_change on public.org_bank_details
  for update to authenticated
  using (org_id = public.current_org_id() and public.i_am_org_admin())
  with check (org_id = public.current_org_id() and public.i_am_org_admin());

create policy invoice_people_read on public.client_pos
  for select to authenticated
  using (org_id = (select public.invoice_org_id()));
create policy invoice_people_read on public.client_po_lines
  for select to authenticated
  using (org_id = (select public.invoice_org_id()));
create policy invoice_people_read on public.item_names
  for select to authenticated
  using (org_id = (select public.invoice_org_id()));
create policy invoice_people_read on public.tax_invoices
  for select to authenticated
  using (org_id = (select public.invoice_org_id()));
create policy invoice_people_read on public.tax_invoice_lines
  for select to authenticated
  using (org_id = (select public.invoice_org_id()));

revoke all on table
  public.org_bank_details, public.client_pos, public.client_po_lines, public.item_names,
  public.tax_invoices, public.tax_invoice_lines, public.invoice_series
from anon, authenticated, service_role;

grant select, insert, update on table public.org_bank_details to authenticated;
-- Without `tender_id`: whoever reads a PO learns nothing of a request from it.
grant select (
  id, org_id, client_id, created_by_user_id, created_at, number, ordered_on, vat_rate, file_path,
  version
) on table public.client_pos to authenticated;
grant select on table
  public.client_po_lines, public.item_names, public.tax_invoices, public.tax_invoice_lines
to authenticated;
grant select, insert, update, delete on table
  public.org_bank_details, public.client_pos, public.client_po_lines, public.item_names,
  public.tax_invoices, public.tax_invoice_lines, public.invoice_series
to service_role;

-- ---------------------------------------------------------------------------------
-- Files
-- ---------------------------------------------------------------------------------
--
-- `{org}/{id}.pdf`, in a bucket of their own because fewer people read them than read the files
-- of a request. There is no `update`.

do $$
declare
  -- 10 MB. Kept in step by hand with src/lib/invoices/po-file.ts.
  largest constant bigint := 10485760;
  types constant text[] := array['application/pdf'];
begin
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('client-pos', 'client-pos', false, largest, types)
  on conflict do nothing;

  if not exists (
    select 1 from storage.buckets b
    where b.id = 'client-pos' and b.name = 'client-pos' and b.public = false
      and b.file_size_limit = largest and b.allowed_mime_types = types
  ) then
    raise exception 'A storage bucket called "client-pos" already exists with other settings. Nothing was changed. Look at what it holds before going on.';
  end if;
end
$$;

-- In use on a PO of the caller's.
create function public.client_po_file_is_kept(path text)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1 from client_pos p
    where p.file_path = path and p.org_id = (select public.invoice_org_id())
  )
$$;

create policy client_pos_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'client-pos'
    and (storage.foldername(name))[1] = public.invoice_org_id()::text
  );
create policy client_pos_add on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'client-pos'
    and (storage.foldername(name))[1] = public.invoice_org_id()::text
    and not public.client_po_file_is_kept(name)
  );
create policy client_pos_remove on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'client-pos'
    and (storage.foldername(name))[1] = public.invoice_org_id()::text
    and not public.client_po_file_is_kept(name)
  );

-- The logo an invoice was issued with stays, as a sent quotation's does.
create function public.picture_is_on_an_invoice(path text)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1 from tax_invoices i
    where i.company_logo_path = path and i.org_id = (select public.invoice_org_id())
  )
$$;

create policy papers_on_an_invoice_stay on storage.objects
  as restrictive for delete to authenticated
  using (bucket_id <> 'papers' or not public.picture_is_on_an_invoice(name));

revoke all on function
  public.invoice_org_id(), public.invoice_series_key(text, date),
  public.missing_on_tax_invoice(jsonb, jsonb), public.next_in_invoice_series(uuid, date),
  public.next_invoice_number(date), public.take_invoice_number(uuid, date, text),
  public.invoiced_quantity(uuid),
  public.keep_client_po(), public.keep_client_po_line(), public.keep_tax_invoice(),
  public.keep_tax_invoice_line(), public.invoice_clients(), public.known_item_names(text[]),
  public.tax_invoice_start(), public.client_po_now(uuid),
  public.save_company_details(jsonb, jsonb),
  public.save_invoice_client(uuid, integer, jsonb),
  public.save_client_po(uuid, integer, jsonb, jsonb),
  public.save_tax_invoice(uuid, uuid, integer, jsonb),
  public.issue_tax_invoice(uuid, uuid, integer, text, jsonb),
  public.client_po_file_is_kept(text), public.picture_is_on_an_invoice(text)
from public, anon, authenticated, service_role;

grant execute on function
  public.invoice_org_id(), public.next_invoice_number(date), public.invoice_clients(),
  public.known_item_names(text[]), public.tax_invoice_start(), public.client_po_now(uuid),
  public.save_company_details(jsonb, jsonb),
  public.save_invoice_client(uuid, integer, jsonb),
  public.save_client_po(uuid, integer, jsonb, jsonb),
  public.save_tax_invoice(uuid, uuid, integer, jsonb),
  public.issue_tax_invoice(uuid, uuid, integer, text, jsonb),
  public.client_po_file_is_kept(text), public.picture_is_on_an_invoice(text)
to authenticated;

select set_config('lock_timeout', current_setting('before_invoices.lock_timeout'), false);
select set_config('before_invoices.lock_timeout', '', false);

notify pgrst, 'reload schema';
