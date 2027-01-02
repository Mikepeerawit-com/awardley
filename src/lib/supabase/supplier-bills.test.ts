import { randomUUID } from "node:crypto";

import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from "vitest";

import { readBillFile } from "@/lib/accounting/save-bills";
import { clearUnlinkedFiles } from "@/lib/accounting/unlinked-files";
import { createServiceClient } from "@/lib/supabase/service-client";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";
import { sampleClient, sampleCompany } from "@/test/invoice-org";
import { invoiceOver, pay } from "@/test/money-in";
import { orderOrg, saveOrder, sendOrder, type OrderOrg } from "@/test/order-org";
import { aBill, aSupplier, copiesOf, leftToPay, payBills, saveBill, sendFile, type SeenCopy } from "@/test/supplier-bills";
import { row, workbook } from "@/test/workbook";

/** What the database itself holds a supplier's bill, its file and its payment to (ADR-0052). */

const service = createServiceClient();
const visitor = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  { auth: { persistSession: false } },
);
let its: OrderOrg;
let accountant: SessionCookieStore;
let bolts: string;
let carrier: string;

beforeAll(async () => {
  its = await orderOrg();
  await sampleCompany(its.orgId);

  const person = await its.join("Somsri Dee");

  accountant = person.store;
  expect((await as(its.owner).rpc("set_accountant", { person: person.id, accountant: true })).data).toEqual({ answer: "saved" });
  bolts = await aSupplier(its.orgId, "Rayong Bolts", {
    legal_name: "Rayong Bolts Co., Ltd.", tax_number: "0000000000019", branch: "สำนักงานใหญ่",
    contact_person: "Secret contact", good_to_know: "Secret supplier note",
  });
  carrier = await aSupplier(its.orgId, "Chonburi Carriers");
});
afterAll(() => its?.clean());

const as = (store: SessionCookieStore) => createSessionClient(store);
const left = async (id: string) => (await leftToPay(its.owner))[id];
const answers = (asked: { data: { answer?: string } | null; error: { code: string } | null }[]) =>
  asked.map(({ data, error }) => error?.code ?? data?.answer).sort();
const rows = async (table: string) =>
  (await service.from(table).select("id", { count: "exact", head: true }).eq("org_id", its.orgId)).count!;
/** An order of one Item that was sent to its supplier. */
async function sentOrder(item: string, quantity: number, price: number) {
  const order = (await saveOrder(its, [[item, quantity, price]])).data.id as string;

  expect((await sendOrder(its, [[item, quantity, price]], { order })).data).toEqual({ answer: "sent" });

  return (await service.from("purchase_orders").select("id, number, supplier_id, ordered_on").eq("id", order).single()).data!;
}
/** With 3% of 1,000.00 to hold back. */
const service3 = { kind: "service", withheld_rate: 300, withheld: "30.00" };

