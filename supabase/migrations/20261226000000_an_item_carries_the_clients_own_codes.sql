-- A Tender Item carries the client's own codes for it.
--
-- A client's list names each product twice: once in words, and once in the code their
-- purchasing system knows it by. It also says which of their internal requests the line
-- came from, and one list routinely gathers several — so the request number is a fact
-- about the Item and not about the Tender.
--
-- Both are what the client wrote, both are optional, and neither is unique: the same
-- material can be asked for under two requests on one Tender.
--
-- Nothing else is needed. The table's policy and its grants already cover every column,
-- and an Item recorded before today simply has no codes.
--
-- Adding a column locks the table until the file commits, so it gives up rather than queue
-- behind a long transaction with every request queued behind it. For this file only, as in
-- 20261226120000. A failure rolls the whole file back.
select set_config('before_item_codes.lock_timeout', current_setting('lock_timeout'), false);
set lock_timeout = '3s';

alter table tender_items
  add column material_code text,
  add column client_request_number text;

comment on column tender_items.material_code is
  'The client''s own code for the product, as they wrote it. Null when they gave none.';

comment on column tender_items.client_request_number is
  'The client''s own number for the request this Item came from. Per Item, because one list can hold several. Null when they gave none.';

select set_config('lock_timeout', current_setting('before_item_codes.lock_timeout'), false);
