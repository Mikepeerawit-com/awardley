import "server-only";

import { invoiceAccess } from "@/lib/invoices/access";
import { shownElsewhere } from "@/lib/org/shown-org";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";

import { billBucket } from "./bill-file";
import type { PackLinks } from "./make-pack";
import type { MonthProblem } from "./save-month";

/**
 * What the browser needs to put a month's pack together (ADR-0053): a link to each file that a
 * supplier's bill came as, good for the hour. Our own invoices have an address already.
 */

/** `seen` is the mark of what the page shows, so that the pack has the same papers as the page. */
export type AskedPack = { month: string; seen: string; shownOrgId: string };

/** Storage is asked for so many links at once. */
const linksAtOnce = 100;

export async function openPack(
  { month, seen, shownOrgId }: AskedPack,
  store: SessionCookieStore,
): Promise<{ ok: true; links: PackLinks } | { ok: false; reason: MonthProblem }> {
  const access = await invoiceAccess(store);

  if (access === null) return { ok: false, reason: "not_found" };
  if (shownElsewhere(access.user, shownOrgId)) return { ok: false, reason: "other_org" };

  const supabase = createSessionClient(store);
  const { data, error } = await supabase.rpc("month_pack", { month });

  if (error !== null) {
    if (!error.code) throw error;

    return { ok: false, reason: "failed" };
  }

  const pack = data as PackNow | null;

  if (pack === null) return { ok: false, reason: "not_found" };
  if (pack.mark !== seen) return { ok: false, reason: "changed" };

  const links: PackLinks = {};

  for (let from = 0; from < pack.files.length; from += linksAtOnce) {
    const files = pack.files.slice(from, from + linksAtOnce);
    const { data: signed } = await supabase.storage
      .from(billBucket)
      .createSignedUrls(files.map(({ path }) => path), 60 * 60);
    const addresses = new Map(signed?.map(({ path, signedUrl }) => [path, signedUrl]));

    for (const { id, path, sha256, size } of files) {
      // One that cannot be had is named by the page, which knows its paper.
      links[id] = { address: addresses.get(path) || null, sha256, size };
    }
  }

  return { ok: true, links };
}

type PackNow = {
  mark: string;
  files: { id: string; path: string; sha256: string; size: number | null }[];
};
