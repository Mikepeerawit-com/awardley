import { readFileSync } from "node:fs";

import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createServiceClient } from "@/lib/supabase/service-client";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";
import { orderOrg, sendOrder, type OrderOrg } from "@/test/order-org";

/**
 * Suppliers, and who has been asked, as the database keeps them (ADR-0050): what somebody with a
 * session of their own gets, whatever the pages ask for.
 *
 * Mali Chen owns T-1012 and T-1015. Nok and Ploy find prices for T-1015 beside them, and neither
 * may learn what the other found.
 */

const service = createServiceClient();
const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });

type Person = { id: string; store: SessionCookieStore };
type Price = { amount: number; currency: string; on: string; item?: string };
type Listed = { id: string; name: string; sells: string; price: Price | null };
type Suggested = Listed & { asked_at: string | null; is_priced: boolean };
type Waiting = { item_id: string; item: string; supplier_id: string; supplier: string; asked_at: string };

let its: OrderOrg;
let mali: Person;
let nok: Person;
let ploy: Person;
let accountant: Person;
/** T-1015: Cutting blade, 150 mm; Photo sensor, M18; Conveyor belt, 300 mm. */
let items: string[] = [];

beforeAll(async () => {
  its = await orderOrg();
  mali = { id: its.ownerId, store: its.owner };
  [nok, ploy, accountant] = [await its.join("Nok"), await its.join("Ploy"), await its.join("Somsri Dee")];
  await must(as(mali).rpc("set_accountant", { person: accountant.id, accountant: true }));
  ({ items } = await request(["Cutting blade, 150 mm", "Photo sensor, M18", "Conveyor belt, 300 mm"]));
});
afterAll(async () => {
  await sql.end();
  await its?.clean();
});

const as = ({ store }: Person) => createSessionClient(store);
const signedOut = () =>
  createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false },
  });

async function must<T>(asked: PromiseLike<{ data: T; error: unknown }>) {
  const { data, error } = await asked;

  if (error) throw error;

  return data as NonNullable<T>;
}

/** A request of Mali's, with everybody on every Item of it. */
async function request(names: string[], owner = mali) {
  const org_id = its.orgId;
  const { id: tender_id } = await must(
    service.from("tenders").insert({
      org_id, client_name: "Siam Lamp Works", title: "Lamp line spare parts", date_received: "2027-01-10",
      internal_quote_deadline: "2027-01-20", client_submission_deadline: "2027-01-22",
      owner_user_id: owner.id,
    }).select("id").single(),
  );
  const made: string[] = [];

  for (const [index, product_name] of names.entries()) {
    const { id } = await must(
      service.from("tender_items").insert({
        org_id, tender_id, ordinal: index + 1, product_name, quantity: 4, unit: "piece",
      }).select("id").single(),
    );

    made.push(id);
    await must(
      service.from("tender_item_assignees")
        .insert([mali, nok, ploy].map(({ id: user_id }) => ({ org_id, tender_item_id: id, user_id })))
        .select("user_id"),
    );
  }

  return { items: made };
}

type Typed = Record<string, string>;
type Saved = { answer: string; id: string; name?: string; suppliers?: { name: string }[] };

const save = (
  who: Person,
  says: Typed,
  over: { id?: string; known?: number; sure?: boolean; in_org?: string } = {},
) =>
  must(as(who).rpc("save_supplier", {
    supplier: over.id ?? null, known: over.known ?? null, says, sure: over.sure ?? true,
    in_org: over.in_org ?? its.orgId,
  })) as Promise<Saved>;
const newSupplier = async (name: string, says: Typed = {}) => (await save(mali, { name, ...says })).id;
const supplierNamed = async (name: string) =>
  (await must(service.from("suppliers").select("id").eq("org_id", its.orgId).eq("name", name).single())).id as string;
const ask = (who: Person, item: string, supplier: string) =>
  must(as(who).rpc("ask_supplier", { item, supplier })) as Promise<string>;
const waiting = (who: Person, asked: object = {}) =>
  must(as(who).rpc("asks_waiting", asked)) as Promise<Waiting[]>;