describe("a bill", () => {
  it("is there once for its supplier and number, whatever its spaces, capitals and dashes", async () => {
    const id = await aBill(its.owner, bolts, { number: "IV-2612/0091" });

    for (const number of ["iv 2612/0091", "IV2612/0091", "ＩＶ–2612/0091", " IV-2612/0091 ", "IV-2612/\t0091"]) {
      expect((await saveBill(accountant, bolts, { number })).data, number).toEqual({ answer: "exists", id });
      expect((await as(accountant).rpc("bill_with_number", { supplier: bolts, number })).data, number).toBe(id);
    }
    // Another supplier may have the same one.
    expect((await saveBill(its.owner, carrier, { number: "IV-2612/0091" })).data.answer).toBe("saved");

    // As it comes out of a spreadsheet.
    const pasted = await aBill(its.owner, bolts, { number: "TAB\t1\t" });

    expect((await as(its.owner).rpc("bill_now", { bill: pasted })).data.number).toBe("TAB 1");
  });

  it("is saved once by two people at the same second, and by the same save sent twice", async () => {
    const before = await rows("supplier_bills");
    const tried = await Promise.all([saveBill(its.owner, bolts, { number: "TWO-1" }), saveBill(accountant, bolts, { number: "two1" })]);

    expect(answers(tried)).toEqual(["exists", "saved"]);

    const request = randomUUID();
    const send = () => saveBill(its.owner, bolts, { number: "TWICE-1", request });
    const sent = [...(await Promise.all([send(), send()])), await send()];

    expect(answers(sent)).toEqual(["already", "already", "saved"]);
    expect(new Set(sent.map(({ data }) => data.id)).size).toBe(1);
    expect(await rows("supplier_bills")).toBe(before + 2);
  });

  it("is there once when the save that made it comes again after somebody changed its number", async () => {
    const request = randomUUID();
    const id = await aBill(its.owner, bolts, { number: "LOST-1", request });

    expect((await saveBill(accountant, bolts, { bill: id, known: 1, number: "LOST-2" })).data).toEqual({ answer: "saved", id });
    expect((await saveBill(its.owner, bolts, { number: "LOST-1", request })).data).toEqual({ answer: "already", id });
  });

  it("is changed only as it was seen and while nothing is paid on it, and never deleted", async () => {
    const id = await aBill(its.owner, bolts, { number: "CH-1" });
    const change = (known: number, more = {}) => saveBill(its.owner, bolts, { bill: id, known, number: "CH-1", ...more });

    expect((await change(1, { total: "1080.00" })).data).toEqual({ answer: "saved", id });
    expect((await change(1)).data).toEqual({ answer: "changed" });

    const paid = (await payBills(its.owner, bolts, [{ id, version: 2, amount: "80.00" }], { amount: "80.00" })).data;

    expect((await change(2)).data).toEqual({ answer: "is_paid" });
    expect((await as(its.owner).rpc("cancel_bill", { bill: id, known: 2, why: "x" })).data).toEqual({ answer: "is_paid" });
    expect((await service.from("supplier_bills").update({ total: 1 }).eq("id", id)).error?.code).toBe("42501");
    expect((await service.from("supplier_bills").delete().eq("id", id)).error?.code).toBe("42501");

    await as(its.owner).rpc("undo_bill_payment", { payment: paid.id, why: "ผิดใบ" });
    expect((await change(2)).data).toEqual({ answer: "saved", id });
  });

  it("is cancelled with a reason, keeps its place, and frees its number and its file", async () => {
    const body = new TextEncoder().encode(`%PDF-1.4 ${randomUUID()}`);
    const file = await sendFile(its.owner, its.orgId, body);
    const id = await aBill(its.owner, bolts, { number: "CA-1", files: [file.id] });
    const cancel = (why: string, known = 1) => as(accountant).rpc("cancel_bill", { bill: id, known, why });

    expect(await sendFile(accountant, its.orgId, body)).toMatchObject({ answer: "already", bill_id: id });
    expect((await cancel(" ")).error?.code).toBe("23514");
    expect((await cancel("บิลซ้ำ")).data).toEqual({ answer: "cancelled" });
    expect((await cancel("อีกครั้ง")).data).toEqual({ answer: "already" });
    expect(await left(id)).toBeUndefined();
    expect((await as(its.owner).rpc("bill_now", { bill: id })).data).toMatchObject({
      number: "CA-1", cancelled_why: "บิลซ้ำ", to_pay: null, files: [{ id: file.id }],
    });
    expect((await saveBill(its.owner, bolts, { number: "CA-1" })).data.answer).toBe("saved");
    expect(await sendFile(accountant, its.orgId, body)).toMatchObject({ answer: "added" });
  });

  it("is cancelled only as it was seen", async () => {
    const id = await aBill(its.owner, bolts, { number: "CS-1" });
    const cancel = (known: number | null) => as(accountant).rpc("cancel_bill", { bill: id, known, why: "ผิดใบ" });

    await saveBill(its.owner, carrier, { bill: id, known: 1, number: "CS-2", total: "1080.00" });
    for (const known of [1, null]) expect((await cancel(known)).data).toEqual({ answer: "changed" });
    expect(await left(id)).toBe("1080.00");
    expect((await cancel(2)).data).toEqual({ answer: "cancelled" });
  });

  it("points at an order of its own supplier that was sent, and uses its VAT only as a full tax invoice", async () => {
    const sent = await sentOrder(its.items[4], 2, 100);

    expect((await saveBill(its.owner, bolts, { purchase_order_id: sent.id })).data).toEqual({ answer: "order_changed" });
    expect((await saveBill(its.owner, sent.supplier_id, { purchase_order_id: sent.id })).data.answer).toBe("saved");

    // Nobody is offered one in other money, and it is not taken either.
    const yuan = await sentOrder(its.items[2], 1, 145);

    expect((await saveBill(its.owner, yuan.supplier_id, { purchase_order_id: yuan.id })).data).toEqual({ answer: "order_changed" });
    for (const more of [
      { tax_invoice: "short" }, { tax_invoice: "none" }, { vat: null }, { claimed_in: "2027-07-01" }, { claimed_in: "2026-11-01" },
    ]) {
      expect((await saveBill(its.owner, bolts, more)).error?.code, JSON.stringify(more)).toBe("23514");
    }
    expect((await saveBill(its.owner, bolts, { claimed_in: "2027-06-01" })).data.answer).toBe("saved");
  });

  it("with a rate to hold back says how much that is", async () => {
    expect((await saveBill(its.owner, bolts, { ...service3, withheld: "0.00" })).error?.code).toBe("23514");
  });
});

