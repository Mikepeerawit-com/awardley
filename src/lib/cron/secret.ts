import "server-only";

import { timingSafeEqual } from "node:crypto";

/**
 * Whether the caller sent `Authorization: Bearer $CRON_SECRET`: how Vercel Cron signs its
 * call, and what `/api/health` asks for before it answers in full.
 *
 * With none configured nobody did, whatever they sent. Compared in constant time, as the
 * Beta Code is in `@/lib/auth/signup`.
 */
export function carriesCronSecret(request: Request): boolean {
  const secret = process.env.CRON_SECRET;

  if (secret === undefined || secret.trim() === "") return false;

  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);

  return given.length === expected.length && timingSafeEqual(given, expected);
}