const listed = (who: Person, search = "") =>
  must(as(who).rpc("suppliers_listed", { search })) as Promise<Listed[]>;
const suggested = (who: Person, item: string, typed = "") =>
  must(as(who).rpc("suppliers_for_item", { item, typed })) as Promise<Suggested[]>;
const now = (who: Person, supplier: string) => as(who).rpc("supplier_now", { supplier }).then(({ data }) => data);
const remove = (who: Person, supplier: string, known = 1) =>
  must(as(who).rpc("delete_supplier", { supplier, known })) as Promise<string>;
const names = (rows: { name: string }[]) => rows.map(({ name }) => name).sort();

/** A price, as the person who found it. */
async function price(who: Person, item: string, supplier: string, over: object = {}) {
  const { id } = await must(
    as(who).from("quotes").insert({
      org_id: its.orgId, tender_item_id: item, supplier_id: supplier, created_by_user_id: who.id,
      unit_price: 640, currency: "THB", quoted_unit: "piece", fx_rate_mid: 1, fx_rate_applied: 1,
      fx_rate_as_of: "2027-01-01", match_type: "exact", quoted_at: "2027-01-02", ...over,
    }).select("id").single(),
  );

  return id as string;
}

const whyEnded = async (who: Person, item: string, supplier: string) =>
  (await must(
    service.from("supplier_asks").select("ended_why")
      .match({ tender_item_id: item, supplier_id: supplier, asked_by_user_id: who.id })
      .order("asked_at"),
  )).map(({ ended_why }) => ended_why);

describe("two ways to write one supplier", () => {
  it.each([
    ["Thana Tools", "  THANA   tools Co., Ltd.\n"],
    ["Thana Tools", "Thana Tools Company Limited"],
    ["ธนาทูลส์", "บริษัท ธนาทูลส์ จำกัด (มหาชน)"],
    ["บางพลีเซนเซอร์", "หจก. บางพลี เซนเซอร์"],
    ["宁波恒力刀片", "宁波恒力刀片有限公司"],
    ["Bangna Belts (Thailand)", "ＢＡＮＧＮＡ belts Thailand"],
  ])("are the same: %s and %s", async (one, other) => {
    const [{ same }] = await sql`select supplier_key(${one}) = supplier_key(${other}) as same`;

    expect(same).toBe(true);
  });

  it.each([["Ace", "Ace Medical"], ["Co", "Ltd"], ["*", "Ace"], ["50% Medical", "50 Medical"]])(
    "are not: %s and %s",
    async (one, other) => {
      const [{ same }] = await sql`select supplier_key(${one}) = supplier_key(${other}) as same`;

      expect(same).toBe(false);
    },
  );

  it("find the one that is there, by either name, from the form, the price panel and its server", async () => {
    const id = await newSupplier("Bang Phli Sensors", {
      other_name: "บางพลีเซนเซอร์", sells: "Sensors, switches", contact_person: "Nid", line_id: "@sample-nid",
    });

    for (const name of ["BANG PHLI SENSORS CO., LTD.", "บริษัท บางพลีเซนเซอร์ จำกัด"]) {
      expect(await must(as(nok).rpc("find_or_create_supplier", { supplier_name: name }))).toBe(id);
      expect(await must(service.rpc("supplier_for_name", { org: its.orgId, supplier_name: name }))).toBe(id);
      expect(await save(nok, { name })).toEqual({ answer: "already", id, name: "Bang Phli Sensors" });
      expect(await save(nok, { name: "Something new", other_name: name })).toMatchObject({ answer: "already", id });
    }
    // Past the functions too.
    expect(
      (await service.from("suppliers").insert({ org_id: its.orgId, name: "บางพลีเซนเซอร์" })).error?.code,
    ).toBe("23505");
  });

  it("make one row when two people add it at the same moment", async () => {
    for (let round = 0; round < 5; round += 1) {
      const answers = await Promise.all([
        save(nok, { name: `Samut Springs ${round}` }),
        must(as(ploy).rpc("find_or_create_supplier", { supplier_name: `SAMUT springs ${round} Co., Ltd.` })),
        save(mali, { name: `สมุทรสปริง ${round}`, other_name: `Samut Springs ${round}` }),
      ]);
      const ids = [answers[0].id, answers[1], answers[2].id];

      expect(new Set(ids).size, JSON.stringify(answers)).toBe(1);
    }
  });

  it("find nobody by a name without a letter in it", async () => {
    for (const nothing of ["\u200B", "\u00AD"]) {
      expect(await listed(mali, nothing)).toEqual([]);
      expect(await suggested(nok, items[0], nothing)).toEqual([]);
    }
  });

  it("that only look alike are asked about, and go on when the person is sure", async () => {
    expect(await save(nok, { name: "Ningbo Hengly Blades" }, { sure: false })).toMatchObject({
      answer: "alike", suppliers: [{ name: "Ningbo Hengli Blades" }],
    });
    expect((await save(nok, { name: "Ningbo Hengly Blades" })).answer).toBe("saved");
    expect((await save(nok, { name: "Lat Krabang Cleaners" }, { sure: false })).answer).toBe("saved");
  });
});