describe("a file", () => {
  it("is there once, also when two bring it in the same second", async () => {
    const body = new TextEncoder().encode(`%PDF-1.4 ${randomUUID()}`);
    const before = await rows("bill_files");
    const first = await sendFile(its.owner, its.orgId, body);

    expect(first.answer).toBe("added");
    expect(await sendFile(accountant, its.orgId, body)).toEqual({ answer: "already", id: first.id, bill_id: null });

    const place = (store: SessionCookieStore) => as(store).rpc("add_bill_file", {
      path: `${its.orgId}/${randomUUID()}.pdf`, file_name: "x.pdf", kind: "pdf", sha256: "ab".repeat(32),
    });
    const both = await Promise.all([place(its.owner), place(accountant)]);

    // Its bytes have not arrived, so both are told of the one place for them.
    expect(new Set(both.map(({ data }) => data.path)).size).toBe(1);
    expect(await rows("bill_files")).toBe(before + 2);
    expect((await saveBill(its.owner, bolts, { files: [both[0].data.id] })).data).toEqual({ answer: "file_gone" });
  });

  it("that is on no bill goes when its bytes have gone, and one that is on a bill stays", async () => {
    const waits = await sendFile(its.owner, its.orgId);
    const store = as(accountant).storage.from("bill-files");
    const remove = (file: string) => as(accountant).rpc("remove_bill_file", { file });

    // Nobody has asked for it to go, so Storage keeps it.
    await store.remove([waits.path]);
    expect((await store.download(waits.path)).error).toBeNull();

    expect((await remove(waits.id)).data).toEqual({ answer: "marked", path: waits.path });
    // Its bytes are there still, so it is too.
    expect((await remove(waits.id)).data.answer).toBe("marked");
    expect((await saveBill(its.owner, bolts, { files: [waits.id] })).data).toEqual({ answer: "file_gone" });
    await store.remove([waits.path]);
    expect((await remove(waits.id)).data).toEqual({ answer: "removed" });
    expect((await remove(waits.id)).data).toEqual({ answer: "not_found" });

    const kept = await sendFile(its.owner, its.orgId);
    const id = await aBill(its.owner, bolts, { files: [kept.id] });

    expect((await remove(kept.id)).data).toEqual({ answer: "on_a_bill", id });
    await store.remove([kept.path]);
    expect((await store.download(kept.path)).error).toBeNull();
    expect((await service.from("bill_files").delete().eq("id", kept.id)).error?.code).toBe("42501");
    expect((await saveBill(its.owner, bolts, { files: [kept.id] })).data).toEqual({ answer: "exists", id });
  });
});

it("a workbook is typed by hand, whatever a page says that stands in it", async () => {
  const body = new Uint8Array(workbook([{ data: row([`Total ${randomUUID()}`, 1070]) }]));
  const { id } = await sendFile(its.owner, its.orgId, body, "bills.xlsx", "xlsx");
  const says = { rows: ["Amount (THB) 1,000.00", "VAT 7% 70.00", "Total 1,070.00"], xml: [] };

  expect(await readBillFile({ id, opened: { says } }, its.owner)).toEqual({ ok: true });
  expect((await service.from("bill_files").select("read, unread").eq("id", id).single()).data).toEqual({ read: null, unread: "sheet" });
});

