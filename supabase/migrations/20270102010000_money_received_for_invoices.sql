-- Money in: what clients still have to pay, what they paid, the receipt for it, and the invoices
-- of an old sales list (ADR-0051). This file adds, and writes three functions of the invoices anew.
--
-- What is left on an invoice is worked out on every read from the payments that were not undone,
-- and is stored nowhere. A payment, its lines and its receipt are written once, in one
-- transaction. Undoing a payment marks it, and that is also what cancels its receipt.

select set_config('before_money_in.lock_timeout', current_setting('lock_timeout'), false);
set lock_timeout = '3s';

-- A payment points at an invoice by these two.
alter table public.tax_invoices
  add constraint tax_invoices_org_and_id_key unique (org_id, id);

-- ---------------------------------------------------------------------------------
-- The rates
-- ---------------------------------------------------------------------------------

-- No Org's own: they are the same for every company, as the exchange rates are. A change is a new
-- row with the day it begins, and the rates of a day are those of the last beginning before it.
create table public.tax_rates (
  kind      text not null,
  starts_on date not null,
  -- Hundredths of a per cent, as src/lib/price-sheet/price-sheet.ts has it.
  rate      integer not null,

  primary key (kind, starts_on, rate),
  constraint tax_rates_kind_is_known check (kind in ('vat', 'withheld')),
  constraint tax_rates_rate_is_a_rate check (rate between 1 and 9999)
);

comment on table public.tax_rates is
  'The VAT rate and the rates a client may hold back, each from a day on. The pages and functions read them here and nowhere else.';

insert into public.tax_rates (kind, starts_on, rate)
values ('vat', '2000-01-01', 700), ('withheld', '2000-01-01', 100), ('withheld', '2000-01-01', 300);

-- ---------------------------------------------------------------------------------
-- The old sales list
-- ---------------------------------------------------------------------------------

create table public.import_batches (
  id                 uuid primary key default gen_random_uuid(),
  org_id             uuid not null references public.orgs(id),
  created_by_user_id uuid not null,
  created_at         timestamptz not null default now(),
  -- Made by the page, so the same save sent twice is one import.
  request_id         uuid not null,
  file_name          text not null,
  -- How many rows were left for later. How many went in is counted from the invoices.
  rows_waiting       integer not null,

  undone_at          timestamptz,
  undone_by_user_id  uuid,
  undone_why         text,

  constraint import_batches_org_and_id_key unique (org_id, id),
  constraint import_batches_one_for_a_request unique (org_id, request_id),
  constraint import_batches_created_by_membership_fkey
    foreign key (org_id, created_by_user_id) references public.memberships (org_id, user_id),
  constraint import_batches_undone_by_membership_fkey
    foreign key (org_id, undone_by_user_id) references public.memberships (org_id, user_id),
  constraint import_batches_file_name_is_short check (char_length(file_name) between 1 and 200),
  constraint import_batches_waiting_is_a_count check (rows_waiting >= 0),
  constraint import_batches_undone_says_all check (
    num_nulls(undone_at, undone_by_user_id, undone_why) in (0, 3)
    and (undone_why is null or char_length(btrim(undone_why)) between 1 and 500)
  )
);

comment on table public.import_batches is
  'One file of old invoices that was brought in. It can be undone while nothing in it was changed.';

-- Which column of the company's own list is which, and what its short numbers begin with.
create table public.import_columns (
  org_id     uuid primary key references public.orgs(id),
  columns    jsonb not null,
  prefix     text not null default '',
  updated_at timestamptz not null default now(),

  constraint import_columns_are_short check (
    jsonb_typeof(columns) = 'object' and char_length(columns::text) <= 4000
    and char_length(prefix) <= 20
  )
);

comment on table public.import_columns is
  'How a company''s old sales list is read, remembered from the last import.';

-- A table of its own, so that one is never taken for an invoice issued here: it has no lines, no
-- file and no receipt.
create table public.imported_invoices (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references public.orgs(id),
  import_batch_id uuid not null,
  client_id       uuid not null,
  number          text not null,
  po_number       text not null default '',
  invoiced_on     date not null,
  due_on          date not null,
  -- With the VAT in it. In THB, always.
  total           numeric(14,2) not null,
  -- The rate that is in it, and 0 when none is. Only for the tax a client holds back.
  vat_rate        integer not null,
  -- The day the whole import was undone.
  undone_at       timestamptz,

  constraint imported_invoices_org_and_id_key unique (org_id, id),
  constraint imported_invoices_import_batch_id_fkey
    foreign key (org_id, import_batch_id) references public.import_batches (org_id, id),
  constraint imported_invoices_client_id_fkey
    foreign key (org_id, client_id) references public.clients (org_id, id),
  constraint imported_invoices_number_is_text check (
    btrim(number) <> '' and number = btrim(number) and char_length(number) <= 40
    and number !~ '[[:cntrl:]]'
  ),
  constraint imported_invoices_po_number_is_short check (char_length(po_number) <= 60),
  -- No year of another calendar.
  constraint imported_invoices_date_is_likely check (
    invoiced_on between date '1990-01-01' and date '2199-12-31'
    and due_on between invoiced_on and date '2199-12-31'
  ),
  constraint imported_invoices_total_is_something check (total > 0),
  constraint imported_invoices_vat_rate_is_a_rate check (vat_rate between 0 and 9999)
);

comment on table public.imported_invoices is
  'A record of a tax invoice that was made elsewhere, from a company''s old list (ADR-0051).';

-- The same file again adds nothing.
create unique index imported_invoices_one_for_a_number
  on public.imported_invoices (org_id, client_id, lower(number)) where undone_at is null;
create index imported_invoices_number_idx
  on public.imported_invoices (org_id, lower(number)) where undone_at is null;
create index imported_invoices_batch_idx on public.imported_invoices (org_id, import_batch_id);

-- ---------------------------------------------------------------------------------
-- Money received
-- ---------------------------------------------------------------------------------

