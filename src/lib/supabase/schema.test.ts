import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { reportUnlessRoutine } from "@/test/postgres-notices";

import { createServiceClient } from "./service-client";

/**
 * The v1 schema, asserted through the same client library the app uses. Two kinds of
 * claim live here, and the second is the reason the file exists.
 *
 * The first is ordinary: the tables are there, the generated column computes, the
 * CHECK constraints refuse what they are meant to refuse.
 *
 * The second guards four *absences* that each look like an oversight and are not — no
 * `tenders.status`, no unique index on `(tender_item_id, supplier_id)`, `outcome` on
 * the Item rather than the Tender, no `users.mobile`. Every one of them is a thing a
 * future reader will helpfully add back. A comment cannot stop that; a failing test
 * can. See buildspec_2.md, "Four schema decisions a future reader will want to undo".
 */

const run = crypto.randomUUID().slice(0, 8);

const service = createServiceClient();

const fixture = {
  orgId: "",
  userId: "",
  supplierId: "",
  tenderId: "",
  tenderItemId: "",
};

function quote(overrides: Record<string, unknown> = {}) {
  return {
    org_id: fixture.orgId,
    tender_item_id: fixture.tenderItemId,
    supplier_id: fixture.supplierId,
    created_by_user_id: fixture.userId,
    unit_price: 12.5,
    currency: "CNY",
    quoted_unit: "piece",
    fx_rate_mid: 5,
    fx_rate_applied: 5.1,
    fx_rate_as_of: "2026-08-10",
    match_type: "exact",
    quoted_at: "2026-08-10",
    ...overrides,
  };
}

async function insert(table: string, row: Record<string, unknown>): Promise<string> {
  const { data, error } = await service.from(table).insert(row).select("id").single();

  if (error) throw error;

  return data.id as string;
}

beforeAll(async () => {
  fixture.orgId = await insert("orgs", { name: `Schema ${run}` });

  const { data, error } = await service.auth.admin.createUser({
    email: `schema-${run}@example.test`,
    password: "correct-horse-battery-staple",
    email_confirm: true,
  });

  if (error) throw error;

  fixture.userId = data.user.id;

  await service.from("users").insert({
    id: fixture.userId,
    active_org_id: fixture.orgId,
    name: "Schema fixture",
    email: `schema-${run}@example.test`,
  });

  await service.from("memberships").insert({
    user_id: fixture.userId,
    org_id: fixture.orgId,
  });

  fixture.supplierId = await insert("suppliers", {
    org_id: fixture.orgId,
    name: `Supplier ${run}`,
  });

  fixture.tenderId = await insert("tenders", {
    org_id: fixture.orgId,
    reference: `S-${run}`,
    client_name: "Bangkok General",
    title: "Examination gloves",
    date_received: "2026-08-01",
    internal_quote_deadline: "2026-08-10",
    client_submission_deadline: "2026-08-17",
    owner_user_id: fixture.userId,
  });

  fixture.tenderItemId = await insert("tender_items", {
    org_id: fixture.orgId,
    tender_id: fixture.tenderId,
    product_name: "Nitrile gloves, size M",
    quantity: 500,
    unit: "box of 50",
    // `ordinal` has no default on purpose: an Item with no place in the list is a bug in
    // whoever inserted it, and a default would hide it by stacking every Item on 0.
    ordinal: 0,
  });
});

afterAll(async () => {
  // `tender_items` and `quotes` cascade from the tender; the rest does not.
  await service.from("tenders").delete().eq("id", fixture.tenderId);
  await service.from("suppliers").delete().eq("id", fixture.supplierId);
  await service.from("users").delete().eq("id", fixture.userId);
  await service.auth.admin.deleteUser(fixture.userId);
  await service.from("orgs").delete().eq("id", fixture.orgId);
});

describe("the v1 schema", () => {
  const tables = [
    "orgs",
    "users",
    "suppliers",
    "supplier_asks",
    "tenders",
    "tender_item_assignees",
    "tender_items",
    "quotes",
    "quote_photos",
    "reference_images",
    "tender_files",
    "document_counters",
    "org_paper_details",
    "org_stamps",
    "signatures",
    "clients",
    "quotations",
    "quotation_lines",
    "purchase_orders",
    "purchase_lines",
    "org_bank_details",
    "client_pos",
    "client_po_lines",
    "item_names",
    "tax_invoices",
    "tax_invoice_lines",
    "invoice_series",
    "tax_rates",
    "import_batches",
    "import_columns",
    "imported_invoices",
    "payments",
    "payment_lines",
    "payment_files",
    "receipts",
    "receipt_series",
    "supplier_bills",
    "bill_files",
    "months_sent",
    "missing_number_reasons",
    "no_supplier_found",
    "fx_rates",
    "reminders",
    "reminder_deliveries",
    "notifications",
    "chat_links",
    "chat_link_codes",
    "chat_calls",
  ];

  it.each(tables)("has a %s table", async (table) => {
    const { error } = await service.from(table).select("*").limit(0);

    expect(error).toBeNull();
  });

  it("gives a new org Bangkok time and a 2% buffer, and seeds none", async () => {
    // Nothing is seeded any more. An organisation exists because somebody signed up
    // (ADR-0039), and a fresh database holds none until somebody does — so what the
    // schema still says about an org is its *defaults*, which are what a row gets for
    // the questions the form does not ask. The Reporting Currency is read back here too,
    // because the form asks it precisely so that a customer never inherits this third
    // value: THB is what the column says when nobody answers, and signup always answers.
    const { data, error } = await service
      .from("orgs")
      .insert({ name: `Defaults ${run}` })
      .select("timezone, fx_buffer_pct, reporting_currency")
      .single();

    expect(error).toBeNull();
    expect(data).toEqual({
      timezone: "Asia/Bangkok",
      fx_buffer_pct: 0.02,
      reporting_currency: "THB",
    });

    await service.from("orgs").delete().eq("name", `Defaults ${run}`);
  });
});

/**
 * The plan an organisation is on (ADR-0040).
 *
 * What is asserted here is **shape, not figures**. The caps are data precisely so that
 * changing a tier is an update and not a deploy, so a test that pinned the free tier to
 * one open Tender would be the deploy — it would go red the morning the business changed
 * its mind, which is the one morning nothing should have to ship. What cannot change
 * without the app changing with it is the grammar: `free` promises numbers, `paid`
 * promises none, and `null` is the only way either row says "no cap".
 */
