import "server-only";

import { membershipCapReached } from "@/lib/org/members";
import { shownElsewhere } from "@/lib/org/shown-org";
import { createServiceClient } from "@/lib/supabase/service-client";
import type { SessionCookieStore } from "@/lib/supabase/session-client";

import { currentUser } from "./session";

export const inviteRefusals = [
  "not_admin",
  "other_org",
  "plan_limit",
  "rate_limit",
  "already_invited",
  "send_failed",
] as const;

export type InviteRefusal = (typeof inviteRefusals)[number];

export type InviteResult =
  | { ok: true; userId: string }
  | { ok: false; reason: InviteRefusal };

/** How many Invites one organisation may send in any 24 hours (#227). */
export const inviteDailyLimit = 20;

const dayMs = 24 * 60 * 60 * 1000;

/**
 * How an invitation can end, as the Org Admin sees it: the refusals, the send that
 * worked, and the form's own empty-field case.
 *
 * Success is in the list alongside the failures on purpose. An outcome rendering as a
 * key leaves the admin unable to tell a sent invitation from a silent failure — and the
 * person waiting to be invited has no way to ask. `messages.test.ts` walks this.
 */
export const inviteStatuses = [...inviteRefusals, "sent", "incomplete"] as const;

export type InviteStatus = (typeof inviteStatuses)[number];

export const wecomUserIdRefusals = ["not_admin", "other_org", "not_found", "taken"] as const;

export type WecomUserIdRefusal = (typeof wecomUserIdRefusals)[number];

/** How saving a WeCom userid can end. Walked by `messages.test.ts`. */
export const wecomUserIdStatuses = [...wecomUserIdRefusals, "saved"] as const;

export type WecomUserIdStatus = (typeof wecomUserIdStatuses)[number];

/**
 * Invite a colleague by email.
 *
 * Accounts exist only by invitation: there is no self-signup, and `enable_signup` is
 * off at the platform level rather than merely unlinked from the UI. `is_org_admin`
 * gates this and nothing else — it confers no extra visibility.
 *
 * The gate is enforced here rather than only in the page that renders the form, because
 * a server action is a public HTTP endpoint. Anyone signed in can POST to it.
 */
export async function invite(
  { email, name, shownOrgId }: { email: string; name: string; shownOrgId?: string },
  store: SessionCookieStore,
  instant: Date,
): Promise<InviteResult> {
  const caller = await currentUser(store);

  if (shownElsewhere(caller, shownOrgId)) return { ok: false, reason: "other_org" };
  if (!caller?.isOrgAdmin) {
    return { ok: false, reason: "not_admin" };
  }

  // **Before the send, and that is the whole of where this line goes** (ADR-0040).
  // `inviteUserByEmail` is not a read: it mints an auth account and puts an email in
  // front of a colleague. A cap checked afterwards would refuse the admin while the
  // person it refused was already reading their invitation — and the undo is the one this
  // file spends three paragraphs on below, because an account deleted a moment late
  // leaves an address that comes back `already_invited` forever. A refusal must cost no
  // auth write, so the count happens while there is still nothing to undo.
  //
  // The one sentence this order gets wrong, and accepts: an admin at the cap who re-types
  // an address that already holds an account hears about the cap rather than about the
  // account, although the invite would have added nobody. Telling the two apart first
  // would mean looking the address up in Auth before every invite — a third call, on a
  // path that is at its cap and is refused either way — and the readmission path in
  // `members.ts` can afford the finer answer only because the row it reads is its own.
  if (await membershipCapReached(caller.orgId)) {
    return { ok: false, reason: "plan_limit" };
  }

  const service = createServiceClient();
  const slot = await takeInviteSlot(service, caller.orgId, instant);

  if (!slot.ok) return slot;

  const { data, error } = await service.auth.admin.inviteUserByEmail(email);

  if (error !== null || !data.user) {
    // Nothing was sent, so nothing is counted. The later failures below keep the row:
    // by then the email has gone.
    await service.from("invite_sends").delete().eq("id", slot.id);

    // Supabase reports an already-registered address as a send failure. Tell them apart,
    // because "they already have an account" needs no action and a real send failure
    // does.
    const alreadyRegistered =
      error?.code === "email_exists" || error?.message.includes("already been registered");

    return { ok: false, reason: alreadyRegistered ? "already_invited" : "send_failed" };
  }

  const { error: profileError } = await service.from("users").insert({
    id: data.user.id,
    name,
    email,
    // The Active Org, defaulted to the org the Membership below is of — the one org this
    // new account holds a place in (ADR-0037). `setup.ts` does the same for the first
    // admin; only the switcher ever changes it afterwards.
    active_org_id: caller.orgId,
    // `locale` is left null deliberately: first start-up asks rather than inferring.
  });

  if (profileError) {
    // The auth account now exists with no profile, which is an account that can hold a
    // password and read nothing. Undo it, or the address is permanently un-invitable —
    // a second attempt would come back as `already_invited`.
    await service.auth.admin.deleteUser(data.user.id);

    return { ok: false, reason: "send_failed" };
  }

  // An Invite grants Membership — of the org the admin is looking at, and only that.
  // `is_org_admin` is not written and so defaults false: becoming an Org Admin is a
  // separate deliberate act by an existing one (CONTEXT.md, **Invite**), and
  // `conventions.test.ts` holds this file to never spelling the column with a colon.
  //
  // A profile row without a Membership is the same un-invitable account as one without
  // a profile — `current_org_id()` answers null for it — so the undo reaches both rows.
  const { error: membershipError } = await service.from("memberships").insert({
    user_id: data.user.id,
    org_id: caller.orgId,
  });

  if (membershipError) {
    await service.from("users").delete().eq("id", data.user.id);
    await service.auth.admin.deleteUser(data.user.id);

    return { ok: false, reason: "send_failed" };
  }

  return { ok: true, userId: data.user.id };
}

