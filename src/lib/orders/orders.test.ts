import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { paperFile } from "@/lib/papers/file";
import { paperDate } from "@/lib/papers/paper";
import { createServiceClient } from "@/lib/supabase/service-client";
import type { SessionCookieStore } from "@/lib/supabase/session-client";
import { saveSupplier, type TypedSupplier } from "@/lib/suppliers/details";
import { clientSide, orderOrg, type OrderOrg } from "@/test/order-org";
import { pdfPages } from "@/test/pdf-text";

import { requestOrders } from "./current";
import { loadOrder, type OrderView } from "./load";
import { isFilledIn, namesTheClient, orderFigures, orderPaper } from "./paper";
import { deleteDraftOrder, saveOrder, sendOrder } from "./save";
import type { TypedOrder } from "./terms";

/** A Purchase Order from the won Items to sent, through what the screen calls. */

const jar = vi.hoisted(() => ({ current: null as unknown }));

vi.mock("@/i18n/locale", () => ({ getLocale: async () => "en" }));
vi.mock("next/headers", () => ({
  cookies: async () => jar.current,
  headers: async () => new Headers(),
}));

const at = new Date("2027-01-12T03:00:00Z");
let its: OrderOrg;

beforeAll(async () => {
  its = await orderOrg();
});
afterAll(() => its?.clean());

const load = (item: number, store: SessionCookieStore = its.owner) =>
  loadOrder({ tenderId: its.tenderId, asked: { item: its.items[item - 1] }, at }, store);

const typedOn = ({ terms, lines }: OrderView, prices: Record<number, string> = {}): TypedOrder => ({
  ...terms,
  lines: lines.map(({ itemId, quantity, unitPrice }, index) => ({
    itemId,
    quantity: String(quantity ?? ""),
    unitPrice: prices[index] ?? String(unitPrice),
  })),
});

function filledIn(lines: OrderView["lines"]) {
  if (!isFilledIn(lines)) throw new Error("a line has no quantity");

  return lines;
}

const paperOf = ({ says, lines, terms, order, ...head }: OrderView) =>
  orderPaper(says, filledIn(lines), terms, { ...head, number: order?.number ?? null });

/** What the page of this order sends with what was typed on it. */
const askedOf = ({ order, mark, source }: OrderView, typed: TypedOrder) => ({
  tenderId: its.tenderId,
  draft: order && { id: order.id, version: order.version },
  shown: mark,
  source,
  typed,
  at,
});
const queryOf = ({ order, mark }: OrderView) => `shown=${mark}&version=${order!.version}`;

async function download(store: SessionCookieStore, orderId: string, asked: string) {
  const { GET } = await import("@/app/(app)/tenders/[id]/order/[orderId]/route");

  jar.current = store;

  return GET(new Request(`http://localhost/?${asked}`), {
    params: Promise.resolve({ id: its.tenderId, orderId }),
  });
}

const real = globalThis.fetch;
const failing = (what: string) =>
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) =>
    String(input instanceof Request ? input.url : input).includes(what)
      ? new Response(JSON.stringify({ message: "no answer" }), { status: 500 })
      : real(input, init),
  );