describe("plans", () => {
  it("starts a new organisation on the free tier", async () => {
    // The column defaults to `free`, and the migration that added it defaulted to `paid`
    // for exactly as long as it took to backfill: an organisation that existed before
    // plans did was already a customer using everything, and one signing up from here
    // starts on the floor and pays to leave it.
    const { data, error } = await service
      .from("orgs")
      .insert({ name: `Plan default ${run}` })
      .select("plan_id")
      .single();

    expect(error).toBeNull();
    expect(data?.plan_id).toBe("free");

    await service.from("orgs").delete().eq("name", `Plan default ${run}`);
  });

  it("states a figure for every cap on the free tier, and draws no money", async () => {
    const { data } = await service
      .from("plans")
      .select("open_tender_cap, membership_cap, photos_per_item_cap, money_layer")
      .eq("id", "free")
      .single();

    expect(data?.open_tender_cap).not.toBeNull();
    expect(data?.membership_cap).not.toBeNull();
    expect(data?.photos_per_item_cap).not.toBeNull();
    expect(data?.money_layer).toBe(false);
  });

  it("promises nothing but 'no cap' on the paid tier, and draws money", async () => {
    // Every cap null, which is why the paid row has no figures to go out of date.
    const { data } = await service
      .from("plans")
      .select("open_tender_cap, membership_cap, photos_per_item_cap, money_layer")
      .eq("id", "paid")
      .single();

    expect(data).toEqual({
      open_tender_cap: null,
      membership_cap: null,
      photos_per_item_cap: null,
      money_layer: true,
    });
  });

  it("refuses a tier on which nothing may be opened", async () => {
    // A cap of zero is not a plan, it is a closed account — a different fact the schema
    // has no word for, and one a `0` typed into the dashboard would quietly invent.
    const { error } = await service
      .from("plans")
      .insert({ id: `zero-${run}`, open_tender_cap: 0 });

    expect(error).not.toBeNull();

    await service.from("plans").delete().eq("id", `zero-${run}`);
  });
});

/**
 * What Stripe has decided, held on the organisation's row (#180).
 *
 * Five columns that are a *read model* and not facts this app owns: the webhook re-reads
 * the subscription and writes absolute state, so the only guarantees worth stating in the
 * schema are the ones that keep two organisations from answering for each other, and the
 * one that keeps a subscription from paying for nobody.
 *
 * The status column deliberately has **no** CHECK, and that absence is asserted here for
 * the same reason the four in "the columns that must stay absent" are: it looks exactly
 * like an oversight. The vocabulary is Stripe's, they extend it, and a constraint here
 * would turn one of their releases into a write that fails on a webhook nobody is
 * watching. The mapping in `subscription.ts` judges the word instead, and sends every one
 * it does not know to the free plan.
 */
describe("what Stripe has decided about an organisation", () => {
  async function newOrg(fields: Record<string, unknown> = {}): Promise<string> {
    return insert("orgs", { name: `Stripe ${crypto.randomUUID()}`, ...fields });
  }

  it("starts every organisation knowing nothing about Stripe", async () => {
    const id = await newOrg();

    const { data } = await service
      .from("orgs")
      .select(
        "stripe_customer_id, stripe_subscription_id, stripe_subscription_status, paid_memberships, trial_ends_at",
      )
      .eq("id", id)
      .single();

    // All five null, which is the whole of "this organisation has never met Stripe" —
    // no sentinel, no zero, and no trial marked as used before one was offered.
    expect(data).toEqual({
      stripe_customer_id: null,
      stripe_subscription_id: null,
      stripe_subscription_status: null,
      paid_memberships: null,
      trial_ends_at: null,
    });

    await service.from("orgs").delete().eq("id", id);
  });

  it("refuses a subscription that pays for nobody", async () => {
    // A quantity of zero is not a subscription, it is a cancelled one — a different fact
    // the schema has a column for. Left allowed it would become a cap admitting nobody,
    // on an organisation that is paying.
    const { error } = await service
      .from("orgs")
      .insert({ name: `Stripe zero ${run}`, paid_memberships: 0 });

    expect(error).not.toBeNull();

    await service.from("orgs").delete().eq("name", `Stripe zero ${run}`);
  });

  it("will not let two organisations share one Stripe Customer", async () => {
    // Each subscription answers for exactly one organisation. Shared, every event would
    // be ambiguous and `applySubscription` would write whichever row the read happened
    // to return first.
    const id = await newOrg({ stripe_customer_id: `cus_unique_${run}` });

    const { error } = await service
      .from("orgs")
      .insert({ name: `Stripe twin ${run}`, stripe_customer_id: `cus_unique_${run}` });

    expect(error).not.toBeNull();

    await service.from("orgs").delete().eq("id", id);
  });

  it("will not let two organisations share one subscription", async () => {
    const id = await newOrg({ stripe_subscription_id: `sub_unique_${run}` });

    const { error } = await service.from("orgs").insert({
      name: `Stripe sub twin ${run}`,
      stripe_subscription_id: `sub_unique_${run}`,
    });

    expect(error).not.toBeNull();

    await service.from("orgs").delete().eq("id", id);
  });

  it("stores a status word it has never heard of, rather than refusing the write", async () => {
    // The absence of a CHECK, asserted. A constraint here would turn a word Stripe adds
    // into a failing webhook — the app would keep the *old* state, which is the one
    // outcome a read model must never do.
    const id = await newOrg({ stripe_subscription_status: "a_status_from_the_future" });

    const { data } = await service
      .from("orgs")
      .select("stripe_subscription_status")
      .eq("id", id)
      .single();

    expect(data?.stripe_subscription_status).toBe("a_status_from_the_future");

    await service.from("orgs").delete().eq("id", id);
  });
});

describe("tender_item_assignees", () => {
  // Asked of the database directly because the guarantees are the database's: the app's
  // upsert is *built on* this key, and the cascade fires on a path no app code walks.
  it("keys on the Item and the person, once", async () => {
    const row = {
      tender_item_id: fixture.tenderItemId,
      user_id: fixture.userId,
      org_id: fixture.orgId,
    };

    const first = await service.from("tender_item_assignees").insert(row);
    const second = await service.from("tender_item_assignees").insert(row);

    expect(first.error).toBeNull();
    expect(second.error?.message).toContain("tender_item_assignees_pkey");

    await service
      .from("tender_item_assignees")
      .delete()
      .match({ tender_item_id: fixture.tenderItemId, user_id: fixture.userId });
  });

  it("goes with its Item, the way the old table went with its Tender", async () => {
    const doomedItem = await insert("tender_items", {
      org_id: fixture.orgId,
      tender_id: fixture.tenderId,
      product_name: "Doomed widget",
      quantity: 1,
      unit: "piece",
      ordinal: 99,
    });

    await service.from("tender_item_assignees").insert({
      tender_item_id: doomedItem,
      user_id: fixture.userId,
      org_id: fixture.orgId,
    });

    await service.from("tender_items").delete().eq("id", doomedItem);

    const { data } = await service
      .from("tender_item_assignees")
      .select("user_id")
      .eq("tender_item_id", doomedItem);

    expect(data).toEqual([]);
  });

  it("left no tender_assignees table behind", async () => {
    // "Replaces" means replaces: two assignment tables would be two answers to "who is
    // on this?", and the one the code no longer reads would be the one that lies.
    const { error } = await service.from("tender_assignees").select("*").limit(0);

    expect(error).not.toBeNull();
  });
});

