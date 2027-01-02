-- Money out: suppliers' bills, the files they came as, and what was paid for them (ADR-0052). This
-- file adds to money in (20270102010000), and keeps its functions to what came in.
--
-- What is left to pay of a bill is worked out on every read from the payments that were not undone,
-- and is stored nowhere. Who may use all of this is `invoice_org_id()`'s to say, as before.

select set_config('before_money_out.lock_timeout', current_setting('lock_timeout'), false);
set lock_timeout = '3s';

-- A bill points at an order of its own supplier by these three, and at no other.
alter table public.purchase_orders
  add constraint purchase_orders_org_supplier_and_id_key unique (org_id, supplier_id, id);

-- ---------------------------------------------------------------------------------
-- The rates
-- ---------------------------------------------------------------------------------

-- What is suggested to hold back of a bill, by what it is for. Goods have none.
alter table public.tax_rates
  drop constraint tax_rates_kind_is_known,
  add constraint tax_rates_kind_is_known check (
    kind in ('vat', 'withheld', 'withheld_transport', 'withheld_service', 'withheld_rent')
  );

comment on table public.tax_rates is
  'The VAT rate, the rates a client may hold back, and those suggested for a bill, each from a day on. The pages and functions read them here and nowhere else.';

insert into public.tax_rates (kind, starts_on, rate)
values
  ('withheld_transport', '2000-01-01', 100), ('withheld_service', '2000-01-01', 300),
  ('withheld_rent', '2000-01-01', 500);

-- ---------------------------------------------------------------------------------
-- The bills
-- ---------------------------------------------------------------------------------

-- The one rule for whether two numbers are the same bill's: capitals, spaces and dashes do not count.
create function public.bill_number_key(number text)
returns text
language sql immutable set search_path = public, pg_temp
as $$
  select lower(regexp_replace(
    normalize(coalesce(number, ''), nfkc),
    U&'[[:space:]\00AD\200B-\200F\2010-\2015\2060\2212\FEFF-]+', '', 'g'
  ))
$$;

create table public.supplier_bills (
  id                 uuid primary key default gen_random_uuid(),
  org_id             uuid not null references public.orgs(id),
  created_by_user_id uuid not null,
  created_at         timestamptz not null default now(),
  -- The page's own mark of the save that made it, and of the last one that changed it, so the same
  -- one sent twice is one bill and one change. The first stays, whoever changes the bill after it.
  request_id         uuid not null,
  changed_request_id uuid,
  -- Counts the changes, so that nobody saves over what they have not seen.
  version            integer not null default 1,

  supplier_id        uuid not null,
  supplier_branch    text not null default '',
  number             text not null,
  number_key         text not null generated always as (public.bill_number_key(number)) stored,
  billed_on          date not null,
  -- Null where the bill does not say.
  due_on             date,

  -- As the bill has them, in THB, always. Null where nobody has said. `vat_base` is what the VAT was
  -- worked out on, which may be a part of the amount, and is never worked back from the total.
  before_vat         numeric(14,2),
  vat_base           numeric(14,2),
  vat                numeric(14,2),
  total              numeric(14,2) not null,
  -- Whom the bill names as its buyer.
  buyer_name         text not null default '',
  buyer_tax_number   text not null default '',

  -- What it is for, and the tax to hold back when it is paid: the rate that was chosen, null for
  -- none, and the amount, which somebody may have put right by hand.
  kind               text not null,
  withheld_rate      integer,
  withheld           numeric(14,2) not null default 0,

  -- Whether it is a full tax invoice, a short one, or a bill whose tax invoice has not come.
  tax_invoice        text not null default 'none',
  -- Entertainment or a passenger car. Null for everything else.
  special            text,
  claims_vat         boolean not null default false,
  -- The first day of the month that its VAT is used in.
  claimed_in         date,

  purchase_order_id  uuid,
  note               text not null default '',

  cancelled_at         timestamptz,
  cancelled_by_user_id uuid,
  cancelled_why        text,

  constraint supplier_bills_org_and_id_key unique (org_id, id),
  constraint supplier_bills_one_for_a_request unique (org_id, request_id),
  constraint supplier_bills_one_change_for_a_request unique (org_id, changed_request_id),
  constraint supplier_bills_created_by_membership_fkey
    foreign key (org_id, created_by_user_id) references public.memberships (org_id, user_id),
  constraint supplier_bills_cancelled_by_membership_fkey
    foreign key (org_id, cancelled_by_user_id) references public.memberships (org_id, user_id),
  constraint supplier_bills_supplier_id_fkey
    foreign key (org_id, supplier_id) references public.suppliers (org_id, id),
  constraint supplier_bills_purchase_order_id_fkey
    foreign key (org_id, supplier_id, purchase_order_id)
    references public.purchase_orders (org_id, supplier_id, id),

  constraint supplier_bills_number_is_text check (
    number = btrim(number) and char_length(number) <= 60 and number !~ '[[:cntrl:]]'
    and public.bill_number_key(number) <> ''
  ),
  -- No year of another calendar.
  constraint supplier_bills_days_are_likely check (
    billed_on between date '1990-01-01' and date '2199-12-31'
    and due_on between date '1990-01-01' and date '2199-12-31'
  ),
  constraint supplier_bills_amounts_are_amounts check (
    total > 0 and before_vat >= 0 and vat_base >= 0 and vat >= 0 and withheld >= 0 and withheld < total
  ),
  constraint supplier_bills_words_are_short check (
    char_length(supplier_branch) <= 80 and char_length(buyer_name) <= 200
    and char_length(buyer_tax_number) <= 40 and char_length(note) <= 1000
  ),
  constraint supplier_bills_kind_is_known check (
    kind in ('goods', 'service', 'transport', 'rent', 'other')
  ),
  constraint supplier_bills_withheld_rate_is_a_rate check (withheld_rate between 0 and 9999),
  constraint supplier_bills_withheld_has_its_amount check (coalesce(withheld_rate, 0) = 0 or withheld > 0),
  constraint supplier_bills_tax_invoice_is_known check (tax_invoice in ('full', 'short', 'none')),
  constraint supplier_bills_special_is_known check (special in ('entertainment', 'car')),
  constraint supplier_bills_claim_is_a_claim check (
    claims_vat = (claimed_in is not null)
    and (not claims_vat or (
      tax_invoice = 'full' and coalesce(vat, 0) > 0
      and extract(day from claimed_in) = 1
      and claimed_in >= date_trunc('month', billed_on::timestamp)
      and claimed_in <= date_trunc('month', billed_on::timestamp) + interval '6 months'
    ))
  ),
  constraint supplier_bills_cancelled_says_all check (
    num_nulls(cancelled_at, cancelled_by_user_id, cancelled_why) in (0, 3)
    and (cancelled_why is null or char_length(btrim(cancelled_why)) between 1 and 500)
  )
);

