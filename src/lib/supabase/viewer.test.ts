import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { requiredEnv } from "@/lib/env";

import { createServiceClient } from "./service-client";

/**
 * What the reading functions answer to each member. Every call under test is a real signed-in
 * person's own. The service client only stages.
 */

const password = "correct-horse-battery-staple";
const run = crypto.randomUUID().slice(0, 8);
const service = createServiceClient();

// Rows of this suite's own: the seeded `free` and `paid` are never written by a test.
const moneyPlan = `viewer-${run}`;
const plainPlan = `viewer-${run}-plain`;

const roles = [
  "owner",
  // Holds the first Item, and their Quote on it is the Selected one.
  "winner",
  // Holds the second Item. Their Quote on the first is Ruled Out, and they are off it now.
  "rival",
  "bystander",
  "admin",
  // A plain member of the first organisation, and an Owner in the second.
  "inBoth",
  // Everything the owner and the winner are, on a Tender of their own, and Disabled.
  "disabled",
] as const;

type Role = (typeof roles)[number];

const ids = {} as Record<Role, string>;
const clients = {} as Record<Role, SupabaseClient>;

let org = "";
let otherOrg = "";
let supplier = "";
let otherSupplier = "";

type Staged = { tender: string; items: string[] };
let here: Staged;
let theirs: Staged;
let disabledOnes: Staged;
let selected = "";
let ruledOut = "";
let elsewhere = "";

