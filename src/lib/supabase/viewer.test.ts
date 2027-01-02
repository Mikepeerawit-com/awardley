import { createHash } from "node:crypto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { requiredEnv } from "@/lib/env";
import { imagesBucket } from "@/lib/images/images";
import { onePixelJpeg } from "@/lib/images/one-pixel-jpeg";

import { createServiceClient } from "./service-client";

/**
 * What each member may read and write (ADR-0044), asked of the database itself. Every call
 * under test is a real signed-in person's own. The service client only stages.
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

describe("the rows themselves", () => {
  // Two competing on one Item, each with a supplier, a photo and its file, and news of their
  // own. The rival has also said they could not source the second Item.
  type Offer = Record<"quote" | "supplier" | "photo" | "file" | "news", string>;

  const strangers = ["bystander", "admin", "inBoth", "disabled"] as const;
  const active = ["owner", "winner", "rival", "bystander", "admin", "inBoth"] as const;
  const files = service.storage.from(imagesBucket);
  const jpeg = { contentType: "image/jpeg", upsert: true };
  const stored: string[] = [];
  const denied = { code: "42501" };

  let on: Staged;
  let won: Offer;
  let lost: Offer;
  let reference = "";

  /** A new object's path, taken out again at the end whoever put it there. */
  function pathIn(folder: string) {
    const path = `${org}/${folder}/${crypto.randomUUID()}.jpg`;

    stored.push(path);

    return path;
  }

  async function store(folder: string) {
    const path = pathIn(folder);

    await must(files.upload(path, onePixelJpeg(), jpeg));

    return path;
  }

  async function offer(by: Role): Promise<Offer> {
    const quote = await stagedQuote(org, on.items[0], by);
    const rung = await staged("suppliers", { org_id: org, name: `Rung by ${by}` });
    const news = { org_id: org, user_id: ids[by], tender_id: on.tender, type: "selected" };

    await update("quotes", quote, { supplier_id: rung });

    return {
      quote,
      supplier: rung,
      photo: await photo(org, quote, by),
      file: await store(`quotes/${quote}`),
      news: await staged("notifications", { ...news, body: "Made up" }),
    };
  }

  /** The ids a member's own session gets back. An error is a failure, not a refusal. */
  async function idsOf(asked: PromiseLike<{ data: { id: string }[] | null; error: unknown }>) {
    const { data, error } = await asked;

    if (error) throw error;

    return data!.map(({ id }) => id).sort();
  }

  const change = (who: Role, table: string, id: string, to: Record<string, unknown>) =>
    clients[who].from(table).update(to).eq("id", id).select("id");
  const remove = (who: Role, table: string, id: string) =>
    idsOf(clients[who].from(table).delete().eq("id", id).select("id"));
  const rowOf = async (table: string, id: string) =>
    (await service.from(table).select("*").eq("id", id).maybeSingle()).data;

  /** Whose of the two offers somebody can reach, by every way there is of reaching one. */
  async function reached(who: Role) {
    const bucket = clients[who].storage.from(imagesBucket);
    const row = (table: string, key: keyof Offer) => async (one: Offer) =>
      (await idsOf(clients[who].from(table).select("id").eq("id", one[key]))).length > 0;
    const ways: Record<string, (one: Offer) => Promise<boolean>> = {
      quote: row("quotes", "quote"),
      supplier: row("suppliers", "supplier"),
      photo: row("quote_photos", "photo"),
      signed: async ({ file }) => !(await bucket.createSignedUrl(file, 60)).error,
      downloaded: async ({ file }) => !(await bucket.download(file)).error,
      listed: async ({ quote }) => (await bucket.list(`${org}/quotes/${quote}`)).data!.length > 0,
    };
    const found: Record<string, string[]> = {};

    for (const [way, reach] of Object.entries(ways)) {
      found[way] = [];
      if (await reach(won)) found[way].push("winner's");
      if (await reach(lost)) found[way].push("rival's");
    }

    return found;
  }

  /** A supplier is the whole organisation's (ADR-0050). Everything else goes with the Quote. */
  const byEveryWay = (...whose: string[]) => ({
    ...Object.fromEntries(
      ["quote", "photo", "signed", "downloaded", "listed"].map((way) => [way, whose]),
    ),
    supplier: ["winner's", "rival's"],
  });

  beforeAll(async () => {
    on = await stagedTender(org, "owner", 2);
    won = await offer("winner");
    lost = await offer("rival");
    await assign(on.items[0], "winner");
    await assign(on.items[0], "rival");
    await must(
      service.from("no_supplier_found").insert({
        org_id: org,
        tender_item_id: on.items[1],
        user_id: ids.rival,
        note: "None stock it",
      }),
    );
    reference = await store(`tenders/${on.tender}`);
  });

  afterAll(async () => {
    await files.remove(stored);
  });

  it("show the Owner every Quote, supplier, photo and file, whatever the plan", async () => {
    expect(await reached("owner")).toEqual(byEveryWay("winner's", "rival's"));
    await update("orgs", org, { plan_id: plainPlan });

    try {
      expect(await reached("owner")).toEqual(byEveryWay("winner's", "rival's"));
    } finally {
      await update("orgs", org, { plan_id: moneyPlan });
    }
  });

  it("show an Assignee their own and not their rival's, on the Item or off it", async () => {
    expect(await reached("winner")).toEqual(byEveryWay("winner's"));
    expect(await reached("rival")).toEqual(byEveryWay("rival's"));
    expect(await idsOf(clients.rival.from("quotes").select("id").eq("id", ruledOut))).toEqual([
      ruledOut,
    ]);
  });

  it.each(strangers)("show %s none of them", async (who) => {
    expect(await reached(who)).toEqual(
      who === "disabled" ? { ...byEveryWay(), supplier: [] } : byEveryWay(),
    );
  });

  it("show a Disabled member nothing of their own, as Owner or as sourcer", async () => {
    for (const table of ["quotes", "suppliers", "tender_item_assignees"]) {
      expect((await clients.disabled.from(table).select("org_id")).data, table).toEqual([]);
    }
  });

  it("go by the organisation somebody in two is looking at", async () => {
    const theirOwn = () => idsOf(clients.inBoth.from("quotes").select("id").eq("id", elsewhere));

    expect(await theirOwn()).toEqual([]);

    try {
      await update("users", ids.inBoth, { active_org_id: otherOrg });
      expect(await theirOwn()).toEqual([elsewhere]);
      expect(await reached("inBoth")).toEqual({ ...byEveryWay(), supplier: [] });
    } finally {
      await update("users", ids.inBoth, { active_org_id: org });
    }
  });

  it("take a Quote only from somebody who holds the Item, in their own name", async () => {
    const enter = (who: Role, item: string, by = who) =>
      clients[who].from("quotes").insert(quoteRow(org, item, by)).select("id");
    const [own] = await idsOf(enter("winner", on.items[0]));

    expect(await remove("winner", "quotes", own)).toEqual([own]);
    expect((await enter("winner", on.items[0], "rival")).error).toMatchObject(denied);
    expect((await enter("winner", on.items[1])).error).toMatchObject(denied);

    for (const who of ["owner", ...strangers] as const) {
      expect((await enter(who, on.items[0])).error, who).toMatchObject(denied);
    }
  });

  it.each(["winner", ...strangers] as const)("leave a rival's as it was for %s", async (who) => {
    const standing = async () => [
      await rowOf("quotes", lost.quote),
      await rowOf("quote_photos", lost.photo),
    ];
    const before = await standing();
    const taken = { unit_price: 1, created_by_user_id: ids[who] };
    const planted = { org_id: org, quote_id: lost.quote, storage_path: "x" };

    expect(await idsOf(change(who, "quotes", lost.quote, taken))).toEqual([]);
    expect(await remove(who, "quotes", lost.quote)).toEqual([]);
    expect(await idsOf(change(who, "quote_photos", lost.photo, planted))).toEqual([]);
    expect(await remove(who, "quote_photos", lost.photo)).toEqual([]);
    expect(
      (await clients[who].from("quote_photos").insert({ ...planted, uploaded_by_user_id: ids[who] }))
        .error,
    ).toMatchObject(denied);
    expect(await standing()).toEqual(before);

    const bucket = clients[who].storage.from(imagesBucket);
    const beside = pathIn(`quotes/${lost.quote}`);
    const away = pathIn(`tenders/${on.tender}`);

    for (const { error } of [
      await bucket.createSignedUploadUrl(beside),
      await bucket.upload(beside, onePixelJpeg(), jpeg),
      await bucket.upload(lost.file, onePixelJpeg(), jpeg),
      await bucket.move(lost.file, away),
      await bucket.copy(lost.file, away),
    ]) {
      expect(error).not.toBeNull();
    }

    await bucket.remove([lost.file]);
    expect((await files.download(lost.file)).error).toBeNull();
  });

  it.each(["winner", "owner"] as const)("let %s correct a Quote and its photos", async (who) => {
    const bucket = clients[who].storage.from(imagesBucket);
    const path = pathIn(`quotes/${won.quote}`);
    const signed = await bucket.createSignedUploadUrl(path);

    expect(signed.error).toBeNull();
    await must(bucket.uploadToSignedUrl(path, signed.data!.token, onePixelJpeg()));
    expect((await bucket.remove([path])).data).toHaveLength(1);
    expect(await idsOf(change(who, "quotes", won.quote, { detail_notes: who }))).toEqual([
      won.quote,
    ]);
  });

  it("do not let an Assignee put their Quote in a rival's name", async () => {
    const given = await change("winner", "quotes", won.quote, { created_by_user_id: ids.rival });

    expect(given.error).toMatchObject(denied);
  });

  it("guard the folder of Quote files and leave the client's pictures alone", async () => {
    for (const who of active) {
      const bucket = clients[who].storage.from(imagesBucket);

      expect((await bucket.createSignedUrl(reference, 60)).error, who).toBeNull();
    }

    // A folder that names no Quote is nobody's, and is not an error to list either.
    const bucket = clients.owner.storage.from(imagesBucket);

    await store("quotes/not-a-quote");
    expect(await bucket.list(`${org}/quotes/not-a-quote`)).toEqual({ data: [], error: null });
    expect((await bucket.createSignedUploadUrl(`${org}/quotes/x.jpg`)).error).not.toBeNull();
  });

  it.each(active)("take no supplier or news straight from %s", async (who) => {
    const news = { org_id: org, user_id: ids[who], type: "selected", body: "Made up" };

    const rows: [string, string, Record<string, string>][] = [
      ["suppliers", won.supplier, { org_id: org, name: `Direct ${who}` }],
      ["notifications", won.news, news],
    ];

    for (const [table, id, row] of rows) {
      const direct = clients[who].from(table);

      expect((await direct.insert(row)).error, table).toMatchObject(denied);
      expect((await direct.update(row).eq("id", id)).error, table).toMatchObject(denied);
      expect((await direct.delete().eq("id", id)).error, table).toMatchObject(denied);
    }
  });

  it("tell each reader only their own news", async () => {
    for (const who of roles) {
      const told = clients[who].from("notifications").select("id").eq("tender_id", on.tender);
      const theirNews = { winner: [won.news], rival: [lost.news] }[who as string] ?? [];

      expect(await idsOf(told), who).toEqual(theirNews);
    }
  });

  it("let each put themselves on an Item, and only the Owner anybody else", async () => {
    const place = (whom: Role) => ({ tender_item_id: on.items[1], user_id: ids[whom] });
    const table = (who: Role) => clients[who].from("tender_item_assignees");
    const add = (who: Role, whom: Role) => table(who).insert({ org_id: org, ...place(whom) });
    const takeOff = (who: Role, whom: Role) => must(table(who).delete().match(place(whom)));
    const holders = async () =>
      (await table("rival").select("user_id").eq("tender_item_id", on.items[1])).data;

    for (const who of ["winner", "bystander", "admin", "inBoth"] as const) {
      await must(add(who, who));
      expect(await holders(), who).toEqual([{ user_id: ids[who] }]);
      await takeOff(who, who);
      expect(await holders(), who).toEqual([]);
    }

    await must(add("owner", "rival"));

    for (const who of ["winner", ...strangers] as const) {
      expect((await add(who, "owner")).error, who).toMatchObject(denied);
      await takeOff(who, "rival");
      expect(await holders(), who).toEqual([{ user_id: ids.rival }]);
    }

    // Nor by passing on a place of one's own.
    expect(
      (await table("rival").update({ user_id: ids.winner }).match(place("rival"))).error,
    ).toMatchObject(denied);
    await takeOff("owner", "rival");
    expect(await holders()).toEqual([]);
  });

  it("name no supplier and no Assignee of another organisation", async () => {
    const foreign = { supplier_id: otherSupplier };
    const entered = { ...quoteRow(org, on.items[0], "winner"), ...foreign };

    expect((await clients.winner.from("quotes").insert(entered)).error).toMatchObject(denied);

    for (const who of ["winner", "owner"] as const) {
      expect((await change(who, "quotes", won.quote, foreign)).error, who).toMatchObject(denied);
    }

    // The winner is in the first organisation only.
    const outsider = { tender_item_id: theirs.items[0], user_id: ids.winner, org_id: otherOrg };

    try {
      await update("users", ids.inBoth, { active_org_id: otherOrg });
      expect(await ask(clients.inBoth, "supplier_is_ours", { supplier })).toBe(false);
      expect(
        (await clients.inBoth.from("tender_item_assignees").insert(outsider)).error,
      ).toMatchObject(denied);
    } finally {
      await update("users", ids.inBoth, { active_org_id: org });
    }
  });

  it("are not filed on an Item of another organisation the member is in", async () => {
    const [item] = theirs.items;
    const place = { tender_item_id: item, user_id: ids.inBoth };
    const table = (name: string) => clients.inBoth.from(name);
    const joining = (orgId: string) =>
      table("tender_item_assignees").insert({ org_id: orgId, ...place });
    const moved = { tender_item_id: on.items[1], user_id: ids.inBoth };

    expect((await joining(org)).error).toMatchObject(denied);
    expect(
      (await table("no_supplier_found").insert({ org_id: org, ...place })).error,
    ).toMatchObject(denied);

    // Nor by way of a place, or a note, on an Item that is this organisation's.
    for (const name of ["tender_item_assignees", "no_supplier_found"]) {
      await must(table(name).insert({ org_id: org, ...moved }));
      expect(
        (await table(name).update({ tender_item_id: item }).match(moved)).error,
        name,
      ).toMatchObject(denied);
      await must(table(name).delete().match(moved));
    }

    // A place and its Item are the same organisation's: the foreign keys hold that, and so
    // does the policy on Quotes. The policy is tested on its own, with a row planted past them.
    const held = { org_id: org, ...place };
    const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });

    try {
      expect((await service.from("tender_item_assignees").insert(held)).error?.code).toBe("23503");
      await sql.begin(async (tx) => {
        await tx`set local session_replication_role = replica`;
        await tx`insert into tender_item_assignees ${tx(held)}`;
      });
      expect((await table("quotes").insert(quoteRow(org, item, "inBoth"))).error).toMatchObject(
        denied,
      );
    } finally {
      await must(service.from("tender_item_assignees").delete().match(place));
      await sql.end();
    }

    try {
      await update("users", ids.inBoth, { active_org_id: otherOrg });
      await must(joining(otherOrg));
      await must(table("tender_item_assignees").delete().match(place));
    } finally {
      await update("users", ids.inBoth, { active_org_id: org });
    }
  });

  it("show everybody a No Supplier Found, and let only its author write it", async () => {
    const said = (who: Role) => ({ tender_item_id: on.items[1], user_id: ids[who] });
    const table = (who: Role) => clients[who].from("no_supplier_found");
    const key = { onConflict: "tender_item_id,user_id" };

    for (const who of ["owner", "winner", "bystander", "admin", "inBoth"] as const) {
      await must(table(who).update({ note: "Changed" }).match(said("rival")));
      await must(table(who).delete().match(said("rival")));
      expect(
        (await table(who).insert({ org_id: org, ...said("disabled") })).error,
        who,
      ).toMatchObject(denied);
      expect((await table(who).select("note").match(said("rival"))).data, who).toEqual([
        { note: "None stock it" },
      ]);
    }

    for (const note of ["First", "Second"]) {
      await must(table("winner").upsert({ org_id: org, ...said("winner"), note }, key));
    }

    expect((await table("winner").delete().match(said("winner")).select("note")).data).toEqual([
      { note: "Second" },
    ]);
  });

  it("get their id from the database, and a deleted one's files stay closed", async () => {
    const { items } = await stagedTender(org, "owner", 2);
    const gone = await stagedQuote(org, items[0], "rival");
    const file = await store(`quotes/${gone}`);
    const bucket = clients.winner.storage.from(imagesBucket);
    const unreachable = async () => {
      expect((await bucket.list(`${org}/quotes/${gone}`)).data).toEqual([]);
      expect((await bucket.createSignedUrl(file, 60)).error).not.toBeNull();
      expect((await bucket.download(file)).error).not.toBeNull();
    };

    expect(await remove("winner", "tender_items", items[0])).toEqual([items[0]]);

    const [own] = await idsOf(
      clients.winner
        .from("quotes")
        .insert({ id: gone, ...quoteRow(org, on.items[0], "winner") })
        .select("id"),
    );

    expect(own).not.toBe(gone);
    await unreachable();
    // An id does not change afterwards either.
    expect(await idsOf(change("winner", "quotes", own, { id: gone }))).toEqual([own]);
    await unreachable();
    expect(await remove("winner", "quotes", own)).toEqual([own]);
  });

  it("do not say whether a supplier put on one had been rung before", async () => {
    const own = await stagedQuote(org, on.items[0], "winner");
    const suppliers = () => clients.winner.from("suppliers");

    await update("suppliers", lost.supplier, { created_at: "2026-08-01T00:00:00Z" });

    for (const name of ["Rung by rival", "Rung by nobody"]) {
      const id = await supplierId("winner", name);

      expect(await idsOf(change("winner", "quotes", own, { supplier_id: id }))).toEqual([own]);
      expect((await suppliers().select("id, name").eq("id", id)).data).toEqual([{ id, name }]);

      for (const columns of ["created_at", "changed_at", "changed_by_user_id", "*"]) {
        expect((await suppliers().select(columns).eq("id", id)).error, columns).toMatchObject(denied);
      }

      expect(
        (await suppliers().select("id").eq("id", id).lt("created_at", "2026-08-02")).error,
      ).toMatchObject(denied);
    }

    expect(await remove("winner", "quotes", own)).toEqual([own]);
  });

  it("go with a Tender only for its Owner, and so does one nobody has Quoted", async () => {
    const quoted = await stagedTender(org, "owner", 1);
    const unquoted = await stagedTender(org, "owner", 1);
    const empty = await stagedTender(org, "owner", 0);

    await stagedQuote(org, quoted.items[0], "rival");

    for (const { tender } of [quoted, unquoted, empty]) {
      for (const who of ["winner", "rival", ...strangers] as const) {
        expect(await remove(who, "tenders", tender), who).toEqual([]);
      }

      expect(await remove("owner", "tenders", tender)).toEqual([tender]);
    }
  });

  it("keeps its last Item, unless its Owner deletes it", async () => {
    const { tender, items } = await stagedTender(org, "owner", 2);
    const removeAll = (who: Role) =>
      clients[who].from("tender_items").delete().eq("tender_id", tender).select("id");

    await stagedQuote(org, items[0], "rival");

    for (const who of ["winner", "bystander", "admin", "inBoth"] as const) {
      expect((await removeAll(who)).error, who).toMatchObject(denied);
    }

    // One at a time the last one stays, and so does the Tender it is on.
    expect(await remove("bystander", "tender_items", items[0])).toEqual([items[0]]);

    const last = clients.bystander.from("tender_items").delete().eq("id", items[1]);

    expect((await last).error).toMatchObject(denied);
    expect(await remove("bystander", "tenders", tender)).toEqual([]);
    expect(await idsOf(removeAll("owner"))).toEqual([items[1]]);
    expect(await remove("owner", "tenders", tender)).toEqual([tender]);
  });

  it("removes an Item as it was seen for a member, and for nobody else", async () => {
    const { items } = await stagedTender(org, "owner", 2);
    const own = await stagedQuote(org, items[0], "winner");
    const file = await photo(org, own, "winner");
    const mark = (ids: string[]) =>
      createHash("sha256").update(`${ids.toSorted().join(",")}\nGloves`).digest("hex");
    const removal = (who: Role, item: string, ids: string[]) =>
      ask(clients[who], "remove_item_as_seen", { item, seen: mark(ids) });

    expect(await removal("disabled", items[0], [own, file])).toBe("not_found");
    expect(await removal("owner", theirs.items[0], [elsewhere])).toBe("not_found");
    expect(await rowOf("tender_items", items[0])).not.toBeNull();
    expect(await rowOf("tender_items", theirs.items[0])).not.toBeNull();

    // The Owner is asked about the price. Somebody who may not see it is told of none.
    expect(await removal("owner", items[0], [])).toBe("changed");
    expect(await removal("bystander", items[0], [own, file])).toBe("changed");
    expect(await removal("bystander", items[1], [])).toBe("removed");
    expect(await removal("owner", items[0], [own, file])).toBe("removed");
    expect(await rowOf("quotes", own)).toBeNull();
  });

  it("still go with their Item, and free it when an Assignee deletes the Selected one", async () => {
    const { items } = await stagedTender(org, "owner", 2);
    const own = await stagedQuote(org, items[0], "winner");
    const rivals = await stagedQuote(org, items[1], "rival");

    await update("tender_items", items[0], { selected_quote_id: own });
    expect(await remove("winner", "quotes", own)).toEqual([own]);
    expect(await rowOf("tender_items", items[0])).toMatchObject({ selected_quote_id: null });
    expect(await remove("bystander", "tender_items", items[1])).toEqual([items[1]]);
    expect(await rowOf("quotes", rivals)).toBeNull();
  });
});

