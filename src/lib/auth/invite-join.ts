import "server-only";

import {
  createSessionClient,
  type SessionCookieStore,
} from "@/lib/supabase/session-client";

import { expectPassword, pendingOn, signedOut } from "./password";

/** Every way an Invite's link can be refused. */
export type JoinRefusal = "link_invalid" | "try_again";

/**
 * Everything the Join page can say. `join-wording.ts` words each one.
 *
 * The password's own three are said before the link is used. `not_saved` comes after it,
 * and Join can be pressed again. `disabled` comes after both: the password is saved, and
 * the place it opens has ended.
 */
export type JoinError =
  | JoinRefusal
  | "too_short"
  | "too_long"
  | "mismatch"
  | "not_saved"
  | "disabled";

export type JoinResult = { ok: true } | { ok: false; reason: JoinRefusal };

/**
 * Spend an Invite's one-use token, leaving a session in `store` (#218).
 *
 * The only place an Invite is used up, and reached only by a press of the Join button with
 * a password that can be saved. `setPassword` comes straight after; until it has worked,
 * this browser remembers that it is still to come, and pressing Join on the same link
 * goes on with the session the first press left.
 *
 * `try_again` is kept apart from `link_invalid` because the second sends somebody to ask
 * for a new Invite, which is wrong while theirs may still be good: an auth server that is
 * busy, broken or out of reach has said nothing about the token.
 *
 * Nothing here is logged. The token is a way into somebody's account until it is used.
 */
export async function joinWithInvite(
  tokenHash: string,
  store: SessionCookieStore,
): Promise<JoinResult> {
  if (tokenHash === "") return { ok: false, reason: "link_invalid" };

  const { auth } = createSessionClient(store);
  const joined = pendingOn(tokenHash, store);

  if (joined !== null) {
    const { data, error } = await auth.getUser();

    // Asked rather than assumed: somebody else may have signed in here since.
    if (data.user?.id === joined) return { ok: true };
    if (error && !signedOut(error)) return { ok: false, reason: "try_again" };
  }

  const { data, error } = await auth.verifyOtp({
    type: "invite",
    token_hash: tokenHash,
  });

  if (error === null) {
    if (data.user) expectPassword(data.user.id, tokenHash, store);

    return { ok: true };
  }

  // A 4xx is an answer about this token, except 429, which is about how many were asked.
  // Anything else, no status at all included, never got as far as the token.
  const status = error.status ?? 0;
  const aboutTheToken = status >= 400 && status < 500 && status !== 429;

  return { ok: false, reason: aboutTheToken ? "link_invalid" : "try_again" };
}