function anonClient(): SupabaseClient {
  return createClient(
    requiredEnv("NEXT_PUBLIC_SUPABASE_URL"),
    requiredEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
}

async function must(write: PromiseLike<{ error: unknown }>) {
  const { error } = await write;

  if (error) throw error;
}

async function staged(table: string, row: Record<string, unknown>): Promise<string> {
  const { data, error } = await service.from(table).insert(row).select("id").single();

  if (error) throw error;

  return data.id;
}

const update = (table: string, id: string, change: Record<string, unknown>) =>
  must(service.from(table).update(change).eq("id", id));

async function stagedTender(orgId: string, owner: Role, count: number): Promise<Staged> {
  const tender = await staged("tenders", {
    org_id: orgId,
    client_name: "Bangkok General",
    title: "Examination gloves",
    date_received: "2026-08-01",
    internal_quote_deadline: "2026-08-10",
    client_submission_deadline: "2026-08-17",
    owner_user_id: ids[owner],
  });
  const items: string[] = [];

  for (let ordinal = 0; ordinal < count; ordinal += 1) {
    const product = { product_name: "Gloves", quantity: 500, unit: "box of 50", ordinal };

    items.push(await staged("tender_items", { org_id: orgId, tender_id: tender, ...product }));
  }

  return { tender, items };
}

const quoteRow = (orgId: string, item: string, by: Role) => ({
  org_id: orgId,
  tender_item_id: item,
  supplier_id: orgId === org ? supplier : otherSupplier,
  created_by_user_id: ids[by],
  unit_price: 125.5,
  currency: "THB",
  quoted_unit: "box of 50",
  fx_rate_mid: 1,
  fx_rate_applied: 1,
  fx_rate_as_of: "2026-08-18",
  match_type: "exact",
  quoted_at: "2026-08-18",
});

const stagedQuote = (orgId: string, item: string, by: Role) =>
  staged("quotes", quoteRow(orgId, item, by));

function assign(item: string, to: Role) {
  const held = { org_id: org, tender_item_id: item, user_id: ids[to] };

  return must(service.from("tender_item_assignees").insert(held));
}

const photo = (orgId: string, quote: string, by: Role) =>
  staged("quote_photos", {
    org_id: orgId,
    quote_id: quote,
    storage_path: `${orgId}/quotes/${quote}/${crypto.randomUUID()}.jpg`,
    uploaded_by_user_id: ids[by],
  });

const priced = {
  landed_cost_per_unit: 140,
  landed_cost_confirmed_at: "2026-08-19T00:00:00+00:00",
  selling_price_per_unit: 200,
};
const judged = { ruled_out_at: "2026-08-19T00:00:00+00:00", ruled_out_note: "Wrong size" };
const noMoney = Object.fromEntries(Object.keys(priced).map((column) => [column, null]));

async function ask(client: SupabaseClient, name: string, args: Record<string, unknown> = {}) {
  const { data, error } = await client.rpc(name, args);

  if (error) throw error;

  return data;
}

const decisions = (who: Role, { tender }: Staged) =>
  ask(clients[who], "tender_item_decisions", { tender });
const rulings = (who: Role, { tender }: Staged) =>
  ask(clients[who], "quote_rulings", { tender });
const withQuotes = async (who: Role, items: string[]) =>
  (await ask(clients[who], "items_with_quotes", { items })).sort();
const photoCount = (who: Role, item: string) =>
  ask(clients[who], "quote_photo_count", { item });
const supplierId = (who: Role, name: string) =>
  ask(clients[who], "find_or_create_supplier", { supplier_name: name });

/** Every answer about one Tender, as somebody it is no business of must get it. */
async function everything(who: Role, on: Staged) {
  return {
    decisions: await decisions(who, on),
    rulings: await rulings(who, on),
    quoted: await withQuotes(who, on.items),
    photos: await photoCount(who, on.items[0]),
  };
}

const nothing = { decisions: [], rulings: [], quoted: [], photos: null };

beforeAll(async () => {
  const caps = { membership_cap: null, open_tender_cap: null };

  await must(
    service.from("plans").insert([
      { id: moneyPlan, money_layer: true, photos_per_item_cap: 2, ...caps },
      { id: plainPlan, money_layer: false, photos_per_item_cap: null, ...caps },
    ]),
  );
  org = await staged("orgs", { name: `Viewer ${run}`, plan_id: moneyPlan });
  otherOrg = await staged("orgs", { name: `Viewer other ${run}`, plan_id: moneyPlan });
  supplier = await staged("suppliers", { org_id: org, name: "Ace Medical" });
  otherSupplier = await staged("suppliers", { org_id: otherOrg, name: "Ace Medical" });

  for (const role of roles) {
    const email = `viewer-${role.toLowerCase()}-${run}@example.test`;
    const account = { email, password, email_confirm: true };
    const { data, error } = await service.auth.admin.createUser(account);

    if (error) throw error;

    ids[role] = data.user.id;
    await staged("users", { id: ids[role], active_org_id: org, name: role, email });
    await staged("memberships", {
      user_id: ids[role],
      org_id: org,
      is_org_admin: role === "admin",
      disabled_at: role === "disabled" ? "2026-08-01T00:00:00Z" : null,
    });

    clients[role] = anonClient();
    await must(clients[role].auth.signInWithPassword({ email, password }));
  }

  await staged("memberships", { user_id: ids.inBoth, org_id: otherOrg });

  here = await stagedTender(org, "owner", 3);
  selected = await stagedQuote(org, here.items[0], "winner");
  ruledOut = await stagedQuote(org, here.items[0], "rival");
  await stagedQuote(org, here.items[1], "rival");
  await assign(here.items[0], "winner");
  await assign(here.items[1], "rival");
  await update("tender_items", here.items[0], { selected_quote_id: selected, ...priced });
  await update("tender_items", here.items[1], { landed_cost_per_unit: 90 });
  await update("quotes", ruledOut, { ruled_out_by_user_id: ids.owner, ...judged });
  await photo(org, selected, "winner");

  theirs = await stagedTender(otherOrg, "inBoth", 1);
  elsewhere = await stagedQuote(otherOrg, theirs.items[0], "inBoth");
  await update("tender_items", theirs.items[0], { selected_quote_id: elsewhere, ...priced });

  disabledOnes = await stagedTender(org, "disabled", 1);
  const own = await stagedQuote(org, disabledOnes.items[0], "disabled");
  await assign(disabledOnes.items[0], "disabled");
  await update("tender_items", disabledOnes.items[0], { selected_quote_id: own, ...priced });
});

afterAll(async () => {
  const orgs = [org, otherOrg].filter((id) => id !== "");

  await service.from("tenders").delete().in("org_id", orgs);
  await service.from("suppliers").delete().in("org_id", orgs);

  for (const id of Object.values(ids)) {
    await service.from("users").delete().eq("id", id);
    await service.auth.admin.deleteUser(id);
  }

  await service.from("orgs").delete().in("id", orgs);
  await service.from("plans").delete().in("id", [moneyPlan, plainPlan]);
});

describe("what was decided on an Item", () => {
  const row = (item: number, quote: string | null, confirmed: boolean | null) => ({
    tender_item_id: here.items[item],
    selected_quote_id: quote,
    landed_cost_is_confirmed: confirmed,
  });

  it("is the Owner's whole, in the order the Items were typed", async () => {
    expect(await decisions("owner", here)).toEqual([
      { ...row(0, selected, true), ...priced },
      { ...row(1, null, false), ...noMoney, landed_cost_per_unit: 90 },
      { ...row(2, null, false), ...noMoney },
    ]);
  });

  it("is no money on a plan without it, and still says a cost was confirmed", async () => {
    await update("orgs", org, { plan_id: plainPlan });

    try {
      expect(await decisions("owner", here)).toEqual([
        { ...row(0, selected, true), ...noMoney },
        { ...row(1, null, false), ...noMoney },
        { ...row(2, null, false), ...noMoney },
      ]);
    } finally {
      await update("orgs", org, { plan_id: moneyPlan });
    }
  });

  it("tells an Assignee only that their own Quote is the Selected one", async () => {
    expect(await decisions("winner", here)).toEqual([{ ...row(0, selected, null), ...noMoney }]);
  });

  it("tells the Owner alone what is Ruled Out, and not the Assignee whose Quote it is", async () => {
    expect(await rulings("owner", here)).toEqual([
      { quote_id: ruledOut, ruled_out_by_user_id: ids.owner, ...judged },
    ]);
    expect(await rulings("rival", here)).toEqual([]);
    expect(await rulings("winner", here)).toEqual([]);
  });

  it.each(["rival", "bystander", "admin", "inBoth", "disabled"] as const)(
    "is nothing to %s",
    async (who) => {
      expect(await decisions(who, here)).toEqual([]);
      expect(await rulings(who, here)).toEqual([]);
    },
  );
});

describe("what everybody in the organisation is told alike", () => {
  const members = ["owner", "winner", "rival", "bystander", "admin", "inBoth"] as const;

  it.each(members)("tells %s which Items are Quoted and the photo cap used", async (who) => {
    // The other organisation's Item is Quoted too, and asking about it says nothing.
    const asked = [...here.items, ...theirs.items];

    expect(await withQuotes(who, asked)).toEqual(here.items.slice(0, 2).sort());
    expect(await photoCount(who, here.items[0])).toBe(1);
    expect(await photoCount(who, here.items[1])).toBe(0);
    expect(await photoCount(who, theirs.items[0])).toBeNull();
  });

  it("counts photos no further than the cap, and not at all without one", async () => {
    const more = [await photo(org, ruledOut, "rival"), await photo(org, ruledOut, "rival")];

    try {
      expect(await photoCount("bystander", here.items[0])).toBe(2);
      await update("orgs", org, { plan_id: plainPlan });
      expect(await photoCount("bystander", here.items[0])).toBeNull();
    } finally {
      await update("orgs", org, { plan_id: moneyPlan });
      await must(service.from("quote_photos").delete().in("id", more));
    }
  });
});

describe("a supplier by name", () => {
  const named = async (name: string) =>
    (await service.from("suppliers").select("id").eq("org_id", org).ilike("name", name)).data;

  it.each(["owner", "winner", "rival"] as const)("is found for %s", async (who) => {
    expect(await supplierId(who, "  ACE medical\n")).toBe(supplier);
    expect(await supplierId(who, " \t ")).toBeNull();
  });

  it("is created once when two people ring a new one together", async () => {
    // Several rounds, because one could be serialised by luck.
    for (let round = 0; round < 5; round += 1) {
      const name = `New ${round}`;
      const answers = await Promise.all([
        supplierId("winner", name),
        supplierId("rival", name.toUpperCase()),
      ]);

      expect(await named(name)).toEqual([{ id: answers[0] }]);
      expect(answers[1]).toBe(answers[0]);
    }
  });

  it.each(["bystander", "admin", "inBoth", "disabled"] as const)(
    "is neither found nor created for %s, who may not write a Quote here",
    async (who) => {
      expect(await supplierId(who, "Ace Medical")).toBeNull();
      expect(await supplierId(who, `By ${who}`)).toBeNull();
      expect(await named(`By ${who}`)).toEqual([]);
    },
  );
});

describe("who is asking", () => {
  it("is nobody once Disabled, on a Tender they own and a Quote they sourced", async () => {
    expect(await everything("disabled", disabledOnes)).toEqual(nothing);
    expect(await ask(clients.disabled, "items_i_own")).toEqual([]);
  });

  it("owns only the Items on their own Tenders", async () => {
    expect((await ask(clients.owner, "items_i_own")).sort()).toEqual([...here.items].sort());
    expect(await ask(clients.winner, "items_i_own")).toEqual([]);
    expect(await ask(clients.admin, "items_i_own")).toEqual([]);
  });

  it("is an Owner only in the organisation they own the Tender in", async () => {
    const lookAt = (id: string) => update("users", ids.inBoth, { active_org_id: id });
    const membership = { user_id: ids.inBoth, org_id: otherOrg };
    const disable = (at: string | null) =>
      must(service.from("memberships").update({ disabled_at: at }).match(membership));

    // Looking at the first organisation, the app shows them nothing of the second.
    expect(await everything("inBoth", theirs)).toEqual(nothing);

    try {
      await lookAt(otherOrg);
      expect(await decisions("inBoth", theirs)).toMatchObject([
        { selected_quote_id: elsewhere, ...priced },
      ]);
      expect(await ask(clients.inBoth, "items_i_own")).toEqual(theirs.items);
      expect(await supplierId("inBoth", "ace medical")).toBe(otherSupplier);
      expect(await everything("inBoth", here)).toEqual(nothing);

      await disable("2026-08-20T00:00:00Z");
      expect(await everything("inBoth", theirs)).toEqual(nothing);
    } finally {
      await disable(null);
      await lookAt(org);
    }
  });

  it("is not told about a Quote another organisation filed on an Item", async () => {
    // The foreign keys refuse one. The functions do not lean on that, so one is
    // planted past the keys, in a transaction of its own that alone goes without them.
    const row = quoteRow(otherOrg, here.items[2], "inBoth");
    const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });
    let planted = "";

    try {
      expect((await service.from("quotes").insert(row)).error?.code).toBe("23503");

      planted = await sql.begin(async (tx) => {
        await tx`set local session_replication_role = replica`;
        const [quote] = await tx`insert into quotes ${tx(row)} returning id`;

        return quote.id as string;
      });

      await photo(otherOrg, planted, "inBoth");
      expect(await withQuotes("owner", [here.items[2]])).toEqual([]);
      expect(await photoCount("owner", here.items[2])).toBe(0);

      await update("tender_items", here.items[2], { selected_quote_id: planted });
      expect((await decisions("owner", here))[2]).toMatchObject({
        tender_item_id: here.items[2],
        selected_quote_id: null,
      });
    } finally {
      // Its Item does not take it along when it goes, as the two are not one organisation's.
      if (planted) {
        await update("tender_items", here.items[2], { selected_quote_id: null });
        await must(service.from("quotes").delete().eq("id", planted));
      }

      await sql.end();
    }
  });
});

