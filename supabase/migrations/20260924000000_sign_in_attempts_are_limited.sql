-- Sign-in has an attempt limit of its own (#228).
--
-- The app signs people in from the server, so the auth service's own per-address limits
-- most likely see one address — the server's — whoever is typing. This is the count the
-- app keeps for itself: 5 tries per email and 30 per visitor address in a rolling 15
-- minutes. Successful sign-ins hand their try back, so what stays here is failures.
--
-- Both keys are SHA-256 hashes made by the app, never the address itself: a fixed length
-- the index can always hold, and no list of who tried to sign in from where.

create table public.sign_in_attempts (
  id            uuid         primary key default gen_random_uuid(),
  email_key     text         not null,
  visitor_key   text,
  attempted_at  timestamptz  not null default now()
);

comment on table public.sign_in_attempts is
  'Sign-in tries of the last 15 minutes, counted by begin_sign_in_attempt(). A try that succeeded, or that the auth service never judged, is deleted again by the app; the rest expire. Keys are hashes. Service role only.';
comment on column public.sign_in_attempts.visitor_key is
  'Hash of the visitor''s address, or null when the request carried none. Null is never counted, so visitors nobody can tell apart do not share one allowance.';

create index sign_in_attempts_email_key_idx
  on public.sign_in_attempts (email_key, attempted_at);
create index sign_in_attempts_visitor_key_idx
  on public.sign_in_attempts (visitor_key, attempted_at);
create index sign_in_attempts_attempted_at_idx
  on public.sign_in_attempts (attempted_at);

-- No policy on purpose: nobody signing in is signed in yet, so there is no caller RLS
-- could let through. The revoke matters separately, because some images still hand the
-- browser's roles full DML on a new table (20260919000000).
alter table public.sign_in_attempts enable row level security;

revoke all on table public.sign_in_attempts from public, anon, authenticated;
grant select, insert, update, delete on table public.sign_in_attempts to service_role;

-- Reserves a try and returns its id, or returns null when either limit is reached.
--
-- **The try is recorded before the password is checked.** Counting first and recording
-- afterwards would let any number of parallel guesses all read the same low count. The
-- advisory locks close the same gap between this function's own count and its insert.
-- They are always taken email first, then visitor, in separate namespaces, so two calls
-- cannot each hold the lock the other is waiting for.
--
-- A refused try is not recorded, so trying again while blocked never extends the block.
create function public.begin_sign_in_attempt(p_email_key text, p_visitor_key text)
returns uuid
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_window_start constant timestamptz := now() - interval '15 minutes';
  v_id uuid;
begin
  perform pg_catalog.pg_advisory_xact_lock(22801, pg_catalog.hashtext(p_email_key));

  if p_visitor_key is not null then
    perform pg_catalog.pg_advisory_xact_lock(22802, pg_catalog.hashtext(p_visitor_key));
  end if;

  -- Housekeeping only. A row another call is already deleting is skipped rather than
  -- waited for, which is why the counts below filter on the window themselves.
  delete from public.sign_in_attempts
  where id in (
    select id
    from public.sign_in_attempts
    where attempted_at <= v_window_start
    for update skip locked
  );

  if (
    select count(*)
    from public.sign_in_attempts
    where email_key = p_email_key and attempted_at > v_window_start
  ) >= 5 then
    return null;
  end if;

  if p_visitor_key is not null and (
    select count(*)
    from public.sign_in_attempts
    where visitor_key = p_visitor_key and attempted_at > v_window_start
  ) >= 30 then
    return null;
  end if;

  insert into public.sign_in_attempts (email_key, visitor_key)
  values (p_email_key, p_visitor_key)
  returning id into v_id;

  return v_id;
end;
$$;

comment on function public.begin_sign_in_attempt(text, text) is
  'Reserves one sign-in try, atomically, before the password is checked. Returns the id to release if the try turns out not to be a failure, or null when 5 tries for the email or 30 for the visitor stand in the last 15 minutes.';

revoke execute on function public.begin_sign_in_attempt(text, text)
  from public, anon, authenticated;
grant execute on function public.begin_sign_in_attempt(text, text) to service_role;