describe("what was kept before names were compared, and LINE, WeChat and email had places", () => {
  it.each([
    ["02-000-0001", "", { phone: "02-000-0001" }],
    ["LINE id-tools", "", { line_id: "id-tools" }],
    ["WeChat: sample-hengli", "ask@sales.example", { wechat_id: "sample-hengli", email: "ask@sales.example" }],
    ["ask@sales.example", "", { email: "ask@sales.example" }],
    ["ask@sales.example", "nid@sales.example", { phone: "ask@sales.example", email: "nid@sales.example" }],
    // An email, or an account of LINE: nobody can tell, so a person sorts it.
    ["line@sales.example", "", { phone: "line@sales.example" }],
    ["line@sales.example", "nid@sales.example", { phone: "line@sales.example", email: "nid@sales.example" }],
    ["Email: ask@sales.example", "", { phone: "Email: ask@sales.example" }],
  ])("sorts %j beside the email %j", async (phone, email, kept) => {
    const migration = readFileSync(
      "supabase/migrations/20270101080000_a_supplier_is_known_to_the_company.sql", "utf8",
    );
    const [sorting] = /update public\.suppliers s set\n  name_key[^]+?where sorted\.id = s\.id;/.exec(migration)!;
    const row = await sql.begin(async (tx) => {
      // As it stands in the migration, over a table of this test's own.
      await tx`create temp table suppliers (like public.suppliers including defaults) on commit drop`;
      await tx`insert into pg_temp.suppliers (org_id, name, phone, email) values (${its.orgId}, 'Sample', ${phone}, ${email})`;
      await tx.unsafe(sorting.replaceAll("public.suppliers", "pg_temp.suppliers"));

      return (await tx`select phone, line_id, wechat_id, email from pg_temp.suppliers`)[0];
    });

    expect(row).toEqual({ phone: "", line_id: "", wechat_id: "", email: "", ...kept });
  });

  it("names the other one when two that were there come to have one name", async () => {
    const [{ id }, other] = await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;

      return tx`
        insert into public.suppliers (org_id, name, name_key)
        select ${its.orgId}, n, public.supplier_key(n) from unnest(array['Twice Here', 'Twice Here Co., Ltd.']) n
        returning id`;
    });

    expect(await save(nok, { name: "twice here" }, { id: other.id, known: 1 })).toEqual({
      answer: "already", id, name: "Twice Here",
    });
  });
});

