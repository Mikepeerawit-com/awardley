import "server-only";

import { todayIn } from "@/lib/calendar-date";
import { inOrg } from "@/lib/org/in-org";
import { orderFigures } from "@/lib/orders/paper";
import type { VatChoice } from "@/lib/papers/figures";
import type { Money } from "@/lib/price-sheet/price-sheet";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";

import { supplierColumns, supplierFrom, type Supplier, type SupplierDbRow } from "./details";
import type { Reach } from "./reach";

/**
 * What the supplier pages read, each with one question to the database. The database leaves out
 * what the reader may not see (ADR-0044, ADR-0050), so nothing here has to be taken away again.
 */

/** What a supplier asked for one unit, and the day they said it. */
export type PriceGiven = { amount: number; currency: string; on: string };

export type ListedSupplier = Reach & {
  id: string;
  name: string;
  sells: string;
  /** The newest the reader can see. */
  price: (PriceGiven & { item: string }) | null;
};

/** Everybody, by name as the reader's language orders them. */
export async function listSuppliers(
  { search, locale }: { search: string; locale: string },
  store: SessionCookieStore,
): Promise<ListedSupplier[]> {
  const { data, error } = await createSessionClient(store).rpc("suppliers_listed", { search });

  if (error !== null) throw error;

  const { compare } = new Intl.Collator(locale, { numeric: true });

  return (data as (ReachDbRow & Pick<ListedSupplier, "id" | "name" | "sells" | "price">)[])
    .map((row) => ({ ...reachFrom(row), id: row.id, name: row.name, sells: row.sells, price: row.price }))
    .sort((one, other) => compare(one.name, other.name) || compare(one.id, other.id));
}

/** Somebody was asked for the price of an Item, and none has come that the reader can see. */
export type WaitingAsk = {
  itemId: string;
  item: string;
  tenderId: string;
  reference: string;
  supplierId: string;
  supplier: string;
  /** `yyyy-mm-dd`, the company's day. */
  askedOn: string;
};

/** The reader's own marks, and everybody's on the requests they own. Oldest first. */
export async function asksWaiting(
  { supplierId, tenderId, timezone }: { supplierId?: string; tenderId?: string; timezone: string },
  store: SessionCookieStore,
): Promise<WaitingAsk[]> {
  const { data, error } = await createSessionClient(store).rpc("asks_waiting", {
    of_supplier: supplierId ?? null,
    on_tender: tenderId ?? null,
  });

  if (error !== null) throw error;

  return (data as AskDbRow[]).map((row) => ({
    itemId: row.item_id,
    item: row.item,
    tenderId: row.tender_id,
    reference: row.reference,
    supplierId: row.supplier_id,
    supplier: row.supplier,
    askedOn: todayIn(timezone, new Date(row.asked_at)),
  }));
}

export type SupplierPage = {
  supplier: Supplier;
  /** The middle of the days it took them to answer, from three answers on. */
  usualDays: number | null;
  /** Newest first. */
  prices: (PriceGiven & {
    id: string;
    item: string;
    unit: string;
    leadTimeDays: number | null;
    tenderId: string;
    reference: string;
    /** Said to the Tender's Owner alone. */
    standing: "ordered" | "chosen" | "not_chosen" | null;
  })[];
  orders: {
    id: string;
    number: string;
    on: string;
    deliverBy: string | null;
    isSent: boolean;
    tenderId: string;
    reference: string;
    /** The Owner opens it, and sees what it comes to. */
    isOwner: boolean;
    total: Money | null;
    currency: string;
  }[];
};

