-- Month end: what every paper of a month says, in one place, what a month said when it was marked as
-- sent, and why a number of the invoices is missing (ADR-0053). It stands on money in (20270102010000)
-- and money out (20270102020000), and adds the tax invoice that comes after its bill.
--
-- A figure of a month is stored nowhere. The pages, the lists and the Excel file are made of the rows
-- that `month_says` answers, and add up those. Who may use all of this is `invoice_org_id()`'s to say.

select set_config('before_month_end.lock_timeout', current_setting('lock_timeout'), false);
set lock_timeout = '3s';

-- The first day of the month that a day is in.
create function public.month_of(day date)
returns date
language sql immutable set search_path = public, pg_temp
as $$
  select date_trunc('month', day::timestamp)::date
$$;

-- ---------------------------------------------------------------------------------
-- The tax invoice that comes after its bill
-- ---------------------------------------------------------------------------------

alter table public.bill_files add constraint bill_files_org_id_id_key unique (org_id, id);

comment on column public.bill_files.bill_cancelled_at is
  'When it stopped to stand on its bill: the bill was cancelled, or the tax invoice that it came as is not the bill''s any more (ADR-0053). It is kept with the bill, and the same file can come in again.';

alter table public.supplier_bills
  -- Of a tax invoice that came later on a paper of its own. Null where the bill is the tax invoice.
  add column tax_invoice_number  text,
  add column tax_invoice_on      date,
  -- The file that came with it. Null where the bill had that file already, which is the bill's own.
  add column tax_invoice_file_id uuid,
  add constraint supplier_bills_tax_invoice_file_id_fkey
    foreign key (org_id, tax_invoice_file_id) references public.bill_files (org_id, id),
  add constraint supplier_bills_late_tax_invoice_says_all check (
    num_nulls(tax_invoice_number, tax_invoice_on) in (0, 2)
    and (tax_invoice_number is null or tax_invoice = 'full')
    and (tax_invoice_file_id is null or tax_invoice_number is not null)
  ),
  add constraint supplier_bills_tax_invoice_number_is_text check (
    tax_invoice_number is null or (
      tax_invoice_number = btrim(tax_invoice_number) and char_length(tax_invoice_number) <= 60
      and tax_invoice_number !~ '[[:cntrl:]]' and public.bill_number_key(tax_invoice_number) <> ''
    )
  ),
  add constraint supplier_bills_tax_invoice_day_is_likely check (
    tax_invoice_on between date '1990-01-01' and date '2199-12-31'
  ),
  -- As it was, and by the day of the tax invoice where that is a paper of its own.
  drop constraint supplier_bills_claim_is_a_claim,
  add constraint supplier_bills_claim_is_a_claim check (
    claims_vat = (claimed_in is not null)
    and (not claims_vat or (
      tax_invoice = 'full' and coalesce(vat, 0) > 0
      and extract(day from claimed_in) = 1
      and claimed_in >= public.month_of(coalesce(tax_invoice_on, billed_on))
      and claimed_in <= public.month_of(coalesce(tax_invoice_on, billed_on)) + interval '6 months'
    ))
  );

create unique index supplier_bills_one_for_a_late_tax_invoice
  on public.supplier_bills (org_id, supplier_id, public.bill_number_key(tax_invoice_number))
  where cancelled_at is null and tax_invoice_number is not null;
create index supplier_bills_claimed_in_idx on public.supplier_bills (org_id, claimed_in);

-- As it was, and one thing may still come once something is paid: the tax invoice that the bill did
-- not have yet, with the month its VAT is used in. No amount, supplier or day goes along with it.
create or replace function public.keep_bill()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
declare
  -- `number_key` is worked out after this, and `version` below.
  late constant text[] := array[
    'tax_invoice', 'tax_invoice_number', 'tax_invoice_on', 'tax_invoice_file_id', 'claims_vat',
    'claimed_in', 'changed_request_id', 'number_key', 'version'
  ];
begin
  if tg_op = 'DELETE' or old.cancelled_at is not null
    or (new.id, new.org_id, new.created_by_user_id, new.created_at, new.request_id)
      is distinct from (old.id, old.org_id, old.created_by_user_id, old.created_at, old.request_id)
  then
    raise exception using errcode = '42501', message = 'this is kept as it was saved';
  end if;
  if exists (
    select 1 from public.bills_with_paid(old.org_id, array[old.id]) b where b.paid > 0
  ) and not (
    old.tax_invoice = 'none' and new.tax_invoice_number is not null
    and to_jsonb(new) - late = to_jsonb(old) - late
  ) then
    raise exception using errcode = '42501', message = 'something is paid on this bill';
  end if;

  -- Somebody says that there is no full tax invoice after all, so the one that came goes with it, and
  -- its file does not stand on the bill any more.
  if new.tax_invoice <> 'full' then
    update bill_files f set bill_cancelled_at = now()
    where f.id = old.tax_invoice_file_id and f.org_id = old.org_id and f.bill_cancelled_at is null;

    new.tax_invoice_number := null;
    new.tax_invoice_on := null;
    new.tax_invoice_file_id := null;
  end if;

  new.version := old.version + 1;

  return new;