describe("who sees a supplier", () => {
  const typed = {
    name: "Rayong Rollers", other_name: "ระยองโรลเลอร์", sells: "Rollers", contact_person: "Wichai",
    phone: "02-000-0004", line_id: "@sample-wichai", wechat_id: "sample-wichai",
    email: "wichai@rollers.example", good_to_know: "Pay before delivery.", legal_name: "Rayong Rollers Co., Ltd.",
    address: "99/4 Sample Road", tax_number: "0-0000-00000-00-0", branch: "Head office", country: "Thailand",
  };

  it("is everybody in the company, with the contact and what is good to know", async () => {
    const id = (await save(nok, typed)).id;

    for (const who of [mali, nok, ploy]) {
      expect(await now(who, id)).toMatchObject({ id, ...typed, prices: [], orders: [], usual_days: null });
      expect(names(await listed(who, "rollers.example"))).toEqual([]);
      for (const search of ["rayong", "ระยอง โรล", "ROLLERS", "wichai"]) {
        expect(names(await listed(who, search)), search).toContain("Rayong Rollers");
      }
    }
  });

  it("is not the accountant, another company or somebody signed out", async () => {
    const id = await supplierNamed("Rayong Rollers");
    const item = items[0];
    const stranger = { id: "", store: its.stranger };

    for (const who of [accountant, stranger]) {
      expect(await listed(who)).toEqual([]);
      expect(await now(who, id)).toBeNull();
      expect(await waiting(who)).toEqual([]);
      expect(await suggested(who, item, "rayong")).toEqual([]);
      expect(await must(as(who).from("suppliers").select("id").eq("id", id))).toEqual([]);
    }

    expect(await save(stranger, typed, { id, known: 1, in_org: its.otherOrgId })).toEqual({ answer: "not_found" });
    expect(await remove(stranger, id)).toBe("not_found");
    expect(await ask(stranger, item, id)).toBe("not_found");

    // The functions refuse them in `viewer.test.ts` and `accountant.test.ts`, each by its name.
    for (const table of ["suppliers", "supplier_asks"]) {
      expect((await signedOut().from(table).select("id")).error?.code, table).toBe("42501");
    }
    // Filing under a company that is named is the server's alone.
    expect((await as(mali).rpc("supplier_for_name", { org: its.orgId, supplier_name: "x" })).error?.code).toBe("42501");
  });

  it("goes by the company that somebody in two is looking at", async () => {
    const id = await supplierNamed("Rayong Rollers");
    const place = { user_id: ploy.id, org_id: its.otherOrgId };

    await must(service.from("memberships").insert(place).select("user_id"));

    try {
      await service.from("users").update({ active_org_id: its.otherOrgId }).eq("id", ploy.id);
      expect(await listed(ploy)).toEqual([]);
      expect(await now(ploy, id)).toBeNull();
      // A page of the first one saves nothing here: this is what the switch is compared with.
      expect(await save(ploy, typed)).toEqual({ answer: "other_org" });
      expect(await listed(ploy)).toEqual([]);
      // The same name is another supplier there.
      expect(await save(ploy, typed, { in_org: its.otherOrgId })).toMatchObject({ answer: "saved" });
      expect(await ask(ploy, items[0], id)).toBe("not_found");
    } finally {
      await service.from("users").update({ active_org_id: its.orgId }).eq("id", ploy.id);
      await service.from("suppliers").delete().eq("org_id", its.otherOrgId);
      await service.from("memberships").delete().match(place);
    }

    expect(await now(ploy, id)).toMatchObject({ id });
  });

  it("is told who corrected it only as an Administrator, and nobody who added it", async () => {
    const id = await supplierNamed("Rayong Rollers");
    const last = (who: Person) => as(who).rpc("supplier_last_change", { supplier: id }).then(({ data }) => data);

    expect(await last(mali)).toBeNull();
    expect((await save(nok, { ...typed, phone: "02-000-0005" }, { id, known: 1 })).answer).toBe("saved");
    expect(await last(mali)).toMatchObject({ name: "Nok" });
    for (const who of [nok, ploy, accountant]) expect(await last(who)).toBeNull();

    for (const column of ["created_at", "changed_at", "changed_by_user_id", "*"]) {
      expect((await as(mali).from("suppliers").select(column).eq("id", id)).error?.code, column).toBe("42501");
    }
  });
});

