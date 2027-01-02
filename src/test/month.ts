import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";
import { sampleClient } from "@/test/invoice-org";
import { invoiceOver } from "@/test/money-in";
import type { QuotationOrg } from "@/test/quotation-org";
import { aBill, aSupplier, payBills, sendFile } from "@/test/supplier-bills";

/**
 * January 2027 as it was drawn, in made-up clients, suppliers and amounts: three invoices with a number
 * missing among them, three bills whose VAT is used, one of them paid with tax held back, and one
 * without a tax invoice. Saved through the same functions the pages call.
 */
export async function drawnMonth(its: Pick<QuotationOrg, "orgId" | "owner">) {
  const packaging = await sampleClient(its.orgId, "Laem Chabang Packaging", 30);
  const lampWorks = await sampleClient(its.orgId, "Siam Lamp Works", 30);
  const invoice = (client: string, net: number, number: string, invoiced_on: string) =>
    invoiceOver(its, client, net, { number, invoiced_on, due_on: "2027-02-11" });
  const sales = [
    await invoice(packaging, 32_720, "INV-2701005", "2027-01-07"),
    await invoice(lampWorks, 40_000, "INV-2701007", "2027-01-08"),
    await invoice(packaging, 37_600, "INV-2701008", "2027-01-12"),
  ];
  const bill = async (
    supplier: string, number: string, billed_on: string, before_vat: string, vat: string, total: string,
    more: { files?: string[] } & Record<string, unknown> = {},
  ) =>
    aBill(its.owner, supplier, {
      files: [(await sendFile(its.owner, its.orgId)).id], number, billed_on, due_on: null, before_vat,
      vat_base: before_vat, vat, total, claimed_in: "2027-01-01", ...more,
    });
  const belts = await aSupplier(its.orgId, "Bangna Belts", { tax_number: "0000000000019", branch: "สำนักงานใหญ่" });
  const cleaners = await aSupplier(its.orgId, "Rayong Clean Service", { tax_number: "0000000000027", branch: "สำนักงานใหญ่" });
  const parts = await aSupplier(its.orgId, "Rung Rueang Parts", { tax_number: "0000000000035", branch: "สำนักงานใหญ่" });
  const tools = await aSupplier(its.orgId, "Thana Tools", { tax_number: "0000000000043", branch: "สำนักงานใหญ่" });
  const bills = {
    belts: await bill(belts, "BB-2701-015", "2027-01-15", "5040.00", "352.80", "5392.80"),
    cleaners: await bill(cleaners, "RC-0127", "2027-01-02", "4000.00", "280.00", "4280.00", {
      kind: "service", withheld_rate: 300, withheld: "120.00",
    }),
    parts: await bill(parts, "RP-27010031", "2027-01-18", "7800.00", "546.00", "8346.00", {
      files: [], tax_invoice: "none", claims_vat: false, claimed_in: null,
    }),
    tools: await bill(tools, "TT-2701-0142", "2027-01-19", "6460.00", "452.20", "6912.20"),
  };
  const paid = await payBills(
    its.owner, cleaners, [{ id: bills.cleaners, amount: "4280.00", withheld: "120.00" }],
    { amount: "4160.00", withheld: "120.00" },
  );

  if (paid.data?.answer !== "saved") throw new Error(`Not paid: ${JSON.stringify(paid)}`);

  return {
    clients: { packaging, lampWorks }, suppliers: { belts, cleaners, parts, tools }, sales, bills,
    payment: paid.data.id as string,
  };
}

/** What the page of a month is given, as the database answers it. */
export async function monthNow(store: SessionCookieStore, month = "2027-01-01") {
  const { data, error } = await createSessionClient(store).rpc("month_end", { month });

  if (error) throw error;

  return data;
}

/** The press of the button, over what the page would have shown a moment ago. */
export async function markSent(
  store: SessionCookieStore,
  month = "2027-01-01",
  more: { request?: string; seen?: string | null; shown?: string; sure?: boolean } = {},
) {
  const now = await monthNow(store, month);

  return createSessionClient(store).rpc("mark_month_sent", {
    request: crypto.randomUUID(), month, seen: now?.sent[0]?.id ?? null, shown: now?.mark ?? "", sure: true, ...more,
  });
}