describe("a purchase order", () => {
  it("is filled in from the chosen price, in the supplier's currency and words", async () => {
    expect(await requestOrders(its.tenderId, its.owner)).toEqual({
      toOrder: [
        ["Thana Tools", "THB", [1, 4], "6550.00"],
        ["Bangna Belts", "THB", [2], "5040.00"],
        ["Ningbo Hengli Blades", "CNY", [3], "1160.00"],
        ["Rung Rueang Parts", "THB", [5], "7800.00"],
      ].map(([supplier, currency, items, total]) => ({
        supplier, currency, total, items: (items as number[]).map((item) => its.items[item - 1]),
      })),
      withoutPrice: [],
      orders: [],
      isUnread: false,
    });

    // The page warns of the name on the request, and of the one on the client's papers.
    await createServiceClient().from("clients").insert({
      org_id: its.orgId, name: "laem chabang packaging", legal_name: "LCP Works Co., Ltd.",
    }).throwOnError();

    const view = (await load(3))!;
    const paper = paperOf(view);

    expect(view.clientNames.sort()).toEqual(["LCP Works Co., Ltd.", "Laem Chabang Packaging"]);
    expect(view).toMatchObject({
      order: null, currency: "CNY", terms: { vat: "none", deliverBy: "2027-01-22" },
    });
    expect(paper).toMatchObject({
      lines: [{ name: "Pressure roller, 42 mm", instead: null, price: "145.00" }],
      total: { amount: "CNY 1,160.00" },
      inWords: null,
    });
    expect(paper.totals.map(({ label }) => label.en)).toEqual(["Subtotal"]);
  });

  it("goes to the supplier with a changed price, and with nothing of the client", async () => {
    const details: TypedSupplier = {
      name: "Thana Tools", otherName: "", sells: "", chat: "", chatIs: null, chatBefore: { lineId: "", wechatId: "" }, goodToKnow: "", country: "",
      legalName: "Thana Tools Co., Ltd.", address: "99/2 Sample Road, Bangkok 10000",
      taxNumber: "0-0000-00000-00-0", branch: "", contactPerson: "Somchai Sample",
      phone: "02 000 0000", email: "sales@example.test",
    };
    const first = (await load(1))!;
    const correct = async (version: number, typed = details) =>
      (await saveSupplier({ known: { id: first.supplier!.id, version }, typed, sure: true }, its.owner)).status;

    expect(await correct(1)).toBe("saved");
    // Somebody whose page is older does not write over it.
    expect(await correct(1)).toBe("changed");

    const service = createServiceClient();
    const saved = async () => [
      (await service.from("quotes").select("*").eq("id", its.quotes[3]).single()).data,
      (await service.from("tender_items").select("*").eq("id", its.items[3]).single()).data,
    ];
    const before = await saved();
    const typed = { ...typedOn(first, { 1: "92.00" }), supplierReference: "TT-0000", deliveryPlace: "Our head office", note: "Pay in 30 days" };
    const result = await saveOrder(askedOf((await load(1))!, typed), its.owner);

    if (!result.ok) throw new Error(result.reason);

    const draft = (await load(4))!;
    const figures = orderFigures(filledIn(draft.lines), { ...draft.terms, vatRate: draft.vatRate });
    const paper = paperOf(draft);

    expect(draft.order?.id).toBe(result.id);
    expect(draft.terms).toMatchObject({ note: typed.note, deliveryPlace: typed.deliveryPlace });
    expect(draft.lines[1]).toMatchObject({ offered: 95, unitPrice: 92 });
    expect(figures).toMatchObject({ subtotal: "6460.00", vat: "452.20", total: "6912.20" });
    expect(paper.inWords).toBe("หกพันเก้าร้อยสิบสองบาทยี่สิบสตางค์");
    expect(await saved()).toEqual(before);

    const file = await download(its.owner, result.id, queryOf(draft));
    const bytes = new Uint8Array(await file.arrayBuffer());
    const said = pdfPages(bytes).join("\n");
    // The properties are written as they are, or as two bytes a letter.
    const raw = Buffer.from(bytes).toString("latin1").replaceAll("\0", "");

    expect(file.headers.get("Content-Disposition")).toBe(
      `attachment; filename="${draft.order!.number}.pdf"`,
    );
    for (const word of [
      draft.order!.number, "Thana Tools Co., Ltd.", "Mali Chen", paperDate(draft.date), "22/01/2027",
      "TT-0000", "Our head office", "92.00", "6,912.20 บาท",
    ]) {
      expect(said).toContain(word);
    }
    for (const word of [...clientSide, "95.00", "Margin", "Somchai"]) {
      // Without the spaces, as words that turn to a new line are two pieces.
      expect(said.replace(/\s/g, "")).not.toContain(word.replace(/\s/g, ""));
      expect(raw).not.toContain(word);
    }

    expect((await download(its.owner, result.id, `shown=old&version=${draft.order!.version}`)).status).toBe(409);
    for (const store of [its.colleague, its.stranger]) {
      expect(await load(1, store)).toBeNull();
      expect((await download(store, result.id, queryOf(draft))).status).toBe(404);
    }

    expect(await sendOrder(askedOf(draft, typed), its.owner)).toEqual({ ok: true });
    // The next one to this supplier begins without them.
    expect(
      await loadOrder({ tenderId: its.otherTenderId, asked: { item: its.otherItem }, at }, its.owner),
    ).toMatchObject({ order: null, supplierName: "Thana Tools", terms: { note: "", deliveryPlace: "" } });

    // What is kept of the supplier goes on, and neither the paper nor the page follows it.
    const sent = async () => [(await load(1))!.supplierName, (await requestOrders(its.tenderId, its.owner))!.orders];
    const asItWent = await sent();

    expect(await correct(2, { ...details, name: "Another", legalName: "Another" })).toBe("saved");
    expect(paperOf((await load(1))!)).toEqual(paper);
    expect(await sent()).toEqual(asItWent);
    expect(await saveOrder(askedOf(draft, typed), its.owner)).toEqual({ ok: false, reason: "changed" });
    expect((await requestOrders(its.tenderId, its.owner))?.toOrder).toHaveLength(3);
  });

  it("goes out as the page had it, and not as another tab has changed it", async () => {
    const first = (await load(5))!;

    expect((await saveOrder(askedOf(first, typedOn(first)), its.owner)).ok).toBe(true);

    const untouched = (await load(5))!;
    const other = await saveOrder(askedOf(untouched, typedOn(untouched, { 0: "3800" })), its.owner);

    expect(other).toMatchObject({ ok: true, version: untouched.order!.version + 1 });
    for (const sign of ["", `&sign=${untouched.signMark}`]) {
      const refused = await download(its.owner, untouched.order!.id, `${queryOf(untouched)}${sign}`);

      expect(refused.status).toBe(409);
    }
    for (const write of [saveOrder, sendOrder]) {
      expect(await write(askedOf(untouched, typedOn(untouched)), its.owner)).toEqual({
        ok: false, reason: "changed",
      });
    }

    expect(
      await deleteDraftOrder({ tenderId: its.tenderId, draft: untouched.order }, its.owner),
    ).toEqual({ ok: false, reason: "changed" });

    const now = (await load(5))!;

    expect(now).toMatchObject({ order: { sentOn: null }, lines: [{ unitPrice: 3800 }] });
    expect((await download(its.owner, now.order!.id, queryOf(now))).status).toBe(200);
  });

  it("is not made for another quantity than the client asks for by now", async () => {
    const service = createServiceClient();
    const shown = (await load(3))!;
    const ask = async (table: "tender_items" | "quotes", id: string, values: object) =>
      expect((await service.from(table).update(values).eq("id", id)).error).toBeNull();

    for (const [table, id, wrong, right] of [
      ["tender_items", its.items[2], { quantity: 2 }, { quantity: 8 }],
      ["tender_items", its.items[2], { unit: "box" }, { unit: "piece" }],
      ["quotes", its.quotes[2], { lead_time_days: 60 }, { lead_time_days: 10 }],
    ] as const) {
      await ask(table, id, wrong);
      for (const write of [saveOrder, sendOrder]) {
        expect(await write(askedOf(shown, typedOn(shown)), its.owner)).toEqual({
          ok: false, reason: "changed",
        });
      }
      await ask(table, id, right);
    }
    expect((await load(3))!).toMatchObject({ order: null, mark: shown.mark });
  });

  it("is not made from another supplier or rate than the page showed", async () => {
    const service = createServiceClient();
    const correct = async (values: object) =>
      expect((await service.from("quotes").update(values).eq("id", its.quotes[2])).error).toBeNull();
    const shown = (await load(3))!;
    const { data: first } = await service.from("quotes").select("supplier_id").eq("id", its.quotes[2]).single();
    const { data: another } = await service.from("quotes").select("supplier_id").eq("id", its.quotes[1]).single();

    for (const [wrong, right] of [
      [another!, first!],
      [{ fx_rate_applied: 5.1 }, { fx_rate_applied: 4.944 }],
    ]) {
      await correct(wrong);
      for (const write of [saveOrder, sendOrder]) {
        expect(await write(askedOf(shown, typedOn(shown)), its.owner)).toMatchObject({
          ok: false, reason: "changed",
        });
      }
      // The Item is free, and the page that is read now offers it as it is.
      expect((await load(3))!).toMatchObject({ order: null });
      await correct(right);
    }

    // A draft of it does not go out at the old rate either.
    const saved = await saveOrder(askedOf((await load(3))!, typedOn(shown)), its.owner);

    expect(saved.ok).toBe(true);
    await correct({ fx_rate_applied: 5.1 });

    const draft = (await load(3))!;

    expect(draft.stands).toBe(false);
    expect((await download(its.owner, draft.order!.id, queryOf(draft))).status).toBe(409);
    expect(await sendOrder(askedOf(draft, typedOn(draft)), its.owner)).toMatchObject({
      ok: false, reason: "out_of_date", draft: { id: draft.order!.id },
    });
    await correct({ fx_rate_applied: 4.944 });
  });

  it("has forty Items on two pages, with the signatures beside the totals", async () => {
    const view = (await load(2))!;
    const lines = Array.from({ length: 40 }, () => view.lines[0]);
    const pages = pdfPages(
      await paperFile(paperOf({ ...view, lines }), { logo: null, signature: null, stamp: null }),
    );

    expect(pages).toHaveLength(2);
    expect(pages.map((page) => page.includes("Approved by"))).toEqual([false, true]);
    expect(pages.map((page) => page.includes("Subtotal"))).toEqual([false, true]);
    expect(pages.join().split("Rubber drive belt")).toHaveLength(41);
  });

  it("still names its supplier when every price of theirs is deleted", async () => {
    await createServiceClient().from("quotes").delete().eq("id", its.quotes[2]);

    const { orders, withoutPrice } = (await requestOrders(its.tenderId, its.owner))!;

    expect(withoutPrice).toEqual([]);

    expect(orders.map(({ supplier }) => supplier).sort()).toEqual([
      "Ningbo Hengli Blades", "Rung Rueang Parts", "Thana Tools",
    ]);

    // Without the draft the Item is still won, and waits for a price to be ordered at.
    const { order } = (await load(3))!;

    expect(await deleteDraftOrder({ tenderId: its.tenderId, draft: order }, its.owner)).toEqual({ ok: true });
    expect(await requestOrders(its.tenderId, its.owner)).toMatchObject({
      toOrder: [{ items: [its.items[1]] }], withoutPrice: [its.items[2]],
    });
  });

  it("does not take the client's count for a count of the supplier's unit", async () => {
    const items = createServiceClient().from("tender_items");
    const inUnit = (unit: string) => items.update({ unit }).eq("id", its.items[1]).throwOnError();

    await inUnit("box");

    const view = (await load(2))!;

    expect(view.lines).toMatchObject([
      { unit: "piece", quantity: null, asked: { quantity: 12, unit: "box" } },
    ]);
    for (const write of [saveOrder, sendOrder]) {
      expect(await write(askedOf(view, typedOn(view)), its.owner)).toEqual({
        ok: false, reason: "invalid_quantity",
      });
    }
    await inUnit("piece");
  });

  it("says which of its two reads failed, and shows the other", async () => {
    const whole = (await requestOrders(its.tenderId, its.owner))!;

    try {
      failing("/rpc/purchasing_now");
      expect(await requestOrders(its.tenderId, its.owner)).toEqual({
        toOrder: [], withoutPrice: [], orders: whole.orders, isUnread: true,
      });
      failing("/purchase_orders?");
      expect(await requestOrders(its.tenderId, its.owner)).toEqual({
        ...whole, orders: [], isUnread: true,
      });
    } finally {
      vi.restoreAllMocks();
    }
    expect(whole.orders.length * whole.toOrder.length).toBeGreaterThan(0);
  });

  it("is marked as sent after the day it was to be delivered", async () => {
    const view = (await load(2))!;
    const typed = { ...typedOn(view), deliverBy: "2027-01-12" };

    expect((await saveOrder(askedOf(view, typed), its.owner)).ok).toBe(true);

    const nextDay = { ...askedOf((await load(2))!, typed), at: new Date("2027-01-13T03:00:00Z") };

    // Another day that has passed is still no day to deliver by.
    expect(
      await sendOrder({ ...nextDay, typed: { ...typed, deliverBy: "2027-01-11" } }, its.owner),
    ).toEqual({ ok: false, reason: "invalid_date" });
    // The day is right, and is not called wrong where it could not be read or the page is old.
    try {
      failing("/purchase_orders?");
      expect(await sendOrder(nextDay, its.owner)).toEqual({ ok: false, reason: "failed" });
    } finally {
      vi.restoreAllMocks();
    }
    // Another tab puts another day on the draft, and back.
    const again = askedOf((await load(2))!, { ...typed, deliverBy: "2027-01-20" });
    const other = await saveOrder(again, its.owner);

    expect(await sendOrder(nextDay, its.owner)).toEqual({ ok: false, reason: "changed" });
    if (!other.ok) throw new Error(other.reason);

    const back = await saveOrder({ ...again, draft: other, typed }, its.owner);

    if (!back.ok) throw new Error(back.reason);
    expect(await sendOrder({ ...nextDay, draft: back }, its.owner)).toEqual({ ok: true });
  });
});

it("notices the client's name in the words for a supplier, however it is written", () => {
  const names = ["Laem Chabang Packaging", ""];

  expect(namesTheClient("Deliver to LAEM  CHABANG\npackaging, gate 2", names)).toBe(true);
  expect(namesTheClient("Deliver to our head office", names)).toBe(false);
});