describe("a payment that goes out", () => {
  it("closes two bills of one supplier at once, with the tax held back of one", async () => {
    const ids = [await aBill(its.owner, carrier), await aBill(its.owner, carrier, service3)];
    const lines = [{ id: ids[0], amount: "1070.00" }, { id: ids[1], amount: "1070.00", withheld: "30.00" }];
    const { data } = await payBills(accountant, carrier, lines, { amount: "2110.00", withheld: "30.00" });

    expect(data.answer).toBe("saved");
    for (const id of ids) expect(await left(id)).toBeUndefined();
    expect((await as(its.owner).rpc("bill_payment_now", { payment: data.id })).data).toMatchObject({
      supplier: "Chonburi Carriers", paid_on: "2027-01-02", amount: "2110.00", withheld: "30.00",
      lines: expect.arrayContaining([expect.objectContaining({ id: ids[1], amount: "1070.00", withheld: "30.00" })]),
    });
  });

  it("settles no bill with tax alone, also where the money is for another one", async () => {
    const ids = [await aBill(its.owner, carrier), await aBill(its.owner, carrier, service3)];
    const lines = [{ id: ids[0], amount: "1070.00" }, { id: ids[1], amount: "30.00", withheld: "30.00" }];

    expect((await payBills(its.owner, carrier, lines, { amount: "1070.00", withheld: "30.00" })).error?.code).toBe("23514");
    for (const id of ids) expect(await left(id)).toBe("1070.00");
  });

  it("of a part leaves the rest open with its tax, and never goes past either", async () => {
    const id = await aBill(its.owner, carrier, service3);
    const part = (amount: string, withheld: string, money: string) =>
      payBills(its.owner, carrier, [{ id, amount, withheld }], { amount: money, withheld });

    expect((await part("500.00", "10.00", "490.00")).data.answer).toBe("saved");
    expect(await left(id)).toBe("570.00");
    // Of which 20.00 is never the supplier's.
    expect((await as(its.owner).rpc("bill_now", { bill: id })).data.to_pay).toBe("550.00");
    expect((await part("570.01", "20.00", "550.01")).data).toEqual({ answer: "too_much" });
    expect((await part("570.00", "20.01", "549.99")).data).toEqual({ answer: "too_much" });
    // All of it in money, and the tax would have nothing left to be held back of.
    expect((await part("570.00", "0.00", "570.00")).data).toEqual({ answer: "too_much" });
    expect((await part("570.00", "20.00", "549.99")).data).toEqual({ answer: "not_equal" });
    expect((await part("570.00", "20.00", "550.00")).data.answer).toBe("saved");
    expect(await left(id)).toBeUndefined();
  });

  it("is refused for a bill that was changed after the page showed it", async () => {
    const id = await aBill(its.owner, carrier);
    const send = (version: number) =>
      payBills(its.owner, carrier, [{ id, version, amount: "1070.00" }], { amount: "1070.00" });

    await saveBill(accountant, carrier, { bill: id, known: 1, number: "CHANGED-1", total: "2140.00" });
    expect((await send(1)).data).toEqual({ answer: "changed" });
    expect(await left(id)).toBe("2140.00");
    expect((await send(2)).data.answer).toBe("saved");
  });

  it("is refused to the second of two people who pay the last rest at once", async () => {
    const id = await aBill(its.owner, carrier);
    const tried = await Promise.all([its.owner, accountant].map((store) =>
      payBills(store, carrier, [{ id, amount: "1070.00" }], { amount: "1070.00" })));

    expect(answers(tried)).toEqual(["saved", "too_much"]);
  });

  it("is saved once when the same save is sent twice, at once or later", async () => {
    const id = await aBill(its.owner, carrier);
    const before = await rows("payments");
    const request = randomUUID();
    const send = () => payBills(its.owner, carrier, [{ id, amount: "500.00" }], { amount: "500.00" }, { request });
    const sent = [...(await Promise.all([send(), send()])), await send()];

    expect(answers(sent)).toEqual(["already", "already", "saved"]);
    expect(await rows("payments")).toBe(before + 1);
    expect(await left(id)).toBe("570.00");
  });

  it("asks first about what looks like a second copy of a paid bill", async () => {
    const paid = await aBill(its.owner, bolts, { number: "SC-1", billed_on: "2026-12-05", claimed_in: "2026-12-01", total: "333.00" });

    const first = (await payBills(its.owner, bolts, [{ id: paid, amount: "333.00" }], { amount: "333.00" })).data;

    // The same day and amount, and the same number with another supplier.
    const copies = [
      [bolts, await aBill(its.owner, bolts, { number: "SC-1 copy", billed_on: "2026-12-05", total: "333.00" })],
      [carrier, await aBill(its.owner, carrier, { number: "sc1", total: "333.00" })],
    ] as const;

    for (const [supplier, id] of copies) {
      const send = (sure?: SeenCopy[]) => payBills(its.owner, supplier, [{ id, amount: "333.00" }], { amount: "333.00" }, { sure });

      const form = (await as(accountant).rpc("bill_payment_form", { bill: id })).data;

      expect(form.open.find((row: { id: string }) => row.id === id).paid_before).toContainEqual({
        id: paid, number: "SC-1", payment: first.id, paid_on: "2027-01-02",
      });
      expect((await send([])).data).toEqual({ answer: "paid_before" });
      expect((await send()).data.answer).toBe("saved");
    }
  });

  it("asks again about a bill that was paid after somebody looked, also for another one of those they chose", async () => {
    const twins = (day: string, total: string) => Promise.all([1, 2, 3].map((copy) =>
      aBill(its.owner, bolts, { number: `TW-${total}-${copy}`, billed_on: day, total, claims_vat: false, claimed_in: null })));
    const payOne = (id: string, amount: string, paid_on: string) => payBills(accountant, bolts, [{ id, amount }], { amount }, { paid_on });
    const [paid, chosen, later] = await twins("2026-12-06", "444.00");
    const [otherPaid, otherChosen] = await twins("2026-12-07", "555.00");
    const ids = [chosen, otherChosen];
    const send = (sure: SeenCopy[]) => payBills(
      its.owner, bolts, [{ id: chosen, amount: "444.00" }, { id: otherChosen, amount: "555.00" }], { amount: "999.00" }, { sure },
    );

    await payOne(paid, "444.00", "2027-01-02");

    const first = await copiesOf(its.owner, ids);

    expect(first).toHaveLength(1);
    await payOne(otherPaid, "555.00", "2027-01-02");
    expect((await send(first)).data).toEqual({ answer: "paid_before" });

    const second = await copiesOf(its.owner, ids);

    // Paid on an earlier day than the one that they know of.
    await payOne(later, "444.00", "2026-12-30");
    expect((await send(second)).data).toEqual({ answer: "paid_before" });
    expect(await copiesOf(its.owner, ids)).toHaveLength(3);
    expect((await send(await copiesOf(its.owner, ids))).data.answer).toBe("saved");
  });

  it("is held to its bill, its supplier and its sums, also straight in the database", async () => {
    const id = await aBill(its.owner, carrier, service3);
    const other = await aBill(its.owner, bolts);
    const { data } = await payBills(its.owner, carrier, [{ id, amount: "1000.00" }], { amount: "1000.00" });
    const line = { org_id: its.orgId, payment_id: data.id, supplier_bill_id: other, amount: 1 };
    const another = { org_id: its.orgId, created_by_user_id: its.ownerId, request_id: randomUUID(), paid_on: "2027-01-02", amount: 1 };

    expect((await service.from("payment_lines").insert(line)).error?.message).toBe("not a bill of this supplier");
    expect((await payBills(its.owner, carrier, [{ id: other, amount: "1.00" }], { amount: "1.00" })).data).toEqual({ answer: "changed" });
    expect((await service.from("payment_lines").insert({ ...line, supplier_bill_id: await aBill(its.owner, carrier), amount: 1070.01 })).error?.message).toBe("more than is left on the bill");
    expect((await service.from("payment_lines").insert({ ...line, supplier_bill_id: await aBill(its.owner, carrier) })).error?.message).toBe("the money and the invoices differ");
    expect((await service.from("payments").insert({ ...another, direction: "out", supplier_id: carrier })).error?.message).toBe("the money and the invoices differ");
    expect((await service.from("payments").insert({ ...another, direction: "in", supplier_id: carrier })).error?.code).toBe("23514");
    expect((await service.from("payments").update({ amount: 1 }).eq("id", data.id)).error?.code).toBe("42501");
  });

  it("undone with a reason opens its bills again and stays in the list", async () => {
    const id = await aBill(its.owner, carrier);
    const { data } = await payBills(its.owner, carrier, [{ id, amount: "1070.00" }], { amount: "1070.00" });
    const undo = (why: string) => as(accountant).rpc("undo_bill_payment", { payment: data.id, why });

    expect((await undo(" ")).error?.code).toBe("23514");
    expect((await undo("จ่ายผิดใบ")).data).toEqual({ answer: "undone" });
    expect((await undo("อีกครั้ง")).data).toEqual({ answer: "already" });
    expect(await left(id)).toBe("1070.00");

    const listed = (await as(its.owner).rpc("bills_paid", { skip: 0 })).data as { id: string }[];

    expect(listed.find((row) => row.id === data.id)).toMatchObject({ undone_why: "จ่ายผิดใบ", lines: [{ id }] });
  });

  it("keeps the number that its bill had, also when the bill is put right after it was undone", async () => {
    const id = await aBill(its.owner, carrier, { number: "WAS-1" });
    const { data } = await payBills(its.owner, carrier, [{ id, amount: "1070.00" }], { amount: "1070.00" });

    await as(its.owner).rpc("undo_bill_payment", { payment: data.id, why: "ผิดรายการ" });
    expect((await saveBill(its.owner, bolts, { bill: id, known: 1, number: "IS-1" })).data.answer).toBe("saved");

    const listed = (await as(accountant).rpc("bills_paid", { skip: 0 })).data as { id: string }[];
    const one = (await as(accountant).rpc("bill_payment_now", { payment: data.id })).data;

    for (const each of [listed.find((row) => row.id === data.id), one]) {
      expect(each).toMatchObject({ supplier: "Chonburi Carriers", lines: [{ id, number: "WAS-1" }] });
    }
    expect((await as(accountant).rpc("bill_now", { bill: id })).data).toMatchObject({ supplier: "Rayong Bolts", number: "IS-1" });
  });
});