describe("the functions themselves", () => {
  const id = crypto.randomUUID();
  const calls = {
    items_i_own: {},
    tender_item_decisions: { tender: id },
    quote_rulings: { tender: id },
    items_with_quotes: { items: [id] },
    quote_photo_count: { item: id },
    find_or_create_supplier: { supplier_name: "Ace Medical" },
  };

  it.each(Object.entries(calls))("%s refuses somebody signed out", async (name, args) => {
    expect((await anonClient().rpc(name, args)).error?.code).toBe("42501");
  });

  it("run with a fixed search_path, for `authenticated` alone", async () => {
    const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });

    try {
      const found = await sql`
        select p.proname as name, p.prosecdef as definer, p.proconfig as config,
          (select array_agg(coalesce(r.rolname, 'public')::text order by r.rolname)
           from aclexplode(p.proacl) a left join pg_roles r on r.oid = a.grantee
           where a.grantee <> p.proowner) as callers
        from pg_proc p
        where p.pronamespace = 'public'::regnamespace
          and p.proname in ${sql(Object.keys(calls))}`;

      expect(found).toHaveLength(6);

      for (const { name, ...rest } of found) {
        expect(rest, name).toEqual({
          definer: true,
          config: ["search_path=public, pg_temp"],
          callers: ["authenticated"],
        });
      }
    } finally {
      await sql.end();
    }
  });
});