end
$$;

-- The files that stand on bills: of a cancelled one those that it had then, and of any other those that
-- were not taken off it since.
create function public.files_on_bills(org uuid, bills uuid[])
returns setof public.bill_files
language sql stable security definer set search_path = public, pg_temp
as $$
  select f.* from bill_files f
  join supplier_bills b on b.id = f.bill_id and b.org_id = f.org_id
  where f.org_id = org and f.bill_id = any (bills)
    and f.bill_cancelled_at is not distinct from b.cancelled_at
$$;

-- As it was. A file that was taken off the bill before is left as it is.
create or replace function public.cancel_bill(bill uuid, known integer, why text)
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
  update bill_files f set bill_cancelled_at = now()
  where f.bill_id = its.id and f.org_id = org and f.bill_cancelled_at is null;

  return jsonb_build_object('answer', 'cancelled');
end
$$;

-- The bill of a supplier that a number stands on, as its own or as its tax invoice's. Null for none.
create function public.bill_of_number(org uuid, supplier uuid, number text, other_than uuid)
returns uuid
language sql stable security definer set search_path = public, pg_temp
as $$
  select b.id from supplier_bills b
  where b.org_id = org and b.supplier_id = supplier and b.cancelled_at is null
    and b.id is distinct from other_than
    and public.bill_number_key(bill_of_number.number)
      in (b.number_key, nullif(public.bill_number_key(b.tax_invoice_number), ''))
  order by b.created_at, b.id
  limit 1
$$;

-- As it was, and the number of a tax invoice that came later is used as well.
create or replace function public.bill_with_number(supplier uuid, number text)
returns uuid
language sql stable security definer set search_path = public, pg_temp
as $$
  select public.bill_of_number((select public.invoice_org_id()), supplier, bill_with_number.number, null)
$$;

-- As it was, and the number of a tax invoice that came later is used as well.
create or replace function public.save_bill(request uuid, bill uuid, known integer, files uuid[], says jsonb)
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

  other := public.bill_of_number(org, payee, says ->> 'number', its.id);

  -- A tax invoice that came later goes along to another supplier, who may have that number already.
  if other is null and its.tax_invoice_number is not null and says ->> 'tax_invoice' = 'full' then
    other := public.bill_of_number(org, payee, its.tax_invoice_number, its.id);
  end if;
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