describe("the daily run", () => {
  const isThere = async (bucket: string, path: string) => (await service.storage.from(bucket).exists(path)).data;
  const aged = async (path: string, age: string) => {
    const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });

    await sql`update storage.objects set created_at = now() - ${age}::interval where name = ${path}`;
    await sql.end();
  };

  it("leaves the slips of money that went out, and clears those that were never saved", async () => {
    const slips = as(accountant).storage.from("payment-files");
    const uploaded = async (age: string) => {
      const path = `${its.orgId}/${randomUUID()}.pdf`;

      expect((await slips.upload(path, new Blob(["%PDF-1.4 sample"], { type: "application/pdf" }))).error).toBeNull();
      await aged(path, age);

      return path;
    };
    const [fresh, almost, late, gone] = [
      await uploaded("1 minute"), await uploaded("6 days 23 hours"), await uploaded("7 days 1 hour"), await uploaded("8 days 1 hour"),
    ];
    const missing = `${its.orgId}/${randomUUID()}.pdf`;
    const id = await aBill(its.owner, bolts);
    const save = (path: string) => payBills(accountant, bolts, [{ id, amount: "70.00" }], { amount: "70.00" }, { files: [{ path }] });

    onTestFinished(async () => void (await service.storage.from("payment-files").remove([fresh, almost, late])));
    for (const path of [missing, late, gone]) expect((await save(path)).data).toEqual({ answer: "slip_gone" });
    expect(await left(id)).toBe("1070.00");

    const paid = (await save(almost)).data;
    const add = (path: string) => as(its.owner).rpc("add_payment_file", { payment: paid.id, kind: "slip", path });

    for (const path of [missing, late, gone]) expect((await add(path)).data).toEqual({ answer: "file_gone" });
    expect((await add(fresh)).data).toEqual({ answer: "saved" });
    // Nobody signed in takes one away, and of a payment that was undone they stay too.
    await slips.remove([almost, fresh]);
    expect((await as(its.owner).rpc("undo_bill_payment", { payment: paid.id, why: "ผิดใบ" })).data).toEqual({ answer: "undone" });
    expect((await add(late)).error?.code).toBe("42501");
    await Promise.all([almost, fresh].map((path) => aged(path, "1 year")));

    expect((await clearUnlinkedFiles()).cleared).not.toBeNull();
    expect(await Promise.all([fresh, almost, late, gone].map((path) => isThere("payment-files", path)))).toEqual([true, true, true, false]);
  });

  it("leaves every file that waits or is on a bill, and clears one that landed after it was taken off", async () => {
    const [waits, saved, cancelled] = [
      await sendFile(accountant, its.orgId), await sendFile(accountant, its.orgId), await sendFile(accountant, its.orgId),
    ];
    /** Somebody else took it off the list while it was on its way. */
    const landedLate = async () => {
      const supabase = as(accountant);
      const { data: place } = await supabase.rpc("add_bill_file", {
        path: `${its.orgId}/${randomUUID()}.pdf`, file_name: "bill.pdf", kind: "pdf", sha256: randomUUID().replaceAll("-", "").repeat(2),
      });
      const { data: signed } = await supabase.storage.from("bill-files").createSignedUploadUrl(place.path);

      expect((await as(its.owner).rpc("remove_bill_file", { file: place.id })).data).toEqual({ answer: "removed" });
      expect((await supabase.storage.from("bill-files").uploadToSignedUrl(
        place.path, signed!.token, new Blob(["%PDF-1.4 sample"], { type: "application/pdf" }),
      )).error).toBeNull();

      return place.path as string;
    };
    const [fresh, old] = [await landedLate(), await landedLate()];

    onTestFinished(async () => void (await service.storage.from("bill-files").remove([fresh])));
    await aBill(its.owner, bolts, { files: [saved.id] });
    await as(its.owner).rpc("cancel_bill", { bill: await aBill(its.owner, bolts, { files: [cancelled.id] }), known: 1, why: "บิลซ้ำ" });
    for (const path of [waits.path, saved.path, cancelled.path]) await aged(path, "1 year");
    await aged(old, "8 days 1 hour");

    expect((await clearUnlinkedFiles()).cleared).not.toBeNull();
    expect(
      await Promise.all([waits.path, saved.path, cancelled.path, fresh, old].map((path) => isThere("bill-files", path))),
    ).toEqual([true, true, true, true, false]);
  });
});

