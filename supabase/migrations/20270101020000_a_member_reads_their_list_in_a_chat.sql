-- A member reads their own open work in a chat app (ADR-0046). WeChat is the only one today.
--
-- Two tables and two functions, and nothing existing is changed: no row is written, and an app
-- from before this file never looks at any of it.
--
--   * `chat_link_codes` holds the one code a person was last shown, as a hash;
--   * `chat_links` says which chat ID is whose, and which organisation's work it reads;
--   * `redeem_chat_link_code()` turns the first into the second, once;
--   * `find_chat_reader()` says whose a chat ID is.
--
-- No instant is read from the database's clock (ADR-0010): both tables and the redeeming
-- function are handed theirs.
--
-- To take it off again: `drop function public.redeem_chat_link_code, public.find_chat_reader;
-- drop table public.chat_link_codes, public.chat_links;`.

-- The keys below lock `memberships` for a moment, so this gives up rather than queue behind a
-- long transaction with every write behind it. For this file only, as in 20261228020000.
select
  set_config('before_chat_links.lock_timeout', current_setting('lock_timeout'), false),
  set_config('before_chat_links.statement_timeout', current_setting('statement_timeout'), false);
set lock_timeout = '3s';
set statement_timeout = '15s';

create table public.chat_links (
  id            uuid         primary key default gen_random_uuid(),
  user_id       uuid         not null,
  org_id        uuid         not null,
  route         text         not null,
  sender_id     text         not null,
  connected_at  timestamptz  not null,

  -- A link is part of one Membership, and goes when that row does. A Membership that has only
  -- ended is still there, which is why every read asks whether it is live.
  constraint chat_links_membership_fkey
    foreign key (org_id, user_id) references public.memberships (org_id, user_id)
    on delete cascade,
  -- Which chat app the ID belongs to. The app decides which ones are open; this only keeps the
  -- name tidy, so that another one needs no change here.
  constraint chat_links_route_is_a_name check (route ~ '^[a-z][a-z0-9_-]{0,31}$'),
  constraint chat_links_sender_id_is_text check (
    char_length(sender_id) between 1 and 200 and sender_id !~ '[[:cntrl:]]'
  ),
  -- One chat ID answers for one person in one organisation, and the other way round.
  constraint chat_links_sender_key unique (route, sender_id),
  constraint chat_links_person_key unique (user_id, org_id, route)
);

comment on table public.chat_links is
  'Which chat ID reads which member''s open work, and in which organisation. Written by redeem_chat_link_code() and removed by its owner on Preferences. Service role only.';
comment on column public.chat_links.org_id is
  'The organisation the person was looking at when they asked for the code. It decides whose work is read, never the Active Org.';

create table public.chat_link_codes (
  code_hash   text         primary key,
  user_id     uuid         not null,
  org_id      uuid         not null,
  expires_at  timestamptz  not null,
  used_at     timestamptz,

  constraint chat_link_codes_membership_fkey
    foreign key (org_id, user_id) references public.memberships (org_id, user_id)
    on delete cascade,
  -- One row a person, whichever organisation it is for: a new code is written over the older
  -- one, which is therefore dead the moment the new one exists.
  constraint chat_link_codes_person_key unique (user_id)
);

comment on table public.chat_link_codes is
  'The last code each person was shown for connecting a chat app. Service role only.';
comment on column public.chat_link_codes.code_hash is
  'SHA-256 of the code, made by the app. The code itself is kept nowhere.';

-- For the service role alone, so there is no policy and no other grant.
alter table public.chat_links enable row level security;
alter table public.chat_link_codes enable row level security;

revoke all on table public.chat_links, public.chat_link_codes
  from public, anon, authenticated;
grant select, insert, update, delete on table public.chat_links, public.chat_link_codes
  to service_role;

-- Redeems a code for the chat ID that sent it, and answers in the words the bot is told.
--
-- **The code's row is locked first**, so of two calls with one code the second waits, and then
-- finds it used. The advisory lock after it is on the chat ID, for two codes sent from one ID
-- at the same moment. Always in that order.
--
-- `p_user_ids` is who may connect at all, which the app holds as a setting. Asked here and not
-- afterwards, so that a refusal leaves nothing behind.
--
-- A code that is wrong, used, expired, no longer allowed, or whose Membership or account has
-- ended is one answer. `already_connected` spends nothing: the code still works from the ID it
-- was meant for.
create function public.redeem_chat_link_code(
  p_code_hash text,
  p_route     text,
  p_sender_id text,
  p_user_ids  uuid[],
  p_at        timestamptz
)
returns table (status text, name text, company text)
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_org_id  uuid;
  v_name    text;
  v_company text;
