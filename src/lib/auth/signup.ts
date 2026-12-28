import "server-only";

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

import type { Locale } from "@/i18n/config";
import { appOrigin } from "@/lib/app-links";
import { emailConfig, sendEmails, type EmailBoundary } from "@/lib/email/send";
import { isConvertibleCurrency } from "@/lib/fx/currencies";
import { signupEmail } from "@/lib/messaging/messages";
import { createServiceClient } from "@/lib/supabase/service-client";

/**
 * How an organisation comes into existence.
 *
 * One person fills in one form, follows the link it emails them and chooses a password;
 * then there is a new organisation with nothing in it and them as its first Org Admin.
 * {@link requestSignUp} is the form and {@link signUp} is the link (#227). Every other Membership is created by an Invite from an Org Admin of the
 * organisation being joined, and **nothing here can ever join an existing one** — there
 * is no org id on the form, no lookup by name, and no branch that reads `orgs` before it
 * writes. Signing up into somebody else's organisation is the bug the glossary's Invite
 * entry exists to prevent: inside an org RLS lets a member read every supplier's price
 * and every Margin, so a self-selected "join" is not a limited account, it is the
 * business. Creating an empty organisation is safe for the same reason joining one is
 * not: there is nothing in it yet (ADR-0039, and ADR-0017's amendment before it).
 *
 * This is the *only* thing in the codebase that writes `is_org_admin = true`, which
 * `conventions.test.ts` holds it to. The guarded `/setup` screen used to be that place;
 * its whole purpose was closing the "the first account cannot invite itself" gap for a
 * single seeded organisation, and this closes it for every organisation instead.
 *
 * ## The gate
 *
 * The app launches as a closed beta: only an invited client may use it, and everyone
 * else joins the waiting list on the landing page. So the form asks for a **Beta Code**,
 * held on the deployment as `SIGNUP_CODE`, in exactly the posture `SETUP_SECRET` had:
 *
 *   * **Unset means closed.** A deployment that forgets the variable gets a shut door
 *     rather than an open one, which is the only safe direction for that mistake to
 *     fail in — and every preview deployment shares production's database.
 *   * **Checked before anything reaches the database.** Somebody without the code
 *     cannot drive service-role queries on a public route, and cannot learn whether an
 *     address already has an account.
 *
 * The code is one shared string handed to each invited client, not a per-client token.
 * That is deliberate and it is worth saying what it buys and does not buy. It is *not*
 * org isolation — a stranger who somehow holds it gets an empty organisation of their
 * own and nothing of anybody else's, because the grant on `orgs` and the policy on
 * `memberships` are what keep them out, not this string. What it is is the beta's
 * guest list, rotated by changing the variable and redeploying. Open self-serve signup,
 * when it comes, is the removal of this check and nothing else.
 */

export const signupRefusals = [
  "closed",
  "wrong_code",
  "unknown_currency",
  "send_failed",
  "link_invalid",
  "email_taken",
  "create_failed",
] as const;

export type SignupRefusal = (typeof signupRefusals)[number];

/**
 * Everything the signup screen can say, including the four refusals the form makes
 * before any of this is reached. `messages.test.ts` walks this so a reason cannot ship
 * without a sentence — and this is a screen nobody is signed in behind, so a raw message
 * key here leaves the reader with no app to retreat into.
 */
export const signupErrors = [...signupRefusals, "incomplete", "too_short", "mismatch"] as const;

export type SignupError = (typeof signupErrors)[number];

export type SignupResult =
  | { ok: true; userId: string; orgId: string; email: string }
  | { ok: false; reason: SignupRefusal };

export type SignupDetails = Record<"email" | "name" | "organisation" | "reportingCurrency", string>;

export type SignupRequestResult =
  | { ok: true; email: string }
  | { ok: false; reason: SignupRefusal };

/** How long an emailed link works. `email.signup.body` and `signup.sent` say so too. */
const linkLifetimeMs = 24 * 60 * 60 * 1000;

/**
 * How long after one request the same address is sent nothing more (#227).
 * `signup.confirm.wrong` says so too.
 */