it("money out changes nothing of money in, and neither is undone as the other", async () => {
  const client = await sampleClient(its.orgId, "Siam Lamp Works", 15);
  const invoice = await invoiceOver(its, client, 100);
  const received = (await pay(its.owner, client, [{ id: invoice, amount: "50.00" }], { amount: "50.00" }, { receipt: false })).data;
  const moneyIn = async () => JSON.stringify(await Promise.all([
    as(its.owner).rpc("money_in"), as(its.owner).rpc("money_received", { skip: 0 }), as(its.owner).rpc("payment_form", { client }),
  ].map(async (asked) => (await asked).data)));
  const before = await moneyIn();
  const id = await aBill(its.owner, bolts);
  const paid = (await payBills(its.owner, bolts, [{ id, amount: "70.00" }], { amount: "70.00" })).data;

  expect(paid.answer).toBe("saved");
  expect(await moneyIn()).toBe(before);
  expect((await as(its.owner).rpc("payment_now", { payment: paid.id })).data).toBeNull();
  expect((await as(its.owner).rpc("bill_payment_now", { payment: received.id })).data).toBeNull();
  expect((await as(its.owner).rpc("undo_payment", { payment: paid.id, why: "x" })).data).toEqual({ answer: "not_found" });
  expect((await as(its.owner).rpc("undo_bill_payment", { payment: received.id, why: "x" })).data).toEqual({ answer: "not_found" });
  expect(JSON.stringify((await as(its.owner).rpc("bills_paid", { skip: 0 })).data)).not.toContain(received.id);
});

