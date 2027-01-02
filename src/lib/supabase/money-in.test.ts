import { randomUUID } from "node:crypto";

import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from "vitest";

import { clearUnlinkedFiles } from "@/lib/accounting/unlinked-files";
import { invoiceFigures } from "@/lib/invoices/paper";
import { createServiceClient } from "@/lib/supabase/service-client";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";
import { invoiceOrg, issue, lineIds, savePo, type InvoiceOrg } from "@/test/invoice-org";
import { bringIn, invoiceOver, leftNow, numberOf, pay } from "@/test/money-in";

/** What the database itself holds a payment, its receipt and an old list to (ADR-0051). */

const service = createServiceClient();
const visitor = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  { auth: { persistSession: false } },
);
let its: InvoiceOrg;

beforeAll(async () => {
  its = await invoiceOrg();
});
afterAll(() => its?.clean());

const as = (store: SessionCookieStore) => createSessionClient(store);
const left = async (id: string) => (await leftNow(its.owner))[await numberOf(id)];
const answers = (asked: { data: { answer?: string } | null; error: { code: string } | null }[]) =>
  asked.map(({ data, error }) => error?.code ?? data?.answer).sort();
const receiptOf = async (payment: string) =>
  (await service.from("receipts").select("*").eq("payment_id", payment).maybeSingle()).data;
const payments = async () =>
  (await service.from("payments").select("id", { count: "exact", head: true }).eq("org_id", its.orgId)).count;