export const signupRepeatMinutes = 10;

/** How many requests, over all addresses, are emailed in any 24 hours (#227). */
export const signupDailyLimit = 50;

/** How often, and how many times, a request looks whether the one ahead of it has sent. */
const pendingPollMs = 250;
const pendingPolls = 12;

const minuteMs = 60 * 1000;
const dayMs = 24 * 60 * minuteMs;

/**
 * One bare address and nothing around it. The proof is worth something only if the
 * address mailed is exactly the one registered, and Resend would also accept a display
 * name in that field.
 */
const bareAddress = /^[^\s@,;:<>()"]+@[^\s@,;:<>()"]+\.[^\s@,;:<>()"]+$/;

/**
 * Whether the door is open at all — the first condition enforced before touching
 * anything, asked ahead of time so the page can render a closed notice instead of a form
 * nobody can submit.
 *
 * This is not a security boundary and is not treated as one: it decides what to draw.
 * The refusal that matters is made below, at the write.
 */
export function signupIsOpen(): boolean {
  return configuredCode() !== null;
}

/**
 * Take the form, and email a link to the address on it. Nothing else is created.
 *
 * Whether the address already has an account is not looked up and not said: the form
 * answers "check your email" either way, and whoever reads that inbox finds out.
 *
 * Two limits, {@link signupRepeatMinutes} and {@link signupDailyLimit}. A repeat is
 * answered as a success and does nothing, so the first link stays good. The daily limit
 * is asked first and refuses every address alike: the other order would, on a full day,
 * answer "check your email" only for an address that has a request.
 */
export async function requestSignUp(
  { code, locale, ...typed }: SignupDetails & { code: string; locale: Locale },
  instant: Date,
  boundary: EmailBoundary = {},
): Promise<SignupRequestResult> {
  const expected = configuredCode();

  if (!expected) return { ok: false, reason: "closed" };

  if (!codeMatches(code, expected)) return { ok: false, reason: "wrong_code" };

  // Refused here rather than only in the form, because this is the write that stamps
  // every Tender the organisation will ever open: a currency ECB publishes no rate for is
  // one nothing could ever convert a foreign Quote into. The picker offers only this
  // list, so reaching this is a hand-built request — and still a cheap refusal, made
  // before anything touches the database.
  if (!isConvertibleCurrency(typed.reportingCurrency)) {
    return { ok: false, reason: "unknown_currency" };
  }

  const email = typed.email.toLowerCase();
  // The configured origin and never the request's Host header, which the caller writes.
  const { origin } = appOrigin();

  if (origin === null || emailConfig().error !== null || !bareAddress.test(email)) {
    return { ok: false, reason: "send_failed" };
  }

  const service = createServiceClient();
  const token = randomBytes(32).toString("base64url");
  const token_hash = hashOf(token);

  const today = await requestsInTheLastDay(service, instant);

  if (today === null || today >= signupDailyLimit) return { ok: false, reason: "send_failed" };

  const alreadyAsked = { ok: true, email } as const;
  const recentAfter = new Date(instant.getTime() - signupRepeatMinutes * minuteMs).toISOString();
  const askedRecently = () =>
    service
      .from("signup_requests")
      .select("id", { count: "exact", head: true })
      .eq("email", email)
      .gt("created_at", recentAfter);

  const asked = await askedRecently();

  if (asked.error || asked.count === null) return { ok: false, reason: "send_failed" };
  if (asked.count > 0) return alreadyAsked;

  // Until its email has gone, a request holds `sending:` and the address rather than the
  // address itself, so the row before it, and the link in it, are untouched if this one is
  // refused. The column is unique, so of two requests at once exactly one gets to send.
  const sending = `sending:${email}`;

  // One that never finished stops standing in the way. Its link is left alone, because
  // its email may have gone.
  const { error: staleError } = await service
    .from("signup_requests")
    .update({ email: `unfinished:${token_hash}:${email}` })
    .eq("email", sending)
    .lte("created_at", recentAfter);

  if (staleError) return { ok: false, reason: "send_failed" };

  const { error } = await service.from("signup_requests").insert({
    token_hash,
    email: sending,
    name: typed.name,
    organisation: typed.organisation,
    reporting_currency: typed.reportingCurrency,
    created_at: instant.toISOString(),
    expires_at: new Date(instant.getTime() + linkLifetimeMs).toISOString(),
  });

  if (error?.code === "23505") {
    // Somebody is sending to this address now, and may yet fail. "Check your email" is
    // only true once theirs has gone, so wait for that, and claim nothing when it does
    // not come. Real time rather than `boundary.wait`, because it waits on another request.
    for (let poll = 0; poll < pendingPolls; poll++) {
      await new Promise((resolve) => setTimeout(resolve, pendingPollMs));

      const pending = await service
        .from("signup_requests")
        .select("id", { count: "exact", head: true })
        .eq("email", sending);

      if (pending.error || pending.count !== 0) continue;

      const sent = await askedRecently();

      return !sent.error && sent.count ? alreadyAsked : { ok: false, reason: "send_failed" };
    }

    return { ok: false, reason: "send_failed" };
  }

  if (error) return { ok: false, reason: "send_failed" };

  // By its own hash, so a newer request for the same address is never the one removed.
  // Left behind, it would refuse this address until it is ten minutes old.
  const withdraw = () =>
    triedTwice(() => service.from("signup_requests").delete().eq("token_hash", token_hash));

  // Asked again now that nobody else can be sending to this address: a request that
  // finished since the first look has given up `sending:` and holds the address.
  const askedMeanwhile = await askedRecently();

  if (askedMeanwhile.error || askedMeanwhile.count !== 0) {
    await withdraw();

    return askedMeanwhile.error || askedMeanwhile.count === null
      ? { ok: false, reason: "send_failed" }
      : alreadyAsked;
  }

  // Counted again now that this one is in the count, as `takeInviteSlot` does, so requests
  // arriving together can never pass the limit between them.
  const withThisOne = await requestsInTheLastDay(service, instant);

  if (withThisOne === null || withThisOne > signupDailyLimit) {
    await withdraw();

    return { ok: false, reason: "send_failed" };
  }

  const link = `${origin}/signup/confirm?token=${token}`;
  const [outcome] = await sendEmails(
    [{ to: email, ...signupEmail({ locale, link }) }],
    boundary,
  );

  if (!outcome.ok) {
    console.warn(`A signup email was not sent: ${outcome.detail}`);

    // Nothing was sent, so nothing is counted and the address may ask again at once.
    await withdraw();

    return { ok: false, reason: "send_failed" };
  }

  // Sent, so the request before it gives up the address and its link stops working. The
  // row stays, emptied of what was typed, because it is an email that was sent.
  await triedTwice(() =>
    service
      .from("signup_requests")
      .update({
        email: `replaced-by:${token_hash}`,
        name: "",
        organisation: "",
        expires_at: instant.toISOString(),
      })
      .eq("email", email)
      .lte("created_at", recentAfter),
  );

  await triedTwice(() => expireUnfinished(service, email, instant));

  // The email has gone whatever these writes answer, and `addressOf` reads the row either
  // way, so a failure here is not the caller's to hear about.
  await triedTwice(() =>
    service.from("signup_requests").update({ email }).eq("token_hash", token_hash),
  );

  // Rows too old to be counted, whose links expired at the same moment.
  await service
    .from("signup_requests")
    .delete()
    .lte("created_at", new Date(instant.getTime() - dayMs).toISOString());

  return { ok: true, email };
}

/**
 * End the links of earlier requests for this address that never finished, whose emails
 * may have gone. Matched here rather than with `like`, where characters an address may
 * hold are wildcards. There are never more of them than a day's requests.
 */
async function expireUnfinished(
  service: ReturnType<typeof createServiceClient>,
  email: string,
  instant: Date,
): Promise<{ error: unknown }> {
  const { data, error } = await service
    .from("signup_requests")
    .select("id, email")
    .like("email", "unfinished:%")
    .gt("expires_at", instant.toISOString());

  if (error) return { error };

  const ids = data.filter((row) => addressOf(row.email) === email).map((row) => row.id);

  if (ids.length === 0) return { error: null };

  return service
    .from("signup_requests")
    .update({ name: "", organisation: "", expires_at: instant.toISOString() })
    .in("id", ids);
}

/** Make a write, and once more if the database refused it. Safe only to repeat as it is. */
async function triedTwice(write: () => PromiseLike<{ error: unknown }>): Promise<void> {
  const { error } = await write();

  if (error) await write();
}

/**
 * The address a request is for. A row that does not hold the address outright holds it
 * after a colon, and no address contains one (`bareAddress`).
 */
function addressOf(stored: string): string {
  return stored.slice(stored.lastIndexOf(":") + 1);
}

/**
 * How many requests the last 24 hours hold, or `null` when the database will not say —
 * which the caller refuses on, because a limit that fails open is no limit.
 *
 * Every email sent keeps its row for that long, whether its link was replaced or used.
 */
async function requestsInTheLastDay(
  service: ReturnType<typeof createServiceClient>,
  instant: Date,
): Promise<number | null> {
  const { count, error } = await service
    .from("signup_requests")
    .select("id", { count: "exact", head: true })
    .gt("created_at", new Date(instant.getTime() - dayMs).toISOString());

  return error === null ? count : null;
}

/**
 * What a link would create, or `null` when the link no longer works.
 *
 * All of it, and not the address alone: whoever filled in the form need not be whoever
 * reads the inbox, and a repeat within {@link signupRepeatMinutes} leaves the first
 * form's answers standing. So the reader is shown them before they save.
 *
 * Reads and nothing else: a mail scanner opens every link before its reader does.
 */
export async function pendingSignUp(
  token: string,
  instant: Date,
): Promise<SignupDetails | null> {
  const { data } = await createServiceClient()
    .from("signup_requests")
    .select("email, name, organisation, reporting_currency")
    .eq("token_hash", hashOf(token))
    .is("claimed_at", null)
    .gt("expires_at", instant.toISOString())
    .maybeSingle();

  if (!data) return null;

  return {
    email: addressOf(data.email),
    name: data.name,
    organisation: data.organisation,
    reportingCurrency: data.reporting_currency,
  };
}

/**
 * Follow the link: create the organisation and its first Org Admin, or say why not.
 *
 * The claim is one conditional update, so of two clicks exactly one gets past it. It is
 * given back only on `create_failed`, where trying again can help.
 */
export async function signUp(
  { token, password }: { token: string; password: string },
  instant: Date,
): Promise<SignupResult> {
  if (!signupIsOpen()) return { ok: false, reason: "closed" };

  const service = createServiceClient();
  const token_hash = hashOf(token);

  const { data: request, error } = await service
    .from("signup_requests")
    .update({ claimed_at: instant.toISOString() })
    .eq("token_hash", token_hash)
    .is("claimed_at", null)
    .gt("expires_at", instant.toISOString())
    .select("email, name, organisation, reporting_currency")
    .maybeSingle();

  if (error) return { ok: false, reason: "create_failed" };
  if (!request) return { ok: false, reason: "link_invalid" };

  const { reporting_currency: reportingCurrency, ...details } = request;
  const email = addressOf(request.email);
  const result = await createOrganisation(
    service,
    { ...details, email, reportingCurrency },
    password,
  );

  const row = service.from("signup_requests");

  if (!result.ok && result.reason === "create_failed") {
    await row.update({ claimed_at: null }).eq("token_hash", token_hash);
  } else {
    // Kept, still claimed, because its email counts against both limits in
    // `requestSignUp`, which deletes it once it is a day old. What was typed is not needed again.
    await row.update({ name: "", organisation: "" }).eq("token_hash", token_hash);
  }

  return result;
}

/**
 * Create an organisation and its first Org Admin, or say why not.
 *
 * The four writes happen in the order that makes the likely refusal the cheap one. The
 * auth account goes first because "that address already has an account" is the one
 * failure a real person will hit, and refusing it before an `orgs` row exists means
 * there is nothing to undo. Each later failure undoes everything before it, so the
 * database is left holding either all four rows or none: an organisation with no
 * Membership is a row nobody could ever reach, and a profile with no Membership is an
 * account that can hold a password and read nothing.
 *
 * `email_confirm` is set because the address *is* confirmed by now: the only way here is
 * a token that was sent to it and nowhere else.
 */
async function createOrganisation(
  service: ReturnType<typeof createServiceClient>,
  { email, name, organisation, reportingCurrency }: SignupDetails,
  password: string,
): Promise<SignupResult> {
  const { data, error } = await service.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });

  if (error !== null || !data.user) {
    // Supabase reports an already-registered address as a create failure. Tell them
    // apart, because "sign in instead" needs no server log and a real failure does.
    // `invite.ts` reads the same two signals.
    const taken =
      error?.code === "email_exists" ||
      (error?.message.includes("already been registered") ?? false);

    return { ok: false, reason: taken ? "email_taken" : "create_failed" };
  }

  const userId = data.user.id;

  // The organisation, created and never looked up. Its name is whatever the person
  // typed and is not unique: two organisations called the same thing are two
  // organisations, which is the point.
  //
  // The Reporting Currency is written from the form rather than left to the column's
  // default. That default exists to have backfilled the first organisation's row; a new
  // customer inheriting it is the bug ADR-0036 was written to remove, and this is the
  // screen the column comment says must ask. The timezone is *not* asked yet and does
  // fall to its default, which ADR-0039 names as the gap it is.
  const { data: org, error: orgError } = await service
    .from("orgs")
    .insert({ name: organisation, reporting_currency: reportingCurrency })
    .select("id")
    .single();

  if (orgError !== null || !org) {
    await service.auth.admin.deleteUser(userId);

    return { ok: false, reason: "create_failed" };
  }

  const { error: profileError } = await service.from("users").insert({
    id: userId,
    name,
    email,
    // The Active Org, defaulted to the one org this person is about to hold a place in
    // (ADR-0037). The writer that creates a person's first Membership says which org
    // they are looking at, and the switcher in `active-org.ts` is the only thing that
    // ever changes it.
    active_org_id: org.id,
    // `locale` is left null for the same reason an invited colleague's is: first
    // start-up asks rather than inferring.
  });

  if (profileError) {
    await service.from("orgs").delete().eq("id", org.id);
    await service.auth.admin.deleteUser(userId);

    return { ok: false, reason: "create_failed" };
  }

  // The Membership is the write that mints the Org Admin: `is_org_admin` is a property
  // of a person's place in one organisation, not of the person (CONTEXT.md, **Org
  // Admin**), and this is the one file allowed to spell the column with a colon.
  //
  // The undo reaches all three rows. `users.active_org_id` points at the org, so the
  // profile goes before the org does; `memberships.user_id` is `on delete cascade`, so
  // nothing this insert managed to write outlives the profile row.
  const { error: membershipError } = await service.from("memberships").insert({
    user_id: userId,
    org_id: org.id,
    is_org_admin: true,
  });

  if (membershipError) {
    await service.from("users").delete().eq("id", userId);
    await service.from("orgs").delete().eq("id", org.id);
    await service.auth.admin.deleteUser(userId);

    return { ok: false, reason: "create_failed" };
  }

  return { ok: true, userId, orgId: org.id, email };
}

/** What is stored of a token: enough to recognise it, never enough to use it. */
function hashOf(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * The configured Beta Code, or `null` when there isn't one.
 *
 * Read on each call rather than captured at module load, matching `requiredEnv` — and
 * `requiredEnv` itself is deliberately not used, because a missing value here is a
 * closed door rather than a crash.
 */
function configuredCode(): string | null {
  const code = process.env.SIGNUP_CODE;

  return code === undefined || code === "" ? null : code;
}

/**
 * Constant-time comparison, because this is a secret arriving over the network and a
 * timing oracle on it is the one attack a guessable-length string is actually vulnerable
 * to. `timingSafeEqual` throws on a length mismatch, so that case is answered first —
 * leaking the length of the expected code, which is the standard and accepted trade.
 */
function codeMatches(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);

  return a.length === b.length && timingSafeEqual(a, b);
}
