import { afterAll, beforeAll, expect, it, vi } from "vitest";

import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";
import { invoiceOrg, type InvoiceOrg } from "@/test/invoice-org";
import { invoiceOver, numberOf, pay } from "@/test/money-in";
import { pdfPages } from "@/test/pdf-text";

/** The file of a receipt, from the address that the page asks. */

const jar = vi.hoisted(() => ({ current: null as unknown }));

vi.mock("next/headers", () => ({ cookies: async () => jar.current }));

let its: InvoiceOrg;
let invoices: string[];
let payment: string;

beforeAll(async () => {
  its = await invoiceOrg();
  invoices = [
    await invoiceOver(its, its.packaging, 25_000),
    await invoiceOver(its, its.packaging, 40_000),
  ];
  payment = (await pay(
    its.accountant, its.packaging,
    [{ id: invoices[0], amount: "26750.00" }, { id: invoices[1], amount: "42800.00" }],
    { amount: "67600.00", withheld: "1950.00" },
  )).data.id;
});
afterAll(() => its?.clean());

async function download(store: SessionCookieStore, asked = "") {
  const { GET } = await import("@/app/(app)/accounting/received/[paymentId]/receipt/route");

  jar.current = store;

  return GET(new Request(`http://localhost/?${asked}`), {
    params: Promise.resolve({ paymentId: payment }),
  });
}

async function pagesOf(answer: Response) {
  expect(answer.status).toBe(200);

  return pdfPages(new Uint8Array(await answer.arrayBuffer()));
}

const said = (text: string) => text.normalize("NFKC");

it("says the whole amount and the tax held back, and that it is cancelled once the payment is undone", async () => {
  const before = await pagesOf(await download(its.accountant));
  const words = [
    "RC-2700001", ...(await Promise.all(invoices.map(numberOf))), "65,000.00", "4,550.00", "69,550.00",
    "หักภาษี ณ ที่จ่าย", "1,950.00", "67,600.00", "หกหมื่นเก้าพันห้าร้อยห้าสิบบาทถ้วน",
  ];

  expect(before).toHaveLength(2);
  expect(before[0]).toContain(said("ต้นฉบับ / Original"));
  expect(before[1]).toContain(said("สำเนา / Copy"));
  for (const page of before) {
    for (const text of words) expect(page).toContain(said(text));
    expect(page).not.toContain("CANCELLED");
  }

  await createSessionClient(its.accountant).rpc("undo_payment", { payment, why: "Entered twice" });

  for (const page of await pagesOf(await download(its.accountant))) {
    for (const text of [...words, "CANCELLED"]) expect(page).toContain(said(text));
  }
});

it("is not there for a member or another company, and has no signature for the accountant", async () => {
  for (const store of [its.colleague, its.stranger]) expect((await download(store)).status).toBe(404);
  expect((await download(its.accountant, "sign=any")).status).toBe(403);
});