create table public.payments (
  id                 uuid primary key default gen_random_uuid(),
  org_id             uuid not null references public.orgs(id),
  created_by_user_id uuid not null,
  created_at         timestamptz not null default now(),
  -- Made by the page, so the same save sent twice is one payment.
  request_id         uuid not null,

  direction          text not null default 'in',
  client_id          uuid,
  -- Null only on a row of an old list that says it was paid and not when.
  paid_on            date,
  -- What reached the bank, and the tax that the client held back of it. In THB, always.
  amount             numeric(14,2) not null,
  withheld           numeric(14,2) not null default 0,
  import_batch_id    uuid,

  undone_at          timestamptz,
  undone_by_user_id  uuid,
  undone_why         text,

  constraint payments_org_and_id_key unique (org_id, id),
  constraint payments_one_for_a_request unique (org_id, request_id),
  constraint payments_created_by_membership_fkey
    foreign key (org_id, created_by_user_id) references public.memberships (org_id, user_id),
  constraint payments_undone_by_membership_fkey
    foreign key (org_id, undone_by_user_id) references public.memberships (org_id, user_id),
  constraint payments_client_id_fkey
    foreign key (org_id, client_id) references public.clients (org_id, id),
  constraint payments_import_batch_id_fkey
    foreign key (org_id, import_batch_id) references public.import_batches (org_id, id),

  -- Money out will have its own side here. Until then there is none.
  constraint payments_are_from_a_client check (direction = 'in' and client_id is not null),
  constraint payments_have_a_day check (paid_on is not null or import_batch_id is not null),
  constraint payments_day_is_likely check (
    paid_on between date '1990-01-01' and date '2199-12-31'
  ),
  constraint payments_are_something check (
    amount >= 0 and withheld >= 0 and amount + withheld > 0
  ),
  constraint payments_undone_says_all check (
    num_nulls(undone_at, undone_by_user_id, undone_why) in (0, 3)
    and (undone_why is null or char_length(btrim(undone_why)) between 1 and 500)
  )
);

comment on table public.payments is
  'One payment from one client. It never changes and is never deleted; a wrong one is undone, with a reason (ADR-0051).';

create index payments_latest_idx on public.payments (org_id, created_at desc, id);
create index payments_batch_idx on public.payments (org_id, import_batch_id);

create table public.payment_lines (
  id                  uuid primary key default gen_random_uuid(),
  org_id              uuid not null,
  payment_id          uuid not null,
  -- What it pays: an invoice issued here, or one of an old list. A bill will be a third.
  tax_invoice_id      uuid,
  imported_invoice_id uuid,
  -- Money and the tax held back, together.
  amount              numeric(14,2) not null,

  constraint payment_lines_payment_id_fkey
    foreign key (org_id, payment_id) references public.payments (org_id, id),
  constraint payment_lines_tax_invoice_id_fkey
    foreign key (org_id, tax_invoice_id) references public.tax_invoices (org_id, id),
  constraint payment_lines_imported_invoice_id_fkey
    foreign key (org_id, imported_invoice_id) references public.imported_invoices (org_id, id),
  constraint payment_lines_pay_one_thing check (
    num_nonnulls(tax_invoice_id, imported_invoice_id) = 1
  ),
  constraint payment_lines_are_something check (amount > 0)
);

comment on table public.payment_lines is
  'How much of a payment is for which invoice. Together they are its money and the tax held back.';

create unique index payment_lines_one_for_an_invoice
  on public.payment_lines (org_id, tax_invoice_id, payment_id) where tax_invoice_id is not null;
create unique index payment_lines_one_for_an_imported_invoice
  on public.payment_lines (org_id, imported_invoice_id, payment_id)
  where imported_invoice_id is not null;
create index payment_lines_payment_idx on public.payment_lines (org_id, payment_id);

-- The bank's slip and the client's certificate of the tax held back, which often comes later.
create table public.payment_files (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null,
  payment_id       uuid not null,
  kind             text not null,
  path             text not null unique,
  added_by_user_id uuid not null,
  added_at         timestamptz not null default now(),

  constraint payment_files_payment_id_fkey
    foreign key (org_id, payment_id) references public.payments (org_id, id),
  constraint payment_files_added_by_membership_fkey
    foreign key (org_id, added_by_user_id) references public.memberships (org_id, user_id),
  constraint payment_files_kind_is_known check (kind in ('slip', 'certificate')),
  constraint payment_files_path_is_its_own check (
    path ~ ('^' || org_id::text || '/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(pdf|jpg|png)$')
  )
);

comment on table public.payment_files is
  'A paper that came with a payment. Added, and never taken away.';

create index payment_files_payment_idx on public.payment_files (org_id, payment_id);

-- ---------------------------------------------------------------------------------
-- The receipt
-- ---------------------------------------------------------------------------------

-- No column says that it is cancelled: it is when its payment is undone. So nothing ever writes
-- to a receipt again.
create table public.receipts (
  id                 uuid primary key default gen_random_uuid(),
  org_id             uuid not null references public.orgs(id),
  payment_id         uuid not null,
  created_by_user_id uuid not null,
  created_at         timestamptz not null default now(),

  number             text not null,
  received_on        date not null,
  -- All that it is for: the money and the tax held back.
  amount             numeric(14,2) not null,
  withheld           numeric(14,2) not null,
  -- Said when every invoice on it is paid whole. Of a part nobody has said which part is VAT.
  before_vat         numeric(14,2),
  vat                numeric(14,2),
  -- Null also when its invoices have more than one.
  vat_rate           integer,
  -- `[{ "number", "invoiced_on", "amount" }]`, in the order they are printed.
  lines              jsonb not null,

  client_name        text not null,
  client_address     text not null,
  client_tax_number  text not null,
  client_branch      text not null,
  company_name_th    text not null,
  company_name_en    text not null,
  company_address_th text not null,
  company_address_en text not null,
  company_tax_number text not null,
  company_branch     text not null,
  company_logo_path  text,

  constraint receipts_one_for_a_payment unique (org_id, payment_id),
  constraint receipts_payment_id_fkey
    foreign key (org_id, payment_id) references public.payments (org_id, id),
  constraint receipts_created_by_membership_fkey
    foreign key (org_id, created_by_user_id) references public.memberships (org_id, user_id),
  constraint receipts_number_is_text check (btrim(number) <> '' and char_length(number) <= 40),
  constraint receipts_figures_agree check (
    amount > 0 and withheld between 0 and amount
    and num_nulls(before_vat, vat) in (0, 2)
    and (before_vat is null or before_vat + vat = amount)
  ),
  constraint receipts_lines_are_lines check (jsonb_typeof(lines) = 'array')
);

comment on table public.receipts is
  'The receipt for one payment, as it was given. Nothing changes or deletes one (ADR-0051).';

create unique index receipts_one_number on public.receipts (org_id, lower(number));