describe("a payment", () => {
  it("closes three invoices at once, and its receipt says all three", async () => {
    const ids = [
      await invoiceOver(its, its.lampWorks, 25_000),
      await invoiceOver(its, its.lampWorks, 18_000),
      await invoiceOver(its, its.lampWorks, 40_000),
    ];
    const { data } = await pay(
      its.owner, its.lampWorks,
      [{ id: ids[0], amount: "26750.00" }, { id: ids[1], amount: "19260.00" }, { id: ids[2], amount: "42800.00" }],
      { amount: "88810.00" },
    );

    expect(data).toMatchObject({ answer: "saved", number: "RC-2700001" });
    for (const id of ids) expect(await left(id)).toBeUndefined();

    const receipt = await receiptOf(data.id);

    expect(receipt).toMatchObject({
      number: "RC-2700001", received_on: "2027-01-02", amount: 88_810, withheld: 0, before_vat: 83_000, vat: 5_810,
      vat_rate: 700, client_name: "Siam Lamp Works Co., Ltd.", company_name_th: "บริษัท ตัวอย่างการค้า จำกัด",
    });
    expect(receipt!.lines).toEqual(await Promise.all(ids.map(async (id, index) => ({
      number: await numberOf(id), invoiced_on: "2027-01-02", amount: ["26750.00", "19260.00", "42800.00"][index],
    }))));
  });

  it("one satang short is not saved, and nor is one more than is left or on a day to come", async () => {
    const id = await invoiceOver(its, its.lampWorks, 25_000);
    const before = await payments();
    const line = [{ id, amount: "26750.00" }];

    expect((await pay(its.owner, its.lampWorks, line, { amount: "26749.99" })).data).toEqual({ answer: "not_equal" });
    expect((await pay(its.owner, its.lampWorks, [{ id, amount: "26750.01" }], { amount: "26750.01" })).data).toEqual({ answer: "too_much" });
    expect((await pay(its.owner, its.lampWorks, line, { amount: "26750.00" }, { paid_on: "2099-01-01" })).data).toEqual({ answer: "date_ahead" });
    // Nor for another client than its own.
    expect((await pay(its.owner, its.packaging, line, { amount: "26750.00" })).data).toEqual({ answer: "changed" });
    expect(await payments()).toBe(before);
    expect(await left(id)).toBe("26750.00");
  });

  it("with 3% held back closes the invoice, and the receipt is for all of it", async () => {
    const id = await invoiceOver(its, its.lampWorks, 25_000);
    const { data } = await pay(its.owner, its.lampWorks, [{ id, amount: "26750.00" }], { amount: "26000.00", withheld: "750.00" });

    expect(data.answer).toBe("saved");
    expect(await left(id)).toBeUndefined();
    expect(await receiptOf(data.id)).toMatchObject({ amount: 26_750, withheld: 750, before_vat: 25_000, vat: 1_750 });
  });

  it("of a part leaves the rest open, and the rest closes it", async () => {
    const id = await invoiceOver(its, its.lampWorks, 25_000);
    const first = await pay(its.owner, its.lampWorks, [{ id, amount: "10000.00" }], { amount: "10000.00" });

    expect(await left(id)).toBe("16750.00");
    // Which part of it is VAT, nobody has said.
    expect(await receiptOf(first.data.id)).toMatchObject({ amount: 10_000, before_vat: null, vat: null });
    expect((await pay(its.owner, its.lampWorks, [{ id, amount: "16750.00" }], { amount: "16750.00" })).data.answer).toBe("saved");
    expect(await left(id)).toBeUndefined();
  });

  it("is refused to the second of two people who pay the last rest at once", async () => {
    const id = await invoiceOver(its, its.lampWorks, 25_000);
    const all = [{ id, amount: "26750.00" }];
    const tried = await Promise.all([
      pay(its.owner, its.lampWorks, all, { amount: "26750.00" }),
      pay(its.accountant, its.lampWorks, all, { amount: "26750.00" }),
    ]);

    expect(answers(tried)).toEqual(["saved", "too_much"]);
  });

  it("is saved once when the same save is sent twice, at once or later", async () => {
    const id = await invoiceOver(its, its.lampWorks, 25_000);
    const before = (await payments())!;
    const request = randomUUID();
    const send = () => pay(its.owner, its.lampWorks, [{ id, amount: "5000.00" }], { amount: "5000.00" }, { request });
    const sent = [...(await Promise.all([send(), send()])), await send()];

    expect(answers(sent)).toEqual(["already", "already", "saved"]);
    expect(new Set(sent.map(({ data }) => data.id)).size).toBe(1);
    expect(await payments()).toBe(before + 1);
    expect(await left(id)).toBe("21750.00");
  });

  it("is held to what is left, to its money and to what it said, also straight in the database", async () => {
    const id = await invoiceOver(its, its.lampWorks, 25_000);
    const { data } = await pay(its.owner, its.lampWorks, [{ id, amount: "20000.00" }], { amount: "20000.00" });
    const row = {
      org_id: its.orgId, created_by_user_id: its.ownerId, client_id: its.lampWorks, paid_on: "2027-01-02",
      amount: 100, request_id: randomUUID(),
    };
    const line = { org_id: its.orgId, payment_id: data.id, tax_invoice_id: id };

    // A payment without lines, a line that is too much, and one that its payment has no money for.
    expect((await service.from("payments").insert(row)).error?.message).toBe("the money and the invoices differ");
    const other = await invoiceOver(its, its.lampWorks, 100);
    expect((await service.from("payment_lines").insert({ ...line, tax_invoice_id: other, amount: 107.01 })).error?.message).toBe("more than is left on the invoice");
    expect((await service.from("payment_lines").insert({ ...line, tax_invoice_id: other, amount: 107 })).error?.message).toBe("the money and the invoices differ");

    const receipt = await receiptOf(data.id);

    for (const [table, match, change] of [
      ["payments", { id: data.id }, { amount: 1 }],
      ["payment_lines", { payment_id: data.id }, { amount: 1 }],
      ["receipts", { id: receipt!.id }, { number: "RC-1" }],
    ] as const) {
      expect((await service.from(table).update(change).match(match)).error?.code, table).toBe("42501");
      expect((await service.from(table).delete().match(match)).error?.code, table).toBe("42501");
    }
    expect(await receiptOf(data.id)).toEqual(receipt);
  });

  it("undone with a reason opens the invoice, cancels the receipt and keeps its number", async () => {
    const id = await invoiceOver(its, its.lampWorks, 25_000);
    const paid = async () => (await pay(its.owner, its.lampWorks, [{ id, amount: "26750.00" }], { amount: "26750.00" })).data;
    const first = await paid();
    const undo = (why: string) => as(its.owner).rpc("undo_payment", { payment: first.id, why });

    expect((await undo(" ")).error?.code).toBe("23514");
    expect((await undo("ลูกค้ารายอื่นโอนมา")).data).toEqual({ answer: "undone" });
    expect(await left(id)).toBe("26750.00");
    expect((await undo("อีกครั้ง")).data).toEqual({ answer: "already" });

    const listed = (await as(its.owner).rpc("money_received", { skip: 0 })).data as { id: string }[];

    expect(listed.find((row) => row.id === first.id)).toMatchObject({
      undone_why: "ลูกค้ารายอื่นโอนมา", receipt: { number: first.number },
    });

    const again = await paid();

    expect(again.answer).toBe("saved");
    expect(Number(again.number.slice(-5))).toBe(Number(first.number.slice(-5)) + 1);
  });
});

