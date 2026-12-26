-- Signing Up waits for the emailed link (#227).
--
-- What somebody typed on `/signup`, held until the link mailed to that address is
-- followed. Nothing else exists until then: no account, no profile, no organisation. So
-- an address that is not the typist's costs its owner one email and nothing more.
--
-- **No password is here, and none may be added.** It is chosen on the page the link
-- opens. One typed on the form would let anyone with the Beta Code set the password of
-- an account its real owner then confirms.
create table signup_requests (
  id                 uuid        primary key default gen_random_uuid(),
  -- SHA-256 of the token. The token itself exists only in the email.
  token_hash         text        not null unique,
  -- Unique and lower-cased, so asking again replaces the row and the old link dies.
  email              text        not null unique,
  name               text        not null,
  organisation       text        not null,
  reporting_currency text        not null,
  created_at         timestamptz not null,
  expires_at         timestamptz not null,
  -- Set by the one request that may act on the link, so a double click makes one
  -- organisation.
  claimed_at         timestamptz
);

comment on table signup_requests is
  'Sign-ups waiting for their emailed link. Holds no password. Reached by the service role only; the row goes when the organisation is created.';

alter table signup_requests enable row level security;
revoke all on table public.signup_requests from anon, authenticated;
grant select, insert, update, delete on table public.signup_requests to service_role;