describe("the decisions and the rulings", () => {
  const denied = { code: "42501" };
  const others = ["winner", "rival", "bystander", "admin", "inBoth"] as const;
  const hidden = {
    tender_items: ["landed_cost_confirmed_at", "landed_cost_per_unit", "selected_quote_id",
      "selling_price_per_unit", "updated_at"],
    quotes: ["ruled_out_at", "ruled_out_by_user_id", "ruled_out_note", "updated_at"],
  };

  let on: Staged;
  let own = "";
  let bad = "";

  const change = (who: Role, table: string, id: string, to: Record<string, unknown>) =>
    clients[who].from(table).update(to).eq("id", id).select("id");
  const rowOf = async (table: string, id: string) => {
    const { data, error } = await service.from(table).select("*").eq("id", id).single();

    if (error) throw error;

    return data;
  };

  // Selected, priced and confirmed on the first Item, where the rival's Quote is Ruled Out.
  beforeAll(async () => {
    on = await stagedTender(org, "owner", 2);
    own = await stagedQuote(org, on.items[0], "winner");
    bad = await stagedQuote(org, on.items[0], "rival");
    await update("tender_items", on.items[0], { selected_quote_id: own, ...priced });
    await update("quotes", bad, { ruled_out_by_user_id: ids.owner, ...judged });
  });

  it.each(Object.entries(hidden))("are columns of %s no session reads", async (table, columns) => {
    for (const who of roles) {
      const read = (what: string) => clients[who].from(table).select(what);

      expect((await read("*")).error, who).toMatchObject(denied);
      expect((await read("id").limit(1)).error, who).toBeNull();

      for (const column of columns) {
        for (const asked of [
          read(column),
          read("id").not(column, "is", null),
          read("id").order(column),
          clients[who].from(table).update({ [column]: null }).eq("id", ids.owner).select(column),
        ]) {
          expect((await asked).error, `${who} ${column}`).toMatchObject(denied);
        }
      }
    }
  });

  // A column added to either table lands here until a migration has granted it, or this list
  // has said that members are not to read it.
  it("leave every other column readable, and none undecided", async () => {
    for (const who of roles) {
      const codes = clients[who].from("tender_items").select("material_code, client_request_number");

      expect((await codes.limit(1)).error, who).toBeNull();
    }

    const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });

    try {
      for (const [table, columns] of Object.entries(hidden)) {
        const found = await sql`
          select attname::text as name from pg_attribute
          where attrelid = ${`public.${table}`}::regclass and attnum > 0 and not attisdropped
            and not has_column_privilege('authenticated', attrelid, attnum, 'select')
          order by attname`;

        expect(found.map(({ name }) => name), table).toEqual(columns);
      }
    } finally {
      await sql.end();
    }
  });

  it.each(others)("on an Item are refused to %s, whatever value they send", async (who) => {
    const before = await rowOf("tender_items", on.items[0]);

    for (const column of ["selected_quote_id", ...Object.keys(priced)]) {
      // What it already is, and nothing at all: the same answer.
      for (const value of [before[column], null]) {
        const tried = await change(who, "tender_items", on.items[0], { [column]: value });

        expect(tried.error, column).toMatchObject(denied);
      }
    }

    const added = { org_id: org, tender_id: on.tender, product_name: "Gloves", quantity: 1,
      unit: "piece", ordinal: 9 };
    const table = clients[who].from("tender_items");

    expect((await table.insert({ ...added, selling_price_per_unit: 1 })).error).toMatchObject(denied);
    expect(
      (await table.upsert({ ...added, id: on.items[0], selected_quote_id: null })).error,
    ).toMatchObject(denied);
    expect(await rowOf("tender_items", on.items[0])).toEqual(before);
    // What is not a decision is still anybody's to correct.
    await must(change(who, "tender_items", on.items[1], { description: who }));
    expect(await rowOf("tender_items", on.items[1])).toMatchObject({ description: who });
  });

  it("reach nothing in a Disabled member's hands, on a Tender they own", async () => {
    const [item] = disabledOnes.items;
    const before = await rowOf("tender_items", item);

    expect((await change("disabled", "tender_items", item, { selected_quote_id: null })).data)
      .toEqual([]);
    expect(await rowOf("tender_items", item)).toEqual(before);
  });

  it("are the Owner's, in the organisation they own the Tender in", async () => {
    const [, item] = on.items;
    const quote = await stagedQuote(org, item, "winner");
    const all = { selected_quote_id: quote, ...priced };

    await must(change("owner", "tender_items", item, all));
    expect(await rowOf("tender_items", item)).toMatchObject(all);
    // Ruling the Selected one out takes the selection off, as it did.
    await must(change("owner", "quotes", quote, { ruled_out_by_user_id: ids.owner, ...judged }));
    expect(await rowOf("tender_items", item)).toMatchObject({ selected_quote_id: null });

    const theirItem = { selling_price_per_unit: 201 };

    expect((await change("inBoth", "tender_items", theirs.items[0], theirItem)).data).toEqual([]);

    try {
      await update("users", ids.inBoth, { active_org_id: otherOrg });
      await must(change("inBoth", "tender_items", theirs.items[0], theirItem));
      expect(await rowOf("tender_items", theirs.items[0])).toMatchObject(theirItem);
      expect((await change("inBoth", "tender_items", item, theirItem)).data).toEqual([]);
    } finally {
      await update("users", ids.inBoth, { active_org_id: org });
    }
  });

  it("leave an Owner without the money only the cost that follows a selection", async () => {
    const { items } = await stagedTender(org, "owner", 1);
    const quote = await stagedQuote(org, items[0], "winner");
    const write = async (to: Record<string, unknown>) =>
      (await change("owner", "tender_items", items[0], to)).error;
    const chosen = { selected_quote_id: quote };

    // A price with more places than the cost has, which is rounded as the column rounds it.
    await update("quotes", quote, { fx_rate_applied: 1.23456789 });

    const { unit_price_reporting: price } = await rowOf("quotes", quote);

    await update("orgs", org, { plan_id: plainPlan });

    try {
      for (const refused of [
        { selling_price_per_unit: 1 },
        { landed_cost_confirmed_at: null },
        { landed_cost_per_unit: price },
        { ...chosen, landed_cost_per_unit: 1 },
        { ...chosen, landed_cost_per_unit: price, selling_price_per_unit: null },
      ]) {
        expect(await write(refused), JSON.stringify(refused)).toMatchObject(denied);
      }

      expect(await write({ ...chosen, landed_cost_per_unit: price })).toBeNull();
      expect(await rowOf("tender_items", items[0])).toMatchObject({
        ...chosen,
        landed_cost_per_unit: Number(Number(price).toFixed(4)),
      });
      expect(await write({ selected_quote_id: null, landed_cost_per_unit: null })).toBeNull();

      // A cost somebody typed while the plan had it stays, whatever is selected.
      await update("tender_items", items[0], priced);
      expect(await write({ ...chosen, landed_cost_per_unit: price })).toMatchObject(denied);
      expect(await write(chosen)).toBeNull();
      expect(await rowOf("tender_items", items[0])).toMatchObject({ ...chosen, ...priced });
    } finally {
      await update("orgs", org, { plan_id: moneyPlan });
    }
  });

  it("on a Quote are not its sourcer's to write, or to find out about", async () => {
    const cleared = { ruled_out_by_user_id: null, ruled_out_at: null, ruled_out_note: null };
    const mark = { ruled_out_by_user_id: ids.rival, ruled_out_at: judged.ruled_out_at };
    const standing = { ruled_out_by_user_id: ids.owner, ...judged };
    const plain = await stagedQuote(org, on.items[0], "rival");

    // The same answer for one that is Ruled Out and one that is not, and neither moves.
    for (const [quote, as] of [[bad, standing], [plain, cleared]] as const) {
      for (const to of [cleared, mark, { ruled_out_note: "Mine" }, { unit_price: 99 }]) {
        expect(await change("rival", "quotes", quote, to)).toMatchObject({
          data: [{ id: quote }],
          error: null,
        });
        expect(await rowOf("quotes", quote)).toMatchObject(as);
      }
    }

    // A different offer is one nobody has judged, whether or not the correction says so.
    await must(change("rival", "quotes", bad, { quoted_unit: "piece" }));
    expect(await rowOf("quotes", bad)).toMatchObject({ quoted_unit: "piece", ...cleared });

    // The Owner's mark carries the Owner's name, whatever it was sent with.
    await must(change("owner", "quotes", bad, { ...mark, ruled_out_note: "Wrong size" }));
    expect(await rowOf("quotes", bad)).toMatchObject(standing);
    await must(change("owner", "quotes", bad, cleared));
    expect(await rowOf("quotes", bad)).toMatchObject(cleared);
  });

  it("do not come with a new Quote, or let the Owner put one in another name", async () => {
    await assign(on.items[1], "rival");

    const { data } = await clients.rival
      .from("quotes")
      .insert({ ...quoteRow(org, on.items[1], "rival"), ruled_out_by_user_id: ids.owner, ...judged })
      .select("id")
      .single();

    expect(await rowOf("quotes", data!.id)).toMatchObject({ ruled_out_at: null });
    expect(
      (await change("owner", "quotes", data!.id, { created_by_user_id: ids.owner })).error,
    ).toMatchObject(denied);
  });
});