describe("quotes", () => {
  it("stores the converted unit price as mid-plus-buffer times the quoted price", async () => {
    // `unit_price_reporting` since #176, and only the name moved: the expression is the
    // same `unit_price * fx_rate_applied` it always was, over the same Frozen Rate, so
    // every row written before the rename is bit-for-bit what it was. What the column
    // stopped claiming is that the figure is baht — it is the Tender's Reporting
    // Currency, whatever that Tender opened in (ADR-0036).
    const { data, error } = await service
      .from("quotes")
      .insert(quote({ unit_price: 12.5, fx_rate_applied: 5.1 }))
      .select("unit_price_reporting")
      .single();

    expect(error).toBeNull();
    expect(Number(data?.unit_price_reporting)).toBeCloseTo(63.75, 6);
  });

  it("refuses to be written a converted price of its own", async () => {
    const { error } = await service
      .from("quotes")
      .insert(quote({ unit_price_reporting: 1 }));

    expect(error).not.toBeNull();
  });

  it("requires an Alternative to name the product actually quoted", async () => {
    const { error } = await service
      .from("quotes")
      .insert(quote({ match_type: "alternative" }));

    expect(error?.message).toContain("alternative_named");
  });

  it("accepts an Alternative that names it", async () => {
    const { error } = await service.from("quotes").insert(
      quote({
        match_type: "alternative",
        alternative_product_name: "Vinyl gloves, size M",
      }),
    );

    expect(error).toBeNull();
  });

  it("rejects a match type outside the vocabulary", async () => {
    const { error } = await service.from("quotes").insert(quote({ match_type: "close" }));

    expect(error).not.toBeNull();
  });

  it("lets two colleagues quote the same supplier for the same Item", async () => {
    // Load-bearing absence: competing calls to one supplier produce different prices,
    // and that difference is the most interesting signal in the dataset. A unique index
    // here would delete it and stop the second caller recording their work at all.
    const first = await service.from("quotes").insert(quote({ unit_price: 12.5 }));
    const second = await service.from("quotes").insert(quote({ unit_price: 11.8 }));

    expect(first.error).toBeNull();
    expect(second.error).toBeNull();
  });
});

describe("the Selected Quote", () => {
  // A8 chose `tender_items.selected_quote_id` over `quotes.is_selected` to make "one
  // Selected Quote per Item" structural rather than a rule the app has to keep. A plain
  // FK to `quotes(id)` only gets half of that: it stops two Quotes being selected, but
  // happily points an Item at a Quote belonging to a different Item — after which the
  // Item's price, its THB conversion and every total derived from it come from an
  // unrelated Item, with nothing anywhere able to notice.
  const other = { itemId: "", quoteId: "" };
  let ownQuoteId = "";

  beforeAll(async () => {
    ownQuoteId = await insert("quotes", quote());

    other.itemId = await insert("tender_items", {
      org_id: fixture.orgId,
      tender_id: fixture.tenderId,
      product_name: "Surgical gowns",
      quantity: 40,
      unit: "piece",
      ordinal: 1,
    });
    other.quoteId = await insert("quotes", quote({ tender_item_id: other.itemId }));
  });

  it("accepts a Quote on the Item doing the selecting", async () => {
    const { error } = await service
      .from("tender_items")
      .update({ selected_quote_id: ownQuoteId })
      .eq("id", fixture.tenderItemId);

    expect(error).toBeNull();
  });

  it("refuses a Quote belonging to a different Item", async () => {
    const { error } = await service
      .from("tender_items")
      .update({ selected_quote_id: other.quoteId })
      .eq("id", fixture.tenderItemId);

    expect(error).not.toBeNull();
  });

  it("clears the selection when the selected Quote is deleted", async () => {
    const quoteId = await insert("quotes", quote({ tender_item_id: other.itemId }));

    await service
      .from("tender_items")
      .update({ selected_quote_id: quoteId })
      .eq("id", other.itemId);

    // The FK is composite, so its referencing columns include `tender_items.id` — the
    // primary key. An unqualified `on delete set null` would try to null that too and
    // fail the delete outright, so the column list is load-bearing, not decoration.
    const { error } = await service.from("quotes").delete().eq("id", quoteId);

    expect(error).toBeNull();

    const { data } = await service
      .from("tender_items")
      .select("selected_quote_id")
      .eq("id", other.itemId)
      .single();

    expect(data?.selected_quote_id).toBeNull();
  });

  it("lets a Tender with Selected Quotes still be deleted", async () => {
    // `quotes` cascades from `tender_items`, which cascades from `tenders`, and
    // `tender_items` now points back into `quotes`. That cycle is where a composite FK
    // most plausibly deadlocks a cascade, so the delete is exercised rather than
    // assumed.
    const tenderId = await insert("tenders", {
      org_id: fixture.orgId,
      reference: `S-${run}-cascade`,
      client_name: "Bangkok General",
      title: "Cascade",
      date_received: "2026-08-01",
      internal_quote_deadline: "2026-08-10",
      client_submission_deadline: "2026-08-17",
      owner_user_id: fixture.userId,
    });
    const itemId = await insert("tender_items", {
      org_id: fixture.orgId,
      tender_id: tenderId,
      product_name: "Cannulas",
      quantity: 10,
      unit: "piece",
      ordinal: 0,
    });
    const quoteId = await insert("quotes", quote({ tender_item_id: itemId }));

    await service
      .from("tender_items")
      .update({ selected_quote_id: quoteId })
      .eq("id", itemId);

    const { error } = await service.from("tenders").delete().eq("id", tenderId);

    expect(error).toBeNull();

    const { data } = await service.from("quotes").select("id").eq("id", quoteId);

    expect(data).toEqual([]);
  });
});