-- Puts the tax invoice that came later on its bill, paid or not: its number, day and file, and the
-- month its VAT is used in, null for none. The amounts that stand on it have to be the bill's. Where
-- they are not, nothing is written and `paid` says whether a payment has to be undone first.
create function public.add_tax_invoice(request uuid, bill uuid, known integer, file uuid, says jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  org    uuid := public.invoice_org_id();
  its    supplier_bills;
  brought bill_files;
  other  uuid;
begin
  if org is null then
    raise exception using errcode = '42501', message = 'not yours to change';
  end if;

  perform public.hold_money(org);

  if exists (
    select 1 from supplier_bills b
    where b.org_id = org and b.id = bill and b.changed_request_id = request
  ) then
    return jsonb_build_object('answer', 'already', 'id', bill);
  end if;

  select * into its from supplier_bills b where b.id = bill and b.org_id = org for update;

  if its.id is null then return jsonb_build_object('answer', 'not_found'); end if;
  if its.cancelled_at is not null then return jsonb_build_object('answer', 'cancelled'); end if;
  if its.tax_invoice <> 'none' then return jsonb_build_object('answer', 'has_one'); end if;
  if its.version is distinct from known then return jsonb_build_object('answer', 'changed'); end if;

  if (its.before_vat, its.vat, its.total) is distinct from (
    (says ->> 'before_vat')::numeric, (says ->> 'vat')::numeric, (says ->> 'total')::numeric
  ) then
    return jsonb_build_object('answer', 'differs', 'paid', exists (
      select 1 from public.bills_with_paid(org, array[its.id]) p where p.paid > 0
    ));
  end if;

  other := public.bill_of_number(org, its.supplier_id, says ->> 'number', its.id);

  if other is not null then
    return jsonb_build_object('answer', 'exists', 'id', other);
  end if;

  select * into brought from bill_files f
  where f.id = file and f.org_id = org and f.bill_cancelled_at is null for update;

  -- It may be with this bill already, where nobody said that it is the tax invoice.
  if brought.bill_id <> its.id then
    return jsonb_build_object('answer', 'exists', 'id', brought.bill_id);
  end if;
  if brought.id is null or brought.being_removed or not public.bill_bytes_are_there(brought.path) then
    return jsonb_build_object('answer', 'file_gone');
  end if;

  update supplier_bills b set
    tax_invoice = 'full',
    -- A tab that was pasted with it is a space, as in `bill_as_said`.
    tax_invoice_number = btrim(regexp_replace(says ->> 'number', '[[:cntrl:]]+', ' ', 'g')),
    tax_invoice_on = (says ->> 'invoiced_on')::date,
    tax_invoice_file_id = case when brought.bill_id is null then brought.id end,
    claims_vat = says ->> 'claimed_in' is not null, claimed_in = (says ->> 'claimed_in')::date,
    changed_request_id = request
  where b.id = its.id;
  update bill_files f set bill_id = its.id where f.id = brought.id and f.bill_id is null;

  return jsonb_build_object('answer', 'saved', 'id', its.id);
end
$$;

-- As it was, with the tax invoice that came later.
create or replace function public.bill_now(bill uuid)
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
    'tax_invoice_number', b.tax_invoice_number, 'tax_invoice_on', b.tax_invoice_on,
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
      from public.files_on_bills(b.org_id, array[b.id]) f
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

-- ---------------------------------------------------------------------------------
-- What is kept of a month
-- ---------------------------------------------------------------------------------

create table public.months_sent (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references public.orgs(id),
  -- Its first day.
  month           date not null,
  -- The page's own mark of the press, so the same one sent twice is one.
  request_id      uuid not null,
  sent_at         timestamptz not null default clock_timestamp(),
  sent_by_user_id uuid not null,
  -- What every paper of the month said then, as `month_says` answered it. The one thing of a month
  -- that is kept and not worked out.
  said            jsonb not null,

  constraint months_sent_one_for_a_request unique (org_id, request_id),
  constraint months_sent_by_membership_fkey
    foreign key (org_id, sent_by_user_id) references public.memberships (org_id, user_id),
  constraint months_sent_month_is_its_first_day check (extract(day from month) = 1),
  constraint months_sent_said_is_a_month check (jsonb_typeof(said) = 'object')
);

comment on table public.months_sent is
  'That a month was marked as sent to the accountant, by whom, and what its papers said then (ADR-0053). Marking it again adds a row, and none ever changes.';

create index months_sent_month_idx on public.months_sent (org_id, month, sent_at desc);

create table public.missing_number_reasons (
  id                 uuid primary key default gen_random_uuid(),
  org_id             uuid not null references public.orgs(id),
  created_by_user_id uuid not null,
  created_at         timestamptz not null default clock_timestamp(),
  request_id         uuid not null,
  -- What the numbers begin with in small letters, and then the year and the month.
  series             text not null,
  first_number       integer not null,
  last_number        integer not null,
  why                text not null,

  constraint missing_number_reasons_one_for_a_request unique (org_id, request_id),
  constraint missing_number_reasons_created_by_membership_fkey
    foreign key (org_id, created_by_user_id) references public.memberships (org_id, user_id),
  constraint missing_number_reasons_are_in_order check (1 <= first_number and first_number <= last_number),
  constraint missing_number_reasons_say_something check (char_length(btrim(why)) between 1 and 500)
);

comment on table public.missing_number_reasons is
  'Why the numbers from one to another of a series are missing, in a person''s words. Putting one right adds a row, and the latest counts (ADR-0053).';

create index missing_number_reasons_series_idx
  on public.missing_number_reasons (org_id, series, created_at desc);

create trigger months_sent_keep
  before update or delete on public.months_sent
  for each row execute function public.keep_as_saved();
create trigger missing_number_reasons_keep
  before update or delete on public.missing_number_reasons
  for each row execute function public.keep_as_saved();

-- ---------------------------------------------------------------------------------
-- What the papers of a month say
-- ---------------------------------------------------------------------------------
--
-- `month` is always the first day of one. Amounts are text, so that none becomes a floating point
-- number on the way. Of a supplier the rows have what `bill_suppliers` tells and nothing else.

-- Whether an invoice of an import that was undone is left out: it came in again, or was undone again
-- later. Any other stays, as cancelled.
create function public.import_came_again(org uuid, imported uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from imported_invoices m
    join imported_invoices a
      on a.org_id = m.org_id and a.client_id = m.client_id and lower(a.number) = lower(m.number)
    where m.id = imported and m.org_id = org and m.undone_at is not null
      and (a.undone_at is null or (a.undone_at, a.id) > (m.undone_at, m.id))
  )
$$;

-- Our tax invoices, by their own day.
create function public.month_sales(org uuid, month date)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', r.id, 'imported', r.imported, 'number', r.number, 'day', r.invoiced_on, 'party', r.party,
      'tax_number', r.tax_number, 'branch', r.branch,
      'before_vat', r.before_vat::numeric(14,2)::text,
      'vat', (r.total - r.before_vat)::numeric(14,2)::text, 'total', r.total::numeric(14,2)::text,
      'state', case when r.cancelled then 'cancelled' else 'counted' end
    ) order by r.invoiced_on, lower(r.number), r.id
  ), '[]'::jsonb)
  from (
    select b.id, b.imported, b.number, b.invoiced_on, b.before_vat, b.total, false as cancelled,
      coalesce(i.client_name, nullif(c.legal_name, ''), c.name) as party,
      coalesce(i.client_tax_number, c.tax_number) as tax_number,
      coalesce(i.client_branch, c.branch) as branch
    from public.billed_invoices(org, array(
      select t.id from tax_invoices t
      where t.org_id = org and t.issued_at is not null and public.month_of(t.invoiced_on) = month
      union all
      select m.id from imported_invoices m
      where m.org_id = org and m.undone_at is null and public.month_of(m.invoiced_on) = month
    )) b
    join clients c on c.id = b.client_id and c.org_id = org
    left join tax_invoices i on i.id = b.id and i.org_id = org
    union all
    -- Nobody asks any more how its total was made up.
    select m.id, true, m.number, m.invoiced_on, null, m.total, true,
      coalesce(nullif(c.legal_name, ''), c.name), c.tax_number, c.branch
    from imported_invoices m
    join clients c on c.id = m.client_id and c.org_id = m.org_id
    where m.org_id = org and m.undone_at is not null and public.month_of(m.invoiced_on) = month
      and not public.import_came_again(org, m.id)
  ) r
