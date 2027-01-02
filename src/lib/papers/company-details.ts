import "server-only";

import { currentUser } from "@/lib/auth/session";
import { shownElsewhere } from "@/lib/org/shown-org";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";

import type { PaperCompany } from "./paper";

export const companyDetailsStatuses = [
  "saved",
  "not_admin",
  "other_org",
  "changed",
  "too_long",
  "save_failed",
] as const;

export type CompanyDetailsStatus = (typeof companyDetailsStatuses)[number];

/**
 * What the company's papers say of it. Blank where nobody has filled it in. One that cannot be
 * read is an error and not blank: the form would have its blanks saved over what is there.
 */
export async function companyDetails(
  orgId: string,
  store: SessionCookieStore,
): Promise<PaperCompany & { logoPath: string | null }> {
  const { data, error } = await createSessionClient(store)
    .from("org_paper_details")
    .select("name_th, name_en, address_th, address_en, tax_number, branch, logo_path")
    .eq("org_id", orgId)
    .maybeSingle();

  if (error) throw error;

  return {
    nameTh: data?.name_th ?? "",
    nameEn: data?.name_en ?? "",
    addressTh: data?.address_th ?? "",
    addressEn: data?.address_en ?? "",
    taxNumber: data?.tax_number ?? "",
    branch: data?.branch ?? "",
    logoPath: data?.logo_path ?? null,
  };
}

/** Where a client pays, as a tax invoice says it. Only the invoices' own people read it. Read as above. */
export type CompanyBank = { bankTh: string; bankEn: string };

export async function companyBank(
  orgId: string,
  store: SessionCookieStore,
): Promise<CompanyBank> {
  const { data, error } = await createSessionClient(store)
    .from("org_bank_details")
    .select("bank_th, bank_en")
    .eq("org_id", orgId)
    .maybeSingle();

  if (error) throw error;

  return { bankTh: data?.bank_th ?? "", bankEn: data?.bank_en ?? "" };
}

export type TypedCompany = PaperCompany & CompanyBank;

/**
 * An Org Admin's, here and in the database, which saves all of it or nothing. `known` is what the
 * form was given to begin with: a form that is older than what is stored now would put back what
 * somebody else has changed since, the account a client pays into among it.
 */
export async function setCompanyDetails(
  {
    details,
    known,
    shownOrgId,
  }: { details: TypedCompany; known: TypedCompany | null; shownOrgId?: string },
  store: SessionCookieStore,
): Promise<CompanyDetailsStatus> {
  const caller = await currentUser(store);

  if (shownElsewhere(caller, shownOrgId)) return "other_org";
  if (!caller?.isOrgAdmin) return "not_admin";

  const { data, error } = await createSessionClient(store).rpc("save_company_details", {
    known: known && stored(known),
    says: stored(details),
  });

  if (error === null) return data === "saved" ? "saved" : "changed";

  return error.code === "23514" ? "too_long" : "save_failed";
}

const stored = (details: TypedCompany) => ({
  name_th: details.nameTh.trim(),
  name_en: details.nameEn.trim(),
  address_th: details.addressTh.trim(),
  address_en: details.addressEn.trim(),
  tax_number: details.taxNumber.trim(),
  branch: details.branch.trim(),
  bank_th: details.bankTh.trim(),
  bank_en: details.bankEn.trim(),
});

/** As the database answers it for a paper. */
export type CompanyNow = {
  name_th: string;
  name_en: string;
  address_th: string;
  address_en: string;
  tax_number: string;
  branch: string;
  logo_path: string | null;
};

/** Each field by name, and no path of a picture among them. */
export function companySaid(company: CompanyNow): PaperCompany {
  return {
    nameTh: company.name_th,
    nameEn: company.name_en,
    addressTh: company.address_th,
    addressEn: company.address_en,
    taxNumber: company.tax_number,
    branch: company.branch,
  };
}