describe("a receipt", () => {
  it("has a number of its own when two are made in the same second", async () => {
    const ids = await Promise.all([its.lampWorks, its.packaging].map((client) => invoiceOver(its, client, 100)));
    const made = await Promise.all([
      pay(its.owner, its.lampWorks, [{ id: ids[0], amount: "107.00" }], { amount: "107.00" }),
      pay(its.accountant, its.packaging, [{ id: ids[1], amount: "107.00" }], { amount: "107.00" }),
    ]);
    const [low, high] = made.map(({ data }) => Number(data.number.slice(-5))).sort((a, b) => a - b);

    expect(high).toBe(low + 1);
  });

  it("is not made of other details than the page showed, and then no number is taken", async () => {
    const id = await invoiceOver(its, its.lampWorks, 100);
    const next = async () => (await as(its.owner).rpc("offered_receipt_number", { day: "2027-01-02" })).data;
    const before = await next();

    expect((await pay(its.owner, its.lampWorks, [{ id, amount: "107.00" }], { amount: "107.00" }, { shown: "old" })).data).toEqual({ answer: "changed" });
    expect(await next()).toBe(before);
    expect((await pay(its.owner, its.lampWorks, [{ id, amount: "107.00" }], { amount: "107.00" }, { receipt: false })).data).toMatchObject({ answer: "saved", number: null });
    expect(await next()).toBe(before);
  });
});

it("an invoice comes to the same here as on its paper, to the satang", async () => {
  const goods = [[3, 33.335], [0.333, 99.99], [7, 1.005]] as const;
  const po = (await savePo(its.owner, its.packaging, `PO-${randomUUID().slice(0, 8)}`, goods.map(
    ([quantity, price]) => ["", "", "น็อต", "", "ชุด", quantity, price] as const,
  ))).data.id as string;
  const lines = await lineIds(po);
  const { data } = await issue(its.owner, po, Object.fromEntries(goods.map(([quantity], index) => [lines[index], quantity])));

  expect(await left(data.id)).toBe(invoiceFigures(goods.map(([quantity, unitPrice]) => ({ quantity, unitPrice })), 700).total);
});