create table public.receipt_series (
  org_id      uuid not null references public.orgs(id),
  series      text not null,
  last_number integer not null,

  primary key (org_id, series),
  constraint receipt_series_counts_from_one check (last_number >= 1)
);

comment on table public.receipt_series is
  'How far a company''s receipt numbers have come. Moved only when a receipt is made.';

-- Whether the count begins again each year is decided here and nowhere else. As it stands it does.
-- Without the year in this key it would go on from one year to the next.
create function public.receipt_series_key(day date)
returns text
language sql immutable set search_path = public, pg_temp
as $$
  select 'RC-' || to_char(day, 'YY')
$$;

create function public.receipt_number(day date, counted integer)
returns text
language sql immutable set search_path = public, pg_temp
as $$
  select 'RC-' || to_char(day, 'YY') || lpad(counted::text, greatest(5, length(counted::text)), '0')
$$;

-- What the next receipt of a day would have. Nothing is taken by asking.
create function public.next_receipt_number(org uuid, day date)
returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select public.receipt_number(day, 1 + coalesce((
    select s.last_number from receipt_series s
    where s.org_id = org and s.series = public.receipt_series_key(day)
  ), 0))
$$;

-- ---------------------------------------------------------------------------------
-- What is left
-- ---------------------------------------------------------------------------------

-- The invoices of an Org among `ids`, with what they come to and what is paid of them. Every
-- amount on the pages of money in, on a receipt and in the checks below is from here. Each line
-- is rounded before it is added up and the VAT is worked out once, as src/lib/papers/figures.ts
-- does for the paper itself.
create function public.billed_invoices(org uuid, ids uuid[])
returns table (
  id uuid, imported boolean, client_id uuid, number text, invoiced_on date, due_on date,
  vat_rate integer, before_vat numeric, total numeric, paid numeric
)
language sql stable security definer set search_path = public, pg_temp
as $$
  select i.id, false, p.client_id, i.number, i.invoiced_on, i.due_on, i.vat_rate, goods.net,
    goods.net + round(goods.net * i.vat_rate / 10000, 2),
    coalesce((
      select sum(l.amount)
      from payment_lines l
      join payments m on m.id = l.payment_id and m.org_id = l.org_id
      where l.tax_invoice_id = i.id and l.org_id = i.org_id and m.undone_at is null
    ), 0)
  from tax_invoices i
  join client_pos p on p.id = i.client_po_id and p.org_id = i.org_id
  cross join lateral (
    select coalesce(sum(round(l.quantity * l.unit_price, 2)), 0) as net
    from tax_invoice_lines l where l.tax_invoice_id = i.id and l.org_id = i.org_id
  ) goods
  where i.org_id = org and i.id = any (ids) and i.issued_at is not null
  union all
  select i.id, true, i.client_id, i.number, i.invoiced_on, i.due_on, i.vat_rate,
    round(i.total * 10000 / (10000 + i.vat_rate), 2), i.total,
    coalesce((
      select sum(l.amount)
      from payment_lines l
      join payments m on m.id = l.payment_id and m.org_id = l.org_id
      where l.imported_invoice_id = i.id and l.org_id = i.org_id and m.undone_at is null
    ), 0)
  from imported_invoices i
  where i.org_id = org and i.id = any (ids) and i.undone_at is null
$$;

-- What of them is still to be paid, as the pages read it. Amounts are text, so that none becomes
-- a floating point number on the way.
create function public.open_invoices(org uuid, client uuid)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', b.id, 'imported', b.imported, 'number', b.number, 'client_id', b.client_id,
      'client', coalesce(nullif(c.legal_name, ''), c.name), 'invoiced_on', b.invoiced_on,
      'due_on', b.due_on, 'vat_rate', b.vat_rate,
      'before_vat', b.before_vat::numeric(14,2)::text,
      'total', b.total::numeric(14,2)::text, 'left', (b.total - b.paid)::numeric(14,2)::text
    ) order by b.due_on, b.invoiced_on, lower(b.number), b.id
  ), '[]'::jsonb)
  from public.billed_invoices(org, array(
    select i.id from tax_invoices i
    join client_pos p on p.id = i.client_po_id and p.org_id = i.org_id
    where i.org_id = org and i.issued_at is not null and (client is null or p.client_id = client)
    union all
    select m.id from imported_invoices m
    where m.org_id = org and m.undone_at is null and (client is null or m.client_id = client)
  )) b
  join clients c on c.id = b.client_id and c.org_id = org
  where b.total > b.paid
$$;

-- ---------------------------------------------------------------------------------
-- What holds for every role
-- ---------------------------------------------------------------------------------

-- One thing at a time moves a company's money: a payment, undoing one, an import.
create function public.hold_money(org uuid)
returns void
language sql volatile security definer set search_path = public, pg_temp
as $$
  select pg_catalog.pg_advisory_xact_lock(22806, pg_catalog.hashtext(org::text))
$$;

-- Written once. All that may come after is the mark that it was undone, once, and only where the
-- trigger names the columns of that mark.
create function public.keep_as_saved()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' or tg_nargs = 0
    or to_jsonb(old) ->> 'undone_at' is not null or to_jsonb(new) ->> 'undone_at' is null
    or to_jsonb(new) - tg_argv::text[] is distinct from to_jsonb(old) - tg_argv::text[]
  then
    raise exception using errcode = '42501', message = 'this is kept as it was saved';
  end if;

  return new;
end
$$;

create trigger import_batches_keep
  before update or delete on public.import_batches
  for each row execute function
    public.keep_as_saved('undone_at', 'undone_by_user_id', 'undone_why');
create trigger imported_invoices_keep
  before update or delete on public.imported_invoices
  for each row execute function public.keep_as_saved('undone_at');
create trigger payments_keep
  before update or delete on public.payments
  for each row execute function
    public.keep_as_saved('undone_at', 'undone_by_user_id', 'undone_why');
create trigger payment_lines_keep
  before update or delete on public.payment_lines
  for each row execute function public.keep_as_saved();
create trigger payment_files_keep
  before update or delete on public.payment_files
  for each row execute function public.keep_as_saved();
create trigger receipts_keep
  before update or delete on public.receipts
  for each row execute function public.keep_as_saved();

-- Never more than is left of an invoice, and never one of another client. The invoice is held
-- until the payment is through, so of two that pay the last of it the second finds it gone.
create function public.keep_within_invoice()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
declare
  its record;