$$;

-- Suppliers' bills: those whose VAT is used in the month, and those of its days whose VAT is not, each
-- with the plain reason. A bill of one month that is used in another stands in both, and counts once.
create function public.month_purchases(org uuid, month date)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', b.id, 'number', coalesce(b.tax_invoice_number, b.number),
      'day', coalesce(b.tax_invoice_on, b.billed_on), 'bill_number', b.number, 'billed_on', b.billed_on,
      'party', coalesce(nullif(s.legal_name, ''), s.name), 'tax_number', s.tax_number,
      'branch', coalesce(nullif(b.supplier_branch, ''), s.branch),
      'before_vat', b.before_vat::text, 'vat_base', coalesce(b.vat_base, b.before_vat)::text,
      'vat', b.vat::text, 'total', b.total::text, 'used_in', b.claimed_in,
      'state', case
        when b.cancelled_at is not null then 'cancelled'
        when b.claimed_in = month then 'counted'
        else 'apart'
      end,
      'why', case
        when b.cancelled_at is not null or b.claimed_in = month then null
        when b.claims_vat then 'used_elsewhere'
        when b.vat is null then 'vat_not_said'
        when b.vat = 0 then 'no_vat'
        when b.special is not null then b.special
        when b.tax_invoice = 'none' then 'no_tax_invoice'
        when b.tax_invoice = 'short' then 'short'
        else 'not_used'
      end,
      'files', coalesce((
        select jsonb_agg(
          jsonb_build_object('id', f.id, 'kind', f.kind) order by f.added_at, f.id
        )
        from public.files_on_bills(b.org_id, array[b.id]) f
      ), '[]'::jsonb)
    ) order by coalesce(b.tax_invoice_on, b.billed_on), lower(b.number), b.id
  ), '[]'::jsonb)
  from supplier_bills b
  join suppliers s on s.id = b.supplier_id and s.org_id = b.org_id
  where b.org_id = org and (b.claimed_in = month or public.month_of(b.billed_on) = month)
$$;

-- What came in, by the day it did. One of an old list that says no day is named in the month of its
-- invoice, and counts in none.
create function public.month_money_in(org uuid, month date)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', p.id, 'day', p.paid_on, 'party', coalesce(nullif(c.legal_name, ''), c.name),
      'tax_number', c.tax_number, 'papers', its.papers, 'amount', p.amount::text,
      'withheld', p.withheld::text, 'receipt', (
        select r.number from receipts r where r.payment_id = p.id and r.org_id = p.org_id
      ),
      'state', case
        when p.undone_at is not null then 'cancelled' when p.paid_on is null then 'apart' else 'counted'
      end
    ) order by p.paid_on nulls last, p.created_at, p.id
  ), '[]'::jsonb)
  from payments p
  join clients c on c.id = p.client_id and c.org_id = p.org_id
  cross join lateral (
    select jsonb_agg(i.number order by i.invoiced_on, lower(i.number), l.id) as papers,
      min(i.invoiced_on) as invoiced_on, bool_or(i.again) as again
    from payment_lines l
    join lateral (
      select t.number, t.invoiced_on, false as again from tax_invoices t
      where t.id = l.tax_invoice_id and t.org_id = l.org_id
      union all
      select m.number, m.invoiced_on, public.import_came_again(org, m.id) from imported_invoices m
      where m.id = l.imported_invoice_id and m.org_id = l.org_id
    ) i on true
    where l.payment_id = p.id and l.org_id = p.org_id
  ) its
  where p.org_id = org and p.direction = 'in' and not its.again
    and public.month_of(coalesce(p.paid_on, its.invoiced_on)) = month
$$;

-- What was paid to suppliers, by the day it was, with the numbers that the bills had then.
create function public.month_money_out(org uuid, month date)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', p.id, 'day', p.paid_on, 'party', coalesce(nullif(s.legal_name, ''), s.name),
      'tax_number', s.tax_number, 'amount', p.amount::text, 'withheld', p.withheld::text,
      'papers', (
        select jsonb_agg(l.bill_number order by b.billed_on, lower(l.bill_number), l.id)
        from payment_lines l
        join supplier_bills b on b.id = l.supplier_bill_id and b.org_id = l.org_id
        where l.payment_id = p.id and l.org_id = p.org_id
      ),
      'state', case when p.undone_at is null then 'counted' else 'cancelled' end
    ) order by p.paid_on, p.created_at, p.id
  ), '[]'::jsonb)
  from payments p
  join suppliers s on s.id = p.supplier_id and s.org_id = p.org_id
  where p.org_id = org and p.direction = 'out' and public.month_of(p.paid_on) = month
