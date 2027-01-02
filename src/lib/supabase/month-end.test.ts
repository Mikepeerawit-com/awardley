import { randomUUID } from "node:crypto";

import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { clearUnlinkedFiles } from "@/lib/accounting/unlinked-files";
import { createServiceClient } from "@/lib/supabase/service-client";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";
import { lineIds, sampleClient, sampleCompany, savePo, terms } from "@/test/invoice-org";
import { bringIn, invoiceOver, pay } from "@/test/money-in";
import { drawnMonth, markSent, monthNow } from "@/test/month";
import { clearPapers, quotationOrg, type QuotationOrg } from "@/test/quotation-org";
import { aBill, aSupplier, payBills, saveBill, sendFile } from "@/test/supplier-bills";

/** What the database itself says of a month, and keeps of one that was sent (ADR-0053). */

const service = createServiceClient();
const visitor = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  { auth: { persistSession: false } },
);
const as = (store: SessionCookieStore) => createSessionClient(store);

let its: QuotationOrg;
let accountant: SessionCookieStore;

beforeAll(async () => {
  its = await quotationOrg();

  const person = await its.join("Somsri Dee");

  accountant = person.store;
  expect((await as(its.owner).rpc("set_accountant", { person: person.id, accountant: true })).data).toEqual({ answer: "saved" });
});
// Each test has the company's papers to itself.
beforeEach(() => sampleCompany(its.orgId));
afterEach(async () => {
  await clearPapers([its.orgId]);
  await service.from("suppliers").delete().eq("org_id", its.orgId).neq("name", "Secret Supplier");
});
afterAll(() => its?.clean());

type Row = Record<string, string | null> & { files: { id: string }[]; papers: string[] };

const rows = async (list: string, month?: string): Promise<Row[]> => (await monthNow(its.owner, month)).says[list];
const row = async (list: string, number: string, month?: string) =>
  (await rows(list, month)).find((each) => each.number === number);
const shortly = async (list: string, month?: string) =>
  (await rows(list, month)).map(({ number, state, why }) => [number, state, why].filter(Boolean).join(" "));
const missing = async (month?: string) =>
  (await monthNow(its.owner, month)).says.missing.map(
    ({ from, to, why }: Record<string, string | null>) => [from, to, why],
  );
const sayWhy = (why: string, first: number, last = first, more: object = {}) =>
  as(its.owner).rpc("say_why_missing", {
    request: randomUUID(), month: "2027-01-01", series: "inv-2701", first, last, why, ...more,
  });
/** What the page would send for a tax invoice that came later, for the bill without one of the drawn month. */
async function addTaxInvoice(bill: string, more: object = {}, { known = 1, request = randomUUID() as string, file = "" } = {}) {
  return as(its.owner).rpc("add_tax_invoice", {
    request, bill, known, file: file || (await sendFile(its.owner, its.orgId)).id,
    says: {
      number: "TX-0099", invoiced_on: "2027-02-03", claimed_in: "2027-02-01", before_vat: "7800.00", vat: "546.00",
      total: "8346.00", ...more,
    },
  });
}