begin
  perform 1 from tax_invoices i
  where i.id = new.tax_invoice_id and i.org_id = new.org_id for update;
  perform 1 from imported_invoices i
  where i.id = new.imported_invoice_id and i.org_id = new.org_id for update;

  select b.* into its
  from public.billed_invoices(
    new.org_id, array[coalesce(new.tax_invoice_id, new.imported_invoice_id)]
  ) b
  join payments p on p.id = new.payment_id and p.org_id = new.org_id and p.client_id = b.client_id
  where b.imported = (new.imported_invoice_id is not null);

  if its.id is null then
    raise exception using errcode = '23514', message = 'not an invoice of this client';
  end if;
  if its.paid + new.amount > its.total then
    raise exception using errcode = '23514', message = 'more than is left on the invoice';
  end if;

  return new;
end
$$;

create trigger payment_lines_within_invoice
  before insert on public.payment_lines
  for each row execute function public.keep_within_invoice();

-- The lines of a payment are its money and the tax held back, to the satang. Asked at the end of
-- the transaction, when all of them are there.
create function public.payment_adds_up()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
declare
  its constant uuid := coalesce(to_jsonb(new) ->> 'payment_id', to_jsonb(new) ->> 'id');
begin
  if exists (
    select 1 from payments p
    where p.id = its and p.amount + p.withheld is distinct from (
      select sum(l.amount) from payment_lines l where l.payment_id = p.id and l.org_id = p.org_id
    )
  ) then
    raise exception using errcode = '23514', message = 'the money and the invoices differ';
  end if;

  return null;
end
$$;

create constraint trigger payments_add_up
  after insert on public.payments deferrable initially deferred
  for each row execute function public.payment_adds_up();
create constraint trigger payment_lines_add_up
  after insert on public.payment_lines deferrable initially deferred
  for each row execute function public.payment_adds_up();

-- No number of a paper from here. Nobody issues one while it is asked.
create function public.keep_imported_number()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(22805, pg_catalog.hashtext(new.org_id::text));

  if exists (
    select 1 from tax_invoices i
    where i.org_id = new.org_id and i.issued_at is not null and lower(i.number) = lower(new.number)
  ) then
    raise exception using errcode = '23514', message = 'this number was issued here';
  end if;

  return new;
end
$$;

create trigger imported_invoices_number_is_not_ours
  before insert on public.imported_invoices
  for each row execute function public.keep_imported_number();

-- ---------------------------------------------------------------------------------
-- The number of an invoice, now that there are old ones
-- ---------------------------------------------------------------------------------

-- As it was, and it goes on after the numbers of the old list and steps over them.
create or replace function public.next_in_invoice_series(org uuid, day date)
returns table (series text, prefix text, counted integer, number text)
language sql stable security definer set search_path = public, pg_temp
as $$
  with last_used as (
    select coalesce((
      select s.prefix from invoice_series s where s.org_id = org
      order by s.used_at desc, s.series limit 1
    ), 'INV-') as prefix
  ), so_far as (
    select l.prefix, public.invoice_series_key(l.prefix, day) as series, greatest(coalesce((
      select s.last_number from invoice_series s
      where s.org_id = org and s.series = public.invoice_series_key(l.prefix, day)
    ), 0), coalesce((
      select max(substr(m.number, length(l.prefix) + 5)::integer) from imported_invoices m
      where m.org_id = org and m.undone_at is null
        and starts_with(lower(m.number), lower(l.prefix || to_char(day, 'YYMM')))
        and substr(m.number, length(l.prefix) + 5) ~ '^[0-9]{3,6}$'
    ), 0)) as last_number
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
  ) and not exists (
    select 1 from imported_invoices m
    where m.org_id = org and m.undone_at is null and lower(m.number) = lower(written.number)
  )
  order by n.counted
  limit 1
$$;

-- As it was, and a number of the old list is used as well.
create or replace function public.take_invoice_number(org uuid, day date, typed text)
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
  ) or exists (
    select 1 from imported_invoices m
    where m.org_id = org and m.undone_at is null and lower(m.number) = lower(typed)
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
-- What the screens read
-- ---------------------------------------------------------------------------------

-- No supplier, cost or client request is named in this file's answers, as in the invoices'.

-- Who has not paid.
create function public.money_in()
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'today', (now() at time zone o.timezone)::date, 'open', public.open_invoices(o.id, null)
  )
  from orgs o where o.id = (select public.invoice_org_id())
$$;

-- What a receipt says of the client and the company, and a mark of that.
create function public.receipt_says(org uuid, client uuid)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select says.it || jsonb_build_object('mark', md5(says.it::text))
  from clients c
  left join org_paper_details d on d.org_id = c.org_id
  cross join lateral (
    select jsonb_build_object(
      'client', jsonb_build_object(
        'name', coalesce(nullif(c.legal_name, ''), c.name), 'address', c.address,
        'tax_number', c.tax_number, 'branch', c.branch
      ),
      'company', jsonb_build_object(
        'name_th', coalesce(d.name_th, ''), 'name_en', coalesce(d.name_en, ''),
        'address_th', coalesce(d.address_th, ''), 'address_en', coalesce(d.address_en, ''),
        'tax_number', coalesce(d.tax_number, ''), 'branch', coalesce(d.branch, ''),
        'logo_path', d.logo_path
      )
    ) as it
  ) says
  where c.id = client and c.org_id = org
$$;

-- Everything the page of one client's payment needs. Null for a client who is not the caller's.
create function public.payment_form(client uuid)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select public.receipt_says(o.id, c.id) || jsonb_build_object(
    'today', (now() at time zone o.timezone)::date,
    'client_id', c.id,
    'open', public.open_invoices(o.id, c.id),
    'rates', coalesce((
      select jsonb_agg(
        jsonb_build_object('starts_on', r.starts_on, 'rate', r.rate) order by r.starts_on, r.rate
      )
      from tax_rates r where r.kind = 'withheld'
    ), '[]'::jsonb)
  )
  from orgs o
  join clients c on c.org_id = o.id and c.id = client
  where o.id = (select public.invoice_org_id())
$$;

-- The number a receipt of this day would have, for the page to show.
create function public.offered_receipt_number(day date)
returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select public.next_receipt_number(o.id, day)
  from (select public.invoice_org_id() as id) o
  where o.id is not null
$$;

