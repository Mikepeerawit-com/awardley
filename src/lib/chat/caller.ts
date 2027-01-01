import "server-only";

import { createHash, timingSafeEqual } from "node:crypto";

import { defaultLocale, isLocale, type Locale } from "@/i18n/config";
import { allowedUserIds, botKey, hash, route } from "@/lib/chat/connection";
import { createServiceClient } from "@/lib/supabase/service-client";

/**
 * Who is calling (ADR-0046), and the one file that says so. A later way for a program to show
 * who it speaks for, such as OAuth, takes the place of this file and of nothing else.
 *
 * Two locks. The **key** says that it is our assistant. The **secret** says for which
 * connection, and was given to it when that connection was made. Neither is a session of ours:
 * nothing here takes one, and nothing is passed on.
 */

/** 32 bytes as `redeemConnectCode` writes them. */
const wellFormed = /^[A-Za-z0-9_-]{43}$/;

/** The connection a call names, by all that is kept of its secret. It may be nobody's. */
export type Caller = { secretHash: string };

/** Whose work a connection reads, and in which organisation's day and which language. */
export type ChatReader = {
  userId: string;
  orgId: string;
  timezone: string;
  locale: Locale;
};

export function hasBotKey(request: Request): boolean {
  const key = botKey();

  return key !== null && isSame(request.headers.get("authorization") ?? "", `Bearer ${key}`);
}

/**
 * What a request shows, or null for one that gets no answer at all. A browser always says which
 * page it is on when it sends something here, and no page has any business to.
 */
export function callerOf(request: Request): Caller | null {
  const secret = request.headers.get("x-connection-secret") ?? "";

  return !request.headers.has("origin") && hasBotKey(request) && wellFormed.test(secret)
    ? { secretHash: hash(secret) }
    : null;
}

/**
 * Who this connection belongs to, or null for everybody it answers nothing.
 *
 * Asked again on every call: the link, a live Membership of the link's own organisation, an
 * account that is not switched off, and the setting. The Active Org is never read. All of it is
 * `find_chat_reader()`'s to say, which also ends the connection of somebody it refuses.
 */
export async function readerOf({ secretHash }: Caller): Promise<ChatReader | null> {
  const { data, error } = await createServiceClient()
    .rpc("find_chat_reader", {
      p_route: route,
      p_secret_hash: secretHash,
      p_user_ids: allowedUserIds(),
    })
    .maybeSingle<{
      user_id: string;
      org_id: string;
      timezone: string;
      locale: string | null;
      secret_hash: string;
    }>();

  if (error) throw error;
  if (data === null || !isSame(data.secret_hash, secretHash)) return null;

  return {
    userId: data.user_id,
    orgId: data.org_id,
    timezone: data.timezone,
    // Null until somebody has chosen, and then it reads as it does for an email.
    locale: isLocale(data.locale) ? data.locale : defaultLocale,
  };
}

/** In constant time. Hashed first, because the comparison needs two values of one length. */
function isSame(shown: string, expected: string): boolean {
  const digest = (value: string) => createHash("sha256").update(value).digest();

  return timingSafeEqual(digest(shown), digest(expected));
}
