import "server-only";

import { createHash } from "node:crypto";

import { createServiceClient } from "@/lib/supabase/service-client";

/**
 * The app's own limit on failed sign-ins: 5 per email and 30 per visitor address in a
 * rolling 15 minutes. The numbers and the counting live in `begin_sign_in_attempt()`,
 * because only the database can count and reserve in one step.
 *
 * A try is reserved *before* the password is checked and released if it turns out not to
 * be a failure. Recording failures afterwards would let parallel guesses through.
 */
export type Attempt =
  // `id` is null when the limiter itself failed, so there is nothing to release.
  { allowed: true; id: string | null } | { allowed: false };

/**
 * The one spelling of an email that is both counted and sent to the auth service.
 *
 * It has to be the same string in both places. The auth service lowercases by its own
 * rules, which differ from JavaScript's on a few characters (`İ`), so counting one
 * spelling and submitting another would give a single account several allowances.
 */
export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * The address of the person typing, or null when the request carries none.
 *
 * Vercel sets all three headers to the client's public address. `x-vercel-forwarded-for`
 * comes first because, per Vercel's request-header docs, it is the one a proxy placed on
 * top of Vercel does not overwrite.
 */
export function visitorAddress(headers: Pick<Headers, "get">): string | null {
  for (const name of ["x-vercel-forwarded-for", "x-real-ip", "x-forwarded-for"]) {
    const address = headers.get(name)?.split(",")[0].trim();

    if (address) return address;
  }

  return null;
}

/**
 * Reserve a try, or learn that there are none left.
 *
 * **A limiter that cannot answer lets the sign-in continue.** The password is still
 * checked, and the alternative is a fault in this table locking every customer out.
 */
export async function beginAttempt(from: {
  email: string;
  visitorAddress: string | null;
}): Promise<Attempt> {
  try {
    const { data, error } = await createServiceClient().rpc("begin_sign_in_attempt", {
      p_email_key: key(normaliseEmail(from.email)),
      p_visitor_key: from.visitorAddress === null ? null : key(from.visitorAddress),
    });

    if (error) throw error;

    return data === null ? { allowed: false } : { allowed: true, id: data as string };
  } catch (error) {
    report("could not count a try, so it was allowed", error);

    return { allowed: true, id: null };
  }
}

/** Hand one try back, leaving any earlier failures to expire on their own. */
export async function releaseAttempt(id: string | null): Promise<void> {
  if (id === null) return;

  try {
    const { error } = await createServiceClient()
      .from("sign_in_attempts")
      .delete()
      .eq("id", id);

    if (error) throw error;
  } catch (error) {
    report("could not release a try", error);
  }
}

function key(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** Names the fault and never the person: no email, no address. */
function report(what: string, error: unknown): void {
  const { code, message } = (error ?? {}) as { code?: string; message?: string };

  console.error(`Sign-in attempt limit: ${what}.`, { code, message });
}