-- One payment, for the two functions below.
create function public.payment_says(org uuid, payment uuid)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', p.id, 'client', coalesce(nullif(c.legal_name, ''), c.name), 'paid_on', p.paid_on,
    'amount', p.amount::text, 'withheld', p.withheld::text, 'imported', p.import_batch_id is not null,
    'undone_on', (p.undone_at at time zone o.timezone)::date, 'undone_why', p.undone_why,
    'receipt', (
      select jsonb_build_object('id', r.id, 'number', r.number) from receipts r
      where r.payment_id = p.id and r.org_id = p.org_id
    ),
    'lines', (
      select jsonb_agg(
        jsonb_build_object('number', i.number, 'amount', l.amount::text)
        order by i.invoiced_on, lower(i.number), l.id
      )
      from payment_lines l
      join lateral (
        select t.number, t.invoiced_on from tax_invoices t
        where t.id = l.tax_invoice_id and t.org_id = l.org_id
        union all
        select m.number, m.invoiced_on from imported_invoices m
        where m.id = l.imported_invoice_id and m.org_id = l.org_id
      ) i on true
      where l.payment_id = p.id and l.org_id = p.org_id
    ),
    'files', coalesce((
      select jsonb_agg(
        jsonb_build_object('id', f.id, 'kind', f.kind) order by f.added_at, f.id
      )
      from payment_files f where f.payment_id = p.id and f.org_id = p.org_id
    ), '[]'::jsonb)
  )
  from payments p
  join orgs o on o.id = p.org_id
  join clients c on c.id = p.client_id and c.org_id = p.org_id
  where p.id = payment and p.org_id = org
$$;

create function public.payment_now(payment uuid)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select public.payment_says((select public.invoice_org_id()), payment)
$$;

-- What was received, the latest first and fifty at a time, with one more to say that there are
-- more. An undone payment stays in it. What came in with an import that was undone does not.
create function public.money_received(skip integer)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(
    public.payment_says(latest.org_id, latest.id) order by latest.created_at desc, latest.id
  ), '[]'::jsonb)
  from (
    select p.id, p.org_id, p.created_at from payments p
    where p.org_id = (select public.invoice_org_id()) and not exists (
      select 1 from import_batches b
      where b.id = p.import_batch_id and b.org_id = p.org_id and b.undone_at is not null
    )
    order by p.created_at desc, p.id
    offset greatest(skip, 0) limit 51
  ) latest
$$;

-- Whether nobody has touched what came in with a file: no payment was added to its invoices, and
-- none of its own was undone.
create function public.import_is_untouched(org uuid, batch uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select not exists (
    select 1
    from imported_invoices i
    join payment_lines l on l.imported_invoice_id = i.id and l.org_id = i.org_id
    join payments p on p.id = l.payment_id and p.org_id = l.org_id
    where i.import_batch_id = batch and i.org_id = org
      and (p.import_batch_id is distinct from batch or p.undone_at is not null)
  )
$$;

-- What the page of the old list needs before a file is chosen.
create function public.import_start()
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'today', (now() at time zone o.timezone)::date,
    'columns', (select c.columns from import_columns c where c.org_id = o.id),
    'prefix', coalesce(
      (select nullif(c.prefix, '') from import_columns c where c.org_id = o.id),
      (
        select s.prefix from invoice_series s where s.org_id = o.id
        order by s.used_at desc, s.series limit 1
      ),
      ''
    ),
    'batches', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', b.id, 'file_name', b.file_name, 'rows_in', (
          select count(*) from imported_invoices i
          where i.import_batch_id = b.id and i.org_id = b.org_id
        ),
        'imported_on', (b.created_at at time zone o.timezone)::date,
        'undone_on', (b.undone_at at time zone o.timezone)::date, 'undone_why', b.undone_why,
        'can_undo', b.undone_at is null and public.import_is_untouched(o.id, b.id)
      ) order by b.created_at desc, b.id)
      from import_batches b where b.org_id = o.id
    ), '[]'::jsonb)
  )
  from orgs o where o.id = (select public.invoice_org_id())
$$;

-- Which of these numbers are used, and by whom, so that the page can say it before anything is
-- saved. `client_id` is null for one that was issued here.
create function public.invoice_numbers_used(numbers text[])
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  with asked as (
    select distinct lower(n) as number from unnest(numbers) as n
  ), mine as (
    select public.invoice_org_id() as org_id
  )
  select coalesce(jsonb_agg(jsonb_build_object('number', used.number, 'client_id', used.client_id)), '[]'::jsonb)
  from (
    select lower(i.number) as number, null::uuid as client_id
    from tax_invoices i join mine on mine.org_id = i.org_id
    join asked on asked.number = lower(i.number)
    where i.issued_at is not null
    union all
    select lower(m.number), m.client_id
    from imported_invoices m join mine on mine.org_id = m.org_id
    join asked on asked.number = lower(m.number)
    where m.undone_at is null
  ) used
$$;

-- ---------------------------------------------------------------------------------
-- What the screens write
-- ---------------------------------------------------------------------------------

-- Whether files were sent and can still be saved with a payment: for seven days, and the daily run
-- clears them after eight (`unlinked_payment_files`).
create function public.payment_files_are_there(paths text[])
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select not exists (
    select 1 from unnest(paths) as p (path)
    where not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'payment-files' and o.name = p.path
        and o.created_at > now() - interval '7 days'
    )
  )
$$;