comment on table public.supplier_bills is
  'One bill of one supplier (ADR-0052). It can be changed while nothing is paid on it, and is never deleted; a wrong one is cancelled, with a reason.';

create unique index supplier_bills_one_for_a_number
  on public.supplier_bills (org_id, supplier_id, number_key) where cancelled_at is null;
create index supplier_bills_number_idx on public.supplier_bills (org_id, number_key);
create index supplier_bills_order_idx on public.supplier_bills (org_id, supplier_id, purchase_order_id);

-- The row is there before the bytes are, so that there is never a file that nobody knows of.
create table public.bill_files (
  id                uuid primary key default gen_random_uuid(),
  org_id            uuid not null references public.orgs(id),
  added_by_user_id  uuid not null,
  added_at          timestamptz not null default now(),

  path              text not null unique,
  file_name         text not null,
  -- What it is, by what is in it.
  kind              text not null,
  sha256            text not null,

  -- What was read from it, for a person to check, or why nothing was. Both are null until it has been
  -- looked at. None of it is a figure of the company's until a bill is saved.
  read              jsonb,
  unread            text,

  -- Somebody has asked for it to go. It is what lets the bytes go while the row still names them.
  being_removed     boolean not null default false,
  bill_id           uuid,
  -- Its bill was cancelled. It stays with it, and the same file can come in again.
  bill_cancelled_at timestamptz,

  constraint bill_files_added_by_membership_fkey
    foreign key (org_id, added_by_user_id) references public.memberships (org_id, user_id),
  constraint bill_files_bill_id_fkey
    foreign key (org_id, bill_id) references public.supplier_bills (org_id, id),
  constraint bill_files_path_is_its_own check (
    path ~ ('^' || org_id::text || '/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.' || kind || '$')
  ),
  constraint bill_files_kind_is_known check (kind in ('pdf', 'jpg', 'png', 'xls', 'xlsx')),
  constraint bill_files_name_is_a_name check (
    char_length(file_name) between 1 and 200 and file_name !~ '[[:cntrl:]]'
  ),
  constraint bill_files_sha256_is_one check (sha256 ~ '^[0-9a-f]{64}$'),
  constraint bill_files_read_is_short check (
    jsonb_typeof(read) = 'object' and char_length(read::text) <= 8000
  ),
  constraint bill_files_unread_is_known check (
    unread in (
      'photo', 'sheet', 'locked', 'damaged', 'too_long', 'too_slow', 'no_words', 'other_currency',
      'other_paper', 'nothing_certain'
    )
  ),
  constraint bill_files_cancelled_had_a_bill check (bill_cancelled_at is null or bill_id is not null),
  constraint bill_files_on_a_bill_stay check (bill_id is null or not being_removed)
);

comment on table public.bill_files is
  'A file that came in as a supplier''s bill. One that was never saved as a bill can be removed; one that was stays (ADR-0052).';

create unique index bill_files_one_for_a_file
  on public.bill_files (org_id, sha256) where bill_cancelled_at is null;
create index bill_files_bill_idx on public.bill_files (org_id, bill_id);

-- ---------------------------------------------------------------------------------
-- A payment that goes out
-- ---------------------------------------------------------------------------------

alter table public.payments
  add column supplier_id uuid,
  add constraint payments_supplier_id_fkey
    foreign key (org_id, supplier_id) references public.suppliers (org_id, id),
  drop constraint payments_are_from_a_client,
  add constraint payments_have_one_side check (
    (direction = 'in' and client_id is not null and supplier_id is null)
    or (direction = 'out' and supplier_id is not null and client_id is null
      and import_batch_id is null and paid_on is not null)
  );

comment on table public.payments is
  'One payment, from one client (`in`) or to one supplier (`out`). It never changes and is never deleted; a wrong one is undone, with a reason (ADR-0051, ADR-0052).';
comment on column public.payments.amount is
  'What reached the bank, or left it. In THB, always.';

create index payments_supplier_idx on public.payments (org_id, supplier_id);

alter table public.payment_lines
  add column supplier_bill_id uuid,
  -- How much of it was tax held back of this bill. Of an invoice only the payment says it.
  add column withheld numeric(14,2) not null default 0,
  -- The number that the bill had. Once the payment is undone the bill can be put right, and this stays.
  add column bill_number text,
  add constraint payment_lines_supplier_bill_id_fkey
    foreign key (org_id, supplier_bill_id) references public.supplier_bills (org_id, id),
  drop constraint payment_lines_pay_one_thing,
  add constraint payment_lines_pay_one_thing check (
    num_nonnulls(tax_invoice_id, imported_invoice_id, supplier_bill_id) = 1
  ),
  add constraint payment_lines_bill_has_its_number check (
    (bill_number is null) = (supplier_bill_id is null)
  ),
  add constraint payment_lines_withheld_is_of_a_bill check (
    -- Some of it is money: tax alone pays nobody.
    withheld >= 0 and withheld < amount and (withheld = 0 or supplier_bill_id is not null)
  );

create unique index payment_lines_one_for_a_bill
  on public.payment_lines (org_id, supplier_bill_id, payment_id) where supplier_bill_id is not null;

-- ---------------------------------------------------------------------------------
-- What is left
-- ---------------------------------------------------------------------------------

-- The bills of an Org among `ids` that were not cancelled, with what is paid of them and how much
-- of that was tax held back. Every amount on the pages of money out and in the checks below is
-- from here. What is left to pay is `total - paid`, and of it `withheld - held` is still held back.
create function public.bills_with_paid(org uuid, ids uuid[])
returns table (
  id uuid, version integer, supplier_id uuid, number text, billed_on date, due_on date,
  tax_invoice text, total numeric, withheld numeric, paid numeric, held numeric
)
language sql stable security definer set search_path = public, pg_temp
as $$
  select b.id, b.version, b.supplier_id, b.number, b.billed_on, b.due_on, b.tax_invoice, b.total,
    b.withheld, so_far.paid, so_far.held
  from supplier_bills b
  cross join lateral (
    select coalesce(sum(l.amount), 0) as paid, coalesce(sum(l.withheld), 0) as held
    from payment_lines l
    join payments p on p.id = l.payment_id and p.org_id = l.org_id
    where l.supplier_bill_id = b.id and l.org_id = b.org_id and p.undone_at is null
  ) so_far
  where b.org_id = org and b.id = any (ids) and b.cancelled_at is null