describe("what a month says", () => {
  it("has the drawn month to the satang, and names the bill that it leaves out", async () => {
    await drawnMonth(its);

    const { says } = await monthNow(its.owner);

    expect(says.sales.map((each: Row) => [each.number, each.party, each.before_vat, each.vat, each.total, each.state])).toEqual([
      ["INV-2701005", "Laem Chabang Packaging Co., Ltd.", "32720.00", "2290.40", "35010.40", "counted"],
      ["INV-2701007", "Siam Lamp Works Co., Ltd.", "40000.00", "2800.00", "42800.00", "counted"],
      ["INV-2701008", "Laem Chabang Packaging Co., Ltd.", "37600.00", "2632.00", "40232.00", "counted"],
    ]);
    expect(says.purchases.map((each: Row) => [each.number, each.vat_base, each.vat, each.state, each.why, each.files.length])).toEqual([
      ["RC-0127", "4000.00", "280.00", "counted", null, 1],
      ["BB-2701-015", "5040.00", "352.80", "counted", null, 1],
      ["RP-27010031", "7800.00", "546.00", "apart", "no_tax_invoice", 0],
      ["TT-2701-0142", "6460.00", "452.20", "counted", null, 1],
    ]);
    expect(says.held).toMatchObject([{ number: "RC-0127", base: "4000.00", withheld: "120.00", rate: 300, day: "2027-01-02" }]);
    expect(says.money_in).toEqual([]);
    expect(says.money_out).toMatchObject([{ papers: ["RC-0127"], amount: "4160.00", withheld: "120.00", state: "counted" }]);
    expect(says.missing).toMatchObject([{ from: "INV-2701006", to: "INV-2701006", why: null }]);
  });

  it("counts a bill in the month its VAT is used, on the part that has VAT, and names it in its own", async () => {
    const supplier = await aSupplier(its.orgId, "Trat Tape");

    await aBill(its.owner, supplier, {
      number: "TR-1", billed_on: "2026-11-20", before_vat: "1000.00", vat_base: "400.00", vat: "28.00", total: "1028.00",
      claimed_in: "2027-01-01",
    });
    await aBill(its.owner, supplier, { number: "TR-2", billed_on: "2027-01-02", claimed_in: null, claims_vat: false, special: "car" });
    await aBill(its.owner, supplier, { number: "TR-3", billed_on: "2027-01-02", claimed_in: null, claims_vat: false });
    await aBill(its.owner, supplier, { number: "TR-4", billed_on: "2027-01-02", claimed_in: null, claims_vat: false, tax_invoice: "short" });
    await aBill(its.owner, supplier, {
      number: "TR-5", billed_on: "2027-01-02", claimed_in: null, claims_vat: false, tax_invoice: "none", vat: null, vat_base: null, total: "1000.00",
    });

    expect(await row("purchases", "TR-1")).toMatchObject({ state: "counted", before_vat: "1000.00", vat_base: "400.00", vat: "28.00" });
    expect(await shortly("purchases", "2026-11-01")).toEqual(["TR-1 apart used_elsewhere"]);
    expect(await shortly("purchases")).toEqual([
      "TR-1 counted", "TR-2 apart car", "TR-3 apart not_used", "TR-4 apart short", "TR-5 apart vat_not_said",
    ]);
  });

  it("keeps a cancelled paper as cancelled, and an import that came in again once", async () => {
    const client = await sampleClient(its.orgId, "Bang Saen Boats", 30);
    const old = (number: string, paid?: string) => ({ client_id: client, number, total: "107.00", invoiced_on: "2026-12-05", paid, paid_on: paid ? null : undefined });
    const first = await bringIn(its.owner, [old("OLD-1", "107.00"), old("OLD-2")]);

    expect(first.data).toMatchObject({ answer: "imported" });
    // A payment of an old list that says no day is named with its invoice.
    expect(await rows("money_in", "2026-12-01")).toMatchObject([{ papers: ["OLD-1"], day: null, state: "apart" }]);

    const batch = (await service.from("import_batches").select("id").eq("org_id", its.orgId).single()).data!.id;

    expect((await as(its.owner).rpc("undo_import", { batch, why: "Wrong file" })).data).toEqual({ answer: "undone" });
    await bringIn(its.owner, [old("OLD-1", "107.00")]);
    expect(await shortly("sales", "2026-12-01")).toEqual(["OLD-1 counted", "OLD-2 cancelled"]);
    expect(await rows("money_in", "2026-12-01")).toHaveLength(1);

    const supplier = await aSupplier(its.orgId, "Nan Nuts");
    const bill = await aBill(its.owner, supplier, { number: "NN-1" });

    await as(its.owner).rpc("cancel_bill", { bill, known: 1, why: "Entered twice" });
    expect(await shortly("purchases", "2026-12-01")).toEqual(["NN-1 cancelled"]);
  });

  it("never mixes what came in with what went out, and adds the parts of a bill up to the whole", async () => {
    const client = await sampleClient(its.orgId, "Hua Hin Hotels", 30);
    const supplier = await aSupplier(its.orgId, "Krabi Crew");
    const invoice = await invoiceOver(its, client, 1000, { number: "INV-2701001" });
    const bill = await aBill(its.owner, supplier, { number: "KC-1", billed_on: "2027-01-02", claimed_in: "2027-01-01", kind: "service", withheld_rate: 300, withheld: "30.00" });
    const part = (amount: string, money: string) =>
      payBills(its.owner, supplier, [{ id: bill, amount, withheld: "10.00" }], { amount: money, withheld: "10.00" });

    await pay(its.owner, client, [{ id: invoice, amount: "1070.00" }], { amount: "1040.00", withheld: "30.00" });
    for (const [amount, money] of [["356.67", "346.67"], ["356.67", "346.67"], ["356.66", "346.66"]]) {
      expect((await part(amount, money)).data).toMatchObject({ answer: "saved" });
    }

    expect(await rows("money_in")).toMatchObject([{ papers: ["INV-2701001"], amount: "1040.00", withheld: "30.00" }]);
    expect((await rows("money_out")).map(({ papers, amount }) => [papers, amount])).toEqual([
      [["KC-1"], "346.67"], [["KC-1"], "346.67"], [["KC-1"], "346.66"],
    ]);
    // Of the client's tax there is nothing among what we held back.
    expect((await rows("held")).map(({ base }) => base)).toEqual(["333.34", "333.34", "333.32"]);

    const { data } = await service.from("payments").select("id").eq("org_id", its.orgId).eq("direction", "out").limit(1).single();

    expect((await as(its.owner).rpc("undo_bill_payment", { payment: data!.id, why: "Wrong day" })).data).toEqual({ answer: "undone" });
    expect((await rows("money_out")).map(({ state }) => state).sort()).toEqual(["cancelled", "counted", "counted"]);
    expect(await rows("held")).toHaveLength(2);
  });

  it("names a payment that was undone by the number that its bill had then", async () => {
    const supplier = await aSupplier(its.orgId, "Krabi Crew");
    const bill = await aBill(its.owner, supplier, { number: "WAS-1" });
    const { data } = await payBills(its.owner, supplier, [{ id: bill, amount: "1070.00" }], { amount: "1070.00" });

    await as(its.owner).rpc("undo_bill_payment", { payment: data.id, why: "Wrong bill" });
    expect((await saveBill(its.owner, supplier, { bill, known: 1, number: "IS-1" })).data).toMatchObject({ answer: "saved" });
    expect(await rows("money_out")).toMatchObject([{ papers: ["WAS-1"], state: "cancelled" }]);
  });

  it("adds the parts of a bill up to the whole where one was undone and paid again, and changes no other", async () => {
    const supplier = await aSupplier(its.orgId, "Krabi Crew");
    const bill = await aBill(its.owner, supplier, { number: "KC-1", billed_on: "2027-01-02", claimed_in: "2027-01-01", kind: "service", withheld_rate: 300, withheld: "30.00" });
    const part = async (amount: string, money: string): Promise<string> =>
      (await payBills(its.owner, supplier, [{ id: bill, amount, withheld: "10.00" }], { amount: money, withheld: "10.00" })).data.id;
    const bases = async () => Object.fromEntries((await rows("held")).map(({ id, base }) => [id, base]));
    const [first, second, third] = [await part("356.67", "346.67"), await part("356.67", "346.67"), await part("356.66", "346.66")];

    expect((await as(its.owner).rpc("undo_bill_payment", { payment: second, why: "Wrong day" })).data).toEqual({ answer: "undone" });
    expect(await bases()).toEqual({ [first]: "333.34", [third]: "333.32" });

    const again = await part("356.67", "346.67");

    expect(await bases()).toEqual({ [first]: "333.34", [third]: "333.32", [again]: "333.34" });
  });

  /** A bill of 1,000.00 without VAT and 30.00 to hold back, and its payments in one month and the next. */
  async function paidInParts() {
    const supplier = await aSupplier(its.orgId, "Krabi Crew");
    const bill = await aBill(its.owner, supplier, {
      number: "KC-2", billed_on: "2026-12-20", kind: "service", withheld_rate: 300, withheld: "30.00", tax_invoice: "none",
      vat: null, vat_base: null, total: "1000.00", claims_vat: false, claimed_in: null,
    });

    return {
      part: async (paid_on: string, amount: string, money: string, withheld: string): Promise<string> =>
        (await payBills(its.owner, supplier, [{ id: bill, amount, withheld }], { amount: money, withheld }, { paid_on })).data.id,
      bases: async (month: string) => (await rows("held", month)).map(({ base, withheld }) => [base, withheld]),
    };
  }

  it("has nothing of a payment too small for any tax in another's part, also once that one is undone", async () => {
    const { part, bases } = await paidInParts();
    const small = await part("2026-12-30", "0.10", "0.10", "0.00");

    await part("2026-12-30", "103.09", "100.00", "3.09");
    expect((await as(its.owner).rpc("undo_bill_payment", { payment: small, why: "Wrong day" })).data).toEqual({ answer: "undone" });
    await part("2027-01-02", "103.09", "100.00", "3.09");
    expect([await bases("2026-12-01"), await bases("2027-01-01")]).toEqual([[["103.09", "3.09"]], [["103.09", "3.09"]]]);

    // All that is left, and the parts are the whole.
    await part("2027-01-02", "793.82", "770.00", "23.82");
    expect(await bases("2027-01-01")).toEqual([["103.09", "3.09"], ["793.82", "23.82"]]);
  });

  it("has what a payment settled as what its tax was held back of, in each month, and the whole at last", async () => {
    const { part, bases } = await paidInParts();

    // The tax of 100.00 in money is 3.09 after rounding, which is not that of 103.00.
    const first = await part("2026-12-30", "103.09", "100.00", "3.09");

    await part("2027-01-02", "500.00", "485.00", "15.00");
    expect([await bases("2026-12-01"), await bases("2027-01-01")]).toEqual([[["103.09", "3.09"]], [["500.00", "15.00"]]]);

    expect((await as(its.owner).rpc("undo_bill_payment", { payment: first, why: "Wrong day" })).data).toEqual({ answer: "undone" });
    // So little that no tax is held back of it, and then all the rest.
    await part("2026-12-31", "0.10", "0.10", "0.00");
    await part("2026-12-31", "499.90", "484.90", "15.00");
    expect([await bases("2026-12-01"), await bases("2027-01-01")]).toEqual([[["500.00", "15.00"]], [["500.00", "15.00"]]]);
  });

  it("opens on the last month with a paper that was not sent, and reaches from the first one to this", async () => {
    await drawnMonth(its);
    await aBill(its.owner, await aSupplier(its.orgId, "Loei Logs"), { billed_on: "2026-10-05", claimed_in: "2026-11-01" });

    const opened = await monthNow(its.owner, null as unknown as string);

    expect(opened.month).toBe("2027-01-01");
    expect(opened.months.slice(-4)).toEqual(["2027-01-01", "2026-12-01", "2026-11-01", "2026-10-01"]);

    expect((await markSent(its.owner)).data).toEqual({ answer: "sent" });
    expect((await monthNow(its.owner, null as unknown as string)).month).toBe("2026-11-01");
    // One that there is no page for is not shown as if it were empty.
    expect((await monthNow(its.owner, "2020-01-01")).month).toBe("2026-11-01");
  });

  it("can be opened where all it has is a draft or what was cancelled, and is not opened on by itself", async () => {
    const client = await sampleClient(its.orgId, "Hua Hin Hotels", 30);
    const po = (await savePo(its.owner, client, "HH-1", [["", "", "สายพานลำเลียง", "", "ชุด", 1, 100]])).data.id as string;
    const [line] = await lineIds(po);
    const supplier = await aSupplier(its.orgId, "Loei Logs");
    const wrong = await aBill(its.owner, supplier, { number: "LL-0", billed_on: "2016-10-05", claimed_in: "2016-10-01" });

    await as(its.owner).rpc("save_tax_invoice", {
      client_po: po, tax_invoice: null, known: null, says: { ...terms, invoiced_on: "2026-09-12", quantities: { [line]: 1 } },
    });
    await as(its.owner).rpc("cancel_bill", { bill: wrong, known: 1, why: "Wrong year" });
    await bringIn(its.owner, [{ client_id: client, number: "OLD-1", total: "107.00", invoiced_on: "2015-03-05" }]);

    const batch = (await service.from("import_batches").select("id").eq("org_id", its.orgId).single()).data!.id;

    await as(its.owner).rpc("undo_import", { batch, why: "Wrong year" });
    await bringIn(its.owner, [{ client_id: client, number: "OLD-1", total: "107.00", invoiced_on: "2026-11-05" }]);

    const opened = await monthNow(its.owner, null as unknown as string);

    // None of the years between, and nothing of the import that came in again.
    expect(opened.month).toBe("2026-11-01");
    expect(opened.months.slice(-4)).toEqual(["2026-12-01", "2026-11-01", "2026-09-01", "2016-10-01"]);
    expect(await shortly("purchases", "2016-10-01")).toEqual(["LL-0 cancelled"]);
    expect(await monthNow(its.owner, "2026-09-01")).toMatchObject({ month: "2026-09-01", drafts: [{ po_id: po }] });

    // With nothing else left to send it is this month, and not the one of the draft.
    expect((await markSent(its.owner, "2026-11-01")).data).toEqual({ answer: "sent" });
    expect((await monthNow(its.owner, null as unknown as string)).month).toBe(opened.this_month);
  });

  it("names what is no paper of a month yet: a draft, a file that waits, and a month that has not come", async () => {
    const client = await sampleClient(its.orgId, "Hua Hin Hotels", 30);

    const po = (await savePo(its.owner, client, "HH-1", [["", "", "สายพานลำเลียง", "", "ชุด", 1, 100]])).data.id as string;
    const [line] = await lineIds(po);

    await as(its.owner).rpc("save_tax_invoice", {
      client_po: po, tax_invoice: null, known: null, says: { ...terms, invoiced_on: "2027-01-12", quantities: { [line]: 1 } },
    });
    await sendFile(its.owner, its.orgId);
    await invoiceOver(its, client, 100, { number: "INV-9912001", invoiced_on: "2099-12-01", due_on: "2099-12-01" });

    expect((await monthNow(its.owner)).drafts).toMatchObject([{ po_id: po, day: "2027-01-12" }]);

    const now = await monthNow(its.owner, null as unknown as string);

    expect(now).toMatchObject({ files_waiting: 1, ahead: [{ of: "invoice", number: "INV-9912001", day: "2099-12-01" }] });

    // The month before, which is what is being sent early in this one, and the page opens on it.
    await aBill(its.owner, await aSupplier(its.orgId, "Loei Logs"), { billed_on: "2026-12-20", claimed_in: "2026-12-01" });
    await invoiceOver(its, client, 100, { number: "INV-2701001" });
    expect((await markSent(its.owner)).data).toEqual({ answer: "sent" });
    expect(await monthNow(its.owner, null as unknown as string)).toMatchObject({ month: "2026-12-01", files_waiting: 1, ahead: [] });
  });
});