describe("what a colleague found", () => {
  /** Every answer there is for somebody, and what their own session reads past the functions. */
  async function everything(who: Person, suppliers: string[]) {
    const client = as(who);

    return {
      list: await listed(who),
      found: await Promise.all(["Conveyor", "Photo sensor", "belt", "offered instead"].map((word) => listed(who, word))),
      pages: await Promise.all(suppliers.map((id) => now(who, id))),
      suggested: await Promise.all(items.flatMap((item) => [suggested(who, item), suggested(who, item, "b")])),
      waiting: await waiting(who),
      standings: await Promise.all(suppliers.map((supplier) => must(client.rpc("supplier_standings", { supplier })))),
      deleting: await Promise.all(suppliers.map(async (supplier) => remove(who, supplier, (await now(who, supplier)).version))),
      marks: await must(client.from("supplier_asks").select("*")),
      quotes: await must(client.from("quotes").select("id").order("id")),
      orders: await must(client.from("purchase_orders").select("id")),
    };
  }

  it("is in no list, search, suggestion, page or answer of somebody else's", async () => {
    const supplier = await newSupplier("Si Racha Supplies", { sells: "Sample goods" });
    const own = await newSupplier("Own Supplies", { sells: "Sample goods" });
    const suppliers = [supplier, own, await supplierNamed("Thana Tools"), await supplierNamed("Bangna Belts")];

    // Ploy has a price of their own for both, so neither goes for them either way.
    await price(ploy, items[0], supplier);
    await price(ploy, items[0], own);

    const before = await everything(ploy, suppliers);

    expect(before.deleting.slice(0, 2)).toEqual(["in_use", "in_use"]);

    for (const item of items) expect(await ask(nok, item, supplier)).toBe("asked");
    await price(nok, items[2], supplier, { unit_price: 77, match_type: "alternative", alternative_product_name: "Belt offered instead" });
    const chosen = await price(mali, items[1], supplier);
    await must(service.from("tender_items").update({ selected_quote_id: chosen }).eq("id", items[1]).select("id"));
    await must(sendOrder(its, [[its.items[1], 12, 420]]));

    expect(await everything(ploy, suppliers)).toEqual(before);

    // The Tender's Owner sees all of it.
    const page = await now(mali, supplier);

    expect(page.prices).toHaveLength(3);
    expect(page.prices.find(({ id }: { id: string }) => id === chosen).standing).toBe("chosen");
    expect(names(await listed(mali, "offered instead"))).toEqual(["Si Racha Supplies"]);
    expect((await now(mali, suppliers[3])).orders).toMatchObject([{ sent: true, is_owner: true, lines: [{ unit_price: 420 }] }]);
  });

  it("does not show in the answer to a deletion", async () => {
    const nobodys = await newSupplier("Nobody Asked");
    const priced = await newSupplier("Priced By Nok");
    const asked = await newSupplier("Asked By Nok");
    const ordered = await supplierNamed("Bangna Belts");

    await price(nok, items[0], priced);
    await ask(nok, items[0], asked);

    // Nok sees what two of them are about, and Ploy none of it.
    for (const who of [nok, ploy]) {
      for (const supplier of [priced, asked, ordered]) expect(await remove(who, supplier)).toBe("in_use");
    }

    expect(await remove(ploy, nobodys, 7)).toBe("changed");
    expect(await remove(ploy, nobodys)).toBe("deleted");
    expect(await remove(ploy, nobodys)).toBe("not_found");

    // A mark that ended without a price holds nothing.
    await must(as(nok).rpc("take_back_ask", { item: items[0], supplier: asked }));
    expect(await remove(ploy, asked)).toBe("deleted");
  });

  it("tells whoever found a price on an order that it is ordered, and not for how much", async () => {
    const thana = await supplierNamed("Thana Tools");
    const colleague = { id: its.colleagueId, store: its.colleague };

    await must(sendOrder(its, [[its.items[0], 20, 185], [its.items[3], 30, 95]]));

    expect((await now(colleague, thana)).orders).toMatchObject([{ sent: true, is_owner: false, lines: null }]);
    expect((await now(ploy, thana)).orders).toEqual([]);
    expect((await now(colleague, thana)).prices).toMatchObject([{ standing: null }]);
    expect((await now(mali, thana)).prices.map(({ standing }: { standing: string }) => standing).sort()).toEqual(
      ["chosen", "ordered", "ordered"],
    );
  });
});

