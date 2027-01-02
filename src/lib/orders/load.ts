import "server-only";

import { currentUser } from "@/lib/auth/session";
import { plusDays, todayIn } from "@/lib/calendar-date";
import { sameUnit } from "@/lib/comparison/ranking";
import { inOrg } from "@/lib/org/in-org";
import { orgSettingsOf } from "@/lib/org/org";
import { companySaid, type CompanyNow } from "@/lib/papers/company-details";
import type { VatChoice } from "@/lib/papers/figures";
import { pagePictures, paperPicturePaths, type PagePictures } from "@/lib/papers/pictures";
import { vatRateNow } from "@/lib/quotation/load";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";
import type { Supplier } from "@/lib/suppliers/details";
import { supplierOf } from "@/lib/suppliers/load";
import { ownsTender } from "@/lib/tenders/viewer";

import type { OrderLine, OrderSays, OrderTerms } from "./paper";

/**
 * Everything the Purchase Order page draws, for the Tender's Owner and nobody else (ADR-0048).
 * The page is theirs and may name the request; the paper is made from `says`, `lines` and
 * `terms` alone.
 */
export type OrderView = PagePictures & {
  tender: { id: string; reference: string };
  /** The names the client goes by, to warn of one in the words for the supplier. */
  clientNames: string[];
  /** Null until it is saved for the first time, which is when it gets a number. */
  order: {
    id: string;
    number: string;
    /** What a save, a download and "Mark as sent" are held to. */
    version: number;
    sentOn: string | null;
  } | null;
  /** As the prices name them, and on a sent order as it was sent. */
  supplierName: string;
  /** What is kept of them. Null on a sent order. */
  supplier: Omit<Supplier, "otherName" | "sells" | "goodToKnow" | "country"> | null;
  /** `yyyy-mm-dd`, the company's day. */
  date: string;
  currency: string;
  vatRate: number;
  terms: OrderTerms;
  says: OrderSays;
  lines: OrderLine[];
  /** Every line is still what its Item was won with. */
  stands: boolean;
  /** What it is made from was read as: who, the currency and the prices. What is typed has the
      order's version. The first save, sending and downloading a draft are held to it. */
  mark: string;
  /** What the boxes of an unsaved one were filled in from: the client's quantity and unit, and the
      days it takes. The first save is held to it too. */
  source: string;
  mayStamp: boolean;
};

/**
 * One order: the one asked for, or the one an Item is on, or a new one for that Item's supplier
 * that nobody has saved. Null for everybody but the Owner, and where there is no such order.
 */
export async function loadOrder(
  { tenderId, asked, at }: { tenderId: string; asked: { order: string } | { item: string }; at: Date },
  store: SessionCookieStore,
): Promise<OrderView | null> {
  const caller = await currentUser(store);

  if (!caller || ![tenderId, ...Object.values(asked)].every((id) => uuid.test(id))) return null;

  const supabase = createSessionClient(store);
  const [{ data: tender }, settings, orderId, paths] = await Promise.all([
    supabase
      .from("tenders")
      .select("reference, owner_user_id")
      .match(inOrg(caller.orgId, tenderId))
      .maybeSingle(),
    orgSettingsOf(caller.orgId),
    "order" in asked ? asked.order : orderWith(asked.item, store),
    paperPicturePaths(caller, store),
  ]);

  if (!tender || !ownsTender({ ownerUserId: tender.owner_user_id, callerId: caller.id })) {
    return null;
  }

  const today = todayIn(settings.timezone, at);
  const found =
    orderId !== null
      ? await savedOrder({ orderId, tenderId, orgId: caller.orgId }, store)
      : "item" in asked
        ? await newOrder({ tenderId, itemId: asked.item, today }, store)
        : null;

  if (found === null) return null;

  const { supplierId, supplierName, sentAt, logoPath, ...view } = found;
  const [supplier, pictures] = await Promise.all([
    supplierOf(supplierId, caller.orgId, store),
    pagePictures(logoPath, paths, store),
  ]);

  return {
    ...view,
    order: view.order && {
      ...view.order,
      sentOn: sentAt === null ? null : todayIn(settings.timezone, new Date(sentAt)),
    },
    tender: { id: tenderId, reference: tender.reference },
    // A supplier corrected later changes nothing on an order that went out.
    ...(sentAt === null
      ? { supplierName: supplier?.name ?? supplierName, supplier }
      : { supplierName, supplier: null }),
    ...pictures,
    mayStamp: caller.isOrgAdmin,
  };
}

