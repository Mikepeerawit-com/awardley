import "server-only";

import { createHash } from "node:crypto";

import { currentUser } from "@/lib/auth/session";
import { plusDays, todayIn } from "@/lib/calendar-date";
import { inOrg } from "@/lib/org/in-org";
import { orgSettingsOf } from "@/lib/org/org";
import type { VatChoice } from "@/lib/papers/figures";
import type { PaperPictures } from "@/lib/papers/paper";
import { paperPicturePaths, pictureAddress } from "@/lib/papers/pictures";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";
import { ownsTender } from "@/lib/tenders/viewer";

import type { QuotationSays, QuotationTerms } from "./paper";
import { isSameClient } from "./terms";

/** Everything the quotation page draws, for the Tender's Owner and nobody else (ADR-0047). */
export type QuotationView = {
  tender: {
    id: string;
    reference: string;
    clientName: string;
    title: string;
    currency: string;
  };
  /** Null until it is saved for the first time, which is when it gets a number. */
  quotation: {
    id: string;
    number: string;
    /** Of a draft, what a save, a download and "Mark as sent" are held to. */
    version: number;
    sentOn: string | null;
    replacedBy: string | null;
  } | null;
  /** `yyyy-mm-dd`, the company's day. */
  date: string;
  vatRate: number;
  terms: QuotationTerms;
  /** The note is the one from the quotation before, and nobody has looked at it yet. */
  noteIsTheLast: boolean;
  /** The draft was last saved for another client, and is to be saved for this one before it goes. */
  isTypedForAnother: boolean;
  /** The draft's own note, if it has one, left out of `terms` because the request was for this client then. */
  noteOfAnother: { clientName: string; note: string } | null;
  says: QuotationSays;
  /** Items with no selling price, by name. The screen says so, and the paper does not. */
  leftOff: string[];
  /** What `says` was read as. Sending and downloading a draft are held to it. */
  mark: string;
  /** What the company knows of this client, for a change of it to be made over. */
  client: { id: string | null; version: number | null };
  /** Addresses good for the hour. The signature is the reader's own, and the stamp an Org Admin's. */
  pictures: PaperPictures<string>;
  /** Says which signature and stamp are on the page, so that a tick is for them and no others. */
  signMark: string;
  /** There is one and it could not be read. No file is made without it that should have it. */
  isLogoMissing: boolean;
  isSignatureOrStampMissing: boolean;
  mayStamp: boolean;
  /** The draft that is to replace the sent quotation on the page. */
  draft: string | null;
  /** Every other quotation of this request that was sent, newest first. */
  others: { id: string; number: string; sentOn: string; isReplaced: boolean }[];
};

/** How long an offer stands unless its Owner says otherwise. */
export const goodForDays = 30;

export const vatRateNow = 700;

/**
 * The quotation at hand: the one asked for, or the draft, or the one that stands, or a new one
 * that nobody has saved. Null for everybody but the Owner, and for one that is not there.
 */
export async function loadQuotation(
  {
    tenderId,
    quotationId = null,
    at,
  }: { tenderId: string; quotationId?: string | null; at: Date },
  store: SessionCookieStore,
): Promise<QuotationView | null> {
  const caller = await currentUser(store);

  if (!caller || !uuid.test(tenderId) || (quotationId !== null && !uuid.test(quotationId))) {
    return null;
  }

  const supabase = createSessionClient(store);
  const [{ data: tender }, settings, { data: rows, error }, { data: now }, paths] =
    await Promise.all([
      supabase
        .from("tenders")
        .select("reference, client_name, title, reporting_currency, owner_user_id")
        .match(inOrg(caller.orgId, tenderId))
        .maybeSingle(),
      orgSettingsOf(caller.orgId),
      supabase
        .from("quotations")
        .select(quotationColumns)
        .eq("org_id", caller.orgId)
        .eq("tender_id", tenderId)
        .order("created_at", { ascending: false })
        .overrideTypes<QuotationDbRow[], { merge: false }>(),
      supabase.rpc("quotation_now", { tender: tenderId }),
      paperPicturePaths(caller, store),
    ]);

  if (
    error !== null ||
    !tender ||
    now === null ||
    !ownsTender({ ownerUserId: tender.owner_user_id, callerId: caller.id })
  ) {
    return null;
  }

  const row =
    quotationId !== null
      ? rows.find(({ id }) => id === quotationId)
      : (rows.find(({ sent_at }) => sent_at === null) ??
        rows.find(({ replaced_by_id }) => replaced_by_id === null));

  if (quotationId !== null && row === undefined) return null;

  const live = now as QuotationNow;
  const today = todayIn(settings.timezone, at);
  const sent = row !== undefined && row.sent_at !== null;
  const dayOf = (instant: string) => todayIn(settings.timezone, new Date(instant));
  const isOfAnother =
    row !== undefined && !sent && !isSameClient(row.request_client, tender.client_name);
  const logoPath = sent ? row.company_logo_path : live.company.logo_path;
  const [logo, signature, stamp, lastNote] = await Promise.all([
    pictureAddress(logoPath, store),
    pictureAddress(paths.signature, store),
    pictureAddress(paths.stamp, store),
    row === undefined || isOfAnother
      ? supabase.rpc("last_quotation_note", { tender: tenderId })
      : null,
  ]);
  const last = typeof lastNote?.data === "string" ? lastNote.data : "";

  return {
    tender: {
      id: tenderId,
      reference: tender.reference,
      clientName: tender.client_name,
      title: tender.title,
      currency: tender.reporting_currency,
    },
    quotation: row
      ? {
          id: row.id,
          number: row.number,
          version: row.version,
          sentOn: row.sent_at === null ? null : dayOf(row.sent_at),
          replacedBy: rows.find(({ id }) => id === row.replaced_by_id)?.number ?? null,
        }
      : null,
    date: row?.quoted_on ?? today,
    vatRate: row?.vat_rate ?? vatRateNow,
    terms: row
      ? { ...termsOf(row), ...(isOfAnother ? { note: last } : {}) }
      : {
          discount: "0.00",
          goodUntil: plusDays(today, goodForDays),
          note: last,
          vat: tender.reporting_currency === "THB" ? "before" : "none",
        },
    noteIsTheLast: last !== "",
    isTypedForAnother: isOfAnother,
    noteOfAnother:
      isOfAnother && row.note !== ""
        ? { clientName: row.request_client.trim(), note: row.note }
        : null,
    says: sent ? saidBy(row) : saidNow(live),
    leftOff: sent ? [] : live.left_off,
    mark: live.mark,
    client: { id: live.client_id, version: live.client_version },
    pictures: { logo, signature, stamp },
    signMark: createHash("sha256")
      .update(JSON.stringify([signature && paths.signature, stamp && paths.stamp]))
      .digest("hex")
      .slice(0, 16),
    isLogoMissing: logoPath !== null && logo === null,
    isSignatureOrStampMissing:
      (paths.signature !== null && signature === null) ||
      (paths.stamp !== null && stamp === null),
    mayStamp: caller.isOrgAdmin,
    draft: (sent && rows.find(({ sent_at }) => sent_at === null)?.number) || null,
    others: rows.flatMap(({ id, number, sent_at, replaced_by_id }) =>
      sent_at === null || id === row?.id
        ? []
        : [
            {
              id,
              number,
              sentOn: dayOf(sent_at),
              isReplaced: replaced_by_id !== null,
            },
          ],
    ),
  };
}

