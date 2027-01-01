-- An Item is removed only while it is what its remover saw.
--
-- Its Quotes, their photos and its Reference Images may be in the middle of being saved when the
-- removal begins. So the Item is held first, which waits for those saves and lets no other begin,
-- and what is on it is read in a statement after that.
--
-- **This file only adds**: one function, for `authenticated` alone. Push it before the app that
-- calls it. The app before it deletes the row itself and goes on doing so.

-- `seen` is a SHA-256, so that it is as short for a hundred photos as for none: the ids of the
-- Quotes, the photos and the Reference Images in one sorted list, then a line break and the
-- product name. `fingerprintOf` in `@/lib/tenders/tenders` writes the same: change one, change
-- the other.
--
-- Not SECURITY DEFINER. Row level security holds the locks, the reading and the delete to what
-- the caller could do without this function, and a Quote they may not see is not spoken of.
-- Volatile, which is the default and is load-bearing: each statement below sees what was
-- committed before it began.
create function public.remove_item_as_seen(item uuid, seen text)
returns text language plpgsql volatile
security invoker set search_path = public, pg_temp
as $$
declare
  there text;
begin
  -- A new Quote, or a Reference Image placed on the Item, needs its key and waits from here on.
  perform 1 from tender_items i where i.id = item for update;

  if not found then return 'not_found'; end if;

  -- A new photo needs the key of its Quote. After the Item, which is the order in which a delete
  -- takes them and the one `refuse_if_item_is_going` reckons with.
  perform 1 from quotes q where q.tender_item_id = item order by q.id for update;

  select encode(sha256(convert_to(
    coalesce((
      select string_agg(r.id::text, ',' order by r.id::text collate "C")
      from (
        select q.id from quotes q where q.tender_item_id = i.id
        union all
        select p.id from quote_photos p join quotes q on q.id = p.quote_id
        where q.tender_item_id = i.id
        union all
        select m.id from reference_images m where m.tender_item_id = i.id
      ) r
    ), '') || E'\n' || i.product_name,
    'UTF8'
  )), 'hex') into there
  from tender_items i where i.id = item;

  if there is distinct from seen then return 'changed'; end if;

  delete from tender_items i where i.id = item;

  return case when found then 'removed' else 'not_found' end;
end
$$;

revoke all on function public.remove_item_as_seen(uuid, text)
from public, anon, authenticated, service_role;
grant execute on function public.remove_item_as_seen(uuid, text) to authenticated;

notify pgrst, 'reload schema';