describe("a mark that somebody was asked", () => {
  const marked = async (who: Person, item: string, name: string) => {
    const supplier = await newSupplier(name);

    expect(await ask(who, item, supplier)).toBe("asked");

    return supplier;
  };
  const sees = async (who: Person, item: string, supplier: string) =>
    (await waiting(who)).some((one) => one.item_id === item && one.supplier_id === supplier);

  let on: string[] = [];

  beforeAll(async () => {
    on = (await request(["Guide rail", "Tape head", "Drive chain", "Heater", "Fuse"])).items;
  });

  it("is the asker's and the Tender's Owner's, once, and leaves the Item without a price", async () => {
    const supplier = await marked(nok, on[0], "Mark One");

    expect(await ask(nok, on[0], supplier)).toBe("asked");
    expect(await whyEnded(nok, on[0], supplier)).toEqual([null]);
    expect([await sees(nok, on[0], supplier), await sees(mali, on[0], supplier), await sees(ploy, on[0], supplier)])
      .toEqual([true, true, false]);
    expect(await must(as(nok).rpc("items_with_quotes", { items: on }))).toEqual([]);

    // Two who asked the same one are one line of the Owner's.
    await ask(ploy, on[0], supplier);
    expect((await waiting(mali, { of_supplier: supplier }))).toHaveLength(1);

    // Written by the functions alone.
    const direct = as(nok).from("supplier_asks");
    const row = { org_id: its.orgId, tender_item_id: on[1], supplier_id: supplier, asked_by_user_id: nok.id };

    expect((await direct.insert(row)).error?.code).toBe("42501");
    expect((await direct.update({ ended_at: null }).eq("supplier_id", supplier)).error?.code).toBe("42501");
    expect((await direct.delete().eq("supplier_id", supplier)).error?.code).toBe("42501");
  });

  it("ends with a price of theirs, with the Owner's and with Undo, and a colleague's stays as it was", async () => {
    const supplier = await marked(nok, on[1], "Mark Two");

    await ask(ploy, on[1], supplier);
    await ask(mali, on[1], supplier);
    await price(nok, on[1], supplier);

    expect(await whyEnded(nok, on[1], supplier)).toEqual(["price"]);
    expect(await whyEnded(mali, on[1], supplier)).toEqual(["price"]);
    // Ploy is told of no price, so theirs waits for them. The Owner has the price.
    expect([await sees(nok, on[1], supplier), await sees(mali, on[1], supplier), await sees(ploy, on[1], supplier)])
      .toEqual([false, false, true]);
    expect(await ask(nok, on[1], supplier)).toBe("priced");
    expect(await ask(ploy, on[1], supplier)).toBe("asked");

    await must(as(ploy).rpc("take_back_ask", { item: on[1], supplier }));
    expect(await whyEnded(ploy, on[1], supplier)).toEqual(["undone"]);
    expect(await sees(ploy, on[1], supplier)).toBe(false);
  });

  it("goes with the price that answered it, and waits again when that was another supplier's", async () => {
    const supplier = await marked(nok, on[2], "Mark Three");
    const other = await newSupplier("Mark Other");
    const quote = await price(nok, on[2], supplier);

    await must(as(nok).from("quotes").update({ supplier_id: other }).eq("id", quote).select("id"));
    expect(await whyEnded(nok, on[2], supplier)).toEqual([null]);
    await must(as(nok).from("quotes").update({ supplier_id: supplier }).eq("id", quote).select("id"));
    expect(await whyEnded(nok, on[2], supplier)).toEqual(["price"]);
    await must(as(nok).from("quotes").delete().eq("id", quote).select("id"));
    expect(await whyEnded(nok, on[2], supplier)).toEqual([]);
  });

  it("waits again beside a colleague's price, which its writer is not told of", async () => {
    const { items: [item] } = await request(["Gasket"]);
    const supplier = await marked(nok, item, "Mark Six");
    const other = await newSupplier("Mark Six Other");

    await ask(mali, item, supplier);

    const quote = await price(nok, item, supplier);
    const ploys = await price(ploy, item, supplier);

    await must(as(nok).from("quotes").update({ supplier_id: other }).eq("id", quote).select("id"));

    expect(await whyEnded(nok, item, supplier)).toEqual([null]);
    expect(await sees(nok, item, supplier)).toBe(true);
    // The Owner reads Ploy's price, so theirs is answered, until that one is another's as well.
    expect(await whyEnded(mali, item, supplier)).toEqual(["price"]);
    await must(as(ploy).from("quotes").update({ supplier_id: other }).eq("id", ploys).select("id"));
    expect(await whyEnded(mali, item, supplier)).toEqual([null]);
    expect(await sees(mali, item, supplier)).toBe(true);
  });

  it("waits again when both prices that answered it become another supplier's at the same moment", async () => {
    const { items: on } = await request(["Coupling", "Rivet", "Washer", "Hinge"]);
    const supplier = await newSupplier("Mark Seven");
    const other = await newSupplier("Mark Seven Other");

    for (const item of on) {
      await ask(mali, item, supplier);

      const found = [[nok, await price(nok, item, supplier)], [ploy, await price(ploy, item, supplier)]] as const;

      await Promise.all(found.map(([who, quote]) =>
        must(as(who).from("quotes").update({ supplier_id: other }).eq("id", quote).select("id")),
      ));
      expect(await whyEnded(mali, item, supplier)).toEqual([null]);
    }
  });

  it.each(["won", "lost", "cancelled"])("ends when its Item is %s", async (outcome) => {
    const { items: [item] } = await request(["Bearing"]);
    const supplier = await marked(nok, item, `Mark ${outcome}`);

    await must(service.from("tender_items").update({ outcome, outcome_at: "2027-01-12T03:00:00Z" }).eq("id", item).select("id"));

    expect(await whyEnded(nok, item, supplier)).toEqual(["item_closed"]);
    expect(await sees(mali, item, supplier)).toBe(false);
    expect(await ask(nok, item, supplier)).toBe("closed");
  });

  it("ends for somebody who found no supplier, and only theirs", async () => {
    const supplier = await marked(nok, on[3], "Mark Four");

    await ask(ploy, on[3], supplier);
    await must(as(nok).from("no_supplier_found").insert({
      org_id: its.orgId, tender_item_id: on[3], user_id: nok.id, note: "None stock it",
    }).select("user_id"));

    expect(await whyEnded(nok, on[3], supplier)).toEqual(["no_supplier"]);
    expect(await whyEnded(ploy, on[3], supplier)).toEqual([null]);
    expect(await ask(nok, on[3], supplier)).toBe("not_finding");
  });

  it("goes with its Item, and is not made on one that is gone or somebody else's to find", async () => {
    const supplier = await marked(nok, on[4], "Mark Five");

    await must(as(mali).from("tender_items").delete().eq("id", on[4]).select("id"));
    expect(await whyEnded(nok, on[4], supplier)).toEqual([]);
    expect(await ask(nok, on[4], supplier)).toBe("not_found");

    await must(service.from("tender_item_assignees").delete().match({ tender_item_id: on[0], user_id: ploy.id }).select("user_id"));
    expect(await ask(ploy, on[0], supplier)).toBe("not_finding");
  });

  it("never stays beside a price or an Outcome saved at the same moment", async () => {
    for (let round = 0; round < 4; round += 1) {
      const { items: [one, two] } = await request(["Pulley", "Valve"]);
      const supplier = await newSupplier(`Same Moment ${round}`);

      await Promise.all([
        ask(nok, one, supplier), price(nok, one, supplier), ask(nok, two, supplier),
        must(service.from("tender_items").update({ outcome: "lost", outcome_at: "2027-01-12T03:00:00Z" }).eq("id", two).select("id")),
      ]);

      expect([...await whyEnded(nok, one, supplier), ...await whyEnded(nok, two, supplier)]).not.toContain(null);
    }
  });
});

