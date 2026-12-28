"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { joinWithInvite, type JoinRefusal } from "@/lib/auth/invite-join";

export type JoinState = { error?: JoinRefusal };

/**
 * The Join button. A Server Action, so the session arrives as `Set-Cookie` and Next
 * refuses a press that came from another site.
 */
export async function joinAction(
  _previous: JoinState,
  formData: FormData,
): Promise<JoinState> {
  const token = formData.get("token_hash");
  const result = await joinWithInvite(
    typeof token === "string" ? token : "",
    await cookies(),
  );

  if (!result.ok) return { error: result.reason };

  redirect("/set-password");
}
