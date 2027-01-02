import "server-only";

import { currentUser } from "@/lib/auth/session";
import { shownElsewhere } from "@/lib/org/shown-org";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";

import type { PaperCompany } from "./paper";

export const companyDetailsStatuses = [
  "saved",
  "not_admin",
  "other_org",
  "too_long",
  "save_failed",
] as const;

export type CompanyDetailsStatus = (typeof companyDetailsStatuses)[number];

/** What the company's papers say of it. Blank where nobody has filled it in. */
export async function companyDetails(
  orgId: string,
  store: SessionCookieStore,
): Promise<PaperCompany & { logoPath: string | null }> {
  const { data } = await createSessionClient(store)
    .from("org_paper_details")
    .select("name_th, name_en, address_th, address_en, tax_number, branch, logo_path")
    .eq("org_id", orgId)
    .maybeSingle();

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

/** An Org Admin's, here and in the database. */
export async function setCompanyDetails(
  { details, shownOrgId }: { details: PaperCompany; shownOrgId?: string },
  store: SessionCookieStore,
): Promise<CompanyDetailsStatus> {
  const caller = await currentUser(store);

  if (shownElsewhere(caller, shownOrgId)) return "other_org";
  if (!caller?.isOrgAdmin) return "not_admin";

  const { error } = await createSessionClient(store).from("org_paper_details").upsert(
    {
      org_id: caller.orgId,
      name_th: details.nameTh.trim(),
      name_en: details.nameEn.trim(),
      address_th: details.addressTh.trim(),
      address_en: details.addressEn.trim(),
      tax_number: details.taxNumber.trim(),
      branch: details.branch.trim(),
    },
    { onConflict: "org_id" },
  );

  if (error === null) return "saved";

  return error.code === "23514" ? "too_long" : "save_failed";
}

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