describe("the Ruled Out Quote", () => {
  // ADR-0032 could not reuse the Selected Quote's shape: a pointer on `tender_items` is
  // one-per-Item by construction, and the Owner may rule out four of five offers. So the
  // mark is columns on the Quote itself, and `ruled_out_at` is what carries the boolean —
  // there is no `is_ruled_out` beside it to disagree with.
  const judgedAt = "2026-09-12T04:00:00Z";

  /** A fresh Quote, marked as the argument says, and whatever the database made of it. */
  async function markedQuote(mark: Record<string, unknown>) {
    const quoteId = await insert("quotes", quote());
    const { error } = await service.from("quotes").update(mark).eq("id", quoteId);

    return { quoteId, error };
  }

  it("records who ruled it out, when, and why", async () => {
    const { quoteId, error } = await markedQuote({
      ruled_out_by_user_id: fixture.userId,
      ruled_out_at: judgedAt,
      ruled_out_note: "Wrong voltage",
    });

    expect(error).toBeNull();

    const { data } = await service
      .from("quotes")
      .select("ruled_out_by_user_id, ruled_out_at, ruled_out_note")
      .eq("id", quoteId)
      .single();

    expect(data?.ruled_out_by_user_id).toBe(fixture.userId);
    expect(new Date(data!.ruled_out_at!).toISOString()).toBe(
      new Date(judgedAt).toISOString(),
    );
    expect(data?.ruled_out_note).toBe("Wrong voltage");
  });

  it("accepts a mark with no note", async () => {
    // The note must never be what stops the discard: the judgement is made several times
    // per Item on a screen the Owner is already scrolling.
    const { error } = await markedQuote({
      ruled_out_by_user_id: fixture.userId,
      ruled_out_at: judgedAt,
    });

    expect(error).toBeNull();
  });

  it("clears the Item's selection as the mark goes on", async () => {
    // The same division `deleteQuote` runs on, where the composite foreign key's `on delete
    // set null` is what makes "nothing dangles" true whatever the app does. A Quote both
    // Selected and Ruled Out is a sentence the sheet cannot render, so the database is what
    // stops it existing rather than two app writes that could half-land.
    const quoteId = await insert("quotes", quote());

    await service
      .from("tender_items")
      .update({ selected_quote_id: quoteId })
      .eq("id", fixture.tenderItemId);

    const { error } = await service
      .from("quotes")
      .update({ ruled_out_by_user_id: fixture.userId, ruled_out_at: judgedAt })
      .eq("id", quoteId);

    expect(error).toBeNull();

    const { data } = await service
      .from("tender_items")
      .select("selected_quote_id")
      .eq("id", fixture.tenderItemId)
      .single();

    expect(data?.selected_quote_id).toBeNull();
  });

  it("hands nothing back to the Item when the mark comes off", async () => {
    // Reopening a Quote says it is under consideration again, not that anybody chose it.
    const quoteId = await insert("quotes", quote());

    await service
      .from("tender_items")
      .update({ selected_quote_id: quoteId })
      .eq("id", fixture.tenderItemId);
    await service
      .from("quotes")
      .update({ ruled_out_by_user_id: fixture.userId, ruled_out_at: judgedAt })
      .eq("id", quoteId);

    const { error } = await service
      .from("quotes")
      .update({ ruled_out_by_user_id: null, ruled_out_at: null })
      .eq("id", quoteId);

    expect(error).toBeNull();

    const { data } = await service
      .from("tender_items")
      .select("selected_quote_id")
      .eq("id", fixture.tenderItemId)
      .single();

    expect(data?.selected_quote_id).toBeNull();
  });

  it("refuses a note with nothing ruled out", async () => {
    // A reason on a Quote that is not ruled out is the same species of stale claim as an
    // Alternative's product name on a row that no longer offers one.
    const { error } = await markedQuote({ ruled_out_note: "Wrong voltage" });

    expect(error?.message).toContain("ruled_out_together");
  });

  it("refuses a time with nobody attached to it", async () => {
    const { error } = await markedQuote({ ruled_out_at: judgedAt });

    expect(error?.message).toContain("ruled_out_together");
  });

  it("refuses somebody with no time attached to them", async () => {
    const { error } = await markedQuote({ ruled_out_by_user_id: fixture.userId });

    expect(error?.message).toContain("ruled_out_together");
  });
});

describe("prices", () => {
  it("refuses a negative unit price", async () => {
    // A typo'd -125 ranks first in a comparison view that sorts by cheapest THB, and
    // wins every comparison it appears in.
    const { error } = await service.from("quotes").insert(quote({ unit_price: -125 }));

    expect(error).not.toBeNull();
  });

  it("refuses a unit price of nothing", async () => {
    const { error } = await service.from("quotes").insert(quote({ unit_price: 0 }));

    expect(error).not.toBeNull();
  });

  it("refuses a negative landed cost", async () => {
    const { error } = await service
      .from("tender_items")
      .update({ landed_cost_per_unit: -1 })
      .eq("id", fixture.tenderItemId);

    expect(error).not.toBeNull();
  });

  it("refuses a negative selling price", async () => {
    const { error } = await service
      .from("tender_items")
      .update({ selling_price_per_unit: -1 })
      .eq("id", fixture.tenderItemId);

    expect(error).not.toBeNull();
  });

  it("refuses a zero FX rate, which would route around the price floor", async () => {
    // unit_price_reporting is generated from unit_price * fx_rate_applied, so a zero
    // rate produces a zero converted price on a perfectly valid quoted price.
    const { error } = await service
      .from("quotes")
      .insert(quote({ fx_rate_applied: 0 }));

    expect(error).not.toBeNull();
  });

  it("refuses a negative mid rate", async () => {
    const { error } = await service.from("quotes").insert(quote({ fx_rate_mid: -5 }));

    expect(error).not.toBeNull();
  });

  it("refuses a zero rate at the source the fetch writes to", async () => {
    const { error } = await service
      .from("fx_rates")
      .insert({ currency: "XXX", as_of: "2026-08-10", rate_per_eur: 0 });

    expect(error).not.toBeNull();
  });

  it("allows a line priced at zero, which is a real way to bid", async () => {
    const { error } = await service
      .from("tender_items")
      .update({ landed_cost_per_unit: 0, selling_price_per_unit: 0 })
      .eq("id", fixture.tenderItemId);

    expect(error).toBeNull();
  });
});