describe("the accountant", () => {
  it("is told four things of a supplier and four of an order, and nothing else of either", async () => {
    const suppliers = (await as(accountant).rpc("bill_suppliers")).data as Record<string, unknown>[];

    for (const row of suppliers) expect(Object.keys(row).sort()).toEqual(["branch", "id", "legal_name", "name", "tax_number"]);
    expect(suppliers).toContainEqual({
      id: bolts, name: "Rayong Bolts", legal_name: "Rayong Bolts Co., Ltd.", tax_number: "0000000000019", branch: "สำนักงานใหญ่",
    });

    const sent = await sentOrder(its.items[1], 3, 33.335);
    const orders = (await as(accountant).rpc("bill_orders", { supplier: sent.supplier_id })).data as Record<string, unknown>[];

    for (const row of orders) expect(Object.keys(row).sort()).toEqual(["id", "number", "ordered_on", "supplier_id", "total"]);
    // 3 x 33.335 is 100.01, and its VAT 7.00.
    expect(orders).toContainEqual({ ...sent, total: "107.01" });
    // One that was not sent, or is another supplier's, is not among them.
    expect((await as(accountant).rpc("bill_orders", { supplier: bolts })).data).toEqual([]);

    for (const closed of [
      as(accountant).from("suppliers").select("id"), as(accountant).from("purchase_orders").select("id"),
      as(accountant).from("purchase_lines").select("line"), as(accountant).from("quotes").select("id"),
      as(accountant).rpc("supplier_now", { supplier: bolts }), as(accountant).rpc("purchase_order_now", { purchase_order: sent.id }),
    ]) {
      const { data, error } = await closed;

      expect(error?.code ?? JSON.stringify(data)).toMatch(/^(42501|P0002|\[\]|null)$/);
    }
  });

  it("adds a supplier with those four, and never changes one that is there", async () => {
    const add = (says: object, sure = false, in_org = its.orgId) =>
      as(accountant).rpc("add_bill_supplier", { says, sure, in_org });
    const before = (await service.from("suppliers").select("*").eq("id", bolts).single()).data;

    expect((await add({ name: "rayong  bolts", tax_number: "1" })).data).toEqual({ answer: "already", id: bolts, name: "Rayong Bolts" });
    expect((await add({ name: "Eastern Fixings", tax_number: "0-0000-00000-01-9" })).data).toEqual({
      answer: "alike", suppliers: [{ id: bolts, name: "Rayong Bolts" }],
    });
    expect((await add({ name: " " })).data).toEqual({ answer: "name_missing" });
    // From a page of another company, and nothing is saved in this one.
    expect((await add({ name: "Eastern Fixings" }, true, its.otherOrgId)).data).toEqual({ answer: "other_org" });
    expect((await service.from("suppliers").select("id").eq("name", "Eastern Fixings").in("org_id", [its.orgId, its.otherOrgId])).data).toEqual([]);

    const { data } = await add({
      name: "Eastern Fixings", legal_name: "Eastern Fixings Ltd.", tax_number: "0000000000108", branch: "00001",
      contact_person: "x", good_to_know: "x",
    }, true);

    expect(data.answer).toBe("saved");
    expect((await service.from("suppliers").select("name, legal_name, tax_number, branch").eq("id", data.id).single()).data).toMatchObject({
      name: "Eastern Fixings", legal_name: "Eastern Fixings Ltd.", tax_number: "0000000000108", branch: "00001",
    });
    expect(JSON.stringify((await service.from("suppliers").select("*").eq("id", data.id).single()).data)).not.toContain('"x"');
    expect((await service.from("suppliers").select("*").eq("id", bolts).single()).data).toEqual(before);
  });
});

