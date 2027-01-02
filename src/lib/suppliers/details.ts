import "server-only";

import { currentUser } from "@/lib/auth/session";
import { shownElsewhere } from "@/lib/org/shown-org";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";

import { chatTyped, type Chat, type Reach } from "./reach";

/** What is kept of a supplier, for everybody in the company (ADR-0050). Blank until it is typed. */
export type SupplierDetails = Reach & {
  name: string;
  /** The same supplier in Thai or Chinese. */
  otherName: string;
  sells: string;
  goodToKnow: string;
  /** What a paper says of them. Without a legal name it has the name. */
  legalName: string;
  address: string;
  taxNumber: string;
  branch: string;
  country: string;
};

/** `version` counts the changes, and a change is made over the one that a page showed. */
export type Supplier = SupplierDetails & { id: string; version: number };

/** What the form posts: LINE and WeChat in one box, and which of the two it is where no word says so. */
export type TypedSupplier = Omit<SupplierDetails, "lineId" | "wechatId"> & {
  chat: string;
  chatIs: Chat | null;
  /** The two IDs that the box began with, which are kept where nobody touched it. */
  chatBefore: Pick<Reach, "lineId" | "wechatId">;
};

export type SupplierProblem =
  | "name_missing"
  | "which_chat"
  | "too_long"
  | "changed"
  | "not_found"
  | "other_org"
  | "failed";

export type SupplierAnswer =
  | { status: "saved"; id: string }
  /** There is one with this name or this other name. */
  | { status: "already"; id: string; name: string }
  /** These look like it. Saved once the person says that it is another one. */
  | { status: "alike"; suppliers: { id: string; name: string }[] }
  | { status: SupplierProblem };

/** A new one without `known`, and otherwise the one a page showed, as it was then. */
export async function saveSupplier(
  {
    known,
    typed: { chat, chatIs, chatBefore, ...details },
    sure,
    shownOrgId,
  }: {
    known: { id: string; version: number } | null;
    typed: TypedSupplier;
    sure: boolean;
    shownOrgId?: string;
  },
  store: SessionCookieStore,
): Promise<SupplierAnswer> {
  const caller = await currentUser(store);

  if (!caller) return { status: "not_found" };
  if (shownElsewhere(caller, shownOrgId)) return { status: "other_org" };

  const ids = chatTyped(chat, chatIs, chatBefore);

  if (details.name.trim() === "") return { status: "name_missing" };
  if (ids === null) return { status: "which_chat" };

  const { data, error } = await createSessionClient(store).rpc("save_supplier", {
    supplier: known?.id ?? null,
    known: known?.version ?? null,
    says: {
      name: details.name,
      other_name: details.otherName,
      sells: details.sells,
      contact_person: details.contactPerson,
      phone: details.phone,
      line_id: ids.lineId,
      wechat_id: ids.wechatId,
      email: details.email,
      good_to_know: details.goodToKnow,
      legal_name: details.legalName,
      address: details.address,
      tax_number: details.taxNumber,
      branch: details.branch,
      country: details.country,
    },
    sure,
    // The one just compared. Another tab can have changed it since.
    in_org: caller.orgId,
  });

  if (error !== null) return { status: "failed" };

  const { answer, ...rest } = data;

  return { status: answer, ...rest } as SupplierAnswer;
}

/** `in_use` whatever it is that holds it, so that nobody learns of a price they may not see. */
export type DeletionProblem = "in_use" | "changed" | "not_found" | "failed";

export async function deleteSupplier(
  known: { id: string; version: number },
  store: SessionCookieStore,
): Promise<DeletionProblem | "deleted"> {
  const { data, error } = await createSessionClient(store).rpc("delete_supplier", {
    supplier: known.id,
    known: known.version,
  });

  return error === null ? (data as DeletionProblem | "deleted") : "failed";
}

/** A row of `suppliers`, or what `supplier_now` says of one. */
export function supplierFrom(row: SupplierDbRow): Supplier {
  return {
    id: row.id,
    version: row.version,
    name: row.name,
    otherName: row.other_name,
    sells: row.sells,
    country: row.country ?? "",
    contactPerson: row.contact_person,
    phone: row.phone,
    lineId: row.line_id,
    wechatId: row.wechat_id,
    email: row.email,
    goodToKnow: row.good_to_know,
    legalName: row.legal_name,
    address: row.address,
    taxNumber: row.tax_number,
    branch: row.branch,
  };
}

export const supplierColumns =
  "id, version, name, other_name, sells, country, contact_person, phone, line_id, wechat_id, " +
  "email, good_to_know, legal_name, address, tax_number, branch";

export type SupplierDbRow = {
  id: string;
  version: number;
  name: string;
  other_name: string;
  sells: string;
  country: string | null;
  contact_person: string;
  phone: string;
  line_id: string;
  wechat_id: string;
  email: string;
  good_to_know: string;
  legal_name: string;
  address: string;
  tax_number: string;
  branch: string;
};
