import type { PurchasingNow } from "@/lib/orders/load";
import { createServiceClient } from "@/lib/supabase/service-client";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";

import { quotationOrg, type QuotationOrg } from "./quotation-org";

/**
 * The quotation's made-up company after the client has answered: items 1 to 5 of T-1012 are won
 * from four suppliers, item 6 has no price, and T-1013 has one won Item of its own. Item 1's
 * price was found by the colleague, and every other one by Mali Chen.
 */

/** The database gives a request its number, T-10 and two more digits. What no supplier may be told: the client, the request, the selling prices and the cost. */
export const clientSide = [
  "Laem Chabang", "Carton sealer", "T-10", "260.00", "140.00", "1,050.00", "111.11",
  "Pressure roller, 40 mm", "Secret",
];

const chosen = [
  ["Thana Tools", 185, "THB"],
  ["Bangna Belts", 420, "THB"],
  ["Ningbo Hengli Blades", 145, "CNY"],
  ["Thana Tools", 95, "THB"],
  ["Rung Rueang Parts", 3900, "THB"],
] as const;

export type OrderOrg = QuotationOrg & {
  /** In the client's order, item 1 first. */
  items: string[];
  quotes: string[];
  otherItem: string;
};

export async function orderOrg(): Promise<OrderOrg> {
  const its = await quotationOrg();
  const service = createServiceClient();

  async function must<T>(asked: PromiseLike<{ data: T; error: unknown }>) {
    const { data, error } = await asked;

    if (error) throw error;

    return data as NonNullable<T>;
  }

  const suppliers = new Map<string, string>();

  for (const name of new Set(chosen.map(([supplier]) => supplier))) {
    const { id } = await must(
      service.from("suppliers").insert({ org_id: its.orgId, name }).select("id").single(),
    );

    suppliers.set(name, id);
  }

  const rows = await must(
    service.from("tender_items").select("id, selected_quote_id").eq("tender_id", its.tenderId).order("ordinal"),
  );

  for (const [index, { id, selected_quote_id: quote }] of rows.entries()) {
    const price = chosen[index];

    if (price === undefined) {
      await must(service.from("quotes").delete().eq("id", quote).select("id"));
      continue;
    }

    const [supplier, unit_price, currency] = price;

    await must(
      service.from("quotes").update({
        supplier_id: suppliers.get(supplier), unit_price, currency, lead_time_days: 10,
        created_by_user_id: index === 0 ? its.colleagueId : its.ownerId,
        ...(currency === "CNY" ? { fx_rate_mid: 4.8, fx_rate_applied: 4.944 } : {}),
      }).eq("id", quote).select("id"),
    );
    // Put back beside it, where a changed price has moved it.
    await must(
      service.from("tender_items").update({
        landed_cost_per_unit: 111.11, outcome: "won", outcome_at: "2027-01-10T03:00:00Z",
      }).eq("id", id).select("id"),
    );
  }

  const { id: otherItem } = await must(
    service.from("tender_items").insert({
      org_id: its.orgId, tender_id: its.otherTenderId, ordinal: 1, product_name: "Guide rail",
      quantity: 4, unit: "piece", outcome: "won", outcome_at: "2027-01-10T03:00:00Z",
    }).select("id").single(),
  );
  const { id: otherQuote } = await must(
    service.from("quotes").insert({
      org_id: its.orgId, tender_item_id: otherItem, supplier_id: suppliers.get("Thana Tools"),
      created_by_user_id: its.ownerId, unit_price: 50, currency: "THB", quoted_unit: "piece",
      fx_rate_mid: 1, fx_rate_applied: 1, fx_rate_as_of: "2027-01-01", match_type: "exact",
      quoted_at: "2027-01-01",
    }).select("id").single(),
  );
  await must(
    service.from("tender_items").update({ selected_quote_id: otherQuote }).eq("id", otherItem).select("id"),
  );

  return {
    ...its,
    items: rows.map(({ id }) => id),
    quotes: rows.map(({ selected_quote_id }) => selected_quote_id),
    otherItem,
  };
}

type Lines = [item: string, quantity: number, price: number][];

/**
 * Straight through the database, as somebody with a session of their own could. What the page
 * would have shown, and the version it would have had, are read first where they aren't given.
 */
export function saveOrder(its: OrderOrg, lines: Lines, asked: AskedFor = {}) {
  return write("save_purchase_order", its, lines, asked);
}

export function sendOrder(its: OrderOrg, lines: Lines, asked: AskedFor = {}) {
  return write("send_purchase_order", its, lines, asked);
}

type AskedFor = {
  store?: SessionCookieStore;
  tender?: string;
  order?: string | null;
  known?: number | null;
  shown?: string;
  source?: string;
  terms?: object;
};

async function write(
  how: "save_purchase_order" | "send_purchase_order",
  its: OrderOrg,
  lines: Lines,
  { store = its.owner, tender = its.tenderId, order = null, known, shown, source, terms }: AskedFor,
) {
  const filledFrom = await groupOf(its, { tender, item: lines[0][0] });

  return createSessionClient(store).rpc(how, {
    tender,
    purchase_order: order,
    known: known ?? (order && (await versionOf(order))),
    shown: shown ?? (order === null ? filledFrom?.mark : await markOf(its, order)) ?? "",
    source: source ?? filledFrom?.source ?? "",
    terms: {
      deliver_by: null, supplier_reference: "", note: "", delivery_place: "", vat: "before", ...terms,
    },
    lines: lines.map(([item_id, quantity, unit_price]) => ({ item_id, quantity, unit_price })),
  });
}

async function versionOf(order: string): Promise<number | null> {
  const { data } = await createServiceClient()
    .from("purchase_orders").select("version").eq("id", order).maybeSingle();

  return data?.version ?? null;
}

async function markOf(its: OrderOrg, order: string): Promise<string | undefined> {
  const { data } = await createSessionClient(its.owner).rpc("purchase_order_now", {
    purchase_order: order,
  });

  return data?.mark;
}

/** What an Item that is still to be ordered would be ordered with. */
async function groupOf(its: OrderOrg, { tender, item }: { tender: string; item: string }) {
  const { data } = await createSessionClient(its.owner).rpc("purchasing_now", { tender });

  return (data as PurchasingNow | null)?.groups.find(({ lines }) =>
    lines.some(({ item_id }) => item_id === item),
  );
}
