import "server-only";

import {
  createSessionClient,
  type SessionCookieStore,
} from "@/lib/supabase/session-client";

/** Every way pressing Join can be refused. `join-wording.ts` words each one. */
export type JoinRefusal = "link_invalid" | "try_again";

export type JoinResult = { ok: true } | { ok: false; reason: JoinRefusal };

/**
 * Spend an Invite's one-use token, leaving a session in `store` (#218).
 *
 * The only place an Invite is used up, and reached only by a press of the Join button.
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

  const { error } = await createSessionClient(store).auth.verifyOtp({
    type: "invite",
    token_hash: tokenHash,
  });

  if (error === null) return { ok: true };

  // A 4xx is an answer about this token, except 429, which is about how many were asked.
  // Anything else, no status at all included, never got as far as the token.
  const status = error.status ?? 0;
  const aboutTheToken = status >= 400 && status < 500 && status !== 429;

  return { ok: false, reason: aboutTheToken ? "link_invalid" : "try_again" };
}