type Found = Pick<
  OrderView,
  | "clientNames"
  | "date"
  | "currency"
  | "vatRate"
  | "terms"
  | "says"
  | "lines"
  | "stands"
  | "mark"
  | "source"
> & {
  order: { id: string; number: string; version: number } | null;
  supplierId: string;
  supplierName: string;
  sentAt: string | null;
  logoPath: string | null;
};

/** An Item is on one order at most. */
async function orderWith(itemId: string, store: SessionCookieStore): Promise<string | null> {
  const { data } = await createSessionClient(store)
    .from("purchase_lines")
    .select("purchase_order_id")
    .eq("tender_item_id", itemId)
    .maybeSingle();

  return data?.purchase_order_id ?? null;
}

async function newOrder(
  { tenderId, itemId, today }: { tenderId: string; itemId: string; today: string },
  store: SessionCookieStore,
): Promise<Found | null> {
  const supabase = createSessionClient(store);
  const { data: groups } = await supabase.rpc("purchasing_now", { tender: tenderId });
  const group = (groups as PurchasingNow | null)?.groups.find(({ lines }) =>
    lines.some(({ item_id }) => item_id === itemId),
  );

  if (group === undefined) return null;

  const days = group.lines.map(({ lead_time_days }) => lead_time_days);
  // The slowest of them, and only where each of them has one.
  const slowest = days.some((one) => one === null) ? null : Math.max(...days.map(Number));

  return {
    order: null,
    clientNames: group.client_names,
    supplierId: group.supplier_id,
    supplierName: group.supplier,
    sentAt: null,
    date: today,
    currency: group.currency,
    vatRate: vatRateNow,
    terms: {
      deliverBy: slowest === null ? "" : plusDays(today, slowest),
      supplierReference: "",
      note: "",
      deliveryPlace: "",
      vat: group.currency === "THB" ? "before" : "none",
    },
    says: saidNow(group.parties),
    lines: group.lines.map((line) => {
      const asked = askedFor(line.unit, { quantity: line.quantity, unit: line.asked_unit });

      return {
        itemId: line.item_id,
        name: line.name,
        unit: line.unit,
        asked,
        offered: Number(line.price),
        // 100 pieces are not 100 boxes.
        quantity: asked === null ? Number(line.quantity) : null,
        unitPrice: Number(line.price),
      };
    }),
    stands: true,
    mark: group.mark,
    source: group.source,
    logoPath: group.parties.company.logo_path,
  };
}

async function savedOrder(
  { orderId, tenderId, orgId }: { orderId: string; tenderId: string; orgId: string },
  store: SessionCookieStore,
): Promise<Found | null> {
  const supabase = createSessionClient(store);
  const [{ data: row }, { data }] = await Promise.all([
    supabase
      .from("purchase_orders")
      .select(orderColumns)
      .match(inOrg(orgId, orderId))
      .eq("tender_id", tenderId)
      .maybeSingle()
      .overrideTypes<OrderDbRow, { merge: false }>(),
    supabase.rpc("purchase_order_now", { purchase_order: orderId }),
  ]);
  const now = data as {
    parties: PartiesNow;
    mark: string;
    stands: boolean;
    client_names: string[];
  } | null;

  if (row === null || now === null) return null;

  const sent = row.sent_at !== null;
  const parties = sent ? partiesSent(row) : now.parties;

  return {
    order: { id: row.id, number: row.number, version: row.version },
    clientNames: now.client_names,
    supplierId: row.supplier_id,
    supplierName: row.supplier_known_as ?? parties.supplier.name,
    sentAt: row.sent_at,
    date: row.ordered_on,
    currency: row.currency,
    vatRate: row.vat_rate,
    terms: {
      deliverBy: row.deliver_by ?? "",
      supplierReference: row.supplier_reference,
      note: row.note,
      deliveryPlace: row.delivery_place,
      vat: row.vat,
    },
    says: saidNow(parties),
    lines: [...row.lines]
      .sort((one, other) => one.line - other.line)
      .map((line) => ({
        itemId: line.tender_item_id,
        name: line.product_name,
        unit: line.unit,
        asked: line.item && askedFor(line.unit, line.item),
        offered: Number(line.offered_price),
        quantity: Number(line.quantity),
        unitPrice: Number(line.unit_price),
      })),
    stands: sent || now.stands,
    mark: now.mark,
    source: "",
    logoPath: parties.company.logo_path,
  };
}

