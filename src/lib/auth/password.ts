import "server-only";

import { createHash } from "node:crypto";

import { isAuthSessionMissingError, type AuthError } from "@supabase/supabase-js";

import {
  createSessionClient,
  sessionCookieOptions,
  type SessionCookieStore,
} from "@/lib/supabase/session-client";

/**
 * Every way the set-password form can refuse, as a list rather than a bare union.
 *
 * Refused at the one moment the account does not fully exist yet: whoever is reading has
 * no signed-in app to retreat into and no password to get back in with, so a reason that
 * renders as its own key strands them. `messages.test.ts` walks this.
 */
export const setPasswordErrors = ["too_short", "mismatch", "no_session", "not_saved"] as const;

export type SetPasswordError = (typeof setPasswordErrors)[number];

/** Holds who has joined and has no password yet, and which link they used. */
const pendingCookie = "password-pending";

/** The link by its hash, in the shape `signup.ts` stores one. */
const linkKey = (token: string) => createHash("sha256").update(token).digest("hex");

const pending = (store: SessionCookieStore) =>
  store.getAll().find(({ name }) => name === pendingCookie)?.value.split(".") ?? [];

/**
 * Remember, in the browser an Invite was just used in, that its password is still to come.
 * {@link setPassword} forgets it again. Until then the app sends them to `/set-password`,
 * and the same link lets them try once more.
 */
export function expectPassword(userId: string, token: string, store: SessionCookieStore): void {
  store.set(pendingCookie, `${userId}.${linkKey(token)}`, sessionCookieOptions);
}

/** Whether this person still has to choose a password. By id, because browsers are shared. */
export function passwordPending(userId: string, store: SessionCookieStore): boolean {
  return pending(store)[0] === userId;
}

/** Who used this very link in this browser and has no password yet, or null. */
export function pendingOn(token: string, store: SessionCookieStore): string | null {
  const [userId, link] = pending(store);

  return userId && link === linkKey(token) ? userId : null;
}

/** Whether an error says the session is gone. After any other it is worth trying again. */
export function signedOut(error: AuthError): boolean {
  return isAuthSessionMissingError(error) || error.status === 401 || error.status === 403;
}

/**
 * Set the signed-in user's password.
 *
 * This is how an invite completes: pressing Join turns the one-use token into a session,
 * and this turns the session into an account they can sign back into.
 *
 * There is deliberately no password-reset flow. Under ten users the Org Admin resets a
 * password from the Supabase dashboard, which keeps the app's email surface at exactly
 * one template — and one template is the difference between an SMTP misconfiguration
 * being obvious and it being a class of bug.
 */
export async function setPassword(
  password: string,
  store: SessionCookieStore,
): Promise<{ ok: true } | { ok: false; reason: "no_session" | "not_saved" }> {
  const { error } = await createSessionClient(store).auth.updateUser({ password });

  if (error) return { ok: false, reason: signedOut(error) ? "no_session" : "not_saved" };

  if (pending(store).length > 0) {
    store.set(pendingCookie, "", { ...sessionCookieOptions, maxAge: 0 });
  }

  return { ok: true };
}
