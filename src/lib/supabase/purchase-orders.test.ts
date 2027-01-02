import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createServiceClient } from "@/lib/supabase/service-client";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";
import { clientSide, orderOrg, saveOrder, sendOrder, type OrderOrg } from "@/test/order-org";

/** What the database itself holds a Purchase Order to (ADR-0042, ADR-0048), past every screen. */

const service = createServiceClient();
let its: OrderOrg;

beforeAll(async () => {
  its = await orderOrg();
});
afterAll(() => its?.clean());

const ask = async (store: SessionCookieStore, name: string, args: object) =>
  (await createSessionClient(store).rpc(name, args)).data;
const purchasing = async (store = its.owner) =>
  (await ask(store, "purchasing_now", { tender: its.tenderId }))?.groups ?? null;
const orderNow = (id: string, store = its.owner) =>
  ask(store, "purchase_order_now", { purchase_order: id });
/** What a save was answered with. */
const idOf = ({ data }: { data: { id: string } | null }) => data!.id;
const row = async (id: string) =>
  (
    await service
      .from("purchase_orders")
      .select("*, lines:purchase_lines!purchase_lines_purchase_order_id_fkey(*)")
      .eq("id", id)
      .single()
  ).data!;
/** What was offered, chosen, costed and sold. */
const upstream = async () => [
  (await service.from("quotes").select("*").eq("org_id", its.orgId).order("id")).data,
  (await service.from("tender_items").select("*").eq("org_id", its.orgId).order("id")).data,
];

describe("what goes on an order", () => {
  it("is only a won Item of this supplier, in this currency, whoever writes it", async () => {
    const [blade, belt, roller, spring, , sensor] = its.items;
    const before = await purchasing();

    expect(before.map(({ supplier }: { supplier: string }) => supplier)).toEqual([
      "Thana Tools", "Bangna Belts", "Ningbo Hengli Blades", "Rung Rueang Parts",
    ]);

    await service.from("tender_items").update({ outcome: "lost" }).eq("id", belt);
    // Lost, without a price, another request's, and beside another supplier's.
    for (const lines of [[belt], [sensor], [its.otherItem], [blade, roller]]) {
      const { error } = await saveOrder(its, lines.map((item) => [item, 1, 1]));

      expect(error?.code).toBe("23514");
    }
    await service.from("tender_items").update({ outcome: "won" }).eq("id", belt);

    const order = idOf(await saveOrder(its, [[blade, 20, 185], [spring, 30, 95]]));
    const line = { org_id: its.orgId, tender_id: its.tenderId, purchase_order_id: order, line: 3 };

    for (const item of [belt, roller, sensor, its.otherItem]) {
      expect(
        (await service.from("purchase_lines").insert({ ...line, tender_item_id: item })).error?.code,
      ).toBe("23514");
    }
    for (const write of [
      createSessionClient(its.owner).from("purchase_lines").insert({ ...line, tender_item_id: spring }),
      createSessionClient(its.owner).from("purchase_lines").update({ unit_price: 1 }).eq("purchase_order_id", order),
      createSessionClient(its.owner).from("purchase_orders").update({ sent_at: "2027-01-01" }).eq("id", order),
    ]) {
      expect((await write).error?.code).toBe("42501");
    }

    // A deleted draft gives its Item back.
    await createSessionClient(its.owner).from("purchase_orders").delete().eq("id", order);
    expect(await purchasing()).toEqual(before);
  });

  it("is ordered once, when two tabs save at the same moment", async () => {
    const lines: Parameters<typeof saveOrder>[1] = [[its.items[0], 20, 185], [its.items[3], 30, 95]];
    const saved = await Promise.all([saveOrder(its, lines), saveOrder(its, lines)]);

    expect(saved.map(({ error }) => error?.code ?? "saved").sort()).toEqual(["23505", "saved"]);

    const order = idOf(saved.find(({ error }) => error === null)!);

    expect((await row(order)).lines).toHaveLength(2);
    await createSessionClient(its.owner).from("purchase_orders").delete().eq("id", order);
  });

  it("gets two numbers, when two orders are saved at the same moment", async () => {
    const saved = await Promise.all([
      saveOrder(its, [[its.items[1], 12, 420]]),
      saveOrder(its, [[its.otherItem, 4, 50]], { tender: its.otherTenderId }),
    ]);

    expect(saved.map(({ error }) => error)).toEqual([null, null]);

    const [one, other] = await Promise.all(saved.map((answer) => row(idOf(answer))));
    const day = `PO${String(one.ordered_on).replaceAll("-", "")}`;

    expect(one.number).toMatch(new RegExp(`^${day}\\d{4}$`));
    expect(Math.abs(Number(one.number.slice(2)) - Number(other.number.slice(2)))).toBe(1);
  });

  it("is raised only on a plan with purchasing, and stays readable without", async () => {
    await service.from("orgs").update({ plan_id: "free" }).eq("id", its.orgId);

    try {
      expect(await purchasing()).toEqual([]);

      const { error } = await saveOrder(its, [[its.items[4], 2, 3900]]);

      expect(error?.message).toContain("plan");
      expect(
        (await createSessionClient(its.owner).from("purchase_orders").select("id")).data,
      ).toHaveLength(2);
    } finally {
      await service.from("orgs").update({ plan_id: "paid" }).eq("id", its.orgId);
    }
  });
});