-- Saves a payment with its lines and, when it is asked for, its receipt and that receipt's number,
-- in one step. `request` is the page's own mark of this save and `shown` the mark of what the page
-- said of the client and the company. The answer is a word; short of `saved` nothing is written.
create function public.save_payment(request uuid, shown text, says jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  org      uuid := public.invoice_org_id();
  payer    constant uuid := says ->> 'client_id';
  day      constant date := says ->> 'paid_on';
  money    constant numeric := says ->> 'amount';
  held     constant numeric := says ->> 'withheld';
  chosen   constant uuid[] := array(
    select (l ->> 'id')::uuid from jsonb_array_elements(says -> 'lines') as l
  );
  saved    uuid;
  paper    jsonb;
  counted  integer;
  given    text;
  sums     record;
begin
  if org is null or not exists (select 1 from clients c where c.id = payer and c.org_id = org) then
    raise exception using errcode = '42501', message = 'not yours to change';
  end if;

  perform public.hold_money(org);

  -- The same save again: its answer was lost on the way, or the button was pressed twice.
  select p.id into saved from payments p where p.org_id = org and p.request_id = request;

  if saved is not null then
    return jsonb_build_object('answer', 'already', 'id', saved);
  end if;

  if day > (select (now() at time zone o.timezone)::date from orgs o where o.id = org) then
    return jsonb_build_object('answer', 'date_ahead');
  end if;

  select count(b.id) as found, count(*) as asked,
    bool_or(b.paid + (l ->> 'amount')::numeric > b.total) as too_much,
    bool_or(b.imported) as imported,
    bool_and((l ->> 'amount')::numeric = b.total) as whole,
    sum((l ->> 'amount')::numeric) as amount, sum(b.before_vat) as before_vat,
    case when count(distinct b.vat_rate) = 1 then min(b.vat_rate) end as vat_rate
  into strict sums
  from jsonb_array_elements(says -> 'lines') as l
  left join public.billed_invoices(org, chosen) b
    on b.id = (l ->> 'id')::uuid and b.client_id = payer;

  if sums.asked = 0 then
    return jsonb_build_object('answer', 'nothing_chosen');
  end if;
  if sums.found < sums.asked then
    return jsonb_build_object('answer', 'changed');
  end if;
  if sums.too_much then
    return jsonb_build_object('answer', 'too_much');
  end if;
  if sums.amount is distinct from money + held then
    return jsonb_build_object('answer', 'not_equal');
  end if;

  if (says ->> 'receipt')::boolean then
    paper := public.receipt_says(org, payer);

    -- An invoice that was made elsewhere has no receipt from here.
    if sums.imported then
      return jsonb_build_object('answer', 'no_receipt');
    end if;
    if paper ->> 'mark' is distinct from shown then
      return jsonb_build_object('answer', 'changed');
    end if;
    if paper #>> '{company,tax_number}' = ''
      or paper #>> '{company,name_th}' || (paper #>> '{company,name_en}') = ''
      or paper #>> '{company,address_th}' || (paper #>> '{company,address_en}') = ''
    then
      return jsonb_build_object('answer', 'company_missing');
    end if;
    if paper #>> '{client,address}' = '' then
      return jsonb_build_object('answer', 'client_missing');
    end if;
  end if;

  if not public.payment_files_are_there(
    array(select f ->> 'path' from jsonb_array_elements(coalesce(says -> 'files', '[]'::jsonb)) as f)
  ) then
    return jsonb_build_object('answer', 'file_gone');
  end if;

  insert into payments
    (org_id, created_by_user_id, request_id, client_id, paid_on, amount, withheld)
  values (org, auth.uid(), request, payer, day, money, held)
  returning id into saved;

  insert into payment_lines (org_id, payment_id, tax_invoice_id, imported_invoice_id, amount)
  select org, saved, case when not b.imported then b.id end, case when b.imported then b.id end,
    (l ->> 'amount')::numeric
  from jsonb_array_elements(says -> 'lines') as l
  join public.billed_invoices(org, chosen) b on b.id = (l ->> 'id')::uuid;

  insert into payment_files (org_id, payment_id, kind, path, added_by_user_id)
  select org, saved, f ->> 'kind', f ->> 'path', auth.uid()
  from jsonb_array_elements(coalesce(says -> 'files', '[]'::jsonb)) as f;

  if (says ->> 'receipt')::boolean then
    insert into receipt_series as s (org_id, series, last_number)
    values (org, public.receipt_series_key(day), 1)
    on conflict (org_id, series) do update set last_number = s.last_number + 1
    returning s.last_number into counted;

    given := public.receipt_number(day, counted);

    insert into receipts (
      org_id, payment_id, created_by_user_id, number, received_on, amount, withheld,
      before_vat, vat, vat_rate, lines,
      client_name, client_address, client_tax_number, client_branch,
      company_name_th, company_name_en, company_address_th, company_address_en,
      company_tax_number, company_branch, company_logo_path
    )
    select org, saved, auth.uid(), given, day, sums.amount, held,
      case when sums.whole then sums.before_vat end,
      case when sums.whole then sums.amount - sums.before_vat end,
      case when sums.whole then sums.vat_rate end,
      (
        select jsonb_agg(jsonb_build_object(
          'number', b.number, 'invoiced_on', b.invoiced_on,
          'amount', (l ->> 'amount')::numeric(14,2)::text
        ) order by b.invoiced_on, lower(b.number), b.id)
        from jsonb_array_elements(says -> 'lines') as l
        join public.billed_invoices(org, chosen) b on b.id = (l ->> 'id')::uuid
      ),
      paper #>> '{client,name}', paper #>> '{client,address}', paper #>> '{client,tax_number}',
      paper #>> '{client,branch}', paper #>> '{company,name_th}', paper #>> '{company,name_en}',
      paper #>> '{company,address_th}', paper #>> '{company,address_en}',
      paper #>> '{company,tax_number}', paper #>> '{company,branch}',
      paper #>> '{company,logo_path}';
  end if;

  return jsonb_build_object('answer', 'saved', 'id', saved, 'number', given);
end
$$;

-- Undoes a payment, with the reason. What it paid is open again, and its receipt is cancelled by
-- the same mark.
create function public.undo_payment(payment uuid, why text)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  org uuid := public.invoice_org_id();
  its payments;
begin
  if org is null then
    raise exception using errcode = '42501', message = 'not yours to change';
  end if;

  perform public.hold_money(org);

  select * into its from payments p where p.id = payment and p.org_id = org;

  if its.id is null then
    return jsonb_build_object('answer', 'not_found');
  end if;
  if its.undone_at is not null then
    return jsonb_build_object('answer', 'already');
  end if;

  update payments p set
    undone_at = now(), undone_by_user_id = auth.uid(), undone_why = btrim(why)
  where p.id = its.id;

  return jsonb_build_object('answer', 'undone');
end
$$;

-- A paper that came after the payment was saved. One that was undone takes no more.
create function public.add_payment_file(payment uuid, kind text, path text)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  org uuid := public.invoice_org_id();
begin
  if not exists (
    select 1 from payments p where p.id = payment and p.org_id = org and p.undone_at is null
  ) then
    raise exception using errcode = '42501', message = 'not yours to change';
  end if;
  if not public.payment_files_are_there(array[add_payment_file.path]) then
    return jsonb_build_object('answer', 'file_gone');
  end if;

  insert into payment_files (org_id, payment_id, kind, path, added_by_user_id)
  values (org, payment, add_payment_file.kind, add_payment_file.path, auth.uid());

  return jsonb_build_object('answer', 'saved');
end
$$;

-- The VAT rate of a day, in hundredths of a per cent.
create function public.vat_rate_on(day date)
returns integer
language sql stable security definer set search_path = public, pg_temp
as $$
  select r.rate from tax_rates r
  where r.kind = 'vat' and r.starts_on <= day order by r.starts_on desc limit 1
$$;

-- Brings in the rows of an old list that a person has checked, all of them or, when one is wrong,
-- none. A row that is in already is passed over, and so is one whose number was issued here or is
-- another client's; all are named in the answer by their place in the file, and `used` says whose
-- each number is now. A paid row gets its payment and no receipt,
-- and the columns are remembered for the next file.
create function public.import_invoices(request uuid, says jsonb, listed jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  org     uuid := public.invoice_org_id();
  today   date;
  batch   uuid;
  its     record;
  known   integer[] := '{}';
  ours    integer[] := '{}';
  theirs  integer[] := '{}';
  numbers constant text[] := array(
    select btrim(t ->> 'number') from jsonb_array_elements(listed) as t
  );
  added   integer := 0;
  invoice uuid;
  paying  uuid;
begin
  if org is null then
    raise exception using errcode = '42501', message = 'not yours to change';
  end if;

  perform public.hold_money(org);
  perform pg_catalog.pg_advisory_xact_lock(22805, pg_catalog.hashtext(org::text));

  select b.id into batch from import_batches b where b.org_id = org and b.request_id = request;

  if batch is not null then
    return jsonb_build_object(
      'answer', 'already', 'id', batch,
      -- What went in then, whatever is asked for now.
      'added', (select count(*) from imported_invoices i where i.import_batch_id = batch and i.org_id = org),
      'used', public.invoice_numbers_used(numbers)
    );
  end if;

  select (now() at time zone o.timezone)::date into strict today from orgs o where o.id = org;

  for its in
    select (t ->> 'row')::integer as place, c.id as client_id, btrim(t ->> 'number') as number,
      btrim(coalesce(t ->> 'po_number', '')) as po_number, (t ->> 'invoiced_on')::date as invoiced_on,
      -- Of a list without the day it is due: the client's own days, as a new invoice has.
      coalesce(
        (t ->> 'due_on')::date, (t ->> 'invoiced_on')::date + coalesce(c.payment_days, 0)
      ) as due_on,
      (t ->> 'total')::numeric as total, coalesce((t ->> 'paid')::numeric, 0) as paid,
      (t ->> 'paid_on')::date as paid_on
    from jsonb_array_elements(listed) with ordinality as typed (t, n)
    left join clients c on c.id = (t ->> 'client_id')::uuid and c.org_id = org
    order by n
  loop
    if its.client_id is null then
      raise exception using errcode = '42501', message = 'not a client of yours';
    end if;
    if greatest(its.invoiced_on, its.paid_on) > today or (its.paid = 0 and its.paid_on is not null)
    then
      raise exception using errcode = '23514', message = 'a day that cannot be';
    end if;

    if exists (
      select 1 from tax_invoices i
      where i.org_id = org and i.issued_at is not null and lower(i.number) = lower(its.number)
    ) then
      ours := ours || its.place;
      continue;
    end if;
    if exists (
      select 1 from imported_invoices i
      where i.org_id = org and i.client_id = its.client_id and i.undone_at is null
        and lower(i.number) = lower(its.number)
    ) then
      known := known || its.place;
      continue;
    end if;
    -- One number of two clients: one of them is wrong, and which one a person has to say.
    if exists (
      select 1 from imported_invoices i
      where i.org_id = org and i.undone_at is null and lower(i.number) = lower(its.number)
    ) then
      theirs := theirs || its.place;
      continue;
    end if;

    if batch is null then
      insert into import_batches (org_id, created_by_user_id, request_id, file_name, rows_waiting)
      values (org, auth.uid(), request, says ->> 'file_name', (says ->> 'waiting')::integer)
      returning id into batch;
    end if;

    insert into imported_invoices (
      org_id, import_batch_id, client_id, number, po_number, invoiced_on, due_on, total, vat_rate
    )
    values (
      org, batch, its.client_id, its.number, its.po_number, its.invoiced_on, its.due_on, its.total,
      case when (says ->> 'with_vat')::boolean then public.vat_rate_on(its.invoiced_on) else 0 end
    )
    returning id into invoice;

    if its.paid > 0 then
      insert into payments
        (org_id, created_by_user_id, request_id, client_id, paid_on, amount, import_batch_id)
      values (org, auth.uid(), gen_random_uuid(), its.client_id, its.paid_on, its.paid, batch)
      returning id into paying;

      insert into payment_lines (org_id, payment_id, imported_invoice_id, amount)
      values (org, paying, invoice, its.paid);
    end if;

    added := added + 1;
  end loop;

  insert into import_columns as c (org_id, columns, prefix)
  values (org, says -> 'columns', coalesce(says ->> 'prefix', ''))
  on conflict (org_id) do update set
    columns = excluded.columns, prefix = coalesce(nullif(excluded.prefix, ''), c.prefix),
    updated_at = now();

  return jsonb_build_object(
    'answer', 'imported', 'id', batch, 'added', added, 'known', to_jsonb(known),
    'ours', to_jsonb(ours), 'theirs', to_jsonb(theirs), 'used', public.invoice_numbers_used(numbers)
  );
end
$$;

-- Undoes an import, with the reason, while nothing in it was changed. Its numbers are free again.
create function public.undo_import(batch uuid, why text)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  org uuid := public.invoice_org_id();
  its import_batches;
begin
  if org is null then
    raise exception using errcode = '42501', message = 'not yours to change';
  end if;

  perform public.hold_money(org);

  select * into its from import_batches b where b.id = batch and b.org_id = org;

  if its.id is null then
    return jsonb_build_object('answer', 'not_found');
  end if;
  if its.undone_at is not null then
    return jsonb_build_object('answer', 'already');
  end if;
  if not public.import_is_untouched(org, its.id) then
    return jsonb_build_object('answer', 'touched');
  end if;

  update payments p set
    undone_at = now(), undone_by_user_id = auth.uid(), undone_why = btrim(why)
  where p.import_batch_id = its.id and p.org_id = org;
  update imported_invoices i set undone_at = now()
  where i.import_batch_id = its.id and i.org_id = org;
  update import_batches b set
    undone_at = now(), undone_by_user_id = auth.uid(), undone_why = btrim(why)
  where b.id = its.id;

  return jsonb_build_object('answer', 'undone');
end
$$;

-- ---------------------------------------------------------------------------------
-- Rows
-- ---------------------------------------------------------------------------------

alter table public.tax_rates enable row level security;
alter table public.import_batches enable row level security;
alter table public.import_columns enable row level security;
alter table public.imported_invoices enable row level security;
alter table public.payments enable row level security;
alter table public.payment_lines enable row level security;
alter table public.payment_files enable row level security;
alter table public.receipts enable row level security;
alter table public.receipt_series enable row level security;

create policy invoice_people_read on public.tax_rates
  for select to authenticated
  using ((select public.invoice_org_id()) is not null);
create policy invoice_people_read on public.import_batches
  for select to authenticated
  using (org_id = (select public.invoice_org_id()));
create policy invoice_people_read on public.import_columns
  for select to authenticated
  using (org_id = (select public.invoice_org_id()));
create policy invoice_people_read on public.imported_invoices
  for select to authenticated
  using (org_id = (select public.invoice_org_id()));
create policy invoice_people_read on public.payments
  for select to authenticated
  using (org_id = (select public.invoice_org_id()));
create policy invoice_people_read on public.payment_lines
  for select to authenticated
  using (org_id = (select public.invoice_org_id()));
create policy invoice_people_read on public.payment_files
  for select to authenticated
  using (org_id = (select public.invoice_org_id()));
create policy invoice_people_read on public.receipts
  for select to authenticated
  using (org_id = (select public.invoice_org_id()));

revoke all on table
  public.tax_rates, public.import_batches, public.import_columns, public.imported_invoices,
  public.payments, public.payment_lines, public.payment_files, public.receipts,
  public.receipt_series
from anon, authenticated, service_role;

grant select on table
  public.tax_rates, public.import_batches, public.import_columns, public.imported_invoices,
  public.payments, public.payment_lines, public.payment_files, public.receipts
to authenticated;
grant select, insert, update, delete on table
  public.tax_rates, public.import_batches, public.import_columns, public.imported_invoices,
  public.payments, public.payment_lines, public.payment_files, public.receipts,
  public.receipt_series
to service_role;

-- ---------------------------------------------------------------------------------
-- Files
-- ---------------------------------------------------------------------------------
--
-- `{org}/{id}.pdf`, `.jpg` or `.png`, as a client's PO is kept. There is no `update`.

do $$
declare
  -- 10 MB. Kept in step by hand with src/lib/accounting/payment-file.ts.
  largest constant bigint := 10485760;
  types constant text[] := array['application/pdf', 'image/jpeg', 'image/png'];
begin
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('payment-files', 'payment-files', false, largest, types)
  on conflict do nothing;

  if not exists (
    select 1 from storage.buckets b
    where b.id = 'payment-files' and b.name = 'payment-files' and b.public = false
      and b.file_size_limit = largest and b.allowed_mime_types = types
  ) then
    raise exception 'A storage bucket called "payment-files" already exists with other settings. Nothing was changed. Look at what it holds before going on.';
  end if;
end
$$;

-- With a payment of the caller's.
create function public.payment_file_is_kept(path text)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1 from payment_files f
    where f.path = payment_file_is_kept.path and f.org_id = (select public.invoice_org_id())
  )
$$;

create policy payment_files_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'payment-files'
    and (storage.foldername(name))[1] = public.invoice_org_id()::text
  );
