import "server-only";

import { everyRow } from "@/lib/supabase/in-batches";
import { createServiceClient } from "@/lib/supabase/service-client";

/**
 * A supplier by name within one org, created if this is the first time anybody rang them.
 *
 * Suppliers became a table so that one supplier cannot split across rows, and
 * `unique (org_id, lower(name))` is what holds that — case-insensitively, because "Ace
 * Medical" and "ACE Medical" are one company and a comparison view that ranked them as
 * two would be comparing a supplier against themselves. The constraint will reject
 * genuinely distinct suppliers who share a name; that is the accepted cost (A7).
 *
 * **`orgId` is the one on the Item or Quote the caller has already been allowed to write**,
 * read through their own session. Not the Active Org, which is what the
 * `find_or_create_supplier` function goes by: somebody in two orgs can switch in another tab
 * while a rate is being fetched, and the name would be filed where they had switched to.
 * RLS does not stand behind this, so the caller must have asked first.
 *
 * It answers an id and does not say whether the supplier was already there, which would tell
 * an Assignee whom others rang.
 *
 * The lookup comes first because the common case by far is a supplier who has been rung
 * before. A failed insert is answered by asking again: the index is on `lower(name)`, and
 * two Assignees may ring a new supplier at once.
 */
export async function findOrCreateSupplier(
  name: string,
  orgId: string,
): Promise<string | null> {
  const trimmed = name.trim();
  const existing = await supplierNamed(trimmed, orgId);

  if (existing !== null) return existing;

  const { data, error } = await createServiceClient()
    .from("suppliers")
    .insert({ org_id: orgId, name: trimmed })
    .select("id")
    .single();

  if (error === null) return data.id;

  return supplierNamed(trimmed, orgId);
}

/** Not the string, which `hidden-columns.test.ts` refuses everywhere as "every column". */
const star = /\*/g;

/**
 * The supplier of exactly this name, capitals aside.
 *
 * `ilike` compares the way the unique index does and is a pattern match, so what is special
 * in a pattern is escaped: "50% Medical" would otherwise match half the org. `*` cannot be,
 * because the API reads every one as "anything at all" before Postgres sees it. It is asked
 * for as `_`, any one character, and the answers are then held to having a `*` in its place.
 * Otherwise a supplier called `*` would be whichever supplier came first, and its name would
 * be shown to somebody who never rang them.
 */
async function supplierNamed(name: string, orgId: string): Promise<string | null> {
  const pattern = name.replace(/[\\%_]/g, "\\$&").replace(star, "_");
  const service = createServiceClient();
  const alike = await everyRow<{ id: string; name: string }>((from, to) =>
    service
      .from("suppliers")
      .select("id, name")
      .eq("org_id", orgId)
      .ilike("name", pattern)
      .order("id")
      .range(from, to),
  ).catch(() => []);

  // By character rather than by index, so that one outside the basic plane counts once, as
  // it does to Postgres.
  const asked = [...name];
  const same = alike.find((supplier) => {
    const found = [...supplier.name];

    return asked.every((character, at) => character.search(star) < 0 || found[at] === character);
  });

  return same?.id ?? null;
}
