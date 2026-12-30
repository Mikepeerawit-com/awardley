-- An Unconfirmed Landed Cost follows the Selected Quote's price (ADR-0014).
--
-- It is filled in here when a Quote is selected, and moves in the same transaction when that
-- Quote is corrected, deleted, ruled out or deselected, or the Item is counted in another unit.
-- A Confirmed cost changes only when somebody writes it by hand. A Quote that is Ruled Out
-- cannot be Selected (ADR-0032).
--
-- In the database, because an Assignee may correct or delete their own Selected Quote and may
-- neither write the cost nor learn of it (ADR-0044). The functions run as their owner, so the
-- guards of 20261228020000 judge only what the caller's own statement asked for.
--
-- No existing row is written. **Push it before the app that comes with it**, which sends the
-- selection alone and leaves the cost to this file. The app before it sends a cost beside the
-- selection, and is held to the same rules.

-- For this file only, as in 20261228000000: give up rather than queue with every read
-- behind. A failure rolls the whole file back.
select set_config('before_cost.lock_timeout', current_setting('lock_timeout'), false),
  set_config('before_cost.statement_timeout', current_setting('statement_timeout'), false);
set lock_timeout = '3s';
set statement_timeout = '15s';

-- What a Quote's price fills in: the stored amount at the four places a cost has, when the
-- Quote and the Item are in the same unit. Which units are the same is `sameUnit` in
-- `@/lib/comparison/ranking`: change one, change the other. The characters are the ones
-- JavaScript's `trim` takes off, and the collation lowers a letter as `toLowerCase` does,
-- whatever the database's own is.
--
-- Two limits are this function's own. A price too long for a cost to hold fills nothing, and
-- so does a unit of more than 1,000 bytes.
create or replace function public.prefilled_landed_cost(unit text, quoted_unit text, price numeric)
returns numeric language sql immutable set search_path = public, pg_temp
as $$
  select case
    when greatest(octet_length(unit), octet_length(quoted_unit)) > 1000 then null
    when round(price, 4) >= 1e10 then null
    else (
      select case
        when lower(btrim(unit, spaces) collate "und-x-icu")
          = lower(btrim(quoted_unit, spaces) collate "und-x-icu")
        then round(price, 4)
      end
      from (values (
        E'\t\n\u000b\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009'
        || E'\u200a\u2028\u2029\u202f\u205f\u3000\ufeff'
      )) as trimmed (spaces)
    )
  end
$$;

-- An Unconfirmed cost is always the Selected Quote's, whatever the statement carried. A
-- Confirmed one stays as it is stored, unless the statement confirms another.
--
-- The Item is held by now, and a correction or a ruling takes it before it commits, so the
-- Quote is read without a lock of its own.
--
-- A row from before this file may be Selected and Ruled Out at once. It is left as it is, and
-- its price fills nothing, here or when the Quote is corrected, until the Quote is reopened.
create or replace function public.landed_cost_follows_the_item()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
begin
  if tg_argv[0] = 'selection' and exists (
    select 1 from quotes q
    where q.id = new.selected_quote_id and q.tender_item_id = new.id
      and q.ruled_out_at is not null
  ) then
    raise exception using errcode = '23514', message = 'a Ruled Out Quote cannot be Selected';
  end if;

  new.landed_cost_per_unit := case
    when new.landed_cost_confirmed_at is null then (
      select prefilled_landed_cost(new.unit, q.quoted_unit, q.unit_price_reporting)
      from quotes q
      where q.id = new.selected_quote_id and q.tender_item_id = new.id
        and q.ruled_out_at is null
    )
    when new.landed_cost_confirmed_at = old.landed_cost_confirmed_at then old.landed_cost_per_unit
    else new.landed_cost_per_unit
  end;

  return new;
end
$$;

-- By name they fire after the guards. The first is for every statement that names the
-- selection, the same Quote again included.
create trigger tender_items_landed_cost_follows
  before update of selected_quote_id on public.tender_items
  for each row
  execute function public.landed_cost_follows_the_item('selection');

create trigger tender_items_landed_cost_follows_unit
  before update of unit on public.tender_items
  for each row when (new.unit is distinct from old.unit)
  execute function public.landed_cost_follows_the_item('unit');

-- For a write that has a Quote and needs its Item. Removing an Item holds its row and then its
-- Quotes', which is the other way round. This conflicts with that alone and does not wait: a
-- correction of a Quote that is going with its Item is refused at once.
--
-- The limit is for an Item written a moment before. `nowait` is not asked of its newer version,
-- and the two would wait for each other.
create or replace function public.refuse_if_item_is_going(item uuid)
returns void language plpgsql
set search_path = public, pg_temp
set lock_timeout = '100ms'
as $$
begin
  perform 1 from tender_items i where i.id = item for key share nowait;
end
$$;

-- Every correction of what is offered holds the Item and writes it once, whatever has been
-- decided about it, so that one reads like another to the Assignee who makes it (ADR-0044).
-- The cost moves only with the price or the unit, or when the Quote is reopened.
--
-- The selection is asked about in a later statement than the one that holds the Item, so that
-- it is the one that stands by then.
create or replace function public.landed_cost_follows_the_quote()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
declare
  price numeric;
  moves constant boolean :=
    new.unit_price_reporting is distinct from old.unit_price_reporting
    or new.quoted_unit is distinct from old.quoted_unit
    or (old.ruled_out_at is not null and new.ruled_out_at is null);
begin
  perform refuse_if_item_is_going(new.tender_item_id);

  select prefilled_landed_cost(i.unit, new.quoted_unit, new.unit_price_reporting) into price
  from tender_items i where i.id = new.tender_item_id for no key update;

  update tender_items i
  set landed_cost_per_unit = case
    when moves and i.selected_quote_id = new.id and i.landed_cost_confirmed_at is null
    then case when new.ruled_out_at is null then price end
    else i.landed_cost_per_unit
  end
  where i.id = new.tender_item_id;

  return null;
end
$$;

-- What clears a ruling in `guard_quote_ruling`, and the price. The last line is the Owner's
-- reopening, which changes nothing that is offered.
create trigger quotes_landed_cost_follows
  after update on public.quotes
  for each row when (
    (
      new.supplier_id, new.quoted_unit, new.match_type, new.alternative_product_name,
      new.unit_price_reporting
    ) is distinct from (
      old.supplier_id, old.quoted_unit, old.match_type, old.alternative_product_name,
      old.unit_price_reporting
    )
    or (old.ruled_out_at is not null and new.ruled_out_at is null)
  )
  execute function public.landed_cost_follows_the_quote();

-- As 20260912000000 and 20261228020000 left it, and now it holds the Item first, as a
-- correction does. Its trigger, and who may call it, stay as they are.
create or replace function public.clear_selection_of_ruled_out_quote()
returns trigger language plpgsql
security definer set search_path = public, pg_temp
as $$
begin
  perform refuse_if_item_is_going(new.tender_item_id);
  perform 1 from tender_items i where i.id = new.tender_item_id for no key update;

  update tender_items
     set selected_quote_id = null
   where id = new.tender_item_id
     and selected_quote_id = new.id;

  return new;
end
$$;

-- A trigger fires without its caller holding EXECUTE.
revoke all on function public.prefilled_landed_cost(text, text, numeric),
  public.refuse_if_item_is_going(uuid),
  public.landed_cost_follows_the_item(), public.landed_cost_follows_the_quote()
from public, anon, authenticated;

select set_config('lock_timeout', current_setting('before_cost.lock_timeout'), false),
  set_config('statement_timeout', current_setting('before_cost.statement_timeout'), false);