$$;

-- What part of a bill's value before VAT each of its payments held tax back of. It goes by what that
-- payment itself settles and not by the tax, which is rounded, so that no other payment is in it, undone
-- or not. Only the one that holds back the last of the tax has all that the others have not that stood
-- when it was saved: what rounding left, and what was paid in parts too small for any tax. So the parts
-- that stand at last are the whole of the bill, also where one was undone and paid again, and none
-- changes by what comes after it.
create function public.held_parts(org uuid, bills uuid[])
returns table (line_id uuid, base numeric)
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  line   record;
  its    uuid;
  -- Of the payments of this bill before the one it is at: the tax, the part, and when it was undone.
  taxes  numeric[];
  parts  numeric[];
  undone timestamptz[];
  tax    numeric;
  part   numeric;
begin
  for line in
    select l.id, l.amount, l.withheld, b.id as bill_id, b.total, b.withheld as whole_tax,
      coalesce(b.before_vat, b.total - coalesce(b.vat, 0)) as whole, p.created_at, p.undone_at
    from supplier_bills b
    join payment_lines l on l.supplier_bill_id = b.id and l.org_id = b.org_id and l.withheld > 0
    join payments p on p.id = l.payment_id and p.org_id = l.org_id
    where b.org_id = org and b.id = any (bills) and b.withheld > 0
    order by b.id, p.created_at, p.id, l.id
  loop
    if line.bill_id is distinct from its then
      its := line.bill_id;
      taxes := '{}';
      parts := '{}';
      undone := '{}';
    end if;

    select coalesce(sum(e.tax), 0), coalesce(sum(e.part), 0) into tax, part
    from unnest(taxes, parts, undone) as e (tax, part, undone_at)
    where e.undone_at is null or e.undone_at > line.created_at;

    line_id := line.id;
    base := case
      when tax + line.withheld = line.whole_tax then line.whole - part
      else least(round(line.whole * line.amount / line.total, 2), line.whole - part)
    end;
    taxes := taxes || line.withheld;
    parts := parts || base;
    undone := undone || line.undone_at;

    return next;
  end loop;
end
$$;

-- The tax that we held back of each bill, by the day of the payment.
create function public.month_held(org uuid, month date)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  with lines as (
    select p.id, p.paid_on, p.created_at, l.id as line_id, l.withheld, l.supplier_bill_id
    from payments p
    join payment_lines l on l.payment_id = p.id and l.org_id = p.org_id and l.withheld > 0
    where p.org_id = org and p.direction = 'out' and p.undone_at is null
      and public.month_of(p.paid_on) = month
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', l.id, 'bill_id', b.id, 'day', l.paid_on, 'number', b.number,
      'party', coalesce(nullif(s.legal_name, ''), s.name), 'tax_number', s.tax_number,
      'branch', coalesce(nullif(b.supplier_branch, ''), s.branch), 'kind', b.kind,
      'rate', b.withheld_rate, 'withheld', l.withheld::text, 'base', h.base::numeric(14,2)::text
    ) order by l.paid_on, l.created_at, l.id, lower(b.number), l.line_id
  ), '[]'::jsonb)
  from lines l
  join supplier_bills b on b.id = l.supplier_bill_id and b.org_id = org
  join suppliers s on s.id = b.supplier_id and s.org_id = b.org_id
  join public.held_parts(org, array(select distinct e.supplier_bill_id from lines e)) h
    on h.line_id = l.line_id
$$;

-- The numbers that are missing between the first and the last of each series of a month, with the
-- latest reason that somebody gave for all of them. A series is what stands before the year and the
-- month, and its numbers have the form that `take_invoice_number` counts. Any other number is left
-- alone. They are answered from one to another, since one typed by hand may be far from the rest.
create function public.missing_numbers(org uuid, month date)
returns table (prefix text, series text, first_number integer, last_number integer, why text)
language sql stable security definer set search_path = public, pg_temp
as $$
  with there as (
    select min(n.parts[1]) as prefix, lower(n.parts[1]) as key, n.parts[2]::integer as counted
    from (
      select regexp_match(
        i.number, '^(.*)' || to_char(month, 'YYMM') || '([0-9]{3,6})$'
      ) as parts
      from (
        select t.number from tax_invoices t where t.org_id = org and t.issued_at is not null
        union all
        select m.number from imported_invoices m where m.org_id = org and m.undone_at is null
      ) i
    ) n
    where n.parts[2]::integer >= 1
    group by lower(n.parts[1]), n.parts[2]::integer
  ), gaps as (
    select t.prefix, public.invoice_series_key(t.key, month) as series,
      lag(t.counted) over (partition by t.key order by t.counted) + 1 as first_number,
      t.counted - 1 as last_number
    from there t
  )
  select g.prefix, g.series, g.first_number, g.last_number, (
    select r.why from missing_number_reasons r
    where r.org_id = org and r.series = g.series
      and r.first_number <= g.first_number and r.last_number >= g.last_number
    order by r.created_at desc, r.id desc
    limit 1
  )
  from gaps g
  where g.first_number <= g.last_number