describe("a number that is missing", () => {
  it("has a person's reason, which can be put right and goes when the number turns up", async () => {
    const { clients } = await drawnMonth(its);

    expect((await sayWhy("   ", 6)).error?.code).toBe("23514");
    // Nothing else is missing, so nothing else has a reason.
    for (const [first, last] of [[5, 5], [6, 7], [9, 9]]) {
      expect((await sayWhy("Spoilt", first, last)).data).toEqual({ answer: "changed" });
    }

    const request = randomUUID();

    expect((await sayWhy("Spoilt paper", 6, 6, { request })).data).toEqual({ answer: "saved" });
    expect((await sayWhy("Spoilt paper", 6, 6, { request })).data).toEqual({ answer: "already" });
    expect((await sayWhy("Torn, and thrown away", 6)).data).toEqual({ answer: "saved" });
    expect(await missing()).toEqual([["INV-2701006", "INV-2701006", "Torn, and thrown away"]]);

    await bringIn(its.owner, [{ client_id: clients.lampWorks, number: "inv-2701006", total: "107.00", invoiced_on: "2027-01-02" }]);
    expect(await missing()).toEqual([]);
  });

  it("is only looked for between the first and the last of a series, in its own month", async () => {
    const client = await sampleClient(its.orgId, "Hua Hin Hotels", 30);
    const number = (each: string, invoiced_on: string) => invoiceOver(its, client, 100, { number: each, invoiced_on, due_on: "2027-02-28" });

    // The numbers start again each month, and a series of its own has its own.
    await number("INV-2612040", "2026-12-30");
    await number("INV-2701003", "2027-01-02");
    await number("INV-2701004", "2027-01-02");
    await number("TAX-2701009", "2027-01-02");
    await number("2027/15", "2027-01-02");
    await number("2027/19", "2027-01-02");
    expect(await missing()).toEqual([]);
    expect(await missing("2026-12-01")).toEqual([]);

    // One typed by hand is far from the rest, and is one gap.
    await number("INV-2701900", "2027-01-02");
    expect(await missing()).toEqual([["INV-2701005", "INV-2701899", null]]);
    expect((await sayWhy("Typed by hand", 5, 899)).data).toEqual({ answer: "saved" });

    // With one of them there, the reason holds for what is left on both sides.
    await number("INV-2701100", "2027-01-02");
    expect(await missing()).toEqual([
      ["INV-2701005", "INV-2701099", "Typed by hand"], ["INV-2701101", "INV-2701899", "Typed by hand"],
    ]);
  });
});

