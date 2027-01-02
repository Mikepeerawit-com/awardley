-- A connection has a secret of its own, and calls are counted (ADR-0046).
--
-- The assistant shows the secret on every call, and it says whose work is asked for in place of
-- the chat ID. The app makes it when a code is redeemed and hands it over once.
--
--   * `chat_links.secret_hash` is all that is kept of it;
--   * `chat_calls` holds the calls of the last minute, and `count_chat_call()` counts them;
--   * `redeem_chat_link_code()` writes the hash with the link;
--   * `find_chat_reader()` goes by the hash, and ends a connection that may not be answered.
--
-- No instant is read from the database's clock (ADR-0010).
--
-- To take it off again: `drop table public.chat_calls; drop function public.count_chat_call;
-- alter table public.chat_links drop column secret_hash;`, and put the other two functions back
-- as 20270101020000 has them.

-- `chat_links` is locked for a moment, so this gives up rather than queue. For this file only, as
-- in 20270101020000.
select
  set_config('before_chat_secrets.lock_timeout', current_setting('lock_timeout'), false),
  set_config('before_chat_secrets.statement_timeout', current_setting('statement_timeout'), false);
set lock_timeout = '3s';
set statement_timeout = '15s';

-- No default and no row to fill in: the table is as new as this file, and a link with no secret
-- could never be read.
alter table public.chat_links
  add column secret_hash text not null,
  add constraint chat_links_secret_hash_is_sha256 check (secret_hash ~ '^[0-9a-f]{64}$'),
  add constraint chat_links_secret_hash_key unique (secret_hash);

comment on column public.chat_links.secret_hash is
  'SHA-256 of the secret the assistant shows for this connection, made by the app. The secret itself is kept nowhere.';

create table public.chat_calls (
  id         uuid         primary key default gen_random_uuid(),
  -- Null when the secret was nobody's. No key to `chat_links`: a call still counts for the
  -- assistant after its link has gone.
  link_id    uuid,
  -- No default: the run instant is the caller's to choose (ADR-0010).
  called_at  timestamptz  not null
);

comment on table public.chat_calls is
  'The assistant''s calls of the last minute, counted by count_chat_call(). Says nothing about what was asked or answered. Service role only.';

create index chat_calls_called_at_idx on public.chat_calls (called_at);

alter table public.chat_calls enable row level security;

revoke all on table public.chat_calls from public, anon, authenticated;
grant select, insert, update, delete on table public.chat_calls to service_role;

-- Counts one call, or answers false when a limit is reached: 20 a minute for one connection and
-- 60 for the assistant as a whole, secrets that are nobody's included.
--
-- One lock for all of them, because the larger count is everybody's. A refused call is not
-- recorded, so asking again never makes the wait longer.
create function public.count_chat_call(
  p_route       text,
  p_secret_hash text,
  p_at          timestamptz
)
returns boolean
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_window_start constant timestamptz := p_at - interval '1 minute';
  v_link_id uuid;
begin
  perform pg_catalog.pg_advisory_xact_lock(22804, 0);

  delete from public.chat_calls c where c.called_at <= v_window_start;

  if (select count(*) from public.chat_calls) >= 60 then
    return false;
  end if;

  select l.id into v_link_id
  from public.chat_links l
  where l.route = p_route and l.secret_hash = p_secret_hash;

  if v_link_id is not null and (
    select count(*) from public.chat_calls c where c.link_id = v_link_id
  ) >= 20 then
    return false;
  end if;

  insert into public.chat_calls (link_id, called_at) values (v_link_id, p_at);

  return true;
end;
$$;

comment on function public.count_chat_call(text, text, timestamptz) is
  'Counts one call of the assistant, atomically and before anything is read. False when 20 for the connection or 60 in all stand in the minute before it.';

revoke execute on function public.count_chat_call(text, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.count_chat_call(text, text, timestamptz)
  to service_role;

-- Both are made anew rather than replaced: one takes another argument, the other answers with
-- another column.
drop function public.redeem_chat_link_code(text, text, text, uuid[], timestamptz);
drop function public.find_chat_reader(text, text, uuid[]);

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
--
-- As in 20270101020000, and it writes the new secret's hash with the link. The older link goes,
-- and its secret with it.
create function public.redeem_chat_link_code(
  p_code_hash   text,
  p_route       text,
  p_sender_id   text,
  p_user_ids    uuid[],
  p_at          timestamptz,
  p_secret_hash text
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

  insert into public.chat_links (user_id, org_id, route, sender_id, connected_at, secret_hash)
  values (v_user_id, v_org_id, p_route, p_sender_id, p_at, p_secret_hash);

  update public.chat_link_codes c set used_at = p_at where c.code_hash = p_code_hash;

  return query select 'connected'::text, v_name, v_company;
end;
$$;

comment on function public.redeem_chat_link_code(text, text, text, uuid[], timestamptz, text) is
  'Redeems a code for a chat ID, once and in one transaction. Answers connected with the person''s name and organisation, invalid_code, or already_connected when the ID is somebody else''s.';

revoke execute on function public.redeem_chat_link_code(text, text, text, uuid[], timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.redeem_chat_link_code(text, text, text, uuid[], timestamptz, text)
  to service_role;

-- Whose a connection is, and in which organisation's day and which language they read. No row
-- when the secret is nobody's.
--
-- **Somebody who may no longer be answered loses the connection here**, whether the Membership or
-- the account has ended or `p_user_ids` does not name them. If they are put back, they connect
-- again with a new code.
create function public.find_chat_reader(
  p_route       text,
  p_secret_hash text,
  p_user_ids    uuid[]
)
returns table (user_id uuid, org_id uuid, timezone text, locale text, secret_hash text)
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_link_id uuid;
  v_answered boolean;
begin
  select
    l.id,
    l.user_id = any (p_user_ids) and m.disabled_at is null and u.disabled_at is null,
    l.user_id, l.org_id, o.timezone, u.locale, l.secret_hash
  into v_link_id, v_answered, user_id, org_id, timezone, locale, secret_hash
  from public.chat_links l
  join public.memberships m on m.user_id = l.user_id and m.org_id = l.org_id
  join public.users u on u.id = l.user_id
  join public.orgs o on o.id = l.org_id
  where l.route = p_route and l.secret_hash = p_secret_hash;

  if not found then
    return;
  end if;

  if v_answered is not true then
    delete from public.chat_links l where l.id = v_link_id;
    return;
  end if;

  return next;
end;
$$;

comment on function public.find_chat_reader(text, text, uuid[]) is
  'Whose open work a connection reads: the member, the organisation, its timezone and their language. No row when the secret is nobody''s. Deletes the link of somebody who may no longer be answered.';

revoke execute on function public.find_chat_reader(text, text, uuid[])
  from public, anon, authenticated;
grant execute on function public.find_chat_reader(text, text, uuid[])
  to service_role;

select
  set_config('lock_timeout', current_setting('before_chat_secrets.lock_timeout'), false),
  set_config('statement_timeout', current_setting('before_chat_secrets.statement_timeout'), false);
-- The saved values are emptied, so nothing of them stays on a connection that is used again.
select
  set_config('before_chat_secrets.lock_timeout', '', false),
  set_config('before_chat_secrets.statement_timeout', '', false);

notify pgrst, 'reload schema';