describe("whom to ask", () => {
  it("is who sells it or gave a price for something like it, the newest first and three at most", async () => {
    const { items: [item] } = await request(["Torque wrench, 40 Nm"]);
    const { items: [before] } = await request(["Torque meter"]);
    const gave = await newSupplier("Torque House", { sells: "Gauges" });
    const sells = await newSupplier("Chon Buri Tools", { sells: "Wrenches, sockets" });
    const other = await newSupplier("Paint Shop", { sells: "Paint, 40 colours" });

    await price(nok, before, gave, { quoted_at: "2026-11-18" });
    await price(nok, before, other, { match_type: "alternative", alternative_product_name: "Clamp" });

    expect(await suggested(nok, item)).toMatchObject([
      { id: gave, price: { amount: 640, currency: "THB", on: "2026-11-18" }, asked_at: null },
      { id: sells, price: null, sells: "Wrenches, sockets" },
    ]);
    // Ploy has not seen that price, and it says nothing to them.
    expect((await suggested(ploy, item)).map(({ id }) => id)).toEqual([sells]);

    for (const name of ["Wrench One", "Wrench Two", "Wrench Three"]) await newSupplier(name, { sells: "Wrench" });
    expect(await suggested(nok, item)).toHaveLength(3);

    // Typed, it is every supplier, by either name. One that was asked stays in reach to take back.
    await ask(nok, item, other);
    expect((await suggested(nok, item)).map(({ id }) => id)).toContain(other);
    expect(names(await suggested(nok, item, "บางพลี"))).toEqual(["Bang Phli Sensors"]);
    expect(await suggested(nok, item, "paint")).toMatchObject([{ id: other, asked_at: expect.any(String) }]);

    await price(nok, item, gave);
    expect((await suggested(nok, item)).map(({ id }) => id)).not.toContain(gave);
    expect(await suggested(nok, item, "torque")).toMatchObject([{ id: gave, is_priced: true }]);
  });

  it("is found in Thai and Chinese, where words have no spaces between them", async () => {
    const { items: [thai, chinese, bare] } = await request(["ใบมีดตัด 120 มม.", "切割刀片 120mm", "Set, 12 pcs"]);
    const blades = await newSupplier("Two Names Blades", { sells: "ใบมีด, 刀片" });

    for (const item of [thai, chinese]) expect((await suggested(ploy, item)).map(({ id }) => id)).toEqual([blades]);
    expect(await suggested(ploy, bare)).toEqual([]);
  });
});