$$;

-- All of it. This is what the page, its lists, the Excel file and a month that is marked as sent have.
create function public.month_says(org uuid, month date)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'sales', public.month_sales(org, month), 'purchases', public.month_purchases(org, month),
    'money_in', public.month_money_in(org, month), 'money_out', public.month_money_out(org, month),
    'held', public.month_held(org, month),
    'missing', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'series', g.series, 'first', g.first_number, 'last', g.last_number, 'why', g.why,
          'from', g.prefix || to_char(month, 'YYMM')
            || lpad(g.first_number::text, greatest(3, length(g.first_number::text)), '0'),
          'to', g.prefix || to_char(month, 'YYMM')
            || lpad(g.last_number::text, greatest(3, length(g.last_number::text)), '0')
        ) order by g.series, g.first_number
      )
      from public.missing_numbers(org, month) g
    ), '[]'::jsonb)
  )
$$;

-- The mark of what a month says, for a page to say what it showed.
create function public.month_mark(says jsonb)
returns text
language sql immutable set search_path = public, pg_temp
as $$
  select md5(says::text)
$$;

-- ---------------------------------------------------------------------------------
-- What the screens read
-- ---------------------------------------------------------------------------------

-- The months that have a paper, or were marked as sent. One `stands` unless all it has is an invoice
-- that was not issued or what was cancelled. What came in again is not there, as on its page.
create function public.months_with_papers(org uuid)
returns table (month date, stands boolean)
language sql stable security definer set search_path = public, pg_temp
as $$
  select its.month, bool_or(its.stands)
  from (
    select public.month_of(i.invoiced_on) as month, i.issued_at is not null as stands
    from tax_invoices i where i.org_id = org
    union all
    select public.month_of(m.invoiced_on), m.undone_at is null from imported_invoices m
    where m.org_id = org and (m.undone_at is null or not public.import_came_again(org, m.id))
    union all
    select day.month, b.cancelled_at is null from supplier_bills b
    cross join lateral (values (public.month_of(b.billed_on)), (b.claimed_in)) as day (month)
    where b.org_id = org and day.month is not null
    union all
    select public.month_of(p.paid_on), p.undone_at is null from payments p
    where p.org_id = org and p.paid_on is not null and (p.undone_at is null or not exists (
      select 1 from payment_lines l
      where l.payment_id = p.id and l.org_id = p.org_id
        and public.import_came_again(org, l.imported_invoice_id)
    ))
    union all
    select s.month, true from months_sent s where s.org_id = org
  ) its
  group by its.month
$$;

-- The page of a month. Without one, or with one that there is no page for, it is the last that has a
-- paper that stands and was not marked as sent, and else this one.
create function public.month_end(month date)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  org    uuid := public.invoice_org_id();
  zone   text;
  now_in date;
  since  date;
  months date[];
  shown  date;
  says   jsonb;
  latest months_sent;
  gone   uuid[];