export function termsOf(
  row: Pick<QuotationDbRow, "discount" | "good_until" | "note" | "vat">,
): QuotationTerms {
  return {
    // `numeric(14,2)`, which a double holds exactly enough to be written back with its two places.
    discount: Number(row.discount).toFixed(2),
    goodUntil: row.good_until,
    note: row.note,
    vat: row.vat,
  };
}

/** Each field by name, so that one added to the answer cannot travel along. */
function saidNow({ seller, client, company, lines }: QuotationNow): QuotationSays {
  return {
    seller,
    client: {
      name: client.name,
      address: client.address,
      taxNumber: client.tax_number,
      branch: client.branch,
    },
    company: {
      nameTh: company.name_th,
      nameEn: company.name_en,
      addressTh: company.address_th,
      addressEn: company.address_en,
      taxNumber: company.tax_number,
      branch: company.branch,
    },
    lines: lines.map(lineOf),
  };
}

function saidBy(row: QuotationDbRow): QuotationSays {
  return {
    seller: row.seller_name ?? "",
    client: {
      name: row.client_name ?? "",
      address: row.client_address ?? "",
      taxNumber: row.client_tax_number ?? "",
      branch: row.client_branch ?? "",
    },
    company: {
      nameTh: row.company_name_th ?? "",
      nameEn: row.company_name_en ?? "",
      addressTh: row.company_address_th ?? "",
      addressEn: row.company_address_en ?? "",
      taxNumber: row.company_tax_number ?? "",
      branch: row.company_branch ?? "",
    },
    lines: [...row.lines].sort((one, other) => one.line - other.line).map(lineOf),
  };
}

function lineOf(line: LineDbRow): QuotationSays["lines"][number] {
  return {
    name: line.product_name,
    offeredInstead: line.offered_instead,
    quantity: Number(line.quantity),
    unit: line.unit,
    unitPrice: Number(line.unit_price),
  };
}

/** Anything else is a database error, where a wrong address should be a wrong address. */
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const quotationColumns =
  "id, number, version, quoted_on, sent_at, replaced_by_id, discount, good_until, note, vat, vat_rate, " +
  "request_client, " +
  "seller_name, client_name, client_address, client_tax_number, client_branch, " +
  "company_name_th, company_name_en, company_address_th, company_address_en, " +
  "company_tax_number, company_branch, company_logo_path, " +
  "lines:quotation_lines!quotation_lines_quotation_id_fkey(" +
  "line, product_name, offered_instead, quantity, unit, unit_price)";

type LineDbRow = {
  product_name: string;
  offered_instead: string | null;
  quantity: number;
  unit: string;
  unit_price: number;
};

/** What `quotation_now` answers. */
export type QuotationNow = {
  mark: string;
  client_id: string | null;
  client_version: number | null;
  seller: string;
  client: { name: string; address: string; tax_number: string; branch: string };
  company: {
    name_th: string;
    name_en: string;
    address_th: string;
    address_en: string;
    tax_number: string;
    branch: string;
    logo_path: string | null;
  };
  lines: LineDbRow[];
  left_off: string[];
};

type QuotationDbRow = {
  id: string;
  number: string;
  version: number;
  quoted_on: string;
  sent_at: string | null;
  replaced_by_id: string | null;
  discount: number;
  good_until: string;
  note: string;
  vat: VatChoice;
  vat_rate: number;
  request_client: string;
  seller_name: string | null;
  client_name: string | null;
  client_address: string | null;
  client_tax_number: string | null;
  client_branch: string | null;
  company_name_th: string | null;
  company_name_en: string | null;
  company_address_th: string | null;
  company_address_en: string | null;
  company_tax_number: string | null;
  company_branch: string | null;
  company_logo_path: string | null;
  lines: (LineDbRow & { line: number })[];
};
