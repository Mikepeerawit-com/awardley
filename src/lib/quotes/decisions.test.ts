import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { signIn } from "@/lib/auth/session";
import { getComparisonSheet } from "@/lib/comparison/sheet";
import { batchSize } from "@/lib/supabase/in-batches";
import { createServiceClient } from "@/lib/supabase/service-client";
import { createSessionClient, memoryCookieStore } from "@/lib/supabase/session-client";
import { getTender } from "@/lib/tenders/tenders";
import { listMyWork } from "@/lib/tenders/my-work";
import { listWorklist } from "@/lib/tenders/worklist";

import { decisionsOn, rulingsOn } from "./decisions";
import { answeredBy, countItemSourcing, listQuotes } from "./quotes";

/**
 * A Tender with one more Item than the API answers in one call. The Assignee has Quoted every
 * Item, the Owner has recorded No Supplier Found on every one, and a newcomer holds them all
 * and has answered for none.
 */

const service = createServiceClient();
const run = crypto.randomUUID().slice(0, 8);
const owner = memoryCookieStore();
const assignee = memoryCookieStore();
const newcomer = memoryCookieStore();
const today = "2026-08-09";
const itemIds = Array.from({ length: batchSize + 1 }, () => crypto.randomUUID());
const people: string[] = [];

let org = "";
let tender = "";
let supplier = "";

async function staged(table: string, row: Record<string, unknown>): Promise<string> {
  const { data, error } = await service.from(table).insert(row).select("id").single();

  if (error) throw error;

  return data.id;
}

const aTender = () => ({
  org_id: org,
  client_name: "Bangkok General",
  title: "Examination gloves",
  date_received: "2026-08-01",
  internal_quote_deadline: "2026-08-10",
  client_submission_deadline: "2026-08-17",
  owner_user_id: people[0],
});

async function insertAll(table: string, rows: Record<string, unknown>[]) {
  const { error } = await service.from(table).insert(rows);

  if (error) throw error;
}

const itemsOn = (tender_id: string, ids: string[]) =>
  insertAll(
    "tender_items",
    ids.map((id, ordinal) => ({
      ...{ id, org_id: org, tender_id, ordinal, selling_price_per_unit: ordinal },
      ...{ product_name: "Gloves", quantity: 1, unit: "piece" },
    })),
  );

/** One Quote from the Assignee on each Item named, every one Ruled Out with its own note. */
const quotesOn = (items: string[]) =>
  insertAll(
    "quotes",
    items.map((tender_item_id, index) => ({
      ...{ org_id: org, tender_item_id, supplier_id: supplier, created_by_user_id: people[1] },
      ...{ unit_price: 10, currency: "THB", quoted_unit: "piece", match_type: "exact" },
      ...{ fx_rate_mid: 1, fx_rate_applied: 1, fx_rate_as_of: "2026-08-18" },
      ...{ quoted_at: "2026-08-18", ruled_out_by_user_id: people[0] },
      ...{ ruled_out_at: "2026-08-19T00:00:00Z", ruled_out_note: String(index) },
    })),
  );

beforeAll(async () => {
  org = await staged("orgs", { name: `Decisions ${run}`, plan_id: "paid" });

  for (const [name, store] of Object.entries({ owner, assignee, newcomer })) {
    const account = { email: `decisions-${name}-${run}@example.test`, password: run + run };
    const { data, error } = await service.auth.admin.createUser({
      ...account,
      email_confirm: true,
    });

    if (error) throw error;

    const id = data.user.id;

    people.push(id);
    await staged("users", { id, active_org_id: org, name, email: account.email });
    await staged("memberships", { user_id: id, org_id: org });
    expect(await signIn(account, store)).toMatchObject({ ok: true });
  }

  supplier = await staged("suppliers", { org_id: org, name: "Ace Medical" });

  tender = await staged("tenders", aTender());
  await itemsOn(tender, itemIds);
  await quotesOn(itemIds);

  const each = (user_id: string) =>
    itemIds.map((tender_item_id) => ({ org_id: org, tender_item_id, user_id }));

  await insertAll("no_supplier_found", each(people[0]));
  await insertAll("tender_item_assignees", each(people[2]));
});

afterAll(async () => {
  await service.from("tenders").delete().eq("org_id", org);
  await service.from("suppliers").delete().eq("org_id", org);

  for (const id of people) {
    await service.from("users").delete().eq("id", id);
    await service.auth.admin.deleteUser(id);
  }

  await service.from("orgs").delete().eq("id", org);
});