describe("tender_items", () => {
  function item(overrides: Record<string, unknown> = {}) {
    return {
      org_id: fixture.orgId,
      tender_id: fixture.tenderId,
      product_name: "Surgical masks",
      quantity: 100,
      unit: "box",
      // Every Item has a place in its Tender's list, and the column is `not null` with
      // no default so that an insert which forgot one says so rather than guessing.
      ordinal: 2,
      ...overrides,
    };
  }

  it("carries the Outcome, because a client can split an award", async () => {
    // Load-bearing absence: Outcome is deliberately not on `tenders`. The Tender-level
    // outcome is derived, and its `partial` value can never be stored.
    const { error } = await service
      .from("tender_items")
      .insert(item({ outcome: "won", outcome_at: "2026-09-01T00:00:00.000Z" }));

    expect(error).toBeNull();
  });

  it("refuses an Outcome without the date it was recorded", async () => {
    const { error } = await service.from("tender_items").insert(item({ outcome: "won" }));

    expect(error?.message).toContain("outcome_dated");
  });

  it("refuses an Outcome date without an Outcome", async () => {
    const { error } = await service
      .from("tender_items")
      .insert(item({ outcome_at: "2026-09-01T00:00:00.000Z" }));

    expect(error?.message).toContain("outcome_dated");
  });

  it("refuses a quantity of nothing", async () => {
    const { error } = await service.from("tender_items").insert(item({ quantity: 0 }));

    expect(error).not.toBeNull();
  });

  it("has nowhere to store a Margin, on any column", async () => {
    // Load-bearing absence, and the one a future reader will most want to add back —
    // usually to make a dashboard query simpler. Margin is selling price less Landed
    // Cost; a stored copy would be a third number to keep in step with two that move,
    // and it would go stale silently, on the figure the business is judged by.
    const { data } = await service
      .from("tender_items")
      .insert(item({ landed_cost_per_unit: 620, selling_price_per_unit: 700 }))
      .select("*")
      .single();

    // Asserted before the columns are read: an insert that failed would hand back no
    // row, and a row with no columns has no `margin` in it either.
    expect(data).not.toBeNull();
    expect(Object.keys(data!).filter((column) => /margin/.test(column))).toEqual([]);
  });

  it("rejects an Outcome outside the vocabulary", async () => {
    const { error } = await service
      .from("tender_items")
      .insert(item({ outcome: "partial", outcome_at: "2026-09-01T00:00:00.000Z" }));

    // `partial` is a Tender-level display state, derived from the Items. It can never
    // be stored, on either table.
    expect(error).not.toBeNull();
  });
});

describe("users", () => {
  it("accepts only the two locales the app ships", async () => {
    const { error } = await service
      .from("users")
      .update({ locale: "th" })
      .eq("id", fixture.userId);

    expect(error).not.toBeNull();
  });

  it("leaves the locale null until first start-up asks", async () => {
    const { data } = await service
      .from("users")
      .select("locale")
      .eq("id", fixture.userId)
      .single();

    expect(data?.locale).toBeNull();
  });

  it("accepts only the three themes there is a control for", async () => {
    const { error } = await service
      .from("users")
      .update({ theme: "sepia" })
      .eq("id", fixture.userId);

    expect(error).not.toBeNull();
  });

  it("follows the device until somebody says otherwise", async () => {
    // The one place `theme` parts company with `locale`, which is null until first
    // start-up asks. Nothing asks about a theme, so a row nobody has touched has to
    // already hold the answer that needs no question — otherwise every member arrives on
    // a screen with no palette decided for it.
    const { data } = await service
      .from("users")
      .select("theme")
      .eq("id", fixture.userId)
      .single();

    expect(data?.theme).toBe("system");
  });
});

describe("reminders", () => {
  function reminder(overrides: Record<string, unknown> = {}) {
    return {
      org_id: fixture.orgId,
      tender_id: fixture.tenderId,
      milestone: "internal_quote",
      due_date: "2026-08-08",
      ...overrides,
    };
  }

  it("anchors on an offset", async () => {
    const { error } = await service.from("reminders").insert(reminder({ days_before: 3 }));

    expect(error).toBeNull();
  });

  it("anchors on an absolute date, for the decision chase", async () => {
    const { error } = await service.from("reminders").insert(
      reminder({ milestone: "decision_chase", remind_on: "2026-09-15" }),
    );

    expect(error).toBeNull();
  });

  it("refuses two anchors", async () => {
    const { error } = await service
      .from("reminders")
      .insert(reminder({ days_before: 3, remind_on: "2026-09-15" }));

    expect(error?.message).toContain("anchor_exactly_one");
  });

  it("refuses no anchor", async () => {
    const { error } = await service.from("reminders").insert(reminder());

    expect(error?.message).toContain("anchor_exactly_one");
  });

  it("counts the missed submission forward from the deadline it names", async () => {
    // The one negative offset in the schedule: `due_date` is the day *after* the client
    // deadline, because a deadline has not been missed until it has passed.
    const { error } = await service
      .from("reminders")
      .insert(reminder({ milestone: "submission_missed", days_before: -1 }));

    expect(error).toBeNull();
  });

  it("rejects a milestone outside the four that exist", async () => {
    const { error } = await service
      .from("reminders")
      .insert(reminder({ milestone: "sourcing_overdue", days_before: 0 }));

    expect(error).not.toBeNull();
  });
});

describe("reminder_deliveries", () => {
  // A reminder of this suite's own, so the delivery rows here cannot collide with the
  // ones the send suite's runs write against its orgs.
  let reminderId = "";

  beforeAll(async () => {
    reminderId = await insert("reminders", {
      org_id: fixture.orgId,
      tender_id: fixture.tenderId,
      milestone: "internal_quote",
      days_before: 3,
      due_date: "2026-08-07",
      // Settled already, so the send suite's runs — which sweep every org, this
      // fixture's included, and write email deliveries as they go (ADR-0034) — can
      // never race the inserts below for the same primary key.
      sent: true,
    });
  });

  function delivery(overrides: Record<string, unknown> = {}) {
    return {
      reminder_id: reminderId,
      channel: "email",
      org_id: fixture.orgId,
      delivered_at: "2026-08-10T01:00:00Z",
      ...overrides,
    };
  }

  // First, while the table holds nothing for this reminder — after a success the same
  // row would trip the primary key before the null could be noticed.
  it("requires the instant — the run passes it in, the database never invents one", async () => {
    const { error } = await service
      .from("reminder_deliveries")
      .insert(delivery({ delivered_at: null }));

    expect(error?.message).toContain("delivered_at");
  });

  it("records one Reminder's success on one channel", async () => {
    const { error } = await service.from("reminder_deliveries").insert(delivery());

    expect(error).toBeNull();
  });

  it("refuses a second success on the same channel — that is what stops a re-send", async () => {
    const { error } = await service.from("reminder_deliveries").insert(delivery());

    expect(error?.message).toContain("reminder_deliveries_pkey");
  });

  it("keeps the channels apart — the other transport's success is its own row", async () => {
    const { error } = await service
      .from("reminder_deliveries")
      .insert(delivery({ channel: "wecom" }));

    expect(error).toBeNull();
  });

  it("rejects a channel that is neither email nor wecom", async () => {
    const { error } = await service
      .from("reminder_deliveries")
      .insert(delivery({ channel: "line" }));

    expect(error).not.toBeNull();
  });
});