function askedFor(unit: string, asked: { quantity: number; unit: string }): OrderLine["asked"] {
  return sameUnit(unit, asked.unit)
    ? null
    : { quantity: Number(asked.quantity), unit: asked.unit };
}

/** Each field by name, so that one added to the answer cannot travel along. */
function saidNow({ buyer, supplier, company }: PartiesNow): OrderSays {
  return {
    buyer,
    supplier: {
      name: supplier.name,
      address: supplier.address,
      taxNumber: supplier.tax_number,
      branch: supplier.branch,
    },
    company: companySaid(company),
  };
}

function partiesSent(row: OrderDbRow): PartiesNow {
  return {
    buyer: row.buyer_name ?? "",
    supplier: {
      name: row.supplier_name ?? "",
      address: row.supplier_address ?? "",
      tax_number: row.supplier_tax_number ?? "",
      branch: row.supplier_branch ?? "",
    },
    company: {
      name_th: row.company_name_th ?? "",
      name_en: row.company_name_en ?? "",
      address_th: row.company_address_th ?? "",
      address_en: row.company_address_en ?? "",
      tax_number: row.company_tax_number ?? "",
      branch: row.company_branch ?? "",
      logo_path: row.company_logo_path,
    },
  };
}

/** Anything else is a database error, where a wrong address should be a wrong address. */
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const orderColumns =
  "id, number, version, ordered_on, sent_at, supplier_id, supplier_known_as, currency, deliver_by, " +
  "supplier_reference, note, delivery_place, vat, vat_rate, buyer_name, supplier_name, supplier_address, " +
  "supplier_tax_number, supplier_branch, company_name_th, company_name_en, company_address_th, " +
  "company_address_en, company_tax_number, company_branch, company_logo_path, " +
  "lines:purchase_lines!purchase_lines_purchase_order_id_fkey(" +
  "line, tender_item_id, product_name, unit, offered_price, quantity, unit_price, " +
  "item:tender_items!purchase_lines_tender_item_id_fkey(quantity, unit))";

type PartiesNow = {
  buyer: string;
  supplier: { name: string; address: string; tax_number: string; branch: string };
  company: CompanyNow;
};

/** What `purchasing_now` answers. */
export type PurchasingNow = {
  groups: GroupNow[];
  /** Won Items with no price chosen, by id. */
  without_price: string[];
};

/** A supplier to order from, in one currency. */
type GroupNow = {
  supplier_id: string;
  supplier: string;
  currency: string;
  parties: PartiesNow;
  mark: string;
  source: string;
  client_names: string[];
  lines: {
    item_id: string;
    name: string;
    quantity: number;
    unit: string;
    asked_unit: string;
    price: number;
    lead_time_days: number | null;
  }[];
};

type OrderDbRow = {
  id: string;
  number: string;
  version: number;
  ordered_on: string;
  sent_at: string | null;
  supplier_id: string;
  supplier_known_as: string | null;
  currency: string;
  deliver_by: string | null;
  supplier_reference: string;
  note: string;
  delivery_place: string;
  vat: VatChoice;
  vat_rate: number;
  buyer_name: string | null;
  supplier_name: string | null;
  supplier_address: string | null;
  supplier_tax_number: string | null;
  supplier_branch: string | null;
  company_name_th: string | null;
  company_name_en: string | null;
  company_address_th: string | null;
  company_address_en: string | null;
  company_tax_number: string | null;
  company_branch: string | null;
  company_logo_path: string | null;
  lines: {
    line: number;
    tender_item_id: string | null;
    product_name: string;
    unit: string;
    offered_price: number;
    quantity: number;
    unit_price: number;
    item: { quantity: number; unit: string } | null;
  }[];
};