begin
  if org is null then return null; end if;

  select o.timezone into strict zone from orgs o where o.id = org;
  now_in := public.month_of((now() at time zone zone)::date);

  select least(min(p.month) filter (where p.stands), now_in) into since
  from public.months_with_papers(org) p;

  -- Every month since the first with a paper that stands. Of those before it only the ones that have
  -- something, so that a cancelled paper with a wrong year does not bring all the years since along.
  select array_agg(each.month order by each.month desc) into months
  from (
    select m::date as month
    from generate_series(since::timestamp, now_in::timestamp, interval '1 month') as m
    union all
    select p.month from public.months_with_papers(org) p where p.month < since
  ) each;

  if public.month_of(month_end.month) = any (months) then
    shown := public.month_of(month_end.month);
  else
    select coalesce(max(p.month), now_in) into shown from public.months_with_papers(org) p
    where p.stands and p.month <= now_in
      and not exists (select 1 from months_sent s where s.org_id = org and s.month = p.month);
  end if;

  says := public.month_says(org, shown);

  select * into latest from months_sent s
  where s.org_id = org and s.month = shown order by s.sent_at desc, s.id desc limit 1;

  gone := array(
    select (r ->> 'id')::uuid from jsonb_array_elements(latest.said -> 'purchases') r
    except
    select (r ->> 'id')::uuid from jsonb_array_elements(says -> 'purchases') r
  );

  return jsonb_build_object(
    'month', shown, 'this_month', now_in, 'says', says, 'mark', public.month_mark(says),
    'months', to_jsonb(months),
    -- Every time it was marked as sent, the latest first.
    'sent', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', s.id, 'on', (s.sent_at at time zone zone)::date,
          'at', to_char(s.sent_at at time zone zone, 'HH24:MI'), 'by', u.name
        ) order by s.sent_at desc, s.id desc
      )
      from months_sent s join users u on u.id = s.sent_by_user_id
      where s.org_id = org and s.month = shown
    ), '[]'::jsonb),
    'said', latest.said,
    -- The bills that the month had then and has no more, as the month says them that they are in now.
    'elsewhere', coalesce((
      select jsonb_agg(r.bill)
      from (
        select distinct coalesce(b.claimed_in, public.month_of(b.billed_on)) as month
        from supplier_bills b where b.org_id = org and b.id = any (gone)
      ) its
      cross join lateral jsonb_array_elements(public.month_purchases(org, its.month)) as r (bill)
      where (r.bill ->> 'id')::uuid = any (gone) and r.bill ->> 'state' <> 'cancelled'
        -- One that is used in another month than that of its day is in both.
        and coalesce((r.bill ->> 'used_in')::date, its.month) = its.month
    ), '[]'::jsonb),
    -- What is no paper of a month yet: an invoice that was not issued, and a file that nobody checked.
    'drafts', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'po_id', d.client_po_id, 'day', d.invoiced_on,
          'party', coalesce(nullif(c.legal_name, ''), c.name)
        ) order by d.invoiced_on, d.id
      )
      from tax_invoices d
      join client_pos p on p.id = d.client_po_id and p.org_id = d.org_id
      join clients c on c.id = p.client_id and c.org_id = p.org_id
      where d.org_id = org and d.issued_at is null and public.month_of(d.invoiced_on) = shown
    ), '[]'::jsonb),
    -- The file says no month until somebody checks it, so it may be of any, and each says that it waits.
    'files_waiting', (
      select count(*) from bill_files f
      where f.org_id = org and f.bill_id is null and not f.being_removed
    ),
    -- Papers of a month that has not come, which no page is for yet. An import has none.
    'ahead', case when shown = now_in then coalesce((
      select jsonb_agg(
        jsonb_build_object('of', a.what, 'id', a.id, 'number', a.number, 'day', a.day, 'party', a.party)
        order by a.day, lower(a.number), a.id
      )
      from (
        select 'invoice' as what, i.id, i.number, i.invoiced_on as day, i.client_name as party
        from tax_invoices i where i.org_id = org and i.issued_at is not null
        union all
        select 'bill', b.id, b.number, b.billed_on, coalesce(nullif(s.legal_name, ''), s.name)
        from supplier_bills b join suppliers s on s.id = b.supplier_id and s.org_id = b.org_id
        where b.org_id = org and b.cancelled_at is null and coalesce(b.claimed_in > now_in, true)
      ) a
      where public.month_of(a.day) > now_in
    ), '[]'::jsonb) else '[]'::jsonb end
  );
end
$$;

-- What the pack of a month is made of: the same rows, and where the bills' files are. `size` is null
-- for one whose bytes are not there. A cancelled bill's file is not among them, and neither is that of
-- a bill whose VAT is used in another month, which goes with that one.
create function public.month_pack(month date)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'says', m.says, 'mark', public.month_mark(m.says),
    'files', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', f.id, 'path', f.path, 'sha256', f.sha256, 'size', (
          select (o.metadata ->> 'size')::bigint from storage.objects o
          where o.bucket_id = 'bill-files' and o.name = f.path
        )
      ) order by f.added_at, f.id)
      from public.files_on_bills(m.org_id, array(
        select (r ->> 'id')::uuid from jsonb_array_elements(m.says -> 'purchases') r
        where r ->> 'state' <> 'cancelled' and r ->> 'why' is distinct from 'used_elsewhere'
      )) f
    ), '[]'::jsonb)
  )
  from (
    select its.org_id, public.month_says(its.org_id, public.month_of(month_pack.month)) as says
    from (select public.invoice_org_id() as org_id) its
    where its.org_id is not null
  ) m
$$;

-- The months that were marked as sent and the day of the last time, for the page of a paper to say so
-- before it is changed.
create function public.sent_months()
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(jsonb_object_agg(s.month, (s.sent_at at time zone o.timezone)::date), '{}'::jsonb)
  from orgs o
  join lateral (
    select distinct on (each.month) each.month, each.sent_at from months_sent each
    where each.org_id = o.id order by each.month, each.sent_at desc
  ) s on true
  where o.id = (select public.invoice_org_id())
$$;

-- The months that an import has invoices and payments in, for the same.
create function public.import_months(batch uuid)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(its.month order by its.month), '[]'::jsonb)
  from (
    select public.month_of(i.invoiced_on) as month from imported_invoices i
    where i.import_batch_id = batch and i.org_id = (select public.invoice_org_id())
    union
    select public.month_of(p.paid_on) from payments p
    where p.import_batch_id = batch and p.org_id = (select public.invoice_org_id())
      and p.paid_on is not null
  ) its
$$;

-- ---------------------------------------------------------------------------------
-- What the screens write
-- ---------------------------------------------------------------------------------