it("another company, a member and a visitor get nothing of it", async () => {
  const file = await sendFile(accountant, its.orgId);
  const waits = await sendFile(accountant, its.orgId);
  const id = await aBill(accountant, bolts, { number: "HIDDEN-1", files: [file.id] });
  const paid = (await payBills(accountant, bolts, [{ id, amount: "70.00" }], { amount: "70.00" })).data;
  const reads = (client: ReturnType<typeof as>) => [
    client.rpc("money_out"), client.rpc("bill_now", { bill: id }), client.rpc("bill_payment_form", { bill: id }),
    client.rpc("bill_payment_now", { payment: paid.id }), client.rpc("bills_paid", { skip: 0 }), client.rpc("bill_suppliers"),
    client.rpc("bill_with_number", { supplier: bolts, number: "HIDDEN-1" }),
    client.from("supplier_bills").select("id").eq("id", id), client.from("bill_files").select("id").eq("id", file.id),
  ];

  for (const { data, error } of await Promise.all(reads(as(accountant)))) expect(JSON.stringify(data ?? error).length, JSON.stringify(error)).toBeGreaterThan(10);

  for (const [who, client] of [
    ["another company", as(its.stranger)], ["a member", as(its.colleague)], ["a visitor", visitor],
  ] as const) {
    for (const { data } of await Promise.all(reads(client))) {
      expect(JSON.stringify(data ?? []), who).not.toMatch(new RegExp(`${id}|${bolts}|${paid.id}|${file.id}|HIDDEN|Rayong`, "i"));
    }
    for (const write of [
      client.rpc("save_bill", { request: randomUUID(), bill: null, known: null, files: [], says: { supplier_id: bolts, number: "x", billed_on: "2027-01-01", total: "1.00", kind: "goods" } }),
      client.rpc("pay_bills", { request: randomUUID(), says: { supplier_id: bolts, paid_on: "2027-01-02", amount: "1.00", withheld: "0.00", lines: [{ id, amount: "1.00", withheld: "0.00" }] } }),
      client.rpc("add_bill_file", { path: `${its.orgId}/${randomUUID()}.pdf`, file_name: "x", kind: "pdf", sha256: "cd".repeat(32) }),
      client.rpc("add_payment_file", { payment: paid.id, kind: "slip", path: `${its.orgId}/${randomUUID()}.pdf` }),
    ]) {
      expect((await write).error?.code, who).toMatch(/^(42501|23502|23514)$/);
    }
    for (const change of [
      client.rpc("undo_bill_payment", { payment: paid.id, why: "x" }), client.rpc("cancel_bill", { bill: id, known: 1, why: "x" }),
      client.rpc("remove_bill_file", { file: waits.id }), client.rpc("set_bill_file_read", { file: waits.id, says: {}, why: null }),
    ]) {
      const { data, error } = await change;

      expect(error?.code ?? data.answer, who).toMatch(/^(42501|not_found)$/);
    }
    expect((await client.storage.from("bill-files").download(file.path)).error, who).not.toBeNull();
    await client.storage.from("bill-files").remove([waits.path]);
  }

  expect((await service.storage.from("bill-files").download(waits.path)).error).toBeNull();
  expect((await as(its.owner).rpc("bill_orders", { supplier: bolts })).data).toEqual([]);
  expect((await service.from("suppliers").select("id").eq("org_id", its.otherOrgId)).data).toEqual([]);
});