describe("who hands a Tender over", () => {
  const give = async (who: Role, { tender }: Staged, to: Role) => {
    const table = clients[who].from("tenders");
    const { data, error } = await table.update({ owner_user_id: ids[to] }).eq("id", tender).select("id");

    return error ? error.code : data.length;
  };
  const ownerOf = async ({ tender }: Staged) =>
    (await service.from("tenders").select("owner_user_id").eq("id", tender).single()).data!
      .owner_user_id;
  const others = ["winner", "rival", "bystander", "admin", "inBoth"] as const;

  it("is its Owner, and nobody else while they are there", async () => {
    const on = await stagedTender(org, "owner", 1);

    for (const who of others) {
      expect(await give(who, on, who), who).toBe("42501");
      // The rest of it is still anybody's to correct.
      await must(clients[who].from("tenders").update({ title: who }).eq("id", on.tender));
    }

    expect(await give("disabled", on, "disabled")).toBe(0);
    expect(await ownerOf(on)).toBe(ids.owner);
    expect(await give("owner", on, "disabled")).toBe("23514");
    expect(await give("owner", on, "winner")).toBe(1);
    // It is the winner's now, and no longer the one's who gave it away.
    expect(await give("owner", on, "owner")).toBe("42501");
    expect(await ownerOf(on)).toBe(ids.winner);
  });

  it("is an Org Admin of its own organisation once the Owner is Disabled", async () => {
    const on = await stagedTender(org, "disabled", 1);
    const inOther = { user_id: ids.inBoth, org_id: otherOrg };
    const admin = (is: boolean) =>
      must(service.from("memberships").update({ is_org_admin: is }).match(inOther));

    await admin(true);

    try {
      for (const who of ["owner", "winner", "rival", "bystander", "inBoth"] as const) {
        expect(await give(who, on, who), who).toBe("42501");
      }
    } finally {
      await admin(false);
    }

    expect(await give("disabled", on, "admin")).toBe(0);
    expect(await ownerOf(on)).toBe(ids.disabled);
    expect(await give("admin", on, "bystander")).toBe(1);
    expect(await ownerOf(on)).toBe(ids.bystander);
    expect(await give("admin", on, "admin")).toBe("42501");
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
    supplier_is_ours: { supplier: id },
    remove_item_as_seen: { item: id, seen: "" },
    i_am_org_admin: {},
    quotation_now: { tender: id },
    last_quotation_note: { tender: id },
    send_quotation: { quotation: id, shown: "", typed: 1 },
    paper_picture_is_kept: { path: "" },
    purchasing_now: { tender: id },
    purchase_order_now: { purchase_order: id },
    save_purchase_order: { tender: id, purchase_order: null, known: null, shown: "", source: "", terms: {}, lines: [] },
    send_purchase_order: { tender: id, purchase_order: null, known: null, shown: "", source: "", terms: {}, lines: [] },
    picture_is_on_an_order: { path: "" },
    invoice_org_id: {},
    next_invoice_number: { day: "2027-01-12" },
    invoice_clients: {},
    known_item_names: { names: [] },
    tax_invoice_start: {},
    client_po_now: { client_po: id },
    save_company_details: { known: {}, says: {} },
    save_invoice_client: { client: id, known: 1, says: {} },
    save_client_po: { client_po: null, known: null, says: {}, lines: [] },
    save_tax_invoice: { client_po: id, tax_invoice: null, known: null, says: {} },
    issue_tax_invoice: { client_po: id, tax_invoice: null, known: null, shown: "", says: {} },
    client_po_file_is_kept: { path: "" },
    picture_is_on_an_invoice: { path: "" },
    ask_supplier: { item: id, supplier: id },
    take_back_ask: { item: id, supplier: id },
    save_supplier: { supplier: null, known: null, says: {}, sure: false, in_org: id },
    delete_supplier: { supplier: id, known: 1 },
    supplier_last_change: { supplier: id },
    supplier_standings: { supplier: id },
    asks_waiting: {},
    suppliers_listed: {},
    supplier_now: { supplier: id },
    suppliers_for_item: { item: id },
    supplier_key: { name: "" },
    words_of: { says: "" },
    share_a_word: { one: [], other: [] },
  };
  /** What these do is held to the caller's own rights, so they do not run as their owner. */
  const asTheCaller = [
    "remove_item_as_seen", "save_company_details", "asks_waiting", "suppliers_listed", "supplier_now", "suppliers_for_item",
    "supplier_key", "words_of", "share_a_word",
  ];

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

      expect(found).toHaveLength(44);

      for (const { name, ...rest } of found) {
        expect(rest, name).toEqual({
          definer: !asTheCaller.includes(name),
          config: ["search_path=public, pg_temp"],
          callers: ["authenticated"],
        });
      }
    } finally {
      await sql.end();
    }
  });
});
