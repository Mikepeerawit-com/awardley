import "server-only";

import { inOrg } from "@/lib/org/in-org";
import { createServiceClient } from "@/lib/supabase/service-client";

import type { QuoteFields } from "./quotes";

/**
 * The supplier of a Quote: the one whose name was shown in the field, while that name still
 * stands there, and otherwise whoever has the name that was typed.
 *
 * A colleague can rename or delete a supplier while a price is being typed or corrected. By the
 * old name alone the price would go to a second one, or to whoever is called that now. So one that
 * is gone is said, and the name counts once it is typed again. `orgId` is as below.
 */
export async function supplierOfQuote(
  { supplierName, supplierShown }: Pick<QuoteFields, "supplierName" | "supplierShown">,
  orgId: string,
): Promise<{ id: string } | { reason: "supplier_gone" | "failed" }> {
  if (supplierShown && supplierShown.name.trim() === supplierName.trim()) {
    const { data, error } = await createServiceClient()
      .from("suppliers")
      .select("id")
      .match(inOrg(orgId, supplierShown.id))
      .maybeSingle();

    if (error !== null) return { reason: "failed" };

    return data ?? { reason: "supplier_gone" };
  }

  const id = await findOrCreateSupplier(supplierName, orgId);

  return id === null ? { reason: "failed" } : { id };
}

/**
 * A supplier by name within one org, created if this is the first time anybody rang them.
 *
 * Suppliers became a table so that one supplier cannot split across rows, and the database has the
 * one rule for whether two names are the same (`supplier_key`, ADR-0050): "THANA tools Co., Ltd."
 * is Thana Tools, and so is its name in Thai once that is kept. It also settles two people who ring
 * a new one at once. A name that is there exactly as typed goes before one that only amounts to it.
 *
 * **`orgId` is the one on the Item or Quote the caller has already been allowed to write**,
 * read through their own session. Not the Active Org, which is what the
 * `find_or_create_supplier` function goes by: somebody in two orgs can switch in another tab
 * while a rate is being fetched, and the name would be filed where they had switched to.
 * RLS does not stand behind this, so the caller must have asked first.
 */
async function findOrCreateSupplier(name: string, orgId: string): Promise<string | null> {
  const { data, error } = await createServiceClient().rpc("supplier_for_name", {
    org: orgId,
    supplier_name: name,
  });

  return error === null ? data : null;
}