/**
 * Log this Invite against the organisation's day, or refuse it.
 *
 * Written first and counted second, so parallel requests can never pass the limit
 * between them: at worst two racing for the last place are both refused. Anything the
 * database will not answer is a refusal, because a limit that fails open is no limit.
 */
async function takeInviteSlot(
  service: ReturnType<typeof createServiceClient>,
  orgId: string,
  instant: Date,
): Promise<{ ok: true; id: string } | { ok: false; reason: InviteRefusal }> {
  const { data: slot, error } = await service
    .from("invite_sends")
    .insert({ org_id: orgId, sent_at: instant.toISOString() })
    .select("id")
    .single();

  if (error !== null || !slot) return { ok: false, reason: "send_failed" };

  const { count, error: countError } = await service
    .from("invite_sends")
    .select("id", { count: "exact", head: true })
    .eq("org_id", orgId)
    .gt("sent_at", new Date(instant.getTime() - dayMs).toISOString());

  if (countError === null && count !== null && count <= inviteDailyLimit) {
    return { ok: true, id: slot.id };
  }

  await service.from("invite_sends").delete().eq("id", slot.id);

  return {
    ok: false,
    reason: countError !== null || count === null ? "send_failed" : "rate_limit",
  };
}

/**
 * Set a colleague's WeCom userid, copied by hand from the WeCom console under
 * Contacts → member → Account.
 *
 * It is not a login credential and confers nothing; it is only the handle the group
 * robot needs to @mention someone. Admin-gated because it is a field about somebody
 * else's account, and because a typo drops that one person from every reminder silently.
 */
export async function setWecomUserid(
  {
    userId,
    wecomUserid,
    shownOrgId,
  }: { userId: string; wecomUserid: string | null; shownOrgId?: string },
  store: SessionCookieStore,
): Promise<{ ok: true } | { ok: false; reason: WecomUserIdRefusal }> {
  const caller = await currentUser(store);

  if (shownElsewhere(caller, shownOrgId)) return { ok: false, reason: "other_org" };
  if (!caller?.isOrgAdmin) {
    return { ok: false, reason: "not_admin" };
  }

  const service = createServiceClient();

  // The boundary is read before the write rather than expressed inside it, which is the
  // one structural change here. A WeCom userid is a column on the person — it follows them
  // between organisations exactly as their name does — so the row being written is still
  // the `users` row, and there is no `org_id` on the update to scope it with any more. What
  // scopes it is this: an admin may set it for a colleague who holds a Membership of the
  // org the admin is looking at, and for nobody else.
  //
  // Live or ended, deliberately. A Disabled colleague is @-mentioned by nothing, but the
  // People screen still lists them and still offers the field — a userid corrected after
  // somebody has left is the fix that makes readmitting them work first time.
  const { data: membership } = await service
    .from("memberships")
    .select("user_id")
    .eq("user_id", userId)
    .eq("org_id", caller.orgId)
    .maybeSingle();

  if (!membership) return { ok: false, reason: "not_found" };

  const { data, error } = await service
    .from("users")
    .update({ wecom_userid: wecomUserid })
    .eq("id", userId)
    .select("id");

  if (error !== null) {
    return { ok: false, reason: error.code === "23505" ? "taken" : "not_found" };
  }

  return data.length === 1 ? { ok: true } : { ok: false, reason: "not_found" };
}