/**
 * A child row belongs to its parent's Org (#226).
 *
 * RLS checks the `org_id` a row carries. These keys check that it agrees with the row it
 * points at, which matters to the service role: it is not bound by RLS, and reads Items and
 * sourcing rows by their parent.
 *
 * Each row below is wrong in exactly one column, and the constraint is asserted by name. A
 * bare "it was refused" would pass on any other mistake in the fixture (ADR-0016).
 */
describe("a child row and its parent's Org", () => {
  const other = {
    orgId: "",
    userId: "",
    supplierId: "",
    tenderId: "",
    tenderItemId: "",
    quoteId: "",
    reminderId: "",
  };
  const email = `schema-other-${run}@example.test`;

  let ourQuoteId = "";

  function tender(overrides: Record<string, unknown> = {}) {
    return {
      org_id: fixture.orgId,
      client_name: "Bangkok General",
      title: "Syringes",
      date_received: "2026-08-01",
      internal_quote_deadline: "2026-08-10",
      client_submission_deadline: "2026-08-17",
      owner_user_id: fixture.userId,
      ...overrides,
    };
  }

  function item(overrides: Record<string, unknown> = {}) {
    return {
      org_id: fixture.orgId,
      tender_id: fixture.tenderId,
      product_name: "Syringe, 5 ml",
      quantity: 100,
      unit: "box",
      ordinal: 7,
      ...overrides,
    };
  }

  function reminder(overrides: Record<string, unknown> = {}) {
    return {
      org_id: fixture.orgId,
      tender_id: fixture.tenderId,
      milestone: "internal_quote",
      days_before: 2,
      due_date: "2026-08-08",
      // Settled, so the send suite's runs, which sweep every org, never pick it up.
      sent: true,
      ...overrides,
    };
  }

  function image(overrides: Record<string, unknown> = {}) {
    return {
      org_id: fixture.orgId,
      tender_id: fixture.tenderId,
      storage_path: `${fixture.orgId}/${crypto.randomUUID()}.jpg`,
      uploaded_by_user_id: fixture.userId,
      ...overrides,
    };
  }

  function file(overrides: Record<string, unknown> = {}) {
    const row = {
      org_id: fixture.orgId,
      tender_id: fixture.tenderId,
      file_name: "drawing.pdf",
      content_type: "application/pdf",
      byte_size: 1,
      uploaded_by_user_id: fixture.userId,
      ...overrides,
    };

    // The path has to name the Tender it is on, or a CHECK refuses the row first.
    return {
      storage_path: `${row.org_id}/tenders/${row.tender_id}/${crypto.randomUUID()}.pdf`,
      ...row,
    };
  }

  beforeAll(async () => {
    other.orgId = await insert("orgs", { name: `Schema other ${run}`, plan_id: "paid" });

    const { data, error } = await service.auth.admin.createUser({
      email,
      password: "correct-horse-battery-staple",
      email_confirm: true,
    });

    if (error) throw error;

    other.userId = data.user.id;

    const { error: profileError } = await service.from("users").insert({
      id: other.userId,
      active_org_id: other.orgId,
      name: "Other fixture",
      email,
    });

    if (profileError) throw profileError;

    await insert("memberships", { user_id: other.userId, org_id: other.orgId });

    other.supplierId = await insert("suppliers", {
      org_id: other.orgId,
      name: `Other supplier ${run}`,
    });
    other.tenderId = await insert(
      "tenders",
      tender({ org_id: other.orgId, owner_user_id: other.userId }),
    );
    other.tenderItemId = await insert(
      "tender_items",
      item({ org_id: other.orgId, tender_id: other.tenderId }),
    );
    other.quoteId = await insert(
      "quotes",
      quote({
        org_id: other.orgId,
        tender_item_id: other.tenderItemId,
        supplier_id: other.supplierId,
        created_by_user_id: other.userId,
      }),
    );
    other.reminderId = await insert(
      "reminders",
      reminder({ org_id: other.orgId, tender_id: other.tenderId }),
    );

    ourQuoteId = await insert("quotes", quote());
  });

  afterAll(async () => {
    await service.from("quotes").delete().eq("id", ourQuoteId);
    await service.from("tenders").delete().eq("org_id", other.orgId);
    await service.from("suppliers").delete().eq("org_id", other.orgId);
    await service.from("users").delete().eq("id", other.userId);
    await service.auth.admin.deleteUser(other.userId);
    await service.from("orgs").delete().eq("id", other.orgId);
  });

  // Functions, because the ids do not exist until `beforeAll` has run.
  const mismatches: [constraint: string, table: string, row: () => Record<string, unknown>][] = [
    ["tender_items_tender_id_fkey", "tender_items", () => item({ tender_id: other.tenderId })],
    ["quotes_tender_item_id_fkey", "quotes", () => quote({ tender_item_id: other.tenderItemId })],
    ["quotes_supplier_id_fkey", "quotes", () => quote({ supplier_id: other.supplierId })],
    [
      "tender_item_assignees_tender_item_id_fkey",
      "tender_item_assignees",
      () => ({
        org_id: fixture.orgId,
        tender_item_id: other.tenderItemId,
        user_id: fixture.userId,
      }),
    ],
    [
      "no_supplier_found_tender_item_id_fkey",
      "no_supplier_found",
      () => ({
        org_id: fixture.orgId,
        tender_item_id: other.tenderItemId,
        user_id: fixture.userId,
      }),
    ],
    [
      "quote_photos_quote_id_fkey",
      "quote_photos",
      () => ({
        org_id: fixture.orgId,
        quote_id: other.quoteId,
        storage_path: "x",
        uploaded_by_user_id: fixture.userId,
      }),
    ],
    [
      "reference_images_tender_id_fkey",
      "reference_images",
      () => image({ tender_id: other.tenderId }),
    ],
    [
      "reference_images_tender_item_id_fkey",
      "reference_images",
      () => image({ tender_item_id: other.tenderItemId }),
    ],
    [
      "tender_files_tender_id_fkey",
      "tender_files",
      () => file({ tender_id: other.tenderId }),
    ],
    ["reminders_tender_id_fkey", "reminders", () => reminder({ tender_id: other.tenderId })],
    [
      "reminder_deliveries_reminder_id_fkey",
      "reminder_deliveries",
      () => ({
        org_id: fixture.orgId,
        reminder_id: other.reminderId,
        channel: "email",
        delivered_at: "2026-08-10T01:00:00Z",
      }),
    ],
    [
      "notifications_tender_id_fkey",
      "notifications",
      () => ({
        org_id: fixture.orgId,
        user_id: fixture.userId,
        type: "internal_quote",
        body: "x",
        tender_id: other.tenderId,
      }),
    ],
    [
      "notifications_tender_item_id_fkey",
      "notifications",
      () => ({
        org_id: fixture.orgId,
        user_id: fixture.userId,
        type: "internal_quote",
        body: "x",
        tender_item_id: other.tenderItemId,
      }),
    ],
    ["tenders_owner_membership_fkey", "tenders", () => tender({ owner_user_id: other.userId })],
    [
      "quotes_created_by_membership_fkey",
      "quotes",
      () => quote({ created_by_user_id: other.userId }),
    ],
    [
      "quotes_ruled_out_by_membership_fkey",
      "quotes",
      () => quote({ ruled_out_by_user_id: other.userId, ruled_out_at: "2026-08-10T01:00:00Z" }),
    ],
    [
      "tender_item_assignees_membership_fkey",
      "tender_item_assignees",
      () => ({
        org_id: fixture.orgId,
        tender_item_id: fixture.tenderItemId,
        user_id: other.userId,
      }),
    ],
    [
      "no_supplier_found_membership_fkey",
      "no_supplier_found",
      () => ({
        org_id: fixture.orgId,
        tender_item_id: fixture.tenderItemId,
        user_id: other.userId,
      }),
    ],
    [
      "quote_photos_uploaded_by_membership_fkey",
      "quote_photos",
      () => ({
        org_id: fixture.orgId,
        quote_id: ourQuoteId,
        storage_path: "x",
        uploaded_by_user_id: other.userId,
      }),
    ],
    [
      "reference_images_uploaded_by_membership_fkey",
      "reference_images",
      () => image({ uploaded_by_user_id: other.userId }),
    ],
    [
      "tender_files_uploaded_by_membership_fkey",
      "tender_files",
      () => file({ uploaded_by_user_id: other.userId }),
    ],
    [
      "notifications_membership_fkey",
      "notifications",
      () => ({
        org_id: fixture.orgId,
        user_id: other.userId,
        type: "internal_quote",
        body: "x",
      }),
    ],
    [
      "group_robots_updated_by_membership_fkey",
      "group_robots",
      () => ({
        org_id: fixture.orgId,
        webhook_url: `https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=schema-${run}`,
        updated_by: other.userId,
      }),
    ],
    [
      "chat_links_membership_fkey",
      "chat_links",
      () => ({
        org_id: fixture.orgId,
        user_id: other.userId,
        route: "clawbot",
        sender_id: `schema-${run}`,
        connected_at: "2026-08-10T01:00:00Z",
        secret_hash: "0".repeat(64),
      }),
    ],
    [
      "chat_link_codes_membership_fkey",
      "chat_link_codes",
      () => ({
        org_id: fixture.orgId,
        user_id: other.userId,
        code_hash: `schema-${run}`,
        expires_at: "2026-08-10T01:10:00Z",
      }),
    ],
  ];

  it.each(mismatches)("%s refuses another Org's parent", async (constraint, table, row) => {
    const { error } = await service.from(table).insert(row());

    expect(error).toMatchObject({ code: "23503" });
    expect(error?.message).toContain(`"${constraint}"`);
  });

  it("still takes a row naming a colleague who has been Disabled", async () => {
    const ended = await service
      .from("memberships")
      .update({ disabled_at: "2026-08-14T00:00:00Z" })
      .eq("user_id", other.userId)
      .eq("org_id", other.orgId);

    expect(ended.error).toBeNull();

    const { error } = await service.from("no_supplier_found").insert({
      org_id: other.orgId,
      tender_item_id: other.tenderItemId,
      user_id: other.userId,
    });

    expect(error).toBeNull();
  });

  it("keeps a Reference Image, and its Org, when its Item is deleted", async () => {
    const itemId = await insert("tender_items", item());
    const imageId = await insert("reference_images", image({ tender_item_id: itemId }));

    const { error } = await service.from("tender_items").delete().eq("id", itemId);

    expect(error).toBeNull();

    const { data } = await service
      .from("reference_images")
      .select("org_id, tender_id, tender_item_id")
      .eq("id", imageId)
      .single();

    expect(data).toEqual({
      org_id: fixture.orgId,
      tender_id: fixture.tenderId,
      tender_item_id: null,
    });
  });

  it("still takes everything under a Tender with it when the Tender goes", async () => {
    const { error } = await service.from("tenders").delete().eq("id", other.tenderId);

    expect(error).toBeNull();

    for (const [table, id] of [
      ["tender_items", other.tenderItemId],
      ["quotes", other.quoteId],
      ["reminders", other.reminderId],
    ]) {
      const { data } = await service.from(table).select("id").eq("id", id);

      expect(data, table).toEqual([]);
    }
  });
});