describe("a sent order", () => {
  it("is kept as it was sent, and nothing it came from is touched", async () => {
    const before = await upstream();
    const [blade, , , spring] = its.items;
    const order = idOf(await saveOrder(its, [[blade, 20, 185], [spring, 30, 95]]));
    const typed: Parameters<typeof saveOrder>[1] = [[blade, 20, 185], [spring, 30, 92]];
    const send = async (asked = {}) => (await sendOrder(its, typed, { order, ...asked })).data?.answer;

    await saveOrder(its, typed, { order });
    expect(await upstream()).toEqual(before);

    // A win taken back since, and then an old page.
    await service.from("tender_items").update({ outcome: "lost" }).eq("id", spring);
    expect(await send()).toBe("out_of_date");
    await service.from("tender_items").update({ outcome: "won" }).eq("id", spring);
    // The rate alone is corrected, and then put back.
    await service.from("quotes").update({ fx_rate_applied: 1.01 }).eq("id", its.quotes[3]);
    expect(await send()).toBe("out_of_date");
    await service.from("quotes").update({ fx_rate_applied: 1 }).eq("id", its.quotes[3]);
    expect(await send({ shown: "another mark" })).toBe("changed");
    expect(await send()).toBe("sent");
    expect((await sendOrder(its, typed, { order })).error?.code).toBe("40001");

    const kept = await row(order);

    expect(kept).toMatchObject({ buyer_name: "Mali Chen", supplier_name: "Thana Tools" });
    expect(kept.lines).toMatchObject([
      { product_name: "Cutting blade, 120 mm", offered_price: 185, unit_price: 185 },
      { product_name: "Tape head spring set", offered_price: 95, unit_price: 92, quote_id: its.quotes[3] },
    ]);
    for (const word of clientSide) expect(JSON.stringify(kept)).not.toContain(word);

    expect((await saveOrder(its, [[blade, 1, 1], [spring, 1, 1]], { order })).error?.code).toBe("40001");

    // Through a session, and past it.
    for (const client of [createSessionClient(its.owner), service]) {
      await client.from("purchase_orders").update({ note: "x" }).eq("id", order);
      await client.from("purchase_orders").delete().eq("id", order);
      await client.from("purchase_lines").update({ unit_price: 1 }).eq("purchase_order_id", order);
      await client.from("purchase_lines").delete().eq("purchase_order_id", order);
      await client.from("tenders").delete().eq("id", its.tenderId);
    }
    expect(await row(order)).toEqual(kept);

    // The price it came from may still be deleted, and only the pointer goes with it.
    await service.from("quotes").delete().eq("id", its.quotes[3]);
    expect((await row(order)).lines[1]).toEqual({ ...kept.lines[1], quote_id: null });
  });
});

describe("an order is its Owner's", () => {
  it("and another company gets nothing, and a colleague only the line from their own price", async () => {
    const { data: orders } = await service.from("purchase_orders").select("id").eq("org_id", its.orgId);
    const [{ purchase_order_id: theirs }] = (
      await service.from("purchase_lines").select("purchase_order_id").eq("quote_id", its.quotes[0])
    ).data!;

    expect(orders).toHaveLength(3);

    for (const [who, store, reads] of [
      ["colleague", its.colleague, [theirs]],
      ["stranger", its.stranger, []],
    ] as const) {
      const client = createSessionClient(store);

      expect((await client.from("purchase_orders").select("id")).data, who).toEqual(
        reads.map((id) => ({ id })),
      );
      expect((await client.from("purchase_lines").select("product_name")).data, who).toEqual(
        reads.map(() => ({ product_name: "Cutting blade, 120 mm" })),
      );
      expect(await purchasing(store), who).toBeNull();
      expect((await saveOrder(its, [[its.items[4], 2, 1]], { store })).error?.code, who).toBe("42501");

      for (const { id } of orders!) {
        expect(await orderNow(id, store), who).toBeNull();
        expect(
          (await sendOrder(its, [[its.items[4], 2, 1]], { store, order: id })).error?.code, who,
        ).toBe("42501");
        expect(
          (await client.from("purchase_orders").delete().eq("id", id).select("id")).data, who,
        ).toEqual([]);
      }

      // The colleague sees this supplier, and does not write what its papers say.
      expect(
        (await client.from("suppliers").update({ legal_name: "x" }).eq("name", "Thana Tools").select("id")).data,
        who,
      ).toEqual([]);
    }
  });
});