$$;

-- What of them is still to be paid, the first due first, as the pages read it. Amounts are text, so
-- that none becomes a floating point number on the way.
create function public.open_bills(org uuid, supplier uuid)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', b.id, 'version', b.version, 'number', b.number, 'supplier_id', b.supplier_id,
      'supplier', s.name, 'billed_on', b.billed_on, 'due_on', b.due_on, 'tax_invoice', b.tax_invoice,
      'total', b.total::text,
      'left', (b.total - b.paid)::numeric(14,2)::text,
      'withheld', (b.withheld - b.held)::numeric(14,2)::text
    ) order by coalesce(b.due_on, b.billed_on), b.billed_on, lower(b.number), b.id
  ), '[]'::jsonb)
  from public.bills_with_paid(org, array(
    select i.id from supplier_bills i
    where i.org_id = org and i.cancelled_at is null
      and (supplier is null or i.supplier_id = open_bills.supplier)
  )) b
  join suppliers s on s.id = b.supplier_id and s.org_id = org
  where b.total > b.paid
$$;

-- ---------------------------------------------------------------------------------
-- What holds for every role
-- ---------------------------------------------------------------------------------

-- A bill is changed only while nothing is paid on it, and never once it was cancelled. Its row is
-- held here, and held by a payment that is being saved, so the two cannot pass each other.
create function public.keep_bill()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' or old.cancelled_at is not null
    or (new.id, new.org_id, new.created_by_user_id, new.created_at, new.request_id)
      is distinct from (old.id, old.org_id, old.created_by_user_id, old.created_at, old.request_id)
  then
    raise exception using errcode = '42501', message = 'this is kept as it was saved';
  end if;
  if exists (
    select 1 from public.bills_with_paid(old.org_id, array[old.id]) b where b.paid > 0
  ) then
    raise exception using errcode = '42501', message = 'something is paid on this bill';
  end if;

  new.version := old.version + 1;

  return new;
end
$$;

create trigger supplier_bills_keep
  before update or delete on public.supplier_bills
  for each row execute function public.keep_bill();

-- On a bill a file stays as it is. Until then it can be read, go onto a bill, or be removed.
create function public.keep_bill_file()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    if old.bill_id is null then return old; end if;
  elsif to_jsonb(new) - array['read', 'unread', 'being_removed', 'bill_id', 'bill_cancelled_at']
      = to_jsonb(old) - array['read', 'unread', 'being_removed', 'bill_id', 'bill_cancelled_at']
    and (old.bill_id is null or (
      old.bill_cancelled_at is null
      and to_jsonb(new) - 'bill_cancelled_at' = to_jsonb(old) - 'bill_cancelled_at'
    ))
  then
    return new;
  end if;

  raise exception using errcode = '42501', message = 'this is kept as it was saved';
end
$$;

create trigger bill_files_keep
  before update or delete on public.bill_files
  for each row execute function public.keep_bill_file();

-- Whether a payment takes too much, by what it would leave of a bill and of the tax to hold back of
-- it. With something left, some of that is money: tax alone cannot be paid.
create function public.is_more_than_left(rest numeric, tax numeric)
returns boolean
language sql immutable set search_path = public, pg_temp
as $$
  select tax < 0 or rest < tax or (rest = tax and rest > 0)
$$;

-- Never more than is left of a bill, of the tax to hold back of it, or of the money without that
-- tax, and never a bill of another supplier. The bill is held until the payment is through, so of
-- two that pay the last of it the second finds it gone. Its number is put down as it is by now.
create function public.keep_within_bill()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
declare
  its record;
begin
  perform 1 from supplier_bills b
  where b.id = new.supplier_bill_id and b.org_id = new.org_id for update;

  select b.* into its
  from public.bills_with_paid(new.org_id, array[new.supplier_bill_id]) b
  join payments p
    on p.id = new.payment_id and p.org_id = new.org_id and p.supplier_id = b.supplier_id;

  if its.id is null then
    raise exception using errcode = '23514', message = 'not a bill of this supplier';
  end if;
  if public.is_more_than_left(its.total - its.paid - new.amount, its.withheld - its.held - new.withheld) then
    raise exception using errcode = '23514', message = 'more than is left on the bill';
  end if;

  new.bill_number := its.number;

  return new;
end
$$;

-- An invoice is asked about as before, and a bill by its own rule.
drop trigger payment_lines_within_invoice on public.payment_lines;
create trigger payment_lines_within_invoice
  before insert on public.payment_lines
  for each row when (new.supplier_bill_id is null)
  execute function public.keep_within_invoice();
create trigger payment_lines_within_bill
  before insert on public.payment_lines
  for each row when (new.supplier_bill_id is not null)
  execute function public.keep_within_bill();

-- As it was, and the tax held back of the bills is that of their payment.
create or replace function public.payment_adds_up()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
declare
  its constant uuid := coalesce(to_jsonb(new) ->> 'payment_id', to_jsonb(new) ->> 'id');
begin
  if exists (
    select 1
    from payments p
    cross join lateral (
      select sum(l.amount) as amount, sum(l.withheld) as withheld
      from payment_lines l where l.payment_id = p.id and l.org_id = p.org_id
    ) its_lines
    where p.id = its and (
      p.amount + p.withheld is distinct from its_lines.amount
      or (p.direction = 'out' and p.withheld is distinct from its_lines.withheld)
    )
  ) then
    raise exception using errcode = '23514', message = 'the money and the invoices differ';
  end if;

  return null;
end
$$;

-- ---------------------------------------------------------------------------------
-- Money in stays what came in
-- ---------------------------------------------------------------------------------

-- As it was, of what came in.
create or replace function public.money_received(skip integer)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(
    public.payment_says(latest.org_id, latest.id) order by latest.created_at desc, latest.id
  ), '[]'::jsonb)
  from (
    select p.id, p.org_id, p.created_at from payments p
    where p.org_id = (select public.invoice_org_id()) and p.direction = 'in' and not exists (
      select 1 from import_batches b
      where b.id = p.import_batch_id and b.org_id = p.org_id and b.undone_at is not null
    )
    order by p.created_at desc, p.id
    offset greatest(skip, 0) limit 51
  ) latest
$$;

-- One payment of either side, undone with the reason.
create function public.undo_one_payment(side text, payment uuid, why text)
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

  select * into its from payments p
  where p.id = payment and p.org_id = org and p.direction = side;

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