describe("an old list", () => {
  it("gives a paid row its payment and no receipt, and adds nothing the second time", async () => {
    const rows = [
      { client_id: its.packaging, number: "INV-2612001", total: "19260.00", paid: "19260.00", paid_on: "2026-12-28" },
      { client_id: its.packaging, number: "INV-2612002", total: "10700.00", paid: "10700.00", paid_on: null },
      { client_id: its.packaging, number: "INV-2612003", total: "35010.40", invoiced_on: "2026-12-10" },
    ];
    const first = (await bringIn(its.accountant, rows)).data;

    expect(first).toMatchObject({ answer: "imported", added: 3, known: [], ours: [] });
    expect((await bringIn(its.accountant, rows)).data).toMatchObject({ added: 0, known: [2, 3, 4], id: null });
    expect(await leftNow(its.owner)).toMatchObject({ "INV-2612003": "35010.40" });
    expect(Object.keys(await leftNow(its.owner))).not.toContain("INV-2612001");

    const { data } = await service.from("payments").select("id, paid_on, amount, receipts(id)").eq("import_batch_id", first.id).order("amount");

    expect(data).toMatchObject([{ paid_on: null, amount: 10_700, receipts: null }, { paid_on: "2026-12-28", amount: 19_260, receipts: null }]);

    // Due after the client's own days, and paid later like any other, without a receipt.
    const open = (await as(its.owner).rpc("payment_form", { client: its.packaging })).data.open.find(
      (row: { number: string }) => row.number === "INV-2612003",
    );

    expect(open).toMatchObject({ imported: true, due_on: "2027-01-09", before_vat: "32720.00" });
    const line = [{ id: open.id, amount: "35010.40" }];

    expect((await pay(its.owner, its.packaging, line, { amount: "35010.40" })).data).toEqual({ answer: "no_receipt" });
    expect((await pay(its.owner, its.packaging, line, { amount: "35010.40" }, { receipt: false })).data.answer).toBe("saved");

    const undo = await as(its.owner).rpc("undo_import", { batch: first.id, why: "ผิดไฟล์" });

    expect(undo.data).toEqual({ answer: "touched" });
  });

  it("passes over a number of another client, and says of a save sent again what went in then", async () => {
    const row = { client_id: its.packaging, number: "INV-2609001", total: "100.00" };
    const request = randomUUID();

    expect((await bringIn(its.owner, [row], { request })).data).toMatchObject({ answer: "imported", added: 1, theirs: [] });
    expect(
      (await bringIn(its.owner, [{ ...row, client_id: its.lampWorks, number: "inv-2609001" }, { ...row, number: "INV-2609002" }])).data,
    ).toMatchObject({
      added: 1, known: [], theirs: [2], used: expect.arrayContaining([{ number: "inv-2609001", client_id: its.packaging }]),
    });
    expect(
      (await bringIn(its.owner, [row, { ...row, number: "INV-2609003" }], { request })).data,
    ).toMatchObject({ answer: "already", added: 1, used: [{ number: "inv-2609001", client_id: its.packaging }] });
  });

  it("keeps its numbers from being issued again, and frees them when it is undone", async () => {
    const po = (await savePo(its.owner, its.lampWorks, `PO-${randomUUID().slice(0, 8)}`, [["", "", "น็อต", "", "ชุด", 9, 1]])).data.id as string;
    const [line] = await lineIds(po);
    const days = { invoiced_on: "2026-11-05", due_on: "2026-11-05" };
    const old = { client_id: its.lampWorks, number: "INV-2611007", total: "100.00", paid: "100.00", paid_on: "2026-12-01", invoiced_on: "2026-11-02" };
    const batch = (await bringIn(its.owner, [old])).data.id;
    const next = async () => (await as(its.owner).rpc("next_invoice_number", { day: "2026-11-05" })).data;

    expect((await issue(its.owner, po, { [line]: 1 }, { ...days, number: "inv-2611007" })).data.answer).toBe("number_used");
    expect(await next()).toBe("INV-2611008");
    expect((await as(its.owner).rpc("invoice_numbers_used", { numbers: ["INV-2611007"] })).data).toEqual([{ number: "inv-2611007", client_id: its.lampWorks }]);

    expect((await as(its.owner).rpc("undo_import", { batch, why: "ผิดไฟล์" })).data).toEqual({ answer: "undone" });
    expect(await next()).toBe("INV-2611001");
    expect((await issue(its.owner, po, { [line]: 1 }, { ...days, number: "INV-2611007" })).data.answer).toBe("issued");
    // And the other way: a number that was issued here comes in with no list.
    expect((await bringIn(its.owner, [old])).data).toMatchObject({ added: 0, ours: [2] });
  });
});