describe("a tax invoice that comes after its bill", () => {
  const paidParts = async () => {
    const { bills, suppliers } = await drawnMonth(its);

    expect((await payBills(its.owner, suppliers.parts, [{ id: bills.parts, amount: "8346.00" }], { amount: "8346.00" })).data).toMatchObject({ answer: "saved" });

    return { bill: bills.parts, supplier: suppliers.parts };
  };
  const kept = async (bill: string) =>
    (await service.from("supplier_bills").select("supplier_id, number, billed_on, before_vat, vat_base, vat, total, withheld").eq("id", bill).single()).data;

  it("goes onto a bill that is paid, and touches no amount, supplier or payment", async () => {
    const { bill } = await paidParts();
    const before = await kept(bill);
    const request = randomUUID();

    expect((await addTaxInvoice(bill, {}, { request })).data).toEqual({ answer: "saved", id: bill });
    expect((await addTaxInvoice(bill, {}, { request })).data).toEqual({ answer: "already", id: bill });
    expect(await kept(bill)).toEqual(before);
    expect((await as(its.owner).rpc("bill_now", { bill })).data).toMatchObject({
      version: 2, tax_invoice: "full", tax_invoice_number: "TX-0099", tax_invoice_on: "2027-02-03", claimed_in: "2027-02-01",
      to_pay: "0.00", files: [{ name: "bill.pdf" }], payments: [{ amount: "8346.00", undone: false }],
    });
    expect(await row("purchases", "TX-0099")).toMatchObject({ state: "apart", why: "used_elsewhere", bill_number: "RP-27010031", used_in: "2027-02-01" });
    // That was the one thing. A second time is a change like any other.
    expect((await addTaxInvoice(bill, { number: "TX-0100" }, { known: 2 })).data).toEqual({ answer: "has_one" });
    expect((await service.from("supplier_bills").update({ claimed_in: "2027-03-01" }).eq("id", bill)).error?.code).toBe("42501");
  });

  it("is refused where an amount differs, and for a month that is too late", async () => {
    const { bill } = await paidParts();

    for (const other of [{ vat: "546.01" }, { before_vat: "7800.01" }, { total: "8346.01" }, { vat: null }]) {
      expect((await addTaxInvoice(bill, other)).data, JSON.stringify(other)).toEqual({ answer: "differs", paid: true });
    }
    expect((await addTaxInvoice(bill, { claimed_in: "2027-09-01" })).error?.code).toBe("23514");
    expect((await addTaxInvoice(bill, {}, { known: 7 })).data).toEqual({ answer: "changed" });
    expect(await row("purchases", "RP-27010031")).toMatchObject({ why: "no_tax_invoice", files: [] });
    // Six months after its own day is the last.
    expect((await addTaxInvoice(bill, { claimed_in: "2027-08-01" })).data).toMatchObject({ answer: "saved" });
  });

  it("is there once, whichever comes first", async () => {
    const { bill, supplier } = await paidParts();
    const other = await aBill(its.owner, supplier, { number: "TX-0001" });

    expect((await addTaxInvoice(bill, { number: "tx 0001" })).data).toEqual({ answer: "exists", id: other });
    // As it comes out of a spreadsheet.
    expect((await addTaxInvoice(bill, { number: "TX\t0099\t" })).data).toMatchObject({ answer: "saved" });
    expect((await as(its.owner).rpc("bill_now", { bill })).data.tax_invoice_number).toBe("TX 0099");
    expect((await saveBill(its.owner, supplier, { number: "TX0099" })).data).toEqual({ answer: "exists", id: bill });
  });

  it("goes along when its bill is given to another supplier, and not onto a number that is there", async () => {
    const { bills, suppliers } = await drawnMonth(its);
    const other = await aBill(its.owner, suppliers.tools, { number: "TX-0099" });
    const give = (number: string, tax_invoice: string) => saveBill(its.owner, suppliers.tools, {
      bill: bills.parts, known: 2, number, billed_on: "2027-01-18", before_vat: "7800.00", vat_base: null, vat: "546.00", total: "8346.00",
      claims_vat: false, claimed_in: null, tax_invoice,
    });

    expect((await addTaxInvoice(bills.parts)).data).toMatchObject({ answer: "saved" });
    expect((await give("RP-27010031", "full")).data).toEqual({ answer: "exists", id: other });
    // Without it there is nothing in the way.
    expect((await give("RP-27010031", "none")).data).toMatchObject({ answer: "saved" });
  });

  it("takes its file along when it is taken off its bill, and leaves the bill's own there", async () => {
    const { bills, suppliers } = await drawnMonth(its);
    const body = new TextEncoder().encode(`%PDF-1.4 ${randomUUID()}`);
    const wrong = await sendFile(its.owner, its.orgId, body);
    const withdraw = (known: number) => saveBill(its.owner, suppliers.parts, {
      bill: bills.parts, known, number: "RP-27010031", billed_on: "2027-01-18", before_vat: "7800.00", vat_base: null, vat: "546.00",
      total: "8346.00", claims_vat: false, claimed_in: null, tax_invoice: "none",
    });
    const packed = async () =>
      (await as(its.owner).rpc("month_pack", { month: "2027-01-01" })).data.files.map(({ id }: { id: string }) => id);
    const own = async () => (await as(its.owner).rpc("bill_now", { bill: bills.parts })).data.files.map(({ id }: { id: string }) => id);
    const inJanuary = { invoiced_on: "2027-01-20", claimed_in: "2027-01-01" };

    expect((await addTaxInvoice(bills.parts, inJanuary, { file: wrong.id })).data).toMatchObject({ answer: "saved" });
    expect(await packed()).toContain(wrong.id);
    expect((await withdraw(2)).data).toMatchObject({ answer: "saved" });

    const { id: right } = await sendFile(its.owner, its.orgId);

    expect((await addTaxInvoice(bills.parts, { ...inJanuary, number: "TX-0100" }, { known: 3, file: right })).data).toMatchObject({ answer: "saved" });
    expect((await row("purchases", "TX-0100"))!.files.map(({ id }) => id)).toEqual([right]);
    expect(await own()).toEqual([right]);
    expect(await packed()).toEqual(expect.arrayContaining([right]));
    expect(await packed()).not.toContain(wrong.id);

    // It is kept as it was, and the same file can come in for the bill that it is of.
    expect((await service.from("bill_files").select("bill_id").eq("id", wrong.id).single()).data).toEqual({ bill_id: bills.parts });
    expect(await sendFile(its.owner, its.orgId, body)).toMatchObject({ answer: "added" });

    // One that was the bill's own before stays with it.
    expect((await withdraw(4)).data).toMatchObject({ answer: "saved" });

    const { id: itsOwn } = await sendFile(its.owner, its.orgId);

    await service.from("bill_files").update({ bill_id: bills.parts }).eq("id", itsOwn);
    expect((await addTaxInvoice(bills.parts, inJanuary, { known: 5, file: itsOwn })).data).toMatchObject({ answer: "saved" });
    expect((await withdraw(6)).data).toMatchObject({ answer: "saved" });
    expect(await own()).toEqual([itsOwn]);

    expect((await as(its.owner).rpc("cancel_bill", { bill: bills.parts, known: 7, why: "Entered twice" })).data).toEqual({ answer: "cancelled" });
    expect(await own()).toEqual([itsOwn]);
  });

  it("keeps its file through the daily run, also one that was set aside, and is not saved without its file", async () => {
    const { bills, suppliers } = await drawnMonth(its);
    const store = as(its.owner).storage.from("bill-files");
    const sent = async () => (await sendFile(its.owner, its.orgId)) as { id: string; path: string };
    const [aside, late, waits, gone, removed] = [await sent(), await sent(), await sent(), await sent(), await sent()];
    const files = service.storage.from("bill-files");
    const isThere = async ({ path }: { path: string }) => (await files.exists(path)).data;

    expect((await addTaxInvoice(bills.parts, {}, { file: aside.id })).data).toMatchObject({ answer: "saved" });
    expect((await saveBill(its.owner, suppliers.parts, {
      bill: bills.parts, known: 2, number: "RP-27010031", billed_on: "2027-01-18", before_vat: "7800.00", vat_base: null, vat: "546.00",
      total: "8346.00", claims_vat: false, claimed_in: null, tax_invoice: "none",
    })).data).toMatchObject({ answer: "saved" });

    // Its bytes are gone, or somebody took it off the list of files that wait.
    const body = await (await files.download(removed.path)).data!.arrayBuffer();

    await files.remove([gone.path]);
    expect((await as(its.owner).rpc("remove_bill_file", { file: removed.id })).data).toMatchObject({ answer: "marked" });
    await files.remove([removed.path]);
    expect((await as(its.owner).rpc("remove_bill_file", { file: removed.id })).data).toEqual({ answer: "removed" });
    for (const { id: file } of [gone, removed]) {
      expect((await addTaxInvoice(bills.parts, {}, { known: 3, file })).data).toEqual({ answer: "file_gone" });
    }
    expect((await addTaxInvoice(bills.parts, {}, { known: 3, file: late.id })).data).toMatchObject({ answer: "saved" });

    // Nobody signed in takes one away.
    await store.remove([aside.path, late.path, waits.path]);
    // It landed after it was taken off the list, as one that was sent from here and never saved can.
    expect((await files.upload(removed.path, body, { contentType: "application/pdf" })).error).toBeNull();

    const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });

    await sql`update storage.objects set created_at = now() - interval '1 year' where name in ${sql([aside, late, waits, removed].map(({ path }) => path))}`;
    await sql.end();

    expect((await clearUnlinkedFiles()).cleared).not.toBeNull();
    expect(await Promise.all([aside, late, waits, removed].map(isThere))).toEqual([true, true, true, false]);
  });

  it("may be a file that is with its bill already, and not one of another bill", async () => {
    const { bills } = await drawnMonth(its);
    const { id: file } = await sendFile(its.owner, its.orgId);
    const put = (bill: string) => service.from("bill_files").update({ bill_id: bill }).eq("id", file);

    expect((await put(bills.parts)).error).toBeNull();
    expect((await addTaxInvoice(bills.parts, {}, { file })).data).toEqual({ answer: "saved", id: bills.parts });

    const other = await aBill(its.owner, (await kept(bills.parts))!.supplier_id, { number: "RP-2", tax_invoice: "none", claims_vat: false, claimed_in: null });

    expect((await addTaxInvoice(other, { number: "TX-2", before_vat: "1000.00", vat: "70.00", total: "1070.00" }, { file })).data).toMatchObject({ answer: "exists", id: bills.parts });
  });
});

