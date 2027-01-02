import "server-only";

import { currentUser } from "@/lib/auth/session";
import { inOrg } from "@/lib/org/in-org";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";

/** What a paper says of a supplier, and how to reach them. Kept for the company. */
export type SupplierDetails = {
  /** Blank until it is typed. A paper then has the name on the price. */
  legalName: string;
  address: string;
  taxNumber: string;
  branch: string;
  contactPerson: string;
  phone: string;
  email: string;
};

/** `version` counts the changes, and a change is made over the one that a page showed. */
export type Supplier = SupplierDetails & { id: string; name: string; version: number };

export type SupplierDetailsStatus = "saved" | "changed" | "not_found" | "too_long" | "failed";

/** Null for a supplier the reader has no price from (ADR-0044). */
export async function supplierOf(
  supplierId: string,
  orgId: string,
  store: SessionCookieStore,
): Promise<Supplier | null> {
  const { data } = await createSessionClient(store)
    .from("suppliers")
    .select("id, name, legal_name, address, tax_number, branch, contact_person, phone, email, version")
    .match(inOrg(orgId, supplierId))
    .maybeSingle();

  return (
    data && {
      id: data.id,
      name: data.name,
      legalName: data.legal_name,
      address: data.address,
      taxNumber: data.tax_number,
      branch: data.branch,
      contactPerson: data.contact_person,
      phone: data.phone,
      email: data.email,
      version: data.version,
    }
  );
}

/** The database lets the Owner of a request with a price of theirs, and nobody else. */
export async function saveSupplierDetails(
  {
    supplierId,
    version,
    details,
  }: { supplierId: string; version: number | null; details: SupplierDetails },
  store: SessionCookieStore,
): Promise<SupplierDetailsStatus> {
  const caller = await currentUser(store);

  if (!caller) return "not_found";

  const { data, error } = await createSessionClient(store)
    .from("suppliers")
    .update({
      legal_name: details.legalName.trim(),
      address: details.address.trim(),
      tax_number: details.taxNumber.trim(),
      branch: details.branch.trim(),
      contact_person: details.contactPerson.trim(),
      phone: details.phone.trim(),
      email: details.email.trim(),
    })
    .match(inOrg(caller.orgId, supplierId))
    .eq("version", version ?? 0)
    .select("id");

  if (error !== null) return error.code === "23514" ? "too_long" : "failed";

  if (data.length === 1) return "saved";

  const now = await supplierOf(supplierId, caller.orgId, store);

  return now !== null && now.version !== version ? "changed" : "not_found";
}