/** Null where there is none in the reader's company. */
export async function loadSupplier(
  supplierId: string,
  store: SessionCookieStore,
): Promise<SupplierPage | null> {
  if (!uuid.test(supplierId)) return null;

  const { data, error } = await createSessionClient(store).rpc("supplier_now", { supplier: supplierId });

  if (error !== null) throw error;
  if (data === null) return null;

  const { usual_days, prices, orders } = data as SupplierNow;

  return {
    supplier: supplierFrom(data),
    usualDays: usual_days,
    prices: prices.map(({ lead_time_days, tender_id, ...price }) => ({
      ...price,
      leadTimeDays: lead_time_days,
      tenderId: tender_id,
    })),
    orders: orders.map((order) => ({
      id: order.id,
      number: order.number,
      on: order.on,
      deliverBy: order.deliver_by,
      isSent: order.sent,
      tenderId: order.tender_id,
      reference: order.reference,
      isOwner: order.is_owner,
      currency: order.currency,
      total:
        order.lines &&
        orderFigures(
          order.lines.map(({ quantity, unit_price }) => ({ quantity, unitPrice: unit_price })),
          { vat: order.vat, vatRate: order.vat_rate },
        ).total,
    })),
  };
}

/** What is kept of one, for the form that corrects it and for an order to them. */
export async function supplierOf(
  supplierId: string,
  orgId: string,
  store: SessionCookieStore,
): Promise<Supplier | null> {
  if (!uuid.test(supplierId)) return null;

  const { data } = await createSessionClient(store)
    .from("suppliers")
    .select(supplierColumns)
    .match(inOrg(orgId, supplierId))
    .maybeSingle()
    .overrideTypes<SupplierDbRow, { merge: false }>();

  return data && supplierFrom(data);
}

/** Who corrected it last. An Org Admin is told, and nobody else. */
export async function lastChangeOf(
  supplierId: string,
  timezone: string,
  store: SessionCookieStore,
): Promise<{ name: string; on: string } | null> {
  const { data } = await createSessionClient(store).rpc("supplier_last_change", { supplier: supplierId });

  return data && { name: data.name, on: todayIn(timezone, new Date(data.at)) };
}

/** Somebody who may be asked about an Item. */
export type Askable = Reach & {
  id: string;
  name: string;
  sells: string;
  /** For something like it, the newest the reader can see. Never filled in for them. */
  price: PriceGiven | null;
  /** The reader has asked them, and when. */
  askedOn: string | null;
  /** There is a price of theirs for this very Item, so there is nothing to wait for. */
  isPriced: boolean;
};

/** Who sells something like the Item, or with something typed whoever has that name. */
export async function suppliersFor(
  { itemId, typed = "", timezone }: { itemId: string; typed?: string; timezone: string },
  store: SessionCookieStore,
): Promise<Askable[]> {
  if (!uuid.test(itemId)) return [];

  const { data, error } = await createSessionClient(store).rpc("suppliers_for_item", {
    item: itemId,
    typed,
  });

  if (error !== null) throw error;

  return (data as AskableDbRow[]).map((row) => ({
    ...reachFrom(row),
    id: row.id,
    name: row.name,
    sells: row.sells,
    price: row.price,
    askedOn: row.asked_at === null ? null : todayIn(timezone, new Date(row.asked_at)),
    isPriced: row.is_priced,
  }));
}

function reachFrom(row: ReachDbRow): Reach {
  return {
    contactPerson: row.contact_person,
    phone: row.phone,
    lineId: row.line_id,
    wechatId: row.wechat_id,
    email: row.email,
  };
}

/** Anything else is a database error, where a wrong address should be a wrong address. */
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

type ReachDbRow = Pick<SupplierDbRow, "contact_person" | "phone" | "line_id" | "wechat_id" | "email">;

type AskableDbRow = ReachDbRow &
  Pick<Askable, "id" | "name" | "sells" | "price"> & { asked_at: string | null; is_priced: boolean };

type AskDbRow = {
  item_id: string;
  item: string;
  tender_id: string;
  reference: string;
  supplier_id: string;
  supplier: string;
  asked_at: string;
};

type SupplierNow = SupplierDbRow & {
  usual_days: number | null;
  prices: (PriceGiven &
    Pick<SupplierPage["prices"][number], "id" | "item" | "unit" | "reference" | "standing"> & {
      lead_time_days: number | null;
      tender_id: string;
    })[];
  orders: {
    id: string;
    number: string;
    currency: string;
    on: string;
    sent: boolean;
    deliver_by: string | null;
    tender_id: string;
    reference: string;
    is_owner: boolean;
    vat: VatChoice;
    vat_rate: number;
    lines: { quantity: number; unit_price: number }[] | null;
  }[];
};