/**
 * The currency a Tender opens in, which the database decides and then defends.
 *
 * Both halves are the database's rather than the app's, and are asked of it directly for
 * the reason the assignee block above gives: a guarantee enforced by whichever code path
 * happened to be reading is not a guarantee. `tenders.reporting_currency` is written by
 * `stamp_tender_reporting_currency` on insert and pinned by `pin_tender_immutables` on
 * update, so a caller cannot choose it and cannot change it afterwards.
 *
 * ADR-0036 is why it is immutable at all. `unit_price_reporting` is generated over a
 * Frozen Rate: change the Tender's currency and not one digit under it moves, only the
 * unit those digits are read in — a total relabelled into a currency it was never
 * computed in, which breaks the Frozen Rate's promise more quietly than a total that
 * moved would.
 *
 * A second org rather than the file's own, because the assertion needs an organisation
 * reporting in something other than the default: stamping THB onto a Tender under an org
 * that reports in THB proves nothing about where the value came from.
 */
describe("the Tender's Reporting Currency", () => {
  const sgd = { orgId: "", tenderIds: [] as string[] };

  beforeAll(async () => {
    sgd.orgId = await insert("orgs", {
      name: `Schema ${run} SGD`,
      reporting_currency: "SGD",
    });

    // An Owner holds a place in the Org whose Tender they own (#226).
    await insert("memberships", { user_id: fixture.userId, org_id: sgd.orgId });
  });

  afterAll(async () => {
    for (const id of sgd.tenderIds) {
      await service.from("tenders").delete().eq("id", id);
    }

    await service.from("memberships").delete().eq("org_id", sgd.orgId);
    await service.from("orgs").delete().eq("id", sgd.orgId);
  });

  /** A Tender on the SGD org, with whatever the caller wanted to claim about currency. */
  async function openTender(overrides: Record<string, unknown> = {}) {
    const { data, error } = await service
      .from("tenders")
      .insert({
        org_id: sgd.orgId,
        client_name: "Singapore General",
        title: "Examination gloves",
        date_received: "2026-08-01",
        internal_quote_deadline: "2026-08-10",
        client_submission_deadline: "2026-08-17",
        owner_user_id: fixture.userId,
        ...overrides,
      })
      .select("id, reporting_currency")
      .single();

    if (error) throw error;

    sgd.tenderIds.push(data.id as string);

    return data;
  }

  it("stamps the organisation's currency onto a Tender that asked for nothing", async () => {
    const tender = await openTender();

    expect(tender.reporting_currency).toBe("SGD");
  });

  it("overwrites a currency the caller supplied rather than honouring it", async () => {
    // Stamped, not defaulted — the same shape `assign_tender_reference` uses and for the
    // same reason. There is exactly one right answer sitting on the org row, so a value
    // the caller sends is only ever a value the caller can get wrong; honouring it is
    // how a Tender ends up denominated in something no screen under it expects.
    const tender = await openTender({ reporting_currency: "USD" });

    expect(tender.reporting_currency).toBe("SGD");
  });

  it("keeps the currency through an update that tries to change it", async () => {
    const tender = await openTender();

    const { error } = await service
      .from("tenders")
      .update({ reporting_currency: "USD", title: "Retitled" })
      .eq("id", tender.id);

    // Silent rather than an error, exactly as the pinned reference is: the only way to
    // reach this is to send a column you had no business sending, and the rest of the
    // update is honest work that should not be lost with it.
    expect(error).toBeNull();

    const { data } = await service
      .from("tenders")
      .select("reporting_currency, title")
      .eq("id", tender.id)
      .single();

    expect(data).toEqual({ reporting_currency: "SGD", title: "Retitled" });
  });
});