begin
  select c.user_id, c.org_id into v_user_id, v_org_id
  from public.chat_link_codes c
  where c.code_hash = p_code_hash
    and c.used_at is null
    and c.expires_at > p_at
    and c.user_id = any (p_user_ids)
  for update;

  if not found then
    return query select 'invalid_code'::text, null::text, null::text;
    return;
  end if;

  select u.name, o.name into v_name, v_company
  from public.memberships m
  join public.users u on u.id = m.user_id
  join public.orgs o on o.id = m.org_id
  where m.user_id = v_user_id
    and m.org_id = v_org_id
    and m.disabled_at is null
    and u.disabled_at is null;

  if not found then
    return query select 'invalid_code'::text, null::text, null::text;
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    22803, pg_catalog.hashtext(p_route || ':' || p_sender_id)
  );

  if exists (
    select 1 from public.chat_links l
    where l.route = p_route and l.sender_id = p_sender_id and l.user_id <> v_user_id
  ) then
    return query select 'already_connected'::text, null::text, null::text;
    return;
  end if;

  -- Their old chat ID in this organisation, and this chat ID in another of theirs.
  delete from public.chat_links l
  where l.user_id = v_user_id
    and l.route = p_route
    and (l.org_id = v_org_id or l.sender_id = p_sender_id);

  insert into public.chat_links (user_id, org_id, route, sender_id, connected_at)
  values (v_user_id, v_org_id, p_route, p_sender_id, p_at);

  update public.chat_link_codes c set used_at = p_at where c.code_hash = p_code_hash;

  return query select 'connected'::text, v_name, v_company;
end;
$$;

comment on function public.redeem_chat_link_code(text, text, text, uuid[], timestamptz) is
  'Redeems a code for a chat ID, once and in one transaction. Answers connected with the person''s name and organisation, invalid_code, or already_connected when the ID is somebody else''s.';

revoke execute on function public.redeem_chat_link_code(text, text, text, uuid[], timestamptz)
  from public, anon, authenticated;
grant execute on function public.redeem_chat_link_code(text, text, text, uuid[], timestamptz)
  to service_role;

-- Whose a chat ID is, and in which organisation's day and which language they read. No row when
-- it is nobody's, when the Membership or the account behind it has ended, or when `p_user_ids`
-- does not name them.
--
-- A function rather than a read of the table, so that the ID is an argument in the body of the
-- request and the whole question is one statement.
create function public.find_chat_reader(
  p_route     text,
  p_sender_id text,
  p_user_ids  uuid[]
)
returns table (user_id uuid, org_id uuid, timezone text, locale text)
language sql
stable
security invoker
set search_path = ''
as $$
  select l.user_id, l.org_id, o.timezone, u.locale
  from public.chat_links l
  join public.memberships m on m.user_id = l.user_id and m.org_id = l.org_id
  join public.users u on u.id = l.user_id
  join public.orgs o on o.id = l.org_id
  where l.route = p_route
    and l.sender_id = p_sender_id
    and l.user_id = any (p_user_ids)
    and m.disabled_at is null
    and u.disabled_at is null;
$$;

comment on function public.find_chat_reader(text, text, uuid[]) is
  'Whose open work a chat ID reads: the member, the organisation, its timezone and their language. No row when it is nobody''s, or no longer theirs to read.';

revoke execute on function public.find_chat_reader(text, text, uuid[])
  from public, anon, authenticated;
grant execute on function public.find_chat_reader(text, text, uuid[])
  to service_role;

select
  set_config('lock_timeout', current_setting('before_chat_links.lock_timeout'), false),
  set_config('statement_timeout', current_setting('before_chat_links.statement_timeout'), false);
-- The saved values are emptied, so nothing of them stays on a connection that is used again.
select
  set_config('before_chat_links.lock_timeout', '', false),
  set_config('before_chat_links.statement_timeout', '', false);

notify pgrst, 'reload schema';