-- Keeps why the numbers from `first` to `last` of a series are missing. Only what is missing now, as
-- the page showed it, has a reason.
create function public.say_why_missing(
  request uuid, month date, series text, first integer, last integer, why text
)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  org uuid := public.invoice_org_id();
begin
  if org is null then
    raise exception using errcode = '42501', message = 'not yours to change';
  end if;

  perform public.hold_money(org);

  if exists (
    select 1 from missing_number_reasons r where r.org_id = org and r.request_id = request
  ) then
    return jsonb_build_object('answer', 'already');
  end if;
  if not exists (
    select 1 from public.missing_numbers(org, public.month_of(say_why_missing.month)) g
    where g.series = say_why_missing.series and g.first_number = first and g.last_number = last
  ) then
    return jsonb_build_object('answer', 'changed');
  end if;

  insert into missing_number_reasons
    (org_id, created_by_user_id, request_id, series, first_number, last_number, why)
  values (org, auth.uid(), request, say_why_missing.series, first, last, btrim(say_why_missing.why));

  return jsonb_build_object('answer', 'saved');
end
$$;

-- Marks a month as sent, with what its papers say. `shown` is the mark of what the page showed and
-- `seen` the last time it was marked before, null for none, so that nobody marks what they have not
-- seen and of two people at once one does. Something left to do is asked about, unless `sure`.
create function public.mark_month_sent(request uuid, month date, seen uuid, shown text, sure boolean)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  org  uuid := public.invoice_org_id();
  its  constant date := public.month_of(mark_month_sent.month);
  says jsonb;
  last_time uuid;
begin
  if org is null then
    raise exception using errcode = '42501', message = 'not yours to change';
  end if;

  perform public.hold_money(org);

  if exists (select 1 from months_sent s where s.org_id = org and s.request_id = request) then
    return jsonb_build_object('answer', 'already');
  end if;

  select s.id into last_time from months_sent s
  where s.org_id = org and s.month = its order by s.sent_at desc, s.id desc limit 1;

  if last_time is distinct from seen then
    return jsonb_build_object('answer', 'sent_by_other');
  end if;

  says := public.month_says(org, its);

  if public.month_mark(says) is distinct from shown then
    return jsonb_build_object('answer', 'changed');
  end if;
  -- One that was sent and has lost its last paper since is marked again like any other.
  if last_time is null and not exists (
    select 1 from jsonb_each(says - 'missing') as list (name, papers) where papers <> '[]'::jsonb
  ) then
    return jsonb_build_object('answer', 'no_papers');
  end if;
  if not coalesce(sure, false) and (
    exists (
      select 1 from jsonb_array_elements(says -> 'missing') g where g ->> 'why' is null
    ) or exists (
      select 1 from jsonb_array_elements(says -> 'purchases') p where p ->> 'why' = 'no_tax_invoice'
    )
  ) then
    return jsonb_build_object('answer', 'left_to_do');
  end if;

  insert into months_sent (org_id, month, request_id, sent_by_user_id, said)
  values (org, its, request, auth.uid(), says);

  return jsonb_build_object('answer', 'sent');
end
$$;

-- ---------------------------------------------------------------------------------
-- Rows
-- ---------------------------------------------------------------------------------

alter table public.months_sent enable row level security;
alter table public.missing_number_reasons enable row level security;

create policy invoice_people_read on public.months_sent
  for select to authenticated
  using (org_id = (select public.invoice_org_id()));
create policy invoice_people_read on public.missing_number_reasons
  for select to authenticated
  using (org_id = (select public.invoice_org_id()));

revoke all on table public.months_sent, public.missing_number_reasons
from anon, authenticated, service_role;
grant select on table public.months_sent, public.missing_number_reasons to authenticated;
grant select, insert, update, delete on table public.months_sent, public.missing_number_reasons
to service_role;

revoke all on function
  public.month_of(date), public.files_on_bills(uuid, uuid[]), public.bill_of_number(uuid, uuid, text, uuid),
  public.add_tax_invoice(uuid, uuid, integer, uuid, jsonb), public.import_came_again(uuid, uuid),
  public.month_sales(uuid, date), public.month_purchases(uuid, date),
  public.month_money_in(uuid, date), public.month_money_out(uuid, date), public.held_parts(uuid, uuid[]),
  public.month_held(uuid, date), public.missing_numbers(uuid, date), public.month_says(uuid, date), public.month_mark(jsonb),
  public.months_with_papers(uuid), public.month_end(date), public.month_pack(date),
  public.sent_months(), public.import_months(uuid),
  public.say_why_missing(uuid, date, text, integer, integer, text),
  public.mark_month_sent(uuid, date, uuid, text, boolean)
from public, anon, authenticated, service_role;

grant execute on function
  public.add_tax_invoice(uuid, uuid, integer, uuid, jsonb), public.month_end(date),
  public.month_pack(date), public.sent_months(), public.import_months(uuid),
  public.say_why_missing(uuid, date, text, integer, integer, text),
  public.mark_month_sent(uuid, date, uuid, text, boolean)
to authenticated;

select set_config('lock_timeout', current_setting('before_month_end.lock_timeout'), false);
select set_config('before_month_end.lock_timeout', '', false);

notify pgrst, 'reload schema';