describe("uniqueness", () => {
  it("treats supplier names as the same regardless of case", async () => {
    const { error } = await service
      .from("suppliers")
      .insert({ org_id: fixture.orgId, name: `SUPPLIER ${run}`.toUpperCase() });

    expect(error).not.toBeNull();
  });

  it("will not let two Tenders in one org share a reference", async () => {
    // `tenders_org_reference_key` is still there and still the backstop, but it can no
    // longer be reached from a client: since the reference became generated, a caller
    // supplying a duplicate gets a fresh one issued instead of an error. The guarantee
    // is the same and it is now unbreakable rather than merely enforced.
    const { data, error } = await service
      .from("tenders")
      .insert({
        org_id: fixture.orgId,
        reference: `S-${run}`,
        client_name: "Bangkok General",
        title: "Duplicate reference",
        date_received: "2026-08-01",
        internal_quote_deadline: "2026-08-10",
        client_submission_deadline: "2026-08-17",
        owner_user_id: fixture.userId,
      })
      .select("id, reference")
      .single();

    expect(error).toBeNull();
    expect(data?.reference).not.toBe(`S-${run}`);

    await service.from("tenders").delete().eq("id", data?.id);
  });
});

describe("the columns that must stay absent", () => {
  it("has no status on tenders — progress is derived on read", async () => {
    const { error } = await service.from("tenders").select("status").limit(0);

    expect(error).not.toBeNull();
  });

  it("has no outcome on tenders — a client can award part of one", async () => {
    const { error } = await service.from("tenders").select("outcome").limit(0);

    expect(error).not.toBeNull();
  });

  it("has no mobile on users — mentions target the WeCom userid", async () => {
    const { error } = await service.from("users").select("mobile").limit(0);

    expect(error).not.toBeNull();
  });

  it("has no role on users — under ten trusted users, everyone sees everything", async () => {
    const { error } = await service.from("users").select("role").limit(0);

    expect(error).not.toBeNull();
  });

  it("never stores margin — it is selling price less landed cost", async () => {
    const { error } = await service.from("tender_items").select("margin").limit(0);

    expect(error).not.toBeNull();
  });
});

/**
 * Asked of the catalogue rather than through the client, because PostgREST offers no way
 * to `TRUNCATE` and so could never show that the privilege is held.
 */
describe("the privileges the browser's roles hold", () => {
  const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: reportUnlessRoutine });

  afterAll(async () => {
    await sql.end();
  });

  /** Every table in `public`, or the one named, that still carries a leftover privilege. */
  async function leftovers(db: postgres.ISql, table: string | null = null) {
    const rows = await db<{ held: string }[]>`
      select format('%s: %s on %s', r.role, p.privilege, c.relname) as held
      from pg_class c
      cross join unnest(array['anon', 'authenticated']) as r(role)
      cross join unnest(array['TRUNCATE', 'REFERENCES', 'TRIGGER']) as p(privilege)
      where c.relnamespace = 'public'::regnamespace
        and c.relkind in ('r', 'p')
        and (${table}::text is null or c.relname = ${table}::text)
        and has_table_privilege(r.role, c.oid, p.privilege)
      order by 1`;

    return rows.map(({ held }) => held);
  }

  it("leaves neither role TRUNCATE, REFERENCES or TRIGGER on any table", async () => {
    // Counted first: over no tables at all, the assertion below would pass on nothing.
    const [{ tables }] = await sql<{ tables: number }[]>`
      select count(*)::int as tables from pg_class
      where relnamespace = 'public'::regnamespace and relkind in ('r', 'p')`;

    expect(tables).toBeGreaterThan(0);
    expect(await leftovers(sql)).toEqual([]);
  });

  it("does not hand them to a table created from here on", async () => {
    const scratch = `scratch_${run}`;
    const rollback = new Error("rolled back on purpose");
    let held: string[] | undefined;

    // Always rolled back, so no other suite ever sees the table.
    await sql
      .begin(async (tx) => {
        await tx`create table public.${tx(scratch)} (id integer)`;
        held = await leftovers(tx, scratch);
        throw rollback;
      })
      .catch((error: unknown) => {
        if (error !== rollback) throw error;
      });

    expect(held).toEqual([]);
  });

  it("keeps the grants the app reads and writes through", async () => {
    const [kept] = await sql`
      select
        (select bool_and(has_table_privilege(r.role, r.held, p.privilege))
          from (values
            ('authenticated', 'public.tenders'),
            ('service_role', 'public.tenders'),
            ('service_role', 'public.suppliers')
          ) as r(role, held)
          cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) as p(privilege)
        ) as whole_tables,
        -- All a member's session reads of one since the price lock (ADR-0044).
        has_column_privilege('authenticated', 'public.suppliers', 'name', 'SELECT') as supplier,
        has_table_privilege('authenticated', 'public.orgs', 'SELECT') as orgs,
        has_column_privilege('authenticated', 'public.users', 'name', 'UPDATE') as name,
        has_column_privilege('authenticated', 'public.users', 'locale', 'UPDATE') as locale`;

    expect(kept).toEqual({
      whole_tables: true,
      supplier: true,
      orgs: true,
      name: true,
      locale: true,
    });
  });
});