-- As it was, of what came in.
create or replace function public.undo_payment(payment uuid, why text)
returns jsonb
language sql volatile security definer set search_path = public, pg_temp
as $$
  select public.undo_one_payment('in', payment, why)
$$;

-- What it paid is open again.
create function public.undo_bill_payment(payment uuid, why text)
returns jsonb
language sql volatile security definer set search_path = public, pg_temp
as $$
  select public.undo_one_payment('out', payment, why)
$$;

-- As it was. The slip may be of money that went out. What a client held back is of money that came in.
create or replace function public.add_payment_file(payment uuid, kind text, path text)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  org uuid := public.invoice_org_id();
begin
  if not exists (
    select 1 from payments p
    where p.id = payment and p.org_id = org and p.undone_at is null
      and (p.direction = 'in' or add_payment_file.kind = 'slip')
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

-- ---------------------------------------------------------------------------------
-- What is told of a supplier and of an order
-- ---------------------------------------------------------------------------------

-- To record a bill somebody has to say whose it is and which order it is for. These two are all that
-- the accountant is told of either (ADR-0052): each names what it answers, and the tables, the
-- pages and every other function of suppliers and orders stay closed to them.

-- Of a supplier: its name, legal name, tax number and branch.
create function public.bill_suppliers()
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', s.id, 'name', s.name, 'legal_name', s.legal_name, 'tax_number', s.tax_number,
      'branch', s.branch
    ) order by lower(s.name), s.id
  ), '[]'::jsonb)
  from suppliers s where s.org_id = (select public.invoice_org_id())
$$;

-- Of an order that was sent to one supplier: its number, supplier, date and total, worked out as
-- src/lib/papers/figures.ts does for the paper. One in another currency has no total in baht, and is
-- not among them.
create function public.bill_orders(supplier uuid)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', o.id, 'number', o.number, 'supplier_id', o.supplier_id, 'ordered_on', o.ordered_on,
      'total', (goods.net + case
        when o.vat = 'before' then round(goods.net * o.vat_rate / 10000, 2) else 0
      end)::numeric(14,2)::text
    ) order by o.ordered_on desc, o.number desc
  ), '[]'::jsonb)
  from purchase_orders o
  cross join lateral (
    select coalesce(sum(round(l.quantity * l.unit_price, 2)), 0) as net
    from purchase_lines l where l.purchase_order_id = o.id and l.org_id = o.org_id
  ) goods
  where o.org_id = (select public.invoice_org_id()) and o.supplier_id = supplier
    and o.sent_at is not null and o.currency = 'THB'
$$;

-- Adds a supplier from a bill, with those four and no more. One that is there is answered and never
-- changed, and one that looks like another asks first, unless `sure`. `in_org` is the Org the page was
-- of, as for `save_supplier`.
create function public.add_bill_supplier(says jsonb, sure boolean, in_org uuid)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  org    uuid := public.invoice_org_id();
  called constant text := btrim(coalesce(says ->> 'name', ''), E' \t\r\n');
  tax    constant text := btrim(coalesce(says ->> 'tax_number', ''));
  key    constant text := public.supplier_key(says ->> 'name');
  other  uuid;
  alike  jsonb;
  added  uuid;
begin
  if org is null then
    raise exception using errcode = '42501', message = 'not yours to change';
  end if;
  if org is distinct from in_org then return jsonb_build_object('answer', 'other_org'); end if;
  if called = '' then return jsonb_build_object('answer', 'name_missing'); end if;
  if char_length(called) > 200 then return jsonb_build_object('answer', 'too_long'); end if;

  -- The names are compared and written in one go.
  perform 1 from orgs o where o.id = org for no key update;

  other := public.supplier_with_key(org, array[key], null);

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
      where s.org_id = org and (
        public.names_look_alike(key, s.name_key) or public.names_look_alike(key, s.other_name_key)
        or (regexp_replace(tax, '\D', '', 'g') ~ '^\d{13}$'
          and regexp_replace(s.tax_number, '\D', '', 'g') = regexp_replace(tax, '\D', '', 'g'))
      )
      order by s.name, s.id
      limit 3
    ) s;

    if alike is not null then return jsonb_build_object('answer', 'alike', 'suppliers', alike); end if;
  end if;

  insert into suppliers (org_id, name, legal_name, tax_number, branch)
  values (
    org, called, btrim(coalesce(says ->> 'legal_name', '')), tax,
    btrim(coalesce(says ->> 'branch', ''))
  )
  returning id into added;

  return jsonb_build_object('answer', 'saved', 'id', added);
exception when check_violation then
  return jsonb_build_object('answer', 'too_long');
end
$$;

-- As it was, and a supplier with a bill or a payment stays.
create or replace function public.delete_supplier(supplier uuid, known integer)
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
    or exists (select 1 from supplier_bills b where b.org_id = org and b.supplier_id = supplier)
    or exists (select 1 from payments p where p.org_id = org and p.supplier_id = supplier)
  then
    return 'in_use';
  end if;

  -- What is left are marks that ended without a price.
  delete from supplier_asks a where a.org_id = org and a.supplier_id = supplier;
  delete from suppliers s where s.id = its.id;

  return 'deleted';
end
$$;

-- ---------------------------------------------------------------------------------
-- The files
-- ---------------------------------------------------------------------------------

create function public.bill_bytes_are_there(path text)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1 from storage.objects o
    where o.bucket_id = 'bill-files' and o.name = bill_bytes_are_there.path
  )
$$;

-- A place for a file, before it is sent. The same file again is answered with where it is, and one
-- that did not arrive the first time has its place still.
create function public.add_bill_file(path text, file_name text, kind text, sha256 text)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
-- `sha256` below is the column. What was sent is always called by the function's name.
#variable_conflict use_column
declare
  org  uuid := public.invoice_org_id();
  its  bill_files;
  anew uuid;
begin
  if org is null then
    raise exception using errcode = '42501', message = 'not yours to change';
  end if;

  insert into bill_files (org_id, added_by_user_id, path, file_name, kind, sha256)
  values (
    org, auth.uid(), add_bill_file.path, add_bill_file.file_name, add_bill_file.kind,
    add_bill_file.sha256
  )
  on conflict (org_id, sha256) where bill_cancelled_at is null do nothing
  returning id into anew;

  if anew is not null then
    return jsonb_build_object('answer', 'added', 'id', anew, 'path', add_bill_file.path);
  end if;

  select * into strict its from bill_files f
  where f.org_id = org and f.sha256 = add_bill_file.sha256 and f.bill_cancelled_at is null
  for update;

  -- Somebody wants it after all.
  if its.being_removed then
    update bill_files f set being_removed = false where f.id = its.id;
  end if;

  if its.bill_id is null and not public.bill_bytes_are_there(its.path) then
    return jsonb_build_object('answer', 'added', 'id', its.id, 'path', its.path);
  end if;

  return jsonb_build_object(
    'answer', 'already', 'id', its.id, 'bill_id', its.bill_id
  );