it("another company, a member and a visitor get nothing of it, and the accountant all", async () => {
  const id = await invoiceOver(its, its.lampWorks, 100);
  const path = `${its.orgId}/${randomUUID()}.pdf`;
  const pdf = new Blob(["%PDF-1.4 sample"], { type: "application/pdf" });
  const line = [{ id, amount: "107.00" }];

  expect((await as(its.accountant).storage.from("payment-files").upload(path, pdf)).error).toBeNull();
  const paid = (await pay(its.accountant, its.lampWorks, line, { amount: "107.00" }, { files: [{ kind: "slip", path }] })).data;
  const batch = (await bringIn(its.accountant, [{ client_id: its.lampWorks, number: "INV-2610001", total: "1.00" }])).data.id;

  expect(paid.answer).toBe("saved");

  const reads = (client: ReturnType<typeof as>) => [
    client.rpc("money_in"), client.rpc("payment_form", { client: its.lampWorks }),
    client.rpc("payment_now", { payment: paid.id }), client.rpc("money_received", { skip: 0 }),
    client.rpc("import_start"), client.rpc("invoice_numbers_used", { numbers: ["INV-2610001"] }),
    client.from("payments").select("id").eq("id", paid.id), client.from("receipts").select("id").eq("payment_id", paid.id),
    client.from("imported_invoices").select("id").eq("org_id", its.orgId),
  ];

  for (const { data } of await Promise.all(reads(as(its.accountant)))) expect(JSON.stringify(data).length).toBeGreaterThan(10);

  for (const [who, client] of [
    ["another company", as(its.stranger)], ["a member", as(its.colleague)], ["a visitor", visitor],
  ] as const) {
    for (const { data } of await Promise.all(reads(client))) {
      expect(JSON.stringify(data ?? []), who).not.toMatch(new RegExp(`${paid.id}|${its.lampWorks}|INV-2610001|Siam`, "i"));
    }
    for (const write of [
      client.rpc("save_payment", {
        request: randomUUID(), shown: "", says: { client_id: its.lampWorks, lines: line, paid_on: "2027-01-02", amount: "107.00", withheld: "0.00", receipt: false },
      }),
      client.rpc("add_payment_file", { payment: paid.id, kind: "slip", path: `${its.orgId}/${randomUUID()}.pdf` }),
      client.rpc("import_invoices", { request: randomUUID(), says: { file_name: "x", waiting: 0, columns: {} }, listed: [{ row: 1, client_id: its.lampWorks, number: "INV-1", invoiced_on: "2026-12-01", total: "1.00" }] }),
    ]) {
      expect((await write).error?.code, who).toBe("42501");
    }
    for (const undo of [
      client.rpc("undo_payment", { payment: paid.id, why: "x" }), client.rpc("undo_import", { batch, why: "x" }),
    ]) {
      const { data, error } = await undo;

      expect(error?.code ?? data.answer, who).toMatch(/^(42501|not_found)$/);
    }
    expect((await client.storage.from("payment-files").download(path)).error, who).not.toBeNull();
  }

  // With a payment, a file stays, whoever of the company asks.
  await as(its.accountant).storage.from("payment-files").remove([path]);
  expect((await as(its.accountant).storage.from("payment-files").download(path)).error).toBeNull();
  await service.storage.from("payment-files").remove([path]);
});

it("a paper is with a payment or cleared, and never both, in whatever order it is asked for", async () => {
  const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });

  onTestFinished(() => sql.end());

  const store = as(its.accountant).storage.from("payment-files");
  const uploaded = async (age: string) => {
    const path = `${its.orgId}/${randomUUID()}.pdf`;

    expect((await store.upload(path, new Blob(["%PDF-1.4 sample"], { type: "application/pdf" }))).error).toBeNull();
    await sql`update storage.objects set created_at = now() - ${age}::interval where name = ${path}`;

    return path;
  };
  const isThere = async (path: string) => (await service.storage.from("payment-files").exists(path)).data;
  const [fresh, almost, late, gone] = [
    await uploaded("1 minute"), await uploaded("6 days 23 hours"), await uploaded("7 days 1 hour"), await uploaded("8 days 1 hour"),
  ];
  const line = [{ id: await invoiceOver(its, its.lampWorks, 100), amount: "107.00" }];
  const save = (path: string) =>
    pay(its.accountant, its.lampWorks, line, { amount: "107.00" }, { files: [{ kind: "slip", path }] });

  // Nobody takes one away while another tab may be saving it.
  await store.remove([fresh, almost]);
  expect(await isThere(fresh)).toBe(true);

  const missing = `${its.orgId}/${randomUUID()}.pdf`;

  for (const path of [missing, late, gone]) expect((await save(path)).data).toEqual({ answer: "file_gone" });
  expect(await left(line[0].id)).toBe("107.00");

  const { id } = (await save(almost)).data;
  const add = (path: string) => as(its.owner).rpc("add_payment_file", { payment: id, kind: "certificate", path });

  for (const path of [missing, late, gone]) expect((await add(path)).data).toEqual({ answer: "file_gone" });
  expect((await add(fresh)).data).toEqual({ answer: "saved" });
  await sql`update storage.objects set created_at = now() - interval '1 year' where name = ${almost}`;

  const unlinked = await uploaded("1 minute");

  // The daily run of another test may have been first.
  expect((await clearUnlinkedFiles()).cleared).not.toBeNull();
  expect(await Promise.all([fresh, almost, late, gone, unlinked].map(isThere))).toEqual([true, true, true, false, true]);

  // Nothing is added to one that was undone.
  expect((await as(its.owner).rpc("undo_payment", { payment: id, why: "ผิดใบ" })).data).toEqual({ answer: "undone" });
  expect((await add(unlinked)).error?.code).toBe("42501");

  await service.storage.from("payment-files").remove([fresh, almost, late, unlinked]);
});