describe("how long they usually take", () => {
  it("is the middle of three answers or more, of those the reader sees", async () => {
    const supplier = await newSupplier("Usual Supplies");
    const { items: four } = await request(["A one", "B two", "C three", "D four"]);
    const days = (who: Person) => now(who, supplier).then(({ usual_days }) => usual_days);
    const answered = async (who: Person, item: string, asked_at: string, quoted_at: string) => {
      await ask(who, item, supplier);
      await must(service.from("supplier_asks").update({ asked_at }).match({
        tender_item_id: item, supplier_id: supplier, asked_by_user_id: who.id,
      }).is("ended_at", null).select("id"));
      await price(who, item, supplier, { quoted_at });
    };

    await answered(nok, four[0], "2027-01-01T03:00:00Z", "2027-01-02");
    // Late in the evening of the 1st in London is the 2nd in Bangkok.
    await answered(nok, four[1], "2027-01-01T20:00:00Z", "2027-01-04");
    expect([await days(nok), await days(mali)]).toEqual([null, null]);

    await answered(ploy, four[2], "2027-01-01T03:00:00Z", "2027-01-11");
    expect([await days(nok), await days(ploy), await days(mali)]).toEqual([null, null, 2]);

    await answered(nok, four[3], "2027-01-05T03:00:00Z", "2027-01-04");
    expect(await days(nok)).toBe(1);
  });
});

describe("two corrections", () => {
  it("of one supplier: the second is told, and changes nothing", async () => {
    const id = await newSupplier("Corrected Twice", { phone: "02-000-0001" });
    const answers = await Promise.all([nok, ploy].map((who) =>
      save(who, { name: "Corrected Twice", contact_person: who === nok ? "Nid" : "Chen Yu" }, { id, known: 1 }),
    ));

    expect(answers.map(({ answer }) => answer).sort()).toEqual(["changed", "saved"]);

    const first = answers[0].answer === "saved" ? "Nid" : "Chen Yu";

    expect(await now(mali, id)).toMatchObject({ contact_person: first, version: 2 });
  });
});