end
$$;

-- What was read from one that waits, or why nothing was.
create function public.set_bill_file_read(file uuid, says jsonb, why text)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
begin
  update bill_files f set read = says, unread = why
  where f.id = file and f.org_id = public.invoice_org_id() and f.bill_id is null;

  return jsonb_build_object('answer', case when found then 'saved' else 'not_found' end);
end
$$;

-- Takes away a file that is on no bill. The first time it is marked, which lets its bytes go. Its row
-- goes when they have gone, and not because somebody says that they have.
create function public.remove_bill_file(file uuid)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  org uuid := public.invoice_org_id();
  its bill_files;
begin
  if org is null then
    raise exception using errcode = '42501', message = 'not yours to change';
  end if;

  select * into its from bill_files f where f.id = file and f.org_id = org for update;

  if its.id is null then return jsonb_build_object('answer', 'not_found'); end if;
  if its.bill_id is not null then
    return jsonb_build_object('answer', 'on_a_bill', 'id', its.bill_id);
  end if;

  if public.bill_bytes_are_there(its.path) then
    update bill_files f set being_removed = true where f.id = its.id;

    return jsonb_build_object('answer', 'marked', 'path', its.path);
  end if;

  delete from bill_files f where f.id = its.id;

  return jsonb_build_object('answer', 'removed');
end
$$;

-- ---------------------------------------------------------------------------------
-- What the screens read
-- ---------------------------------------------------------------------------------

-- The bill that has this number already, or null.
create function public.bill_with_number(supplier uuid, number text)
returns uuid
language sql stable security definer set search_path = public, pg_temp
as $$
  select b.id from supplier_bills b
  where b.org_id = (select public.invoice_org_id()) and b.supplier_id = supplier
    and b.cancelled_at is null and b.number_key = public.bill_number_key(bill_with_number.number)
$$;

-- The files that wait to be checked, and the bills that wait to be paid. `same_as` is the bill that a
-- file is another copy of, by the supplier's tax number and the number that were read.
create function public.money_out()
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'today', (now() at time zone o.timezone)::date,
    'files', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', f.id, 'name', f.file_name, 'kind', f.kind, 'read', f.read, 'unread', f.unread,
        'arrived', public.bill_bytes_are_there(f.path), 'being_removed', f.being_removed, 'same_as', (
          select b.id
          from supplier_bills b
          join suppliers s on s.id = b.supplier_id and s.org_id = b.org_id
          where b.org_id = f.org_id and b.cancelled_at is null
            and b.number_key = public.bill_number_key(f.read ->> 'number')
            and regexp_replace(s.tax_number, '\D', '', 'g') = f.read ->> 'sellerTaxNumber'
            and f.read ->> 'sellerTaxNumber' <> ''
          order by b.created_at, b.id
          limit 1
        )
      ) order by f.added_at, f.id)
      from bill_files f where f.org_id = o.id and f.bill_id is null
    ), '[]'::jsonb),
    'bills', public.open_bills(o.id, null)
  )
  from orgs o where o.id = (select public.invoice_org_id())
$$;

-- What the page of one bill needs besides the bill: the company that it has to name, and the rates.
create function public.bill_start()
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'today', (now() at time zone o.timezone)::date,
    'company', jsonb_build_object(
      'name_th', coalesce(d.name_th, ''), 'name_en', coalesce(d.name_en, ''),
      'tax_number', coalesce(d.tax_number, '')
    ),
    'rates', coalesce((
      select jsonb_agg(
        jsonb_build_object('kind', r.kind, 'starts_on', r.starts_on, 'rate', r.rate)
        order by r.kind, r.starts_on, r.rate
      )
      from tax_rates r where r.kind <> 'withheld'
    ), '[]'::jsonb)
  )
  from orgs o
  left join org_paper_details d on d.org_id = o.id
  where o.id = (select public.invoice_org_id())
$$;

-- One bill as it was saved, with its files and what was paid of it. Undone payments stay in it.
create function public.bill_now(bill uuid)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', b.id, 'version', b.version, 'supplier_id', b.supplier_id, 'supplier', s.name,
    'supplier_branch', b.supplier_branch, 'number', b.number, 'billed_on', b.billed_on,
    'due_on', b.due_on, 'before_vat', b.before_vat::text, 'vat_base', b.vat_base::text,
    'vat', b.vat::text, 'total', b.total::text, 'buyer_name', b.buyer_name,
    'buyer_tax_number', b.buyer_tax_number, 'kind', b.kind, 'withheld_rate', b.withheld_rate,
    'withheld', b.withheld::text, 'tax_invoice', b.tax_invoice, 'special', b.special,
    'claims_vat', b.claims_vat, 'claimed_in', b.claimed_in,
    'purchase_order_id', b.purchase_order_id, 'purchase_order', (
      select p.number from purchase_orders p
      where p.id = b.purchase_order_id and p.org_id = b.org_id
    ),
    'note', b.note,
    'cancelled_on', (b.cancelled_at at time zone o.timezone)::date,
    'cancelled_why', b.cancelled_why,
    -- What the supplier still gets of it, without the tax to hold back.
    'to_pay', (
      select (n.total - n.paid - (n.withheld - n.held))::numeric(14,2)::text
      from public.bills_with_paid(b.org_id, array[b.id]) n
    ),
    'files', coalesce((
      select jsonb_agg(
        jsonb_build_object('id', f.id, 'name', f.file_name, 'kind', f.kind) order by f.added_at, f.id
      )
      from bill_files f where f.bill_id = b.id and f.org_id = b.org_id
    ), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', p.id, 'paid_on', p.paid_on, 'amount', (l.amount - l.withheld)::text,
          'undone', p.undone_at is not null
        ) order by p.created_at, p.id
      )
      from payment_lines l
      join payments p on p.id = l.payment_id and p.org_id = l.org_id
      where l.supplier_bill_id = b.id and l.org_id = b.org_id
    ), '[]'::jsonb)
  )
  from supplier_bills b
  join orgs o on o.id = b.org_id
  join suppliers s on s.id = b.supplier_id and s.org_id = b.org_id
  where b.id = bill and b.org_id = (select public.invoice_org_id())
$$;

