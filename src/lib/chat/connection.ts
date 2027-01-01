import "server-only";

import { createHash, randomBytes, randomInt } from "node:crypto";

import { currentUser, type SessionUser } from "@/lib/auth/session";
import { createServiceClient } from "@/lib/supabase/service-client";
import type { SessionCookieStore } from "@/lib/supabase/session-client";

/**
 * Whose chat ID is whose (ADR-0046). WeChat is the only chat app that is open today.
 *
 * A **Connect Code** is shown to a signed-in member in Settings and sent by them to the
 * bot, which hands it back here with the chat ID it came from. That makes a **Chat Link**:
 * this chat ID reads this person's work in this organisation. The link has a secret, which the
 * assistant is given once and shows from then on (`caller.ts`).
 *
 * Both tables are the service role's alone, so every function below decides for itself who is
 * asking. Whoever `isOnFor` says no to is refused by all of them, reads included.
 */

/** The one chat app that is open: WeChat, through ClawBot. The schema takes any name here. */
export const route = "clawbot";

/** Letters and digits nobody can misread: no 0, O, 1, I or L. */
export const codeAlphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

const codeLifetimeMs = 10 * 60 * 1000;

const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Who may connect a chat app at all. Unset or empty means nobody. */
export function allowedUserIds(): string[] {
  return (process.env.CHAT_LINK_USER_IDS ?? "")
    .split(",")
    .map((id) => id.trim().toLowerCase())
    .filter((id) => uuid.test(id));
}

/** What the assistant's key has to be worth. A shorter one is treated as none at all. */
const shortestKey = 32;

/** The key the assistant shows. Null while there is none, and then no address answers it. */
export function botKey(): string | null {
  const key = process.env.CHAT_BOT_KEY ?? "";

  return Buffer.byteLength(key) >= shortestKey ? key : null;
}

/**
 * Whether this is switched on for somebody, which takes both settings: without the key, a code
 * they were given could never be used. It asks the database nothing.
 */
export function isOnFor(userId: string): boolean {
  return botKey() !== null && allowedUserIds().includes(userId);
}

async function allowedCaller(store: SessionCookieStore): Promise<SessionUser | null> {
  // Null for anybody without a live Membership in the organisation they are looking at.
  const caller = await currentUser(store);

  return caller !== null && isOnFor(caller.id) ? caller : null;
}

/**
 * The caller, when the page they pressed a button on shows the organisation they are in now.
 *
 * `shownOrgId` is what that page was drawn for and comes back with the form. It chooses
 * nothing: a page that is out of date is refused, and what is written names `orgId` below.
 */
async function callerOfPage(
  store: SessionCookieStore,
  shownOrgId: string,
): Promise<SessionUser | null> {
  const caller = await allowedCaller(store);

  return caller?.orgId === shownOrgId ? caller : null;
}

/**
 * What Settings shows the reader about the organisation they are looking at, and which one
 * that is. Null when the section is not for them. Also null when it cannot be read: the rest
 * of that screen has nothing to do with this.
 */
export async function chatConnection(
  store: SessionCookieStore,
): Promise<{ orgId: string; connectedAt: string | null } | null> {
  const caller = await allowedCaller(store);

  if (!caller) return null;

  const { data, error } = await createServiceClient()
    .from("chat_links")
    .select("connected_at")
    .eq("user_id", caller.id)
    .eq("org_id", caller.orgId)
    .eq("route", route)
    .maybeSingle();

  if (error) {
    report("could not read whether somebody is connected", error);

    return null;
  }

  return { orgId: caller.orgId, connectedAt: data?.connected_at ?? null };
}

/**
 * A new code for the reader, in the organisation their page shows. Null when refused.
 *
 * Written over their older one, whichever organisation that was for: there is one row a
 * person, so the older code is dead as soon as this one exists.
 */
export async function createConnectCode(
  store: SessionCookieStore,
  at: Date,
  shownOrgId: string,
): Promise<{ code: string; expiresAt: string } | null> {
  const caller = await callerOfPage(store, shownOrgId);

  if (!caller) return null;

  const letters = Array.from({ length: 8 }, () => codeAlphabet[randomInt(codeAlphabet.length)]);
  const code = `AW-${letters.slice(0, 4).join("")}-${letters.slice(4).join("")}`;
  const expiresAt = new Date(at.getTime() + codeLifetimeMs).toISOString();

  const { error } = await createServiceClient()
    .from("chat_link_codes")
    .upsert(
      {
        code_hash: hash(code),
        user_id: caller.id,
        org_id: caller.orgId,
        expires_at: expiresAt,
        used_at: null,
      },
      { onConflict: "user_id" },
    );

  if (error) {
    report("could not store a code", error);

    return null;
  }

  return { code, expiresAt };
}

/**
 * Take the reader's link away in the organisation their page shows, and with it a code for
 * that organisation they have not used yet. The code goes first, or it could make the link
 * again in between. A code for another organisation stays.
 */
export async function disconnectChat(
  store: SessionCookieStore,
  shownOrgId: string,
): Promise<boolean> {
  const caller = await callerOfPage(store, shownOrgId);

  if (!caller) return false;

  const service = createServiceClient();
  const codes = await service
    .from("chat_link_codes")
    .delete()
    .eq("user_id", caller.id)
    .eq("org_id", caller.orgId);
  const links = await service
    .from("chat_links")
    .delete()
    .eq("user_id", caller.id)
    .eq("org_id", caller.orgId)
    .eq("route", route);

  const error = codes.error ?? links.error;

  if (error) report("could not disconnect somebody", error);

  return error === null;
}

export type Redeemed =
  | { status: "connected"; name: string; company: string; secret: string }
  | { status: "invalid_code" }
  | { status: "already_connected" };

/**
 * Turn what somebody typed into a link, once.
 *
 * Everything that decides is in `redeem_chat_link_code()`, because only the database can
 * check the code, use it up and write the link in one step. A fault throws.
 *
 * The secret is made here, and this answer is the one time it is seen: the link keeps its hash.
 */
export async function redeemConnectCode(
  typed: { senderId: string; code: string },
  at: Date,
): Promise<Redeemed> {
  const code = readCode(typed.code);

  if (code === null) return { status: "invalid_code" };

  const secret = randomBytes(32).toString("base64url");
  const { data, error } = await createServiceClient()
    .rpc("redeem_chat_link_code", {
      p_code_hash: hash(code),
      p_route: route,
      p_sender_id: typed.senderId,
      p_user_ids: allowedUserIds(),
      p_at: at.toISOString(),
      p_secret_hash: hash(secret),
    })
    .single<{ status: Redeemed["status"]; name: string; company: string }>();

  if (error) throw error;

  return data.status === "connected"
    ? { status: data.status, name: data.name, company: data.company, secret }
    : { status: data.status };
}

/** The one spelling of a code that is hashed, from any a person might type. Null for none. */
function readCode(typed: string): string | null {
  const [, first, second] = /^AW-?([A-Z0-9]{4})-?([A-Z0-9]{4})$/i.exec(typed.trim()) ?? [];

  return first && second ? `AW-${first}-${second}`.toUpperCase() : null;
}

/** What is kept of a code or a secret. */
export function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** Names the fault and nothing about anybody: no person, no code, no chat ID. */
function report(what: string, error: { code?: string }): void {
  console.error(`Chat: ${what}.`, { code: error.code });
}