// Over 1,000 Items each, on a database every other suite is using at the same moment: the
// default five seconds would measure how busy it is.
describe("a Tender too long for one answer", { timeout: 30_000 }, () => {
  it("is read whole by its Owner, each decision on its own Item", async () => {
    const decisions = await decisionsOn(tender, owner);
    const notes = [...(await rulingsOn(tender, owner)).values()].map((row) => row.ruled_out_note);

    expect(itemIds.map((id) => decisions.get(id)?.selling_price_per_unit)).toEqual(
      itemIds.map((_id, index) => index),
    );
    expect(new Set(notes).size).toBe(itemIds.length);
  });

  it("is drawn whole on the sheet, in order, each Item with its own Quote", async () => {
    const { items } = await getComparisonSheet(tender, owner);

    expect(
      items.map((item) => ({
        id: item.id,
        price: item.sellingPricePerUnit,
        quotes: item.quotes.map((quote) => [quote.tenderItemId, quote.ruledOut?.note]),
        quoteCount: item.sourcing.quoteCount,
      })),
    ).toEqual(
      itemIds.map((id, index) => ({
        id,
        price: index,
        quotes: [[id, String(index)]],
        quoteCount: 1,
      })),
    );
  });

  it("tells an Assignee none of it, and that every Item is Quoted", async () => {
    const counts = await countItemSourcing(itemIds, assignee);

    expect((await decisionsOn(tender, assignee)).size).toBe(0);
    expect((await rulingsOn(tender, assignee)).size).toBe(0);
    expect(itemIds.filter((id) => counts.get(id)?.quoteCount !== 1)).toEqual([]);
  });

  it("counts every No Supplier Found on it", async () => {
    const counts = await countItemSourcing(itemIds, newcomer);

    expect(itemIds.filter((id) => counts.get(id)?.noSupplierFoundCount !== 1)).toEqual([]);
  });

  it("knows every Item one person has answered for, whichever way they answered", async () => {
    const answered = (who: number, store: typeof owner) =>
      answeredBy(itemIds, { userId: people[who], orgId: org }, createSessionClient(store));

    expect((await answered(0, owner)).size).toBe(itemIds.length);
    expect((await answered(1, assignee)).size).toBe(itemIds.length);
    expect((await answered(2, newcomer)).size).toBe(0);
  });

  it("is all on My work, in the Items' order, for somebody who owes the whole of it", async () => {
    expect((await listMyWork(today, org, newcomer)).map((row) => row.itemId)).toEqual(itemIds);
  });

  it("opens with every Item in order, so each link on My work has an Item to find", async () => {
    const { items } = (await getTender(tender, org, newcomer))!;

    expect(items.map((item) => item.id)).toEqual(itemIds);
    expect(items.filter((item) => item.assignees[0]?.id !== people[2])).toEqual([]);
  });

  it("is on the worklist with every Item counted, and the one nobody has answered for", async () => {
    const long = await staged("tenders", aTender());
    const ids = itemIds.map(() => crypto.randomUUID());

    await itemsOn(long, ids);
    // All but the one the API would have left out, so without it this reads as Quoted.
    await quotesOn([...ids].sort().slice(0, -1));

    const { sections } = await listWorklist(today, org, owner, { viewerId: people[0] });

    expect(sections.flatMap((section) => section.tenders).find((row) => row.id === long))
      .toMatchObject({ itemCount: ids.length, notYetSourced: 1, progress: "sourcing" });
  });
});

it("lists every Quote on an Item that has too many for one answer", async () => {
  const crowded = await staged("tenders", aTender());
  const item = await staged("tender_items", {
    ...{ org_id: org, tender_id: crowded, ordinal: 0 },
    ...{ product_name: "Gloves", quantity: 1, unit: "piece" },
  });

  await quotesOn(itemIds.map(() => item));

  const quotes = await listQuotes(item, owner, crowded);
  const ids = quotes.map((quote) => quote.id);

  // Entered in one statement, so at one instant: the id is what settles the order.
  expect(ids).toEqual([...new Set(ids)].sort());
  expect(ids).toHaveLength(itemIds.length);
  expect(quotes.filter((quote) => quote.ruledOut === null)).toEqual([]);
}, 30_000);

it("keeps every Tender on a worklist too long for one answer", async () => {
  const before = (await listWorklist(today, org, owner, { viewerId: people[0] })).total;

  await insertAll("tenders", itemIds.map(aTender));

  expect((await listWorklist(today, org, owner, { viewerId: people[0] })).total).toBe(before + itemIds.length);
}, 30_000);

it.each<[string, string, () => Promise<unknown>]>([
  ["the sheet", "tender_items", () => getComparisonSheet(tender, owner)],
  ["the sheet", "quotes", () => getComparisonSheet(tender, owner)],
  ["an Item's Quotes", "quotes", () => listQuotes(itemIds[0], owner, tender)],
  ["the worklist", "tenders", () => listWorklist(today, org, owner, { viewerId: people[0] })],
  ["the worklist", "tender_items", () => listWorklist(today, org, owner, { viewerId: people[0] })],
  ["a Tender", "tender_items", () => getTender(tender, org, owner)],
  ["the worklist", "no_supplier_found", () => listWorklist(today, org, owner, { viewerId: people[0] })],
  ["My work", "tender_item_assignees", () => listMyWork(today, org, newcomer)],
  ["My work", "tender_items", () => listMyWork(today, org, newcomer)],
  ["My work", "quotes", () => listMyWork(today, org, newcomer)],
  ["My work", "no_supplier_found", () => listMyWork(today, org, newcomer)],
])("%s says so when %s cannot be read, rather than leaving it out", async (_screen, table, read) => {
  const real = globalThis.fetch;
  const failing = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const url = input instanceof Request ? input.url : String(input);

    return url.includes(`/rest/v1/${table}?`)
      ? Promise.resolve(Response.json({ code: "57014", message: "timeout" }, { status: 400 }))
      : real(input, init);
  });

  try {
    await expect(read()).rejects.toThrow("timeout");
  } finally {
    failing.mockRestore();
  }
});