-- The bills that were paid and look like one of these: as much, and of the same supplier and day or
-- with the same number. A person says whether it is the same. Each is there once for a bill, with the
-- latest payment of it.
create function public.bills_paid_before(org uuid, bills uuid[])
returns table (bill uuid, id uuid, number text, payment uuid, paid_on date)
language sql stable security definer set search_path = public, pg_temp
as $$
  select distinct on (b.id, o.id) b.id, o.id, o.number, p.id, p.paid_on
  from supplier_bills b
  join supplier_bills o
    on o.org_id = b.org_id and o.id <> b.id and o.cancelled_at is null and o.total = b.total
    and (o.number_key = b.number_key or (o.supplier_id = b.supplier_id and o.billed_on = b.billed_on))
  join payment_lines l on l.supplier_bill_id = o.id and l.org_id = o.org_id
  join payments p on p.id = l.payment_id and p.org_id = l.org_id and p.undone_at is null
  where b.id = any (bills) and b.org_id = org
  order by b.id, o.id, p.paid_on desc, p.created_at desc, p.id
$$;

-- Everything the page of one payment needs: the supplier's bills that are open, and for each those
-- that it may be a second copy of. Null for a bill that is not the caller's.
create function public.bill_payment_form(bill uuid)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'today', (now() at time zone o.timezone)::date,
    'supplier_id', s.id, 'supplier', s.name,
    'open', coalesce((
      select jsonb_agg(
        open.it || jsonb_build_object('paid_before', (
          select coalesce(jsonb_agg(
            jsonb_build_object(
              'id', paid.id, 'number', paid.number, 'payment', paid.payment, 'paid_on', paid.paid_on
            ) order by paid.paid_on desc, paid.id
          ), '[]'::jsonb)
          from public.bills_paid_before(o.id, array[(open.it ->> 'id')::uuid]) paid
        )) order by open.at
      )
      from jsonb_array_elements(public.open_bills(o.id, s.id)) with ordinality as open (it, at)
    ), '[]'::jsonb)
  )
  from supplier_bills b
  join orgs o on o.id = b.org_id
  join suppliers s on s.id = b.supplier_id and s.org_id = b.org_id
  where b.id = bill and b.org_id = (select public.invoice_org_id())
$$;

-- One payment that went out, for the two functions below. Null for one that came in.
create function public.bill_payment_says(org uuid, payment uuid)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', p.id, 'supplier', s.name, 'paid_on', p.paid_on, 'amount', p.amount::text,
    'withheld', p.withheld::text, 'undone_on', (p.undone_at at time zone o.timezone)::date,
    'undone_why', p.undone_why,
    'lines', (
      select jsonb_agg(
        jsonb_build_object(
          'id', b.id, 'number', l.bill_number, 'amount', l.amount::text, 'withheld', l.withheld::text
        ) order by b.billed_on, lower(l.bill_number), l.id
      )
      from payment_lines l
      join supplier_bills b on b.id = l.supplier_bill_id and b.org_id = l.org_id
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
  join suppliers s on s.id = p.supplier_id and s.org_id = p.org_id
  where p.id = payment and p.org_id = org and p.direction = 'out'
$$;

create function public.bill_payment_now(payment uuid)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select public.bill_payment_says((select public.invoice_org_id()), payment)
$$;

-- What was paid, the latest first and fifty at a time, with one more to say that there are more. An
-- undone payment stays in it.
create function public.bills_paid(skip integer)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(
    public.bill_payment_says(latest.org_id, latest.id) order by latest.created_at desc, latest.id
  ), '[]'::jsonb)
  from (
    select p.id, p.org_id, p.created_at from payments p
    where p.org_id = (select public.invoice_org_id()) and p.direction = 'out'
    order by p.created_at desc, p.id
    offset greatest(skip, 0) limit 51
  ) latest
$$;

-- ---------------------------------------------------------------------------------
-- What the screens write
-- ---------------------------------------------------------------------------------

