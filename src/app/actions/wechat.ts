"use server";

import { cookies, headers } from "next/headers";
import { revalidatePath } from "next/cache";

import { runInstantFromHeaders } from "@/lib/run-instant";
import { createConnectCode, disconnectChat } from "@/lib/chat/connection";

/** What a press came to: a code to send, a sentence saying it did not work, or neither. */
export type WechatState = { code?: string; expiresAt?: string; failed?: true };

// The form carries one thing: the organisation its page was drawn for. Who may do this, and
// whether that is still the one they are in, is asked where the write is, in `connection.ts`,
// because both of these are addresses anybody can post to.
export async function connectWechatAction(
  _state: WechatState,
  form: FormData,
): Promise<WechatState> {
  const made = await createConnectCode(
    await cookies(),
    runInstantFromHeaders(await headers()),
    shownOrgId(form),
  );

  return made ?? { failed: true };
}

export async function disconnectWechatAction(
  _state: WechatState,
  form: FormData,
): Promise<WechatState> {
  if (!(await disconnectChat(await cookies(), shownOrgId(form)))) return { failed: true };

  revalidatePath("/settings");

  return {};
}

const shownOrgId = (form: FormData) => String(form.get("orgId") ?? "");