describe("a month that is marked as sent", () => {
  it("keeps who, when and what was said, whatever is changed after it", async () => {
    const { bills, suppliers } = await drawnMonth(its);
    const { says } = await monthNow(accountant);

    // The page asks about what is left, so the database does as well.
    expect((await markSent(accountant, undefined, { sure: false })).data).toEqual({ answer: "left_to_do" });
    expect((await markSent(accountant)).data).toEqual({ answer: "sent" });
    expect((await as(its.owner).rpc("sent_months")).data).toEqual({ "2027-01-01": expect.stringMatching(/^\d{4}-\d\d-\d\d$/) });

    expect((await as(its.owner).rpc("cancel_bill", { bill: bills.tools, known: 1, why: "Entered twice" })).data).toEqual({ answer: "cancelled" });
    expect((await saveBill(its.owner, suppliers.belts, {
      bill: bills.belts, known: 1, number: "BB-2701-015", billed_on: "2026-12-31", claimed_in: "2026-12-01",
    })).data).toMatchObject({ answer: "saved" });

    const after = await monthNow(its.owner);

    expect(after.said).toEqual(says);
    expect(after.says).not.toEqual(says);
    expect(after.sent).toMatchObject([{ by: "Somsri Dee" }]);
    // As the month has it that it is in now.
    expect(after.elsewhere).toEqual([await row("purchases", "BB-2701-015", "2026-12-01")]);
    expect(after.elsewhere).toMatchObject([{ id: bills.belts, used_in: "2026-12-01", state: "counted" }]);

    // Marked again, and the earlier time stays.
    expect((await markSent(its.owner)).data).toEqual({ answer: "sent" });

    const again = await monthNow(its.owner);

    expect(again.sent.map(({ by }: { by: string }) => by)).toEqual(["Mali Chen", "Somsri Dee"]);
    expect(again.said).toEqual(after.says);
    await sayWhy("Spoilt", 6);
    for (const [table, change] of [["months_sent", { month: "2026-12-01" }], ["missing_number_reasons", { why: "Other" }]] as const) {
      expect((await service.from(table).update(change).eq("org_id", its.orgId)).error?.code, table).toBe("42501");
      expect((await service.from(table).delete().eq("org_id", its.orgId)).error?.code, table).toBe("42501");
    }
  });

  it("is one record for two people at once and for a press that is sent twice", async () => {
    await drawnMonth(its);

    const { mark: shown } = await monthNow(its.owner);
    const request = randomUUID();
    const press = (store: SessionCookieStore, more: object = {}) =>
      as(store).rpc("mark_month_sent", { request, month: "2027-01-01", seen: null, shown, sure: true, ...more });
    const pressed = await Promise.all([press(its.owner), press(its.owner), press(accountant, { request: randomUUID() })]);
    const answers = pressed.map(({ data }) => data.answer);

    expect(answers.filter((answer) => answer === "sent")).toHaveLength(1);
    expect((await monthNow(its.owner)).sent).toHaveLength(1);
    expect((await press(its.owner, { request: randomUUID() })).data).toEqual({ answer: "sent_by_other" });

    // One whose answer was lost is sent again, and hears that it is there.
    const again = { request: randomUUID(), seen: (await monthNow(its.owner)).sent[0].id };

    expect((await press(its.owner, again)).data).toEqual({ answer: "sent" });
    expect((await press(its.owner, again)).data).toEqual({ answer: "already" });
  });

  it("can be marked again once its last paper has gone to another month", async () => {
    const supplier = await aSupplier(its.orgId, "Loei Logs");
    const bill = await aBill(its.owner, supplier, { number: "LL-1", billed_on: "2026-10-05", claimed_in: "2026-10-01" });

    expect((await markSent(its.owner, "2026-10-01")).data).toEqual({ answer: "sent" });
    await saveBill(its.owner, supplier, { bill, known: 1, number: "LL-1", billed_on: "2026-11-05", claimed_in: "2026-11-01" });
    expect((await monthNow(its.owner, "2026-10-01")).elsewhere).toMatchObject([{ id: bill, used_in: "2026-11-01" }]);
    expect((await markSent(its.owner, "2026-10-01")).data).toEqual({ answer: "sent" });
    expect(await monthNow(its.owner, "2026-10-01")).toMatchObject({ elsewhere: [], said: { purchases: [] } });
  });

  it("is refused over papers that the page did not show, and for a month without any", async () => {
    const { clients } = await drawnMonth(its);
    const { mark: shown } = await monthNow(its.owner);

    await invoiceOver(its, clients.lampWorks, 100, { number: "INV-2701009" });
    expect((await markSent(its.owner, undefined, { shown })).data).toEqual({ answer: "changed" });
    await aBill(its.owner, await aSupplier(its.orgId, "Loei Logs"), { billed_on: "2026-10-05", claimed_in: "2026-10-01" });
    expect((await markSent(its.owner, "2026-11-01")).data).toEqual({ answer: "no_papers" });
  });
});

