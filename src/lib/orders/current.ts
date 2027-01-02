import "server-only";

import { sameUnit } from "@/lib/comparison/ranking";
import type { Money } from "@/lib/price-sheet/price-sheet";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";

import type { PurchasingNow } from "./load";
import { orderFigures } from "./paper";

/** What a request still has to order, and the orders it has. */
export type RequestOrders = {
  /** One for each supplier and currency. Worked out on every read (Not Yet Ordered). */
  toOrder: {
    supplier: string;
    currency: string;
    /** By id, in the client's order. */
    items: string[];
    /** Null where a price is for another unit than the client's, so there is none to name. */
    total: Money | null;
  }[];
  /** Won, and with no price chosen to order it at, by id. */
  withoutPrice: string[];
  /** Newest first. */
  orders: { id: string; number: string; supplier: string; sentAt: string | null }[];
  /** One of the two could not be read, and is empty above for that reason alone. */
  isUnread: boolean;
};

/** Null for everybody but the Tender's Owner: the database answers nobody else. */
export async function requestOrders(
  tenderId: string,
  store: SessionCookieStore,
): Promise<RequestOrders | null> {
  const supabase = createSessionClient(store);
  const [{ data: now, error: notNow }, { data: orders, error: notOrders }] = await Promise.all([
    supabase.rpc("purchasing_now", { tender: tenderId }),
    supabase
      .from("purchase_orders")
      .select("id, number, sent_at, supplier_name, supplier:suppliers!purchase_orders_supplier_id_fkey(name)")
      .eq("tender_id", tenderId)
      .order("created_at", { ascending: false })
      .overrideTypes<
        {
          id: string;
          number: string;
          sent_at: string | null;
          supplier_name: string | null;
          supplier: { name: string } | null;
        }[],
        { merge: false }
      >(),
  ]);

  if (now === null && notNow === null) return null;

  const { groups, without_price: withoutPrice } = (now as PurchasingNow | null) ?? {
    groups: [],
    without_price: [],
  };

  return {
    isUnread: notNow !== null || notOrders !== null,
    withoutPrice,
    toOrder: groups.map(({ supplier, currency, lines }) => ({
      supplier,
      currency,
      items: lines.map(({ item_id }) => item_id),
      total: lines.every((line) => sameUnit(line.unit, line.asked_unit))
        ? orderFigures(
            lines.map(({ quantity, price }) => ({
              quantity: Number(quantity),
              unitPrice: Number(price),
            })),
            { vat: "none", vatRate: 0 },
          ).total
        : null,
    })),
    orders: await Promise.all(
      (orders ?? []).map(async ({ id, number, sent_at, supplier_name, supplier }) => ({
        id,
        number,
        supplier: supplier?.name ?? supplier_name ?? (await supplierOn(id, store)),
        sentAt: sent_at,
      })),
    ),
  };
}

/**
 * A draft stays when every price of its supplier is deleted, and the supplier is then nobody's to
 * read (ADR-0044). The order's own page goes on naming them, and this is the name it has.
 */
async function supplierOn(orderId: string, store: SessionCookieStore): Promise<string> {
  const { data } = await createSessionClient(store).rpc("purchase_order_now", {
    purchase_order: orderId,
  });

  return (data as { parties: { supplier: { name: string } } } | null)?.parties.supplier.name ?? "";
}
