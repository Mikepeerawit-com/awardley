import { createHash, randomUUID } from "node:crypto";

import { typeOfBill, type BillFileKind } from "@/lib/accounting/bill-file";
import { createServiceClient } from "@/lib/supabase/service-client";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";

/** Made-up suppliers, bills and payments of them, through the same functions the pages call. */

export async function aSupplier(org_id: string, name: string, more: object = {}): Promise<string> {
  const { data, error } = await createServiceClient()
    .from("suppliers").insert({ org_id, name, ...more }).select("id").single();

  if (error) throw error;

  return data.id;
}

type Bill = {
  request?: string;
  /** The bill that is changed, and the version the page showed. */
  bill?: string;
  known?: number;
  files?: string[];
};

/** What the page would send for a bill of 1,000.00 and its VAT, unless it says otherwise. */
export function saveBill(
  store: SessionCookieStore,
  supplier_id: string,
  { request, bill, known, files, ...says }: Bill & Record<string, unknown> = {},
) {
  return createSessionClient(store).rpc("save_bill", {
    request: request ?? randomUUID(), bill: bill ?? null, known: known ?? null, files: files ?? [],
    says: {
      supplier_id, number: `B-${randomUUID().slice(0, 8)}`, billed_on: "2026-12-20", due_on: "2027-01-20",
      before_vat: "1000.00", vat_base: "1000.00", vat: "70.00", total: "1070.00", kind: "goods", withheld: "0.00",
      tax_invoice: "full", claims_vat: true, claimed_in: "2026-12-01", ...says,
    },
  });
}

/** One that was saved. Answers its id. */
export async function aBill(store: SessionCookieStore, supplier: string, more: Bill & Record<string, unknown> = {}): Promise<string> {
  const { data, error } = await saveBill(store, supplier, more);

  if (data?.answer !== "saved") throw new Error(`Not saved: ${JSON.stringify(data ?? error)}`);

  return data.id;
}

/** Of a bill that nobody has changed since it was saved, unless it says another version. */
export type PaidBill = { id: string; version?: number; amount: string; withheld?: string };

/** A bill, and a payment of one that it looks like. */
export type SeenCopy = { bill: string; payment: string };

/** All that the page of a bill's payment asks about by now, for these bills. */
export async function copiesOf(store: SessionCookieStore, bills: string[]): Promise<SeenCopy[]> {
  const { data } = await createSessionClient(store).rpc("bill_payment_form", { bill: bills[0] });

  return (data?.open ?? [])
    .filter(({ id }: { id: string }) => bills.includes(id))
    .flatMap(({ id, paid_before }: { id: string; paid_before: { payment: string }[] }) =>
      paid_before.map(({ payment }) => ({ bill: id, payment })));
}

/** What the page would send for one payment, by somebody who is sure of all it asks unless it says otherwise. */
export async function payBills(
  store: SessionCookieStore,
  supplier_id: string,
  lines: PaidBill[],
  money: { amount: string; withheld?: string },
  more: { request?: string; paid_on?: string; sure?: SeenCopy[]; files?: object[] } = {},
) {
  const { request, sure, ...rest } = more;

  return createSessionClient(store).rpc("pay_bills", {
    request: request ?? randomUUID(),
    says: {
      supplier_id, paid_on: "2027-01-02", withheld: "0.00", ...money, ...rest,
      sure: sure ?? (await copiesOf(store, lines.map(({ id }) => id))),
      lines: lines.map((line) => ({ version: 1, withheld: "0.00", ...line })),
    },
  });
}

/** What is left on each open bill, by its id. */
export async function leftToPay(store: SessionCookieStore): Promise<Record<string, string>> {
  const { data } = await createSessionClient(store).rpc("money_out");

  return Object.fromEntries((data?.bills ?? []).map((row: { id: string; left: string }) => [row.id, row.left]));
}

/** A file as the page sends one: its place first, and then what is in it. */
export async function sendFile(
  store: SessionCookieStore,
  org: string,
  body: Uint8Array<ArrayBuffer> = new TextEncoder().encode(`%PDF-1.4 ${randomUUID()}`),
  name = "bill.pdf",
  kind: BillFileKind = "pdf",
): Promise<{ answer: string; id: string; path: string; bill_id?: string | null }> {
  const supabase = createSessionClient(store);
  const { data, error } = await supabase.rpc("add_bill_file", {
    path: `${org}/${randomUUID()}.${kind}`, file_name: name, kind,
    sha256: createHash("sha256").update(body).digest("hex"),
  });

  if (error) throw error;
  if (data.answer === "added") {
    const sent = await supabase.storage.from("bill-files").upload(data.path, new Blob([body], { type: typeOfBill(kind) }));

    if (sent.error) throw sent.error;
  }

  return data;
}