describe("who may use it", () => {
  it("is the Administrator and the accountant of the company, and nobody else", async () => {
    const { bills } = await drawnMonth(its);
    const batch = randomUUID();
    const says = { number: "TX-1", invoiced_on: "2027-02-03", claimed_in: null, before_vat: "7800.00", vat: "546.00", total: "8346.00" };
    const file = (await sendFile(its.owner, its.orgId)).id;

    for (const store of [its.owner, accountant]) {
      expect((await monthNow(store)).says.sales).toHaveLength(3);
      expect((await as(store).rpc("month_pack", { month: "2027-01-01" })).data.files).toHaveLength(3);
    }

    await markSent(accountant);
    await sayWhy("Spoilt", 6);

    const strangers = { member: as(its.colleague), visitor, other: as(its.stranger) };

    for (const [who, client] of Object.entries(strangers)) {
      const isOther = who === "other";

      for (const [name, args] of [["month_end", { month: "2027-01-01" }], ["month_pack", { month: "2027-01-01" }], ["sent_months", {}], ["import_months", { batch }]] as const) {
        const { data, error } = await client.rpc(name, args);

        expect(error !== null || !JSON.stringify(data ?? "").match(/INV-|BB-2701|2027-01-01":/), `${who} ${name} ${JSON.stringify(data)}`).toBe(true);
      }
      for (const [name, args] of [
        ["say_why_missing", { request: randomUUID(), month: "2027-01-01", series: "inv-2701", first: 6, last: 6, why: "Mine" }],
        ["mark_month_sent", { request: randomUUID(), month: "2027-01-01", seen: null, shown: "", sure: true }],
        ["add_tax_invoice", { request: randomUUID(), bill: bills.parts, known: 1, file, says }],
      ] as const) {
        const { data, error } = await client.rpc(name, args);

        if (isOther) expect(["changed", "no_papers", "not_found"], `${who} ${name}`).toContain(data?.answer);
        else expect(error?.code, `${who} ${name}`).toBe("42501");
      }
      for (const table of ["months_sent", "missing_number_reasons"]) {
        expect((await client.from(table).select("id")).data ?? [], `${who} ${table}`).toEqual([]);
      }
    }
    // Nobody writes past the functions, and the rows behind them are answered to nobody.
    expect((await as(its.owner).from("months_sent").insert({ org_id: its.orgId } as never)).error?.code).toBe("42501");
    expect((await as(its.owner).rpc("month_says", { org: its.orgId, month: "2027-01-01" })).error?.code).toBe("42501");
  });
});