create policy payment_files_add on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'payment-files'
    and (storage.foldername(name))[1] = public.invoice_org_id()::text
    and not public.payment_file_is_kept(name)
  );
-- Nobody signed in removes one. Another tab may be saving it with a payment at that moment.

-- The daily run clears what no payment has, a day after it can no longer be saved with one. So a
-- save and a clearing never meet over one file, whichever of them is first.
create function public.unlinked_payment_files()
returns setof text
language sql stable security definer set search_path = public, pg_temp
as $$
  select o.name from storage.objects o
  where o.bucket_id = 'payment-files' and o.created_at < now() - interval '8 days'
    and not exists (select 1 from payment_files f where f.path = o.name)
  order by o.created_at
  limit 1000
$$;

-- As it was, and the logo a receipt was given with stays as well.
create or replace function public.picture_is_on_an_invoice(path text)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1 from tax_invoices i
    where i.company_logo_path = path and i.org_id = (select public.invoice_org_id())
  ) or exists (
    select 1 from receipts r
    where r.company_logo_path = path and r.org_id = (select public.invoice_org_id())
  )
$$;

revoke all on function
  public.receipt_series_key(date), public.receipt_number(date, integer),
  public.next_receipt_number(uuid, date), public.billed_invoices(uuid, uuid[]),
  public.open_invoices(uuid, uuid), public.hold_money(uuid), public.keep_as_saved(),
  public.keep_within_invoice(), public.payment_adds_up(), public.keep_imported_number(),
  public.money_in(), public.receipt_says(uuid, uuid), public.payment_form(uuid),
  public.offered_receipt_number(date), public.payment_says(uuid, uuid), public.payment_now(uuid),
  public.money_received(integer), public.import_is_untouched(uuid, uuid), public.import_start(),
  public.invoice_numbers_used(text[]), public.save_payment(uuid, text, jsonb),
  public.undo_payment(uuid, text), public.add_payment_file(uuid, text, text),
  public.vat_rate_on(date), public.import_invoices(uuid, jsonb, jsonb),
  public.undo_import(uuid, text), public.payment_file_is_kept(text),
  public.payment_files_are_there(text[]), public.unlinked_payment_files()
from public, anon, authenticated, service_role;

grant execute on function
  public.money_in(), public.payment_form(uuid), public.offered_receipt_number(date),
  public.payment_now(uuid), public.money_received(integer), public.import_start(),
  public.invoice_numbers_used(text[]), public.save_payment(uuid, text, jsonb),
  public.undo_payment(uuid, text), public.add_payment_file(uuid, text, text),
  public.import_invoices(uuid, jsonb, jsonb), public.undo_import(uuid, text),
  public.payment_file_is_kept(text)
to authenticated;
grant execute on function public.unlinked_payment_files() to service_role;

select set_config('lock_timeout', current_setting('before_money_in.lock_timeout'), false);
select set_config('before_money_in.lock_timeout', '', false);

notify pgrst, 'reload schema';
