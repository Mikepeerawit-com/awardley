"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { joinWithInvite, type JoinError } from "@/lib/auth/invite-join";
import { setPassword } from "@/lib/auth/password";
import { currentUser, signOut } from "@/lib/auth/session";

export type JoinState = { error?: JoinError };

/** The auth server saves no password longer than this, in bytes. */
const longestPassword = 72;

/**
 * The Join button. A Server Action, so the session arrives as `Set-Cookie` and Next
 * refuses a press that came from another site.
 *
 * The password is checked before the link is used, so a refused one leaves the link good.
 */
export async function joinAction(
  _previous: JoinState,
  formData: FormData,
): Promise<JoinState> {
  const token = formData.get("token_hash");
  const password = String(formData.get("password") ?? "");
  const confirmation = String(formData.get("confirmation") ?? "");

  if (password.length < 8) return { error: "too_short" };
  if (Buffer.byteLength(password) > longestPassword) return { error: "too_long" };
  if (password !== confirmation) return { error: "mismatch" };

  const store = await cookies();
  const result = await joinWithInvite(typeof token === "string" ? token : "", store);

  if (!result.ok) return { error: result.reason };

  const saved = await setPassword(password, store);

  // The link is used, and this browser can press Join on it again until a password is saved.
  if (!saved.ok) {
    return { error: saved.reason === "no_session" ? "link_invalid" : "not_saved" };
  }

  const user = await currentUser(store);

  if (!user) {
    await signOut(store);

    return { error: "disabled" };
  }

  redirect(user.locale ? "/" : "/choose-language");
}
