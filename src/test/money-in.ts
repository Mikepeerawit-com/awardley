import { randomUUID } from "node:crypto";

import { createServiceClient } from "@/lib/supabase/service-client";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";
import { issue, lineIds, savePo, type InvoiceOrg } from "@/test/invoice-org";

/** Made-up invoices, payments and an old list, through the same functions the pages call. */

/** An issued invoice over `net` before VAT, for a client. Answers its id. */
export async function invoiceOver(
  its: Pick<InvoiceOrg, "owner">,
  client: string,
  net: number,
  dates: { invoiced_on?: string; due_on?: string; number?: string } = {},
): Promise<string> {
  const po = (await savePo(its.owner, client, `PO-${randomUUID().slice(0, 8)}`, [
    ["", "", "สายพานลำเลียง", "", "ชุด", 1, net],
  ])).data.id as string;
  const [line] = await lineIds(po);
  const { data, error } = await issue(its.owner, po, { [line]: 1 }, { invoiced_on: "2027-01-02", due_on: "2027-01-02", ...dates });

  if (data?.answer !== "issued") throw new Error(`Not issued: ${JSON.stringify(data ?? error)}`);

  return data.id;
}

export type Paid = { id: string; amount: string };

/** What the page would send for one payment, with a receipt unless it says otherwise. */
export async function pay(
  store: SessionCookieStore,
  client_id: string,
  lines: Paid[],
  money: { amount: string; withheld?: string },
  more: { request?: string; receipt?: boolean; paid_on?: string; shown?: string; files?: object[] } = {},
) {
  const supabase = createSessionClient(store);
  const shown = more.shown ?? (await supabase.rpc("payment_form", { client: client_id })).data?.mark ?? "";

  return supabase.rpc("save_payment", {
    request: more.request ?? randomUUID(), shown,
    says: {
      client_id, lines, paid_on: more.paid_on ?? "2027-01-02", withheld: "0.00", ...money,
      receipt: more.receipt ?? true, files: more.files ?? [],
    },
  });
}

export type OldRow = {
  client_id: string; number: string; total: string; paid?: string; paid_on?: string | null; invoiced_on?: string;
  due_on?: string;
};

export function bringIn(store: SessionCookieStore, rows: OldRow[], more: { request?: string } = {}) {
  return createSessionClient(store).rpc("import_invoices", {
    request: more.request ?? randomUUID(),
    says: { file_name: "sales.xlsx", waiting: 0, with_vat: true, columns: { number: "No." }, prefix: "INV-" },
    listed: rows.map((row, index) => ({ row: index + 2, invoiced_on: "2026-12-01", po_number: "", ...row })),
  });
}

/** What is left on each open invoice, by its number. */
export async function leftNow(store: SessionCookieStore): Promise<Record<string, string>> {
  const { data } = await createSessionClient(store).rpc("money_in");

  return Object.fromEntries((data?.open ?? []).map((row: { number: string; left: string }) => [row.number, row.left]));
}

export async function numberOf(id: string): Promise<string> {
  return (await createServiceClient().from("tax_invoices").select("number").eq("id", id).single()).data!.number;
}