-- Saves a bill (`bill` null), or what was changed on the one a page showed, `known` being its
-- version, and puts `files` with it. The answer is a word; short of `saved` nothing is written.
create function public.save_bill(request uuid, bill uuid, known integer, files uuid[], says jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  org    uuid := public.invoice_org_id();
  payee  constant uuid := says ->> 'supplier_id';
  ordered constant uuid := says ->> 'purchase_order_id';
  its    supplier_bills;
  other  uuid;
  saved  uuid;
  file   record;
begin
  if org is null or not exists (select 1 from suppliers s where s.id = payee and s.org_id = org) then
    raise exception using errcode = '42501', message = 'not yours to change';
  end if;

  -- One at a time, so that of two saves the second sees the first.
  perform public.hold_money(org);

  -- The same save again: its answer was lost on the way, or the button was pressed twice.
  select b.id into saved from supplier_bills b
  where b.org_id = org and request in (b.request_id, b.changed_request_id);

  if saved is not null then
    return jsonb_build_object('answer', 'already', 'id', saved);
  end if;

  if bill is not null then
    select * into its from supplier_bills b where b.id = bill and b.org_id = org for update;

    if its.id is null then return jsonb_build_object('answer', 'not_found'); end if;
    if its.cancelled_at is not null then return jsonb_build_object('answer', 'cancelled'); end if;
    if exists (
      select 1 from public.bills_with_paid(org, array[its.id]) p where p.paid > 0
    ) then
      return jsonb_build_object('answer', 'is_paid');
    end if;
    if its.version is distinct from known then return jsonb_build_object('answer', 'changed'); end if;
  end if;

  select b.id into other from supplier_bills b
  where b.org_id = org and b.supplier_id = payee and b.cancelled_at is null
    and b.number_key = public.bill_number_key(says ->> 'number') and b.id is distinct from its.id;

  if other is not null then
    return jsonb_build_object('answer', 'exists', 'id', other);
  end if;

  if ordered is not null and not exists (
    select 1 from purchase_orders o
    where o.id = ordered and o.org_id = org and o.supplier_id = payee and o.sent_at is not null
      and o.currency = 'THB'
  ) then
    return jsonb_build_object('answer', 'order_changed');
  end if;

  -- Held, so that none is removed on the way.
  perform 1 from bill_files f where f.id = any (files) and f.org_id = org order by f.id for update;

  for file in
    select f.id, f.bill_id, f.being_removed or not public.bill_bytes_are_there(f.path) as gone
    from unnest(files) as asked (id)
    left join bill_files f on f.id = asked.id and f.org_id = org and f.bill_cancelled_at is null
  loop
    if file.bill_id is not null then
      return jsonb_build_object('answer', 'exists', 'id', file.bill_id);
    end if;
    if file.id is null or file.gone then
      return jsonb_build_object('answer', 'file_gone');
    end if;
  end loop;

  if its.id is null then
    insert into supplier_bills (
      org_id, created_by_user_id, request_id, supplier_id, supplier_branch, number, billed_on, due_on,
      before_vat, vat_base, vat, total, buyer_name, buyer_tax_number, kind, withheld_rate, withheld,
      tax_invoice, special, claims_vat, claimed_in, purchase_order_id, note
    )
    select org, auth.uid(), request, n.* from public.bill_as_said(says) n
    returning id into saved;
  else
    update supplier_bills b set (
      changed_request_id, supplier_id, supplier_branch, number, billed_on, due_on, before_vat, vat_base, vat,
      total, buyer_name, buyer_tax_number, kind, withheld_rate, withheld, tax_invoice, special,
      claims_vat, claimed_in, purchase_order_id, note
    ) = (select request, n.* from public.bill_as_said(says) n)
    where b.id = its.id
    returning b.id into saved;
  end if;

  update bill_files f set bill_id = saved where f.id = any (files) and f.org_id = org;

  return jsonb_build_object('answer', 'saved', 'id', saved);
end
$$;

-- The fields of a bill out of what a page sends, each by its name. A tab that was pasted with the
-- number is a space.
create function public.bill_as_said(says jsonb)
returns table (
  supplier_id uuid, supplier_branch text, number text, billed_on date, due_on date,
  before_vat numeric, vat_base numeric, vat numeric, total numeric, buyer_name text,
  buyer_tax_number text, kind text, withheld_rate integer, withheld numeric, tax_invoice text,
  special text, claims_vat boolean, claimed_in date, purchase_order_id uuid, note text
)
language sql immutable set search_path = public, pg_temp
as $$
  select (says ->> 'supplier_id')::uuid, btrim(coalesce(says ->> 'supplier_branch', '')),
    btrim(regexp_replace(says ->> 'number', '[[:cntrl:]]+', ' ', 'g')), (says ->> 'billed_on')::date, (says ->> 'due_on')::date,
    (says ->> 'before_vat')::numeric, (says ->> 'vat_base')::numeric, (says ->> 'vat')::numeric,
    (says ->> 'total')::numeric, btrim(coalesce(says ->> 'buyer_name', '')),
    btrim(coalesce(says ->> 'buyer_tax_number', '')), says ->> 'kind',
    (says ->> 'withheld_rate')::integer, coalesce((says ->> 'withheld')::numeric, 0),
    coalesce(says ->> 'tax_invoice', 'none'), says ->> 'special',
    coalesce((says ->> 'claims_vat')::boolean, false), (says ->> 'claimed_in')::date,
    (says ->> 'purchase_order_id')::uuid, btrim(coalesce(says ->> 'note', ''))
$$;

-- Cancels a bill that nothing is paid on, with the reason, `known` being the version that the page
-- showed. It keeps its place, and its number and its file can come in again.
create function public.cancel_bill(bill uuid, known integer, why text)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  org uuid := public.invoice_org_id();
  its supplier_bills;
begin
  if org is null then
    raise exception using errcode = '42501', message = 'not yours to change';
  end if;

  perform public.hold_money(org);

  select * into its from supplier_bills b where b.id = bill and b.org_id = org for update;

  if its.id is null then return jsonb_build_object('answer', 'not_found'); end if;
  if its.cancelled_at is not null then return jsonb_build_object('answer', 'already'); end if;
  if exists (select 1 from public.bills_with_paid(org, array[its.id]) p where p.paid > 0) then
    return jsonb_build_object('answer', 'is_paid');
  end if;
  if its.version is distinct from known then return jsonb_build_object('answer', 'changed'); end if;

  update supplier_bills b set
    cancelled_at = now(), cancelled_by_user_id = auth.uid(), cancelled_why = btrim(why)
  where b.id = its.id;
  update bill_files f set bill_cancelled_at = now() where f.bill_id = its.id and f.org_id = org;

  return jsonb_build_object('answer', 'cancelled');
end
$$;

-- Saves that bills of one supplier were paid, all in one step. `request` is the page's own mark of
-- this save. Each line has all that it pays of its bill, how much of that was tax held back, and the
-- version of the bill that the page showed: one that was changed since is looked at again first. One
-- that looks like a second copy of a paid bill is not saved unless a person is `sure`: that names each
-- `bill` and the `payment` that they were shown beside it, so what was paid since is asked about too.
create function public.pay_bills(request uuid, says jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  org    uuid := public.invoice_org_id();
  payee  constant uuid := says ->> 'supplier_id';
  day    constant date := says ->> 'paid_on';
  money  constant numeric := says ->> 'amount';
  tax    constant numeric := says ->> 'withheld';
  chosen constant uuid[] := array(
    select (l ->> 'id')::uuid from jsonb_array_elements(says -> 'lines') as l
  );
  saved  uuid;
  sums   record;
begin
  if org is null or not exists (select 1 from suppliers s where s.id = payee and s.org_id = org) then
    raise exception using errcode = '42501', message = 'not yours to change';
  end if;

  perform public.hold_money(org);

  select p.id into saved from payments p
  where p.org_id = org and p.request_id = request and p.direction = 'out';

  if saved is not null then
    return jsonb_build_object('answer', 'already', 'id', saved);
  end if;

  if day > (select (now() at time zone o.timezone)::date from orgs o where o.id = org) then
    return jsonb_build_object('answer', 'date_ahead');
  end if;

  select count(distinct b.id) as found, count(*) as asked,
    bool_or(public.is_more_than_left(
      b.total - b.paid - l.amount, b.withheld - b.held - l.withheld
    )) as too_much,
    sum(l.amount) as amount, sum(l.withheld) as withheld
  into strict sums
  from (
    select (t ->> 'id')::uuid as id, (t ->> 'version')::integer as version,
      (t ->> 'amount')::numeric as amount, (t ->> 'withheld')::numeric as withheld
    from jsonb_array_elements(says -> 'lines') as t
  ) l
  left join public.bills_with_paid(org, chosen) b
    on b.id = l.id and b.version = l.version and b.supplier_id = payee;

  if sums.asked = 0 then
    return jsonb_build_object('answer', 'nothing_chosen');
  end if;
  if sums.found < sums.asked then
    return jsonb_build_object('answer', 'changed');
  end if;
  if sums.too_much then
    return jsonb_build_object('answer', 'too_much');
  end if;
  if sums.amount is distinct from money + tax or sums.withheld is distinct from tax then
    return jsonb_build_object('answer', 'not_equal');
  end if;
  if exists (
    select 1 from public.bills_paid_before(org, chosen) paid
    where not coalesce(says -> 'sure', '[]'::jsonb)
      @> jsonb_build_array(jsonb_build_object('bill', paid.bill, 'payment', paid.payment))
  ) then
    return jsonb_build_object('answer', 'paid_before');
  end if;
  if not public.payment_files_are_there(
    array(select f ->> 'path' from jsonb_array_elements(coalesce(says -> 'files', '[]'::jsonb)) as f)
  ) then
    return jsonb_build_object('answer', 'slip_gone');
  end if;

  insert into payments
    (org_id, created_by_user_id, request_id, direction, supplier_id, paid_on, amount, withheld)
  values (org, auth.uid(), request, 'out', payee, day, money, tax)
  returning id into saved;

  insert into payment_lines (org_id, payment_id, supplier_bill_id, amount, withheld)
  select org, saved, (l ->> 'id')::uuid, (l ->> 'amount')::numeric, (l ->> 'withheld')::numeric
  from jsonb_array_elements(says -> 'lines') as l;

  insert into payment_files (org_id, payment_id, kind, path, added_by_user_id)
  select org, saved, 'slip', f ->> 'path', auth.uid()
  from jsonb_array_elements(coalesce(says -> 'files', '[]'::jsonb)) as f;

  return jsonb_build_object('answer', 'saved', 'id', saved);
end
$$;

-- ---------------------------------------------------------------------------------
-- Rows
-- ---------------------------------------------------------------------------------

alter table public.supplier_bills enable row level security;
alter table public.bill_files enable row level security;

create policy invoice_people_read on public.supplier_bills
  for select to authenticated
  using (org_id = (select public.invoice_org_id()));
create policy invoice_people_read on public.bill_files
  for select to authenticated
  using (org_id = (select public.invoice_org_id()));

revoke all on table public.supplier_bills, public.bill_files from anon, authenticated, service_role;
grant select on table public.supplier_bills, public.bill_files to authenticated;
grant select, insert, update, delete on table public.supplier_bills, public.bill_files to service_role;

-- ---------------------------------------------------------------------------------
-- Files
-- ---------------------------------------------------------------------------------
--
-- `{org}/{id}.pdf` and the other endings, as a payment's papers are kept. There is no `update`.

do $$
declare
  -- 10 MB. Kept in step by hand with src/lib/accounting/bill-file.ts.
  largest constant bigint := 10485760;
  types constant text[] := array[
    'application/pdf', 'image/jpeg', 'image/png', 'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ];
begin
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('bill-files', 'bill-files', false, largest, types)
  on conflict do nothing;

  if not exists (
    select 1 from storage.buckets b
    where b.id = 'bill-files' and b.name = 'bill-files' and b.public = false
      and b.file_size_limit = largest and b.allowed_mime_types = types
  ) then
    raise exception 'A storage bucket called "bill-files" already exists with other settings. Nothing was changed. Look at what it holds before going on.';
  end if;
end
$$;

-- One of the caller's that waits for its bytes, or one whose bytes are to go.
create function public.bill_file_waits(path text, to_go boolean)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1 from bill_files f
    where f.path = bill_file_waits.path and f.org_id = (select public.invoice_org_id())
      and f.bill_id is null and f.being_removed = to_go
  )
$$;

create policy bill_files_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'bill-files'
    and (storage.foldername(name))[1] = public.invoice_org_id()::text
  );
create policy bill_files_add on storage.objects
  for insert to authenticated
  with check (bucket_id = 'bill-files' and public.bill_file_waits(name, false));
create policy bill_files_remove on storage.objects
  for delete to authenticated
  using (bucket_id = 'bill-files' and public.bill_file_waits(name, true));

-- For the daily run, as `unlinked_payment_files` is for the payments. Every file has its row before it
-- is sent, and for as long as it waits or is on a bill, cancelled ones too. One has none where it was
-- taken off the list while it was still on its way.
create function public.unlinked_bill_files()
returns setof text
language sql stable security definer set search_path = public, pg_temp
as $$
  select o.name from storage.objects o
  where o.bucket_id = 'bill-files' and o.created_at < now() - interval '8 days'
    and not exists (select 1 from bill_files f where f.path = o.name)
  order by o.created_at
  limit 1000
$$;

revoke all on function
  public.bill_number_key(text), public.bills_with_paid(uuid, uuid[]), public.open_bills(uuid, uuid),
  public.keep_bill(), public.keep_bill_file(), public.is_more_than_left(numeric, numeric),
  public.keep_within_bill(),
  public.undo_one_payment(text, uuid, text), public.undo_bill_payment(uuid, text),
  public.bill_suppliers(), public.bill_orders(uuid), public.add_bill_supplier(jsonb, boolean, uuid),
  public.bill_bytes_are_there(text), public.add_bill_file(text, text, text, text),
  public.set_bill_file_read(uuid, jsonb, text), public.remove_bill_file(uuid),
  public.bill_with_number(uuid, text), public.money_out(), public.bill_start(), public.bill_now(uuid),
  public.bills_paid_before(uuid, uuid[]), public.bill_payment_form(uuid),
  public.bill_payment_says(uuid, uuid), public.bill_payment_now(uuid), public.bills_paid(integer),
  public.save_bill(uuid, uuid, integer, uuid[], jsonb), public.bill_as_said(jsonb),
  public.cancel_bill(uuid, integer, text), public.pay_bills(uuid, jsonb),
  public.bill_file_waits(text, boolean),
  public.unlinked_bill_files()
from public, anon, authenticated, service_role;

grant execute on function
  public.undo_bill_payment(uuid, text), public.bill_suppliers(), public.bill_orders(uuid),
  public.add_bill_supplier(jsonb, boolean, uuid), public.add_bill_file(text, text, text, text),
  public.set_bill_file_read(uuid, jsonb, text), public.remove_bill_file(uuid),
  public.bill_with_number(uuid, text), public.money_out(), public.bill_start(), public.bill_now(uuid),
  public.bill_payment_form(uuid), public.bill_payment_now(uuid), public.bills_paid(integer),
  public.save_bill(uuid, uuid, integer, uuid[], jsonb), public.cancel_bill(uuid, integer, text),
  public.pay_bills(uuid, jsonb), public.bill_file_waits(text, boolean)
to authenticated;
grant execute on function public.unlinked_bill_files() to service_role;

select set_config('lock_timeout', current_setting('before_money_out.lock_timeout'), false);
select set_config('before_money_out.lock_timeout', '', false);

notify pgrst, 'reload schema';
