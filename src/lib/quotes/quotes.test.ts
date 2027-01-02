import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { signIn } from "@/lib/auth/session";
import { failingRates, respondingRates, unreachableRates } from "@/lib/fx/rate-stub";
import type { FxBoundary } from "@/lib/fx/rates";
import { createServiceClient } from "@/lib/supabase/service-client";
import {
  memoryCookieStore,
  type SessionCookieStore,
} from "@/lib/supabase/session-client";
import { tenderProgress } from "@/lib/tenders/progress";
import { addAssignee, createTender, getTender } from "@/lib/tenders/tenders";

import {
  clearNoSupplierFound,
  clearRuledOut,
  countItemSourcing,
  createQuote,
  deleteQuote,
  listItemSourcing,
  listQuotes,
  recordNoSupplierFound,
  ruleOutQuote,
  updateQuote,
  type QuoteCorrection,
  type QuoteFields,
} from "./quotes";
import { storedPrice } from "./stored-price";

/**
 * Quotes, through the session client and against the real local Postgres.
 *
 * The shape being held to is the ticket's: an Assignee off the phone with a supplier
 * records the price **in the currency and the unit the supplier gave**, the rate is
 * frozen into the row as it is written, and nothing about a rate service being down can
 * stop any of that happening.
 *
 * Only the Frankfurter boundary is stubbed — one of the four outbound boundaries this
 * project mocks. Everything else is real, because what is risky here lives in the
 * database: the generated `unit_price_reporting`, the Reporting Currency the Tender was
 * stamped with, the `alternative_named` constraint, the
 * absence of a unique index on (item, supplier), and the case-insensitive supplier key.
 * None of that survives being lifted out.
 */

const password = "correct-horse-battery-staple";
const run = crypto.randomUUID().slice(0, 8);

const service = createServiceClient();

const assignee = { id: "", email: `quote-assignee-${run}@example.test` };
const rival = { id: "", email: `quote-rival-${run}@example.test` };
/** An Assignee on the same Tender who sourced none of it — the one an edit must refuse. */
const colleague = { id: "", email: `quote-colleague-${run}@example.test` };
/** An Org Admin, and an Assignee, and neither the Quote's Assignee nor the Owner. */
const admin = { id: "", email: `quote-admin-${run}@example.test` };
const bystander = { id: "", email: `quote-bystander-${run}@example.test` };
const outsider = { id: "", email: `quote-outsider-${run}@example.test` };

let orgId = "";
let otherOrgId = "";

let tenderId = "";
let itemId = "";
let otherItemId = "";

/**
 * What the fixture Tender is stamped with, and what every Quote here is converted into.
 *
 * A constant rather than the string repeated, because it is one fact — the Reporting
 * Currency the org held at the moment `aTender` opened this one (ADR-0036) — and the org's
 * setting is free to move underneath it, which one test below makes it do.
 */
const tenderCurrency = "THB";

/**
 * The foreign currency every converted Quote here is given in, and one no other suite
 * stores a rate for, deletes, or asserts the absence of.
 *
 * `fx_rates` is keyed by currency and day with no org, so every suite running beside this
 * one shares it. The `no_rate` refusals need there to be no rate *on any day*, which means
 * deleting the whole currency. In a currency another suite also stores, that delete takes
 * a row the other suite is about to read, and a row the other suite writes straight after
 * it turns the refusal into a success. And where another suite asserts that no row was
 * stored, the delete could hide one that wrongly was. Unshared, none of these can happen.
 */
const foreignCurrency = "HUF";

/**
 * The days this suite's rates are dated, first and last, and no other suite's are.
 *
 * Every successful foreign-rate fetch also stores the Baht and euro legs, which other
 * suites do store. Those are cleaned up by day, never by currency. A test that needs a day
 * outside these widens them.
 */
const ratesFrom = "2026-08-14";
const ratesTo = "2026-08-19";

async function signedInAs(email: string): Promise<SessionCookieStore> {
  const store = memoryCookieStore();
  const result = await signIn({ email, password }, store);

  if (!result.ok) throw new Error(`could not sign in as ${email}`);

  return store;
}

async function createOrg(name: string): Promise<string> {
  // On the uncapped tier, because nothing in this file is about the plan and its fixtures
  // hold several open Tenders at once: a new org defaults to `free`, which allows one
  // (ADR-0040). The seeded row is *referenced* and never written — `paid` is read by
  // every suite running beside this one.
  const { data, error } = await service
    .from("orgs")
    .insert({ name, plan_id: "paid" })
    .select("id")
    .single();

  if (error) throw error;

  return data.id;
}

async function createMember(
  org: string,
  who: { id: string; email: string },
  { isOrgAdmin = false }: { isOrgAdmin?: boolean } = {},
) {
  const { data, error } = await service.auth.admin.createUser({
    email: who.email,
    password,
    email_confirm: true,
  });

  if (error) throw error;

  who.id = data.user.id;

  const { error: profileError } = await service
    .from("users")
    .insert({ id: who.id, active_org_id: org, name: who.email, email: who.email });

  if (profileError) throw profileError;

  const { error: membershipError } = await service
    .from("memberships")
    .insert({ user_id: who.id, org_id: org, is_org_admin: isOrgAdmin });

  if (membershipError) throw membershipError;
}

/** A Tender with one Item, with `assignees` enrolled on it. */
async function aTender(
  owner: { id: string; email: string },
  assignees: { id: string; email: string }[] = [],
  org = orgId,
): Promise<{ tenderId: string; itemId: string }> {
  const store = await signedInAs(owner.email);
  const result = await createTender(
    {
      clientName: "Bangkok General Hospital",
      title: "Surgical consumables Q3",
      dateReceived: "2026-08-01",
      internalQuoteDeadline: "2026-08-20",
      clientSubmissionDeadline: "2026-08-28",
      expectedDecisionDate: null,
      ownerUserId: owner.id,
      notes: null,
      items: [
        {
          productName: "Nitrile gloves, powder-free",
          description: null,
          quantity: 500,
          unit: "box of 50",
        },
      ],
    },
    store,
  );

  if (!result.ok) throw new Error(`could not create a Tender: ${result.reason}`);

  const tender = await getTender(result.tenderId, org, store);
  const itemId = tender!.items[0].id;

  // Creating a Tender does not enrol anybody, the Owner included: Assignees add
  // themselves (ADR-0004), per Item since ADR-0033, and only an Assignee on the Item
  // may enter a Quote on it.
  for (const who of assignees) {
    const added = await addAssignee({ tenderItemId: itemId, userId: who.id }, store);

    if (!added.ok) throw new Error(`could not assign ${who.email}: ${added.reason}`);
  }

  return { tenderId: result.tenderId, itemId };
}

/** A Quote as somebody actually gives one, with the awkward fields already filled in. */
function aQuote(overrides: Partial<QuoteFields> = {}): QuoteFields {
  return {
    tenderItemId: itemId,
    supplierName: "Ace Medical",
    unitPrice: 125.5,
    currency: "THB",
    quotedUnit: "box of 50",
    leadTimeDays: 14,
    matchType: "exact",
    alternativeProductName: null,
    detailNotes: null,
    quotedAt: "2026-08-18",
    ...overrides,
  };
}

/**
 * A stubbed Frankfurter, pricing this suite's own pair unless told otherwise.
 *
 * Three rows get cached, not one: the boundary fetches the day's euro table rather than a
 * pair, and `freezeRate` keeps every leg it was handed so one foreign Quote warms the
 * fallback for the rest. `fx_rates` has no org and is shared by every suite, so what this
 * suite caused to be written is what `afterEach` has to take back out — the Tender's own
 * currency and the euro included.
 */
function rates(rate: number, asOf?: string, currency: string = foreignCurrency) {
  return respondingRates(rate, asOf, currency, tenderCurrency);
}

/** The same Quote, written and handed back by id — what a correction needs to aim at. */
async function aWrittenQuote(
  store: SessionCookieStore,
  overrides: Partial<QuoteFields> = {},
  boundary: FxBoundary = {},
): Promise<string> {
  const result = await createQuote(aQuote(overrides), store, boundary);

  if (!result.ok) throw new Error(`could not create a Quote: ${result.reason}`);

  return result.quoteId;
}

/**
 * A correction as the edit form posts one: every correctable field, with no currency
 * among them. Defaults match `aQuote`, so an override is the only thing that changed.
 */
function aCorrection(
  overrides: Partial<Omit<QuoteCorrection, "quoteId">> = {},
): Omit<QuoteCorrection, "quoteId"> {
  return {
    supplierName: "Ace Medical",
    unitPrice: 125.5,
    quotedUnit: "box of 50",
    leadTimeDays: 14,
    matchType: "exact",
    alternativeProductName: null,
    detailNotes: null,
    quotedAt: "2026-08-18",
    ...overrides,
  };
}

/**
 * The stored row, read past the app's own shaping.
 *
 * `listQuotes` does not carry `created_at` or `updated_at`, and the four rate fields are
 * the ones an edit must leave alone byte for byte — so these assertions read the row
 * rather than the type a screen gets.
 */
async function storedQuote(quoteId: string) {
  const { data, error } = await service
    .from("quotes")
    // One string literal rather than a concatenation: `supabase-js` infers the row type
    // by parsing this at the type level, and a `+` between two halves leaves it with
    // nothing to parse.
    .select(
      "unit_price, currency, quoted_unit, lead_time_days, detail_notes, quoted_at, fx_rate_mid, fx_rate_applied, fx_rate_as_of, fx_rate_is_stale, created_at, updated_at",
    )
    .eq("id", quoteId)
    .maybeSingle();

  if (error) throw error;

  return data;
}

/** The instant the request boundary would have handed a rule-out (ADR-0010). */
const ruledOutAt = new Date("2026-09-12T04:00:00.000Z");

/**
 * What the judgement on one Quote reads as, through the interface a screen uses.
 *
 * Not read off the row: the mark exists to shorten a screen, and a column no screen can see
 * would shorten nothing. `at` is normalised because `timestamptz` comes back in Postgres's
 * own offset notation and the instant is the claim, not how it is spelled.
 */
async function ruledOutMark(quoteId: string, store: SessionCookieStore) {
  const quotes = await listQuotes(itemId, store);
  const mark = quotes.find((quote) => quote.id === quoteId)?.ruledOut;

  return mark == null ? mark : { ...mark, at: new Date(mark.at).toISOString() };
}

/**
 * Which Quote the Item has Selected, read past the app.
 *
 * The selection lives on `tender_items` and no read of a Quote carries it, so the Quote
 * module's own interface cannot answer this — which is what makes it the one thing these
 * tests go to the row for.
 */
async function selectionOf(tenderItemId: string): Promise<string | null> {
  const { data, error } = await service
    .from("tender_items")
    .select("selected_quote_id")
    .eq("id", tenderItemId)
    .single();

  if (error) throw error;

  return data.selected_quote_id;
}

/** The four fields ADR-0018 says move together or not at all. */
function frozenRateOf(row: NonNullable<Awaited<ReturnType<typeof storedQuote>>>) {
  return {
    mid: row.fx_rate_mid,
    applied: row.fx_rate_applied,
    asOf: row.fx_rate_as_of,
    isStale: row.fx_rate_is_stale,
  };
}

beforeAll(async () => {
  orgId = await createOrg(`Quotes ${run}`);
  otherOrgId = await createOrg(`Quotes other ${run}`);

  await createMember(orgId, assignee);
  await createMember(orgId, rival);
  await createMember(orgId, colleague);
  await createMember(orgId, admin, { isOrgAdmin: true });
  await createMember(orgId, bystander);
  await createMember(otherOrgId, outsider);

  // `assignee` owns this Tender as well as being on it, which is what makes the Owner
  // override testable: `rival` sources a Quote the Owner did not.
  ({ tenderId, itemId } = await aTender(assignee, [assignee, rival, colleague, admin]));
  ({ itemId: otherItemId } = await aTender(outsider, [outsider], otherOrgId));
});

afterEach(async () => {
  // The fixture Item outlives every test, so its Quotes have to not.
  await service.from("quotes").delete().eq("tender_item_id", itemId);
  await service.from("no_supplier_found").delete().eq("tender_item_id", itemId);
  await service.from("suppliers").delete().eq("org_id", orgId);

  await service.from("fx_rates").delete().eq("currency", foreignCurrency);
  await service
    .from("fx_rates")
    .delete()
    .gte("as_of", ratesFrom)
    .lte("as_of", ratesTo);
});

afterAll(async () => {
  await service.from("tenders").delete().in("org_id", [orgId, otherOrgId]);
  await service.from("suppliers").delete().in("org_id", [orgId, otherOrgId]);

  const memberIds = [
    assignee.id,
    rival.id,
    colleague.id,
    admin.id,
    bystander.id,
    outsider.id,
  ].filter(Boolean);

  await service.from("users").delete().in("id", memberIds);

  for (const id of memberIds) {
    await service.auth.admin.deleteUser(id);
  }

  await service.from("orgs").delete().in("id", [orgId, otherOrgId]);
});

describe("entering a Quote", () => {
  it("records everything the supplier said, and who heard it", async () => {
    const store = await signedInAs(assignee.email);

    const result = await createQuote(
      aQuote({
        detailNotes: "Ships from Shenzhen; minimum two boxes.",
        leadTimeDays: 21,
      }),
      store,
    );

    expect(result.ok).toBe(true);

    const [quote] = await listQuotes(itemId, store);

    expect(quote).toMatchObject({
      supplierName: "Ace Medical",
      unitPrice: 125.5,
      currency: "THB",
      quotedUnit: "box of 50",
      leadTimeDays: 21,
      matchType: "exact",
      detailNotes: "Ships from Shenzhen; minimum two boxes.",
      quotedAt: "2026-08-18",
      sourcedByUserId: assignee.id,
      sourcedByName: assignee.email,
    });
  });

  it("keeps both prices when two Assignees ring the same supplier", async () => {
    // The divergence is the most interesting signal in the dataset: it reveals that the
    // negotiating position varies by who calls. There is no unique index behind this and
    // there must be no check in front of it either.
    const mine = await signedInAs(assignee.email);
    const theirs = await signedInAs(rival.email);

    expect((await createQuote(aQuote({ unitPrice: 125 }), mine)).ok).toBe(true);
    expect((await createQuote(aQuote({ unitPrice: 118 }), theirs)).ok).toBe(true);

    const quotes = await listQuotes(itemId, mine);

    expect(quotes).toHaveLength(2);
    expect(quotes.map((quote) => quote.supplierName)).toEqual([
      "Ace Medical",
      "Ace Medical",
    ]);
    expect(quotes.map((quote) => quote.unitPrice)).toEqual([125, 118]);
    expect(quotes.map((quote) => quote.sourcedByUserId)).toEqual([
      assignee.id,
      rival.id,
    ]);
  });

  it("reuses a supplier of the same name whatever its capitals", async () => {
    const store = await signedInAs(assignee.email);

    await createQuote(aQuote({ supplierName: "Ace Medical" }), store);
    await createQuote(aQuote({ supplierName: "  ACE  " }), store);
    await createQuote(aQuote({ supplierName: "ace medical" }), store);

    const { data } = await service
      .from("suppliers")
      .select("id, name")
      .eq("org_id", orgId);

    // "Ace Medical" and "ace medical" are one company; "ACE" is a different name and so
    // is a second supplier. One supplier must not split across rows, and two genuinely
    // different names must not collapse into one.
    expect((data ?? []).map((row) => row.name).sort()).toEqual(["ACE", "Ace Medical"]);
  });

  it("reads a * in a supplier's name as a *, and never as any name at all", async () => {
    const store = await signedInAs(assignee.email);
    const entered = ["Ace Medical", "A", "*", "Ace*Medical", "ace*medical", "A_e%*", "*"];

    for (const supplierName of entered) await aWrittenQuote(store, { supplierName });

    // Each Quote names what was typed, or the same name in the capitals it was first given.
    expect((await listQuotes(itemId, store)).map((quote) => quote.supplierName)).toEqual([
      "Ace Medical",
      "A",
      "*",
      "Ace*Medical",
      "Ace*Medical",
      "A_e%*",
      "*",
    ]);
  });

  it("keeps one org's suppliers out of another's", async () => {
    const mine = await signedInAs(assignee.email);
    const theirs = await signedInAs(outsider.email);

    await createQuote(aQuote({ supplierName: "Ace Medical" }), mine);
    await createQuote(
      aQuote({ tenderItemId: otherItemId, supplierName: "Ace Medical" }),
      theirs,
    );

    // Scoped to the two orgs under test: other test files seed their own "Ace Medical"
    // in orgs of their own, and an unscoped query would sweep those up when the files
    // run alongside each other. Two rows, one per org, is the thing being asserted --
    // a shared supplier would show up as a single row.
    const { data } = await service
      .from("suppliers")
      .select("org_id")
      .ilike("name", "Ace Medical")
      .in("org_id", [orgId, otherOrgId]);

    expect((data ?? []).map((row) => row.org_id).sort()).toEqual(
      [orgId, otherOrgId].sort(),
    );
  });
});

describe("the price as the form names it", () => {
  it.each(["1e-3", "1.23456", "1.00005", "8.12345", "0.00005", "0.0018499999999999999"])(
    "is the one the database keeps for %s",
    async (typed) => {
      const store = await signedInAs(assignee.email);
      const quoteId = await aWrittenQuote(store, { unitPrice: Number(typed) });
      const stored = await storedQuote(quoteId);

      expect(Number(stored?.unit_price)).toBe(storedPrice(typed));
    },
  );
});

describe("an Alternative", () => {
  it("carries the substitute's own name", async () => {
    const store = await signedInAs(assignee.email);

    const result = await createQuote(
      aQuote({
        matchType: "alternative",
        alternativeProductName: "Vinyl gloves, powder-free",
      }),
      store,
    );

    expect(result.ok).toBe(true);

    const [quote] = await listQuotes(itemId, store);

    expect(quote.matchType).toBe("alternative");
    expect(quote.alternativeProductName).toBe("Vinyl gloves, powder-free");
  });

  it("is refused without one, rather than buried in the notes", async () => {
    const store = await signedInAs(assignee.email);

    const result = await createQuote(
      aQuote({ matchType: "alternative", alternativeProductName: "   " }),
      store,
    );

    expect(result).toEqual({ ok: false, reason: "alternative_unnamed" });
  });

  it("does not let an exact match smuggle one in", async () => {
    const store = await signedInAs(assignee.email);

    await createQuote(
      aQuote({ matchType: "exact", alternativeProductName: "Something else" }),
      store,
    );

    const [quote] = await listQuotes(itemId, store);

    // A row claiming to be exact and naming a substitute would tint amber in one view
    // and rank as like-for-like in another.
    expect(quote.alternativeProductName).toBeNull();
  });
});

describe("the frozen rate", () => {
  it("stores mid, applied and as-of, with the org's buffer applied once", async () => {
    const store = await signedInAs(assignee.email);
    const boundary = rates(4.9138);

    const result = await createQuote(
      aQuote({ currency: foreignCurrency, unitPrice: 100 }),
      store,
      boundary,
    );

    expect(result.ok).toBe(true);

    const [quote] = await listQuotes(itemId, store);

    expect(quote.fxRateMid).toBeCloseTo(4.9138, 8);
    // 2% over ECB mid-market, erring toward overstating cost.
    expect(quote.fxRateApplied).toBeCloseTo(4.9138 * 1.02, 8);
    expect(quote.fxRateAsOf).toBe("2026-08-18");
    expect(quote.fxRateIsStale).toBe(false);
    // Generated by the database from `unit_price * fx_rate_applied`, never by hand.
    expect(quote.unitPriceReporting).toBeCloseTo(100 * 4.9138 * 1.02, 4);
  });

  it("reads the buffer from the org, so changing it needs no deploy", async () => {
    const store = await signedInAs(assignee.email);

    await service.from("orgs").update({ fx_buffer_pct: 0.035 }).eq("id", orgId);

    try {
      await createQuote(
        aQuote({ currency: foreignCurrency, unitPrice: 100 }),
        store,
        rates(5),
      );

      const [quote] = await listQuotes(itemId, store);

      expect(quote.fxRateMid).toBeCloseTo(5, 8);
      expect(quote.fxRateApplied).toBeCloseTo(5 * 1.035, 8);
    } finally {
      await service.from("orgs").update({ fx_buffer_pct: 0.02 }).eq("id", orgId);
    }
  });

  it("asks for the day the Quote was given, and stores the day ECB answered with", async () => {
    // ECB publishes on business days only, so a Quote given on a Saturday freezes
    // Friday's rate — and says Friday, not Saturday.
    const store = await signedInAs(assignee.email);
    const boundary = rates(4.9138, "2026-08-14");

    await createQuote(
      aQuote({ currency: foreignCurrency, quotedAt: "2026-08-15" }),
      store,
      boundary,
    );

    expect(boundary.asked).toHaveLength(1);
    expect(boundary.asked[0]).toContain("/2026-08-15");
    // No `base`, which is the euro — one table, every pair, and a row for each leg cached
    // on the way past. Asking `base=HUF&symbols=THB` would answer one org's question and
    // leave the fallback holding one row instead of thirty.
    expect(boundary.asked[0]).not.toContain("base=");

    const [quote] = await listQuotes(itemId, store);

    expect(quote.fxRateAsOf).toBe("2026-08-14");
  });

  it("does not convert a Quote already in the Tender's currency, or ask anybody", async () => {
    const store = await signedInAs(assignee.email);
    const boundary = respondingRates(999);

    await createQuote(aQuote({ currency: "THB", unitPrice: 125.5 }), store, boundary);

    const [quote] = await listQuotes(itemId, store);

    expect(boundary.asked).toEqual([]);
    expect(quote.fxRateMid).toBe(1);
    expect(quote.fxRateApplied).toBe(1);
    expect(quote.fxRateAsOf).toBe("2026-08-18");
    expect(quote.unitPriceReporting).toBeCloseTo(125.5, 4);
  });

  it("falls back to the last known rate, marks it stale, and does not block entry", async () => {
    // The acceptance criterion this whole boundary exists for. An Assignee holding a
    // price does not care whether a service in Frankfurt answered.
    const store = await signedInAs(assignee.email);

    // Monday's Quote fetches and caches a rate.
    await createQuote(
      aQuote({ currency: foreignCurrency, quotedAt: "2026-08-17" }),
      store,
      rates(4.9138, "2026-08-17"),
    );

    // Tuesday's cannot reach anything at all.
    const result = await createQuote(
      aQuote({ currency: foreignCurrency, quotedAt: "2026-08-18", unitPrice: 200 }),
      store,
      unreachableRates(),
    );

    expect(result.ok).toBe(true);

    const stale = (await listQuotes(itemId, store)).find(
      (quote) => quote.unitPrice === 200,
    )!;

    expect(stale.fxRateIsStale).toBe(true);
    expect(stale.fxRateMid).toBeCloseTo(4.9138, 8);
    // The day the rate really came from, not the day it was asked for.
    expect(stale.fxRateAsOf).toBe("2026-08-17");
  });

  it("falls back the same way when the service answers with an error", async () => {
    const store = await signedInAs(assignee.email);

    await createQuote(
      aQuote({ currency: foreignCurrency, quotedAt: "2026-08-17" }),
      store,
      rates(4.9138, "2026-08-17"),
    );

    const result = await createQuote(
      aQuote({ currency: foreignCurrency, unitPrice: 200 }),
      store,
      failingRates(503),
    );

    expect(result.ok).toBe(true);
    expect(
      (await listQuotes(itemId, store)).find((quote) => quote.unitPrice === 200)!
        .fxRateIsStale,
    ).toBe(true);
  });

  it("refuses only when there is no rate at all, ever", async () => {
    // The honest floor: `fx_rate_mid` is not null and every total in the app is built on
    // it, so the alternative to refusing is a stored price nothing can convert. It cannot
    // happen for a currency that has been quoted once before.
    const store = await signedInAs(assignee.email);

    await service.from("fx_rates").delete().eq("currency", foreignCurrency);

    const result = await createQuote(
      aQuote({ currency: foreignCurrency }),
      store,
      unreachableRates(),
    );

    expect(result).toEqual({ ok: false, reason: "no_rate" });
    expect(await listQuotes(itemId, store)).toEqual([]);
  });

  it("keeps what it fetched, so the next Quote has something to fall back to", async () => {
    // The daily cron (#33) fills `fx_rates` properly. Writing here as well is what gives
    // the fallback something to find before that cron exists — and it is the only reason
    // the stale path above can work on the second Quote of the day.
    const store = await signedInAs(assignee.email);

    await createQuote(
      aQuote({ currency: foreignCurrency, quotedAt: "2026-08-17" }),
      store,
      rates(4.9138, "2026-08-17"),
    );

    const { data } = await service
      .from("fx_rates")
      .select("currency, rate_per_eur")
      .in("currency", [foreignCurrency, tenderCurrency])
      .eq("as_of", "2026-08-17");

    // Both legs, from the one fetch. The pair is their quotient and is stored nowhere —
    // which is what lets the same two rows answer a Tender reporting in anything else.
    const legs = new Map(
      (data ?? []).map((row) => [row.currency, Number(row.rate_per_eur)]),
    );

    expect(legs.get(tenderCurrency)! / legs.get(foreignCurrency)!).toBeCloseTo(4.9138, 8);
  });

  it("treats a body it does not recognise as a failure, rather than as a rate", async () => {
    // Fails closed. A response shape that changed under us must not be read as a number
    // by accident — the frozen rate is what every total on the Tender is built from.
    const store = await signedInAs(assignee.email);

    await service.from("fx_rates").delete().eq("currency", foreignCurrency);

    const nonsense = {
      fetch: (async () =>
        Response.json({
          amount: 1,
          base: foreignCurrency,
          rates: {},
        })) as typeof globalThis.fetch,
    };

    expect(
      await createQuote(aQuote({ currency: foreignCurrency }), store, nonsense),
    ).toEqual({ ok: false, reason: "no_rate" });
  });

  it("converts into the Tender's stamped currency, not the org's setting today", async () => {
    // ADR-0036's whole sentence. The Reporting Currency is the organisation's answer, but
    // a Tender keeps the one it opened with: `unit_price_reporting` is generated over a
    // Frozen Rate, so re-aiming a live Tender at a new currency would leave every figure
    // at the digits it always had under a label those digits were never computed in.
    //
    // The stub carries no SGD leg, so a freeze that had read the org's settings instead of
    // the Tender would find no pair and refuse — which is what makes this an assertion
    // about where the currency came from rather than about arithmetic.
    const store = await signedInAs(assignee.email);

    await service
      .from("orgs")
      .update({ reporting_currency: "SGD" })
      .eq("id", orgId);

    try {
      const result = await createQuote(
        aQuote({ currency: foreignCurrency, unitPrice: 100 }),
        store,
        rates(4.9138, "2026-08-18"),
      );

      expect(result.ok).toBe(true);

      const [quote] = await listQuotes(itemId, store);

      expect(quote.fxRateMid).toBeCloseTo(4.9138, 8);
      expect(quote.unitPriceReporting).toBeCloseTo(100 * 4.9138 * 1.02, 4);
    } finally {
      await service
        .from("orgs")
        .update({ reporting_currency: tenderCurrency })
        .eq("id", orgId);
    }
  });

  it("refuses a currency ECB does not publish, before asking anybody", async () => {
    const store = await signedInAs(assignee.email);
    const boundary = respondingRates(1);

    const result = await createQuote(aQuote({ currency: "VND" }), store, boundary);

    expect(result).toEqual({ ok: false, reason: "unsupported_currency" });
    expect(boundary.asked).toEqual([]);
  });
});

describe("who may enter a Quote", () => {
  it("refuses somebody who is not an Assignee, and says which problem it is", async () => {
    const store = await signedInAs(bystander.email);

    const result = await createQuote(aQuote(), store);

    // Not `forbidden`: nothing is wrong with them, and the sentence they read has to be
    // the one that tells them to put themselves on the Item.
    expect(result).toEqual({ ok: false, reason: "not_assignee" });
  });

  it("refuses somebody holding a different Item on the same Tender", async () => {
    // Assignment is per Item (ADR-0033): under dividing, being handed the masks earns
    // no Quote on the gloves. The refusal is the same enrol-yourself sentence, because
    // the fix is the same one button.
    const store = await signedInAs(assignee.email);
    const built = await createTender(
      {
        clientName: "Bangkok General Hospital",
        title: "Divided sourcing",
        dateReceived: "2026-08-01",
        internalQuoteDeadline: "2026-08-20",
        clientSubmissionDeadline: "2026-08-28",
        expectedDecisionDate: null,
        ownerUserId: assignee.id,
        notes: null,
        items: [
          { productName: "Nitrile gloves", description: null, quantity: 500, unit: "box of 50" },
          { productName: "Surgical masks", description: null, quantity: 200, unit: "box of 50" },
        ],
      },
      store,
    );

    if (!built.ok) throw new Error(`could not create a Tender: ${built.reason}`);

    const items = (await getTender(built.tenderId, orgId, store))!.items;

    await addAssignee({ tenderItemId: items[1].id, userId: rival.id }, store);

    const result = await createQuote(
      aQuote({ tenderItemId: items[0].id }),
      await signedInAs(rival.email),
    );

    expect(result).toEqual({ ok: false, reason: "not_assignee" });

    await service.from("tenders").delete().eq("id", built.tenderId);
  });

  it("gives another org's Item the same answer as a deleted one", async () => {
    const store = await signedInAs(assignee.email);

    const result = await createQuote(aQuote({ tenderItemId: otherItemId }), store);

    expect(result).toEqual({ ok: false, reason: "not_found" });
  });

  it("refuses a signed-out caller", async () => {
    const result = await createQuote(aQuote(), memoryCookieStore());

    expect(result).toEqual({ ok: false, reason: "forbidden" });
  });
});

describe("what a Quote will not accept", () => {
  it("refuses a price of zero rather than recording a freebie", async () => {
    const store = await signedInAs(assignee.email);

    // A Quote *is* a price. The absence of one is recorded as No Supplier Found.
    expect(await createQuote(aQuote({ unitPrice: 0 }), store)).toEqual({
      ok: false,
      reason: "invalid_price",
    });
    expect(await createQuote(aQuote({ unitPrice: -125 }), store)).toEqual({
      ok: false,
      reason: "invalid_price",
    });
  });

  it("refuses a supplier or a unit that was left blank", async () => {
    const store = await signedInAs(assignee.email);

    expect(await createQuote(aQuote({ supplierName: "  " }), store)).toEqual({
      ok: false,
      reason: "incomplete",
    });
    expect(await createQuote(aQuote({ quotedUnit: "" }), store)).toEqual({
      ok: false,
      reason: "incomplete",
    });
  });

  it("refuses a quoted date that is not a real day", async () => {
    const store = await signedInAs(assignee.email);

    expect(await createQuote(aQuote({ quotedAt: "2026-02-31" }), store)).toEqual({
      ok: false,
      reason: "invalid_date",
    });
  });

  it("refuses a lead time that is not a whole number of days", async () => {
    const store = await signedInAs(assignee.email);

    expect(await createQuote(aQuote({ leadTimeDays: 2.5 }), store)).toEqual({
      ok: false,
      reason: "invalid_lead_time",
    });
    expect(await createQuote(aQuote({ leadTimeDays: -1 }), store)).toEqual({
      ok: false,
      reason: "invalid_lead_time",
    });
  });

  it("takes a lead time nobody stated", async () => {
    const store = await signedInAs(assignee.email);

    expect((await createQuote(aQuote({ leadTimeDays: null }), store)).ok).toBe(true);
    expect((await listQuotes(itemId, store))[0].leadTimeDays).toBeNull();
  });
});

describe("No Supplier Found", () => {
  it("is one Assignee's record, with an optional note", async () => {
    const store = await signedInAs(assignee.email);

    const result = await recordNoSupplierFound(
      { tenderItemId: itemId, note: "Discontinued; nobody stocks it." },
      store,
    );

    expect(result.ok).toBe(true);

    const sourcing = (await listItemSourcing(tenderId, store)).get(itemId);

    expect(sourcing?.noSupplierFound).toEqual([
      expect.objectContaining({
        userId: assignee.id,
        name: assignee.email,
        note: "Discontinued; nobody stocks it.",
      }),
    ]);
  });

  it("is read at once, and the same, where the Items are known already", async () => {
    const store = await signedInAs(assignee.email);

    await recordNoSupplierFound({ tenderItemId: itemId, note: null }, store);

    const readHere = await listItemSourcing(tenderId, store);
    const ask = globalThis.fetch;
    const seen: string[] = [];
    const sent = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const { pathname } = new URL(input instanceof Request ? input.url : input);

      seen.push(`asked ${pathname.split("/").at(-1)}`);
      const answer = await ask(input, init);
      seen.push("answered");

      return answer;
    });

    try {
      const sourcing = await listItemSourcing(tenderId, store, [itemId]);

      // Both are asked before either is answered, and the Items are not asked for again.
      expect(seen.slice(0, 2).sort()).toEqual(["asked no_supplier_found", "asked quotes"]);
      expect(seen.slice(2)).toEqual(["answered", "answered"]);
      expect(sourcing).toEqual(readHere);
      expect(sourcing.get(itemId)?.noSupplierFound).toHaveLength(1);
    } finally {
      sent.mockRestore();
    }
  });

  it("takes a second press as the same record, not a conflict", async () => {
    const store = await signedInAs(assignee.email);

    await recordNoSupplierFound({ tenderItemId: itemId, note: null }, store);
    const again = await recordNoSupplierFound(
      { tenderItemId: itemId, note: "Minimum order is ten times what we need." },
      store,
    );

    expect(again.ok).toBe(true);

    const sourcing = (await listItemSourcing(tenderId, store)).get(itemId);

    expect(sourcing?.noSupplierFound).toHaveLength(1);
    expect(sourcing?.noSupplierFound[0].note).toBe(
      "Minimum order is ten times what we need.",
    );
  });

  it("says nothing about what a colleague has tried", async () => {
    const mine = await signedInAs(assignee.email);
    const theirs = await signedInAs(rival.email);

    await recordNoSupplierFound({ tenderItemId: itemId, note: null }, mine);
    await createQuote(aQuote({ unitPrice: 118 }), theirs);

    const sourcing = (await listItemSourcing(tenderId, mine)).get(itemId);

    // Assignees compete rather than divide: one of them giving up and another holding a
    // price is a normal state, and both are shown.
    expect(sourcing?.quoteCount).toBe(1);
    expect(sourcing?.noSupplierFound.map((row) => row.userId)).toEqual([assignee.id]);
  });

  it("settles two Assignees who answered in the same tick by user id", async () => {
    // `no_supplier_found` has no `id`; `user_id` is the other half of its key and the only
    // tiebreak there is. Reaching it needs a real tie, which two statements cannot make —
    // `now()` moves between them, so `created_at` would decide and the second key would
    // never be asked. So the rows are written one after another in **descending `user_id`**
    // and then given one identical `created_at` with the service client, the lever
    // `send.exclusive.test.ts` already uses for exactly this. The heap then holds the opposite of the
    // answer, which is the condition #105 says a tiebreak check needs and mostly lacks.
    //
    // Verified as ADR-0016 requires: with `.order("user_id")` removed from
    // `listItemSourcing`, this file run whole under the parallel suite went red **10 times
    // in 10**. Never filtered to this test alone — with the table holding only these two
    // rows the read is reliably insert order, which manufactures the red instead of
    // finding it.
    const stores = new Map([
      [assignee.id, await signedInAs(assignee.email)],
      [rival.id, await signedInAs(rival.email)],
    ]);
    const ascending = [assignee.id, rival.id].sort();

    for (const userId of [...ascending].reverse()) {
      await recordNoSupplierFound({ tenderItemId: itemId, note: null }, stores.get(userId)!);
    }

    const { error } = await service
      .from("no_supplier_found")
      .update({ created_at: "2026-08-18T09:00:00Z" })
      .eq("tender_item_id", itemId);

    if (error) throw error;

    const sourcing = (
      await listItemSourcing(tenderId, stores.get(ascending[0])!)
    ).get(itemId);

    expect(sourcing?.noSupplierFound.map((row) => row.userId)).toEqual(ascending);
  });

  it("is cleared by the Assignee who left it", async () => {
    const store = await signedInAs(assignee.email);

    await recordNoSupplierFound({ tenderItemId: itemId, note: null }, store);

    expect((await clearNoSupplierFound(itemId, store)).ok).toBe(true);
    expect((await listItemSourcing(tenderId, store)).get(itemId)).toBeUndefined();
  });

  it("is cleared by that Assignee going on to enter a Quote", async () => {
    const mine = await signedInAs(assignee.email);
    const theirs = await signedInAs(rival.email);

    await recordNoSupplierFound({ tenderItemId: itemId, note: null }, mine);
    await recordNoSupplierFound({ tenderItemId: itemId, note: null }, theirs);

    await createQuote(aQuote(), mine);

    const sourcing = (await listItemSourcing(tenderId, mine)).get(itemId);

    // Theirs stands: it is a statement about their suppliers, and nobody else's Quote
    // makes it untrue.
    expect(sourcing?.noSupplierFound.map((row) => row.userId)).toEqual([rival.id]);
  });

  it("cannot be recorded by somebody who is not an Assignee", async () => {
    const store = await signedInAs(bystander.email);

    expect(await recordNoSupplierFound({ tenderItemId: itemId, note: null }, store))
      .toEqual({ ok: false, reason: "not_assignee" });
  });
});

describe("what a Tender knows about its own sourcing", () => {
  it("leaves an untouched Item out, because Not Yet Sourced is an absence", async () => {
    const store = await signedInAs(assignee.email);

    // The third state, and the only one that is overdue. An Item nobody has touched means
    // different work from one somebody has already given up on.
    expect((await listItemSourcing(tenderId, store)).get(itemId)).toBeUndefined();
  });

  it("counts the Quotes on an Item", async () => {
    const store = await signedInAs(assignee.email);

    await createQuote(aQuote({ supplierName: "Ace Medical" }), store);
    await createQuote(aQuote({ supplierName: "Siam Surgical" }), store);

    expect((await listItemSourcing(tenderId, store)).get(itemId)?.quoteCount).toBe(2);
  });

  it("tells another org nothing", async () => {
    const mine = await signedInAs(assignee.email);
    const theirs = await signedInAs(outsider.email);

    await createQuote(aQuote(), mine);

    expect((await listItemSourcing(tenderId, theirs)).size).toBe(0);
    expect(await listQuotes(itemId, theirs)).toEqual([]);
  });
});

/**
 * Correcting a Quote, and taking one back.
 *
 * A Quote was written once and could never be touched again (#55). That mattered more
 * than a typo usually does: a wrong Quote is not inert — it feeds the comparison working
 * sheet, it can be an Item's Selected Quote, and a wrong price that happens to be the
 * lowest is the one most likely to be picked.
 *
 * The sharp part is the rate, and ADR-0018 is the contract: correcting a price keeps the
 * frozen rate, correcting `quoted_at` re-freezes it against the new date. Both halves are
 * held to here, because a row carrying the rate for a day it no longer claims is one
 * nothing downstream is written to notice.
 */
describe("correcting a Quote", () => {
  it("writes down what the supplier actually said", async () => {
    const store = await signedInAs(assignee.email);
    const quoteId = await aWrittenQuote(store);

    const result = await updateQuote(
      {
        quoteId,
        ...aCorrection({
          supplierName: "Ace Medical Supplies",
          unitPrice: 118.25,
          quotedUnit: "box of 100",
          leadTimeDays: 21,
          detailNotes: "He misread his own sheet; 118.25 is the real one.",
        }),
      },
      store,
    );

    expect(result.ok).toBe(true);

    const [quote] = await listQuotes(itemId, store);

    expect(quote).toMatchObject({
      supplierName: "Ace Medical Supplies",
      unitPrice: 118.25,
      quotedUnit: "box of 100",
      leadTimeDays: 21,
      detailNotes: "He misread his own sheet; 118.25 is the real one.",
      // Never reassigned by an edit. It is who rang the supplier, and with the same
      // supplier legitimately quoted twice it is the only thing telling two rows apart.
      sourcedByUserId: assignee.id,
    });
  });

  it("recomputes the converted figure from the corrected price", async () => {
    const store = await signedInAs(assignee.email);
    const quoteId = await aWrittenQuote(
      store,
      { currency: foreignCurrency, unitPrice: 100 },
      rates(5, "2026-08-18"),
    );

    expect((await updateQuote({ quoteId, ...aCorrection({ unitPrice: 200 }) }, store)).ok)
      .toBe(true);

    const [quote] = await listQuotes(itemId, store);

    // Generated by the database from `unit_price * fx_rate_applied`, never by hand.
    expect(quote.unitPriceReporting).toBeCloseTo(200 * quote.fxRateApplied, 6);
  });

  it("can turn an exact match into an Alternative, which then carries its own name", async () => {
    const store = await signedInAs(assignee.email);
    const quoteId = await aWrittenQuote(store);

    const result = await updateQuote(
      {
        quoteId,
        ...aCorrection({
          matchType: "alternative",
          alternativeProductName: "Vinyl gloves, powder-free",
        }),
      },
      store,
    );

    expect(result.ok).toBe(true);
    expect((await listQuotes(itemId, store))[0]).toMatchObject({
      matchType: "alternative",
      alternativeProductName: "Vinyl gloves, powder-free",
    });
  });

  it("drops the substitute's name when a correction makes it an exact match again", async () => {
    // Otherwise the row keeps a product name for a Quote that no longer offers one, and
    // the comparison view's QUOTED PRODUCT column names a substitute nobody offered.
    const store = await signedInAs(assignee.email);
    const quoteId = await aWrittenQuote(store, {
      matchType: "alternative",
      alternativeProductName: "Vinyl gloves, powder-free",
    });

    expect((await updateQuote({ quoteId, ...aCorrection() }, store)).ok).toBe(true);
    expect((await listQuotes(itemId, store))[0]).toMatchObject({
      matchType: "exact",
      alternativeProductName: null,
    });
  });

  it("stays with the supplier that was shown when a colleague has renamed them since", async () => {
    const store = await signedInAs(assignee.email);
    const from = async (id: string) =>
      (await listQuotes(itemId, store)).find((quote) => quote.id === id)!.supplierId;
    const supplierName = "Samut Springs";
    const quoteId = await aWrittenQuote(store, { supplierName });
    const supplierShown = { id: await from(quoteId), name: supplierName };

    await service.from("suppliers").update({ name: "Samut Coils" }).eq("id", supplierShown.id);

    // Somebody else is called that by now.
    expect(await from(await aWrittenQuote(store, { supplierName }))).not.toBe(supplierShown.id);

    const correction = aCorrection({ supplierName, supplierShown, unitPrice: 99 });

    expect(await updateQuote({ quoteId, ...correction }, store)).toEqual({ ok: true });
    expect(await from(quoteId)).toBe(supplierShown.id);
    expect(await from(await aWrittenQuote(store, { supplierName, supplierShown }))).toBe(supplierShown.id);

    // Another name typed over it is another supplier's.
    await updateQuote({ quoteId, ...correction, supplierName: "Bangna Belts" }, store);
    expect(await from(quoteId)).not.toBe(supplierShown.id);
  });

  it("is not saved to anybody else when the supplier that was picked has been deleted", async () => {
    const store = await signedInAs(assignee.email);
    const named = { org_id: orgId, name: "Lat Krabang Cleaners" };
    const everybody = async () =>
      (await service.from("suppliers").select("id").match(named).throwOnError()).data!.map(({ id }) => id);
    const { data } = await service.from("suppliers").insert(named).select("id").single().throwOnError();
    const input = aQuote({ supplierName: named.name, supplierShown: { id: data.id, name: named.name } });

    await service.from("suppliers").delete().eq("id", data.id).throwOnError();
    expect(await createQuote(input, store)).toEqual({ ok: false, reason: "supplier_gone" });
    expect(await everybody()).toEqual([]);

    // Nor to whoever has that name by now.
    await service.from("suppliers").insert(named).throwOnError();
    expect(await createQuote(input, store)).toEqual({ ok: false, reason: "supplier_gone" });
    expect((await listQuotes(itemId, store)).map((quote) => quote.supplierName)).not.toContain(named.name);

    // Typed, the name is theirs.
    const quoteId = await aWrittenQuote(store, { supplierName: named.name });

    expect((await listQuotes(itemId, store)).find(({ id }) => id === quoteId)!.supplierId).toBe((await everybody())[0]);
  });

  it("moves `updated_at`, which until now meant `created_at`", async () => {
    const store = await signedInAs(assignee.email);
    const quoteId = await aWrittenQuote(store);
    const before = (await storedQuote(quoteId))!;

    // The column shipped with a default and no trigger. Nothing wrote a Quote after the
    // insert, so it was inert rather than lying — and it would start lying here.
    expect(before.updated_at).toBe(before.created_at);

    expect((await updateQuote({ quoteId, ...aCorrection({ unitPrice: 130 }) }, store)).ok)
      .toBe(true);

    const after = (await storedQuote(quoteId))!;

    expect(new Date(after.updated_at).getTime()).toBeGreaterThan(
      new Date(after.created_at).getTime(),
    );
  });
});

describe("the frozen rate under a correction", () => {
  it("is left exactly as it was when the date does not move", async () => {
    // ADR-0018: a correction to a digit is not a claim about a currency. Re-fetching
    // could only introduce a difference — a later ECB revision, or a stale rate where the
    // original was live.
    const store = await signedInAs(assignee.email);
    const quoteId = await aWrittenQuote(
      store,
      { currency: foreignCurrency, unitPrice: 100 },
      rates(4.9138, "2026-08-18"),
    );

    const before = frozenRateOf((await storedQuote(quoteId))!);

    // Answering, and with a different rate on purpose: had the edit re-frozen, the mid
    // would now be 9.99 and the stub would have been asked. Both staying put is proof no
    // freeze was attempted rather than proof one happened to agree.
    const stub = rates(9.99);
    const result = await updateQuote(
      { quoteId, ...aCorrection({ unitPrice: 175, supplierName: "Ace Medical" }) },
      store,
      stub,
    );

    expect(result.ok).toBe(true);
    expect(frozenRateOf((await storedQuote(quoteId))!)).toEqual(before);
    expect(stub.asked).toEqual([]);
  });

  it("is re-frozen against the new date when `quoted_at` moves", async () => {
    // The sharp case. `fx_rate_as_of` has never meant "the day somebody typed this in" —
    // it means the rate for the day the Quote claims. A date edit that left the rate
    // alone would produce a row the create path could not produce.
    const store = await signedInAs(assignee.email);
    const quoteId = await aWrittenQuote(
      store,
      { currency: foreignCurrency, unitPrice: 100, quotedAt: "2026-08-18" },
      rates(4.9138, "2026-08-18"),
    );

    const result = await updateQuote(
      { quoteId, ...aCorrection({ unitPrice: 100, quotedAt: "2026-08-19" }) },
      store,
      rates(5.25, "2026-08-19"),
    );

    expect(result.ok).toBe(true);

    const after = (await storedQuote(quoteId))!;

    expect(after.quoted_at).toBe("2026-08-19");
    expect(Number(after.fx_rate_mid)).toBeCloseTo(5.25, 8);
    expect(after.fx_rate_as_of).toBe("2026-08-19");
    expect(after.fx_rate_is_stale).toBe(false);
    // All four move together, the applied rate included — it is the mid with the org's
    // buffer on it, and a mid rewritten under an old applied is the buffer applied to
    // nothing.
    expect(Number(after.fx_rate_applied)).toBeCloseTo(5.25 * 1.02, 8);
  });

  it("records a re-freeze that fell back to a last-known rate as stale, rather than refusing", async () => {
    // An Assignee fixing a date must no more be stopped by a service in Frankfurt than
    // one entering a price was.
    const store = await signedInAs(assignee.email);
    const quoteId = await aWrittenQuote(
      store,
      { currency: foreignCurrency, quotedAt: "2026-08-18" },
      rates(4.9138, "2026-08-18"),
    );

    const result = await updateQuote(
      { quoteId, ...aCorrection({ quotedAt: "2026-08-19" }) },
      store,
      unreachableRates(),
    );

    expect(result.ok).toBe(true);

    const after = (await storedQuote(quoteId))!;

    expect(after.quoted_at).toBe("2026-08-19");
    expect(after.fx_rate_is_stale).toBe(true);
    // The day the rate really came from, not the day it was asked for.
    expect(after.fx_rate_as_of).toBe("2026-08-18");
  });

  it("refuses a date it can find no rate for at all, and leaves the row untouched", async () => {
    const store = await signedInAs(assignee.email);
    const quoteId = await aWrittenQuote(
      store,
      { currency: foreignCurrency, unitPrice: 100 },
      rates(4.9138, "2026-08-18"),
    );

    const before = (await storedQuote(quoteId))!;

    // No cached rate to fall back on, and nothing answering: the one case the create
    // path refuses, for the reason it refuses it — `fx_rate_mid` is `not null` and every
    // total is built on it.
    await service.from("fx_rates").delete().eq("currency", foreignCurrency);

    const result = await updateQuote(
      { quoteId, ...aCorrection({ unitPrice: 999, quotedAt: "2026-08-19" }) },
      store,
      unreachableRates(),
    );

    expect(result).toEqual({ ok: false, reason: "no_rate" });

    // Every field, not just the rate. A refused edit is not a partial one: the price
    // moved in the same submit and must not have landed on its own.
    expect(await storedQuote(quoteId)).toEqual(before);
  });

  it("does not convert a same-currency Quote whose date was corrected, or ask anybody", async () => {
    const store = await signedInAs(assignee.email);
    const quoteId = await aWrittenQuote(store, { currency: "THB", unitPrice: 125.5 });
    const stub = respondingRates(4.9138);

    const result = await updateQuote(
      { quoteId, ...aCorrection({ quotedAt: "2026-08-19" }) },
      store,
      stub,
    );

    expect(result.ok).toBe(true);

    const after = (await storedQuote(quoteId))!;

    expect(Number(after.fx_rate_mid)).toBe(1);
    expect(Number(after.fx_rate_applied)).toBe(1);
    expect(after.fx_rate_as_of).toBe("2026-08-19");
    expect(after.fx_rate_is_stale).toBe(false);
    expect(stub.asked).toEqual([]);
  });

  it("keeps the currency the Quote was given in, which no correction may change", async () => {
    // Changing the currency changes what the stored price *means*, which is a different
    // Quote rather than a correction to this one. There is deliberately no field for it.
    const store = await signedInAs(assignee.email);
    const quoteId = await aWrittenQuote(
      store,
      { currency: foreignCurrency, unitPrice: 100 },
      rates(4.9138, "2026-08-18"),
    );

    const result = await updateQuote(
      // @ts-expect-error currency is not a correctable field, and this is the assertion.
      { quoteId, ...aCorrection({ currency: "EUR" }) },
      store,
      rates(38, "2026-08-18", "EUR"),
    );

    expect(result.ok).toBe(true);
    expect((await storedQuote(quoteId))!.currency).toBe(foreignCurrency);
  });
});

describe("who may correct a Quote", () => {
  it("lets the Assignee who sourced it", async () => {
    const theirs = await signedInAs(rival.email);
    const quoteId = await aWrittenQuote(theirs);

    expect((await updateQuote({ quoteId, ...aCorrection({ unitPrice: 99 }) }, theirs)).ok)
      .toBe(true);
  });

  it("answers another Assignee on the same Tender as though it were not there", async () => {
    // Sourced-by is load-bearing: there is no unique index on (Item, supplier) because
    // two Assignees ringing the same supplier is expected and informative, and
    // `created_by_user_id` is the only field telling two otherwise identical rows apart.
    // If any Assignee could edit any Quote, the comparison view's duplicate banner would
    // stop reporting what it claims.
    //
    // `not_found` rather than `not_sourced_by_you`: the database does not show them
    // the row (ADR-0044), so they are not told that a rival has quoted at all.
    const theirs = await signedInAs(rival.email);
    const quoteId = await aWrittenQuote(theirs);

    const result = await updateQuote(
      { quoteId, ...aCorrection({ unitPrice: 1 }) },
      await signedInAs(colleague.email),
    );

    expect(result).toEqual({ ok: false, reason: "not_found" });
    expect((await listQuotes(itemId, theirs))[0].unitPrice).toBe(125.5);
  });

  it("lets the Tender's Owner correct a Quote they did not source", async () => {
    const theirs = await signedInAs(rival.email);
    const quoteId = await aWrittenQuote(theirs);

    const result = await updateQuote(
      { quoteId, ...aCorrection({ unitPrice: 99 }) },
      // `assignee` owns this Tender; `rival` rang the supplier.
      await signedInAs(assignee.email),
    );

    expect(result.ok).toBe(true);
    expect((await listQuotes(itemId, theirs))[0]).toMatchObject({
      unitPrice: 99,
      // Corrected by the Owner, still sourced by the person who made the call.
      sourcedByUserId: rival.id,
    });
  });

  it("refuses an Org Admin who is neither the sourcer nor the Owner", async () => {
    // An Org Admin has no extra visibility and no say over Tenders they do not own.
    // Being on this Tender as an Assignee does not change that.
    const theirs = await signedInAs(rival.email);
    const quoteId = await aWrittenQuote(theirs);

    expect(
      await updateQuote(
        { quoteId, ...aCorrection({ unitPrice: 1 }) },
        await signedInAs(admin.email),
      ),
    ).toEqual({ ok: false, reason: "not_found" });
  });

  it("gives another org's Quote the same answer as a deleted one", async () => {
    const quoteId = await aWrittenQuote(await signedInAs(assignee.email));

    expect(
      await updateQuote(
        { quoteId, ...aCorrection() },
        await signedInAs(outsider.email),
      ),
    ).toEqual({ ok: false, reason: "not_found" });
  });

  it("refuses a signed-out caller", async () => {
    const quoteId = await aWrittenQuote(await signedInAs(assignee.email));

    expect(await updateQuote({ quoteId, ...aCorrection() }, memoryCookieStore())).toEqual(
      { ok: false, reason: "forbidden" },
    );
  });
});

describe("switching organisation in another tab while a Quote is being written", () => {
  const lookAt = (org: string) =>
    service.from("users").update({ active_org_id: org }).eq("id", rival.id);

  // `rival` may enter a Quote in both organisations. Staged once and left for `afterAll`: the
  // nightly send that another suite runs sweeps every organisation, and may write them a
  // notification here, which refuses a Membership taken away again between two tests.
  beforeAll(async () => {
    const membership = { user_id: rival.id, org_id: otherOrgId };
    const staged = [
      await service.from("memberships").insert(membership),
      await service
        .from("tender_item_assignees")
        .insert({ ...membership, tender_item_id: otherItemId }),
    ];

    expect(staged.map(({ error }) => error)).toEqual([null, null]);
  });

  /** They switch when `act` says so, or as the rate is asked for where it hands on the boundary. */
  async function switchingMidway(
    act: (boundary: FxBoundary, switchNow: () => Promise<void>) => Promise<void>,
  ) {
    const answer = rates(0.09).fetch!;
    let switched = false;
    const switchNow = async () => {
      switched = (await lookAt(otherOrgId)).error === null;
    };

    try {
      await act(
        {
          fetch: async (...request) => {
            await switchNow();

            return answer(...request);
          },
        },
        switchNow,
      );
      expect(switched).toBe(true);
    } finally {
      expect((await lookAt(orgId)).error).toBeNull();
    }
  }

  /** Which organisations have the supplier only one of them was to be told of. */
  const toldOf = async () =>
    (
      await service
        .from("suppliers")
        .select("org_id")
        .in("org_id", [orgId, otherOrgId])
        .eq("name", "Told to one")
    ).data;

  it("files a new Quote's supplier nowhere but where the Item is", async () => {
    const store = await signedInAs(rival.email);

    await switchingMidway(async (boundary) => {
      expect(
        await createQuote(
          aQuote({ supplierName: "Told to one", currency: foreignCurrency }),
          store,
          boundary,
        ),
      ).toEqual({ ok: false, reason: "failed" });
      expect(await toldOf()).toEqual([{ org_id: orgId }]);
    });
  });

  it("files a corrected Quote's supplier where the Quote is, and says it was not saved", async () => {
    const store = await signedInAs(rival.email);
    const quoteId = await aWrittenQuote(store, { currency: foreignCurrency }, rates(0.09));

    await switchingMidway(async (boundary) => {
      const correction = aCorrection({
        supplierName: "Told to one",
        unitPrice: 99,
        quotedAt: "2026-08-19",
      });

      expect(await updateQuote({ quoteId, ...correction }, store, boundary)).toEqual({
        ok: false,
        reason: "not_found",
      });
      expect(await toldOf()).toEqual([{ org_id: orgId }]);
      expect((await storedQuote(quoteId))?.unit_price).toBe(125.5);
    });
  });

  it("does not say a Quote was deleted when it was not", async () => {
    const store = await signedInAs(rival.email);
    const quoteId = await aWrittenQuote(store);

    await switchingMidway(async (_boundary, switchNow) => {
      const real = globalThis.fetch;
      const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        // The Quote has been read and found theirs to delete; this is the delete itself.
        if (init?.method === "DELETE") {
          spy.mockRestore();
          await switchNow();
        }

        return real(input, init);
      });

      try {
        expect(await deleteQuote({ quoteId }, store)).toEqual({
          ok: false,
          reason: "not_found",
        });
      } finally {
        spy.mockRestore();
      }

      expect(await storedQuote(quoteId)).not.toBeNull();
    });
  });
});

describe("what a correction will not accept", () => {
  it("refuses exactly what entry refuses", async () => {
    // The same validation, not a second copy of it that can drift: a form that accepts
    // on edit what it refused on entry is one that launders a bad Quote through the
    // correction path.
    const store = await signedInAs(assignee.email);
    const quoteId = await aWrittenQuote(store);

    const refusals: [Partial<Omit<QuoteCorrection, "quoteId">>, string][] = [
      [{ unitPrice: 0 }, "invalid_price"],
      [{ supplierName: "  " }, "incomplete"],
      [{ quotedUnit: "" }, "incomplete"],
      [{ quotedAt: "2026-02-31" }, "invalid_date"],
      [{ leadTimeDays: 2.5 }, "invalid_lead_time"],
      [{ matchType: "alternative", alternativeProductName: null }, "alternative_unnamed"],
    ];

    for (const [override, reason] of refusals) {
      expect(await updateQuote({ quoteId, ...aCorrection(override) }, store)).toEqual({
        ok: false,
        reason,
      });
    }

    // Untouched by every one of them.
    expect((await listQuotes(itemId, store))[0].unitPrice).toBe(125.5);
  });
});

describe("taking a Quote back", () => {
  it("is done by the Assignee who sourced it", async () => {
    const store = await signedInAs(assignee.email);
    const quoteId = await aWrittenQuote(store);

    expect(await deleteQuote({ quoteId }, store)).toEqual({ ok: true });
    expect(await listQuotes(itemId, store)).toEqual([]);
  });

  it("refuses another Assignee on the same Tender", async () => {
    const theirs = await signedInAs(rival.email);
    const quoteId = await aWrittenQuote(theirs);

    expect(
      await deleteQuote({ quoteId }, await signedInAs(colleague.email)),
    ).toEqual({ ok: false, reason: "not_found" });
    expect(await listQuotes(itemId, theirs)).toHaveLength(1);
  });

  it("is done by the Tender's Owner on a Quote they did not source", async () => {
    const theirs = await signedInAs(rival.email);
    const quoteId = await aWrittenQuote(theirs);

    expect(await deleteQuote({ quoteId }, await signedInAs(assignee.email))).toEqual({
      ok: true,
    });
    expect(await listQuotes(itemId, theirs)).toEqual([]);
  });

  it("refuses an Org Admin who is neither the sourcer nor the Owner", async () => {
    const theirs = await signedInAs(rival.email);
    const quoteId = await aWrittenQuote(theirs);

    expect(await deleteQuote({ quoteId }, await signedInAs(admin.email))).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  it("refuses a signed-out caller", async () => {
    const quoteId = await aWrittenQuote(await signedInAs(assignee.email));

    expect(await deleteQuote({ quoteId }, memoryCookieStore())).toEqual({
      ok: false,
      reason: "forbidden",
    });
  });

  it("gives another org's Quote the same answer as a deleted one", async () => {
    const store = await signedInAs(assignee.email);
    const quoteId = await aWrittenQuote(store);

    expect(await deleteQuote({ quoteId }, await signedInAs(outsider.email))).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(await listQuotes(itemId, store)).toHaveLength(1);
  });

  it("will not quietly drop an Item's Selected Quote", async () => {
    // The foreign key is composite and clears the selection safely on its own, so nothing
    // dangles. What is missing is not integrity — it is that the Item would lose the one
    // decision anybody made about it with nothing said to anyone.
    const store = await signedInAs(assignee.email);
    const quoteId = await aWrittenQuote(store);

    await service
      .from("tender_items")
      .update({ selected_quote_id: quoteId })
      .eq("id", itemId);

    expect(await deleteQuote({ quoteId }, store)).toEqual({
      ok: false,
      reason: "clears_selection",
    });
    expect(await listQuotes(itemId, store)).toHaveLength(1);
  });

  it("goes ahead once the Selected Quote's deletion is confirmed, clearing the selection", async () => {
    const store = await signedInAs(assignee.email);
    const quoteId = await aWrittenQuote(store);

    await service
      .from("tender_items")
      .update({ selected_quote_id: quoteId })
      .eq("id", itemId);

    expect(await deleteQuote({ quoteId, clearingSelection: true }, store)).toEqual({
      ok: true,
    });
    expect(await listQuotes(itemId, store)).toEqual([]);

    const { data } = await service
      .from("tender_items")
      .select("selected_quote_id")
      .eq("id", itemId)
      .single();

    expect(data?.selected_quote_id).toBeNull();
  });

  it("asks for no confirmation when the Quote is not the Selected one", async () => {
    const store = await signedInAs(assignee.email);
    const selected = await aWrittenQuote(store, { supplierName: "Ace Medical" });
    const other = await aWrittenQuote(store, { supplierName: "Beta Surgical" });

    await service
      .from("tender_items")
      .update({ selected_quote_id: selected })
      .eq("id", itemId);

    expect(await deleteQuote({ quoteId: other }, store)).toEqual({ ok: true });

    const { data } = await service
      .from("tender_items")
      .select("selected_quote_id")
      .eq("id", itemId)
      .single();

    // The surviving selection is still the one that was made.
    expect(data?.selected_quote_id).toBe(selected);
  });

  it("takes the Item's last Quote back to Not Yet Sourced, which regresses the Tender", async () => {
    // The derivation already handles this and nothing new is needed for it — but a Tender
    // that went on reading `quoted` with an Item nobody has a price for is exactly the
    // failure a delete path can introduce, so it is pinned end to end rather than at the
    // count that feeds it.
    //
    // Two Items, because that is what makes the regression `sourcing` rather than `new`:
    // one Item still has a price, so the Tender is being worked rather than untouched.
    const store = await signedInAs(assignee.email);
    const built = await createTender(
      {
        clientName: "Bangkok General Hospital",
        title: `Two-item regression ${run}`,
        dateReceived: "2026-08-01",
        internalQuoteDeadline: "2026-08-20",
        clientSubmissionDeadline: "2026-08-28",
        expectedDecisionDate: null,
        ownerUserId: assignee.id,
        notes: null,
        items: [
          {
            productName: "Nitrile gloves, powder-free",
            description: null,
            quantity: 500,
            unit: "box of 50",
          },
          {
            productName: "Surgical masks, type IIR",
            description: null,
            quantity: 200,
            unit: "box of 50",
          },
        ],
      },
      store,
    );

    if (!built.ok) throw new Error(`could not create a Tender: ${built.reason}`);

    const items = (await getTender(built.tenderId, orgId, store))!.items.map((item) => item.id);

    for (const tenderItemId of items) {
      const added = await addAssignee({ tenderItemId, userId: assignee.id }, store);

      if (!added.ok) throw new Error(`could not assign: ${added.reason}`);
    }

    /** The Tender as `tenderProgress` needs it, built from what the database now says. */
    const progressNow = async () => {
      const counts = await countItemSourcing(items, store);

      return tenderProgress({
        submittedAt: null,
        internalQuoteDeadline: "2026-08-20",
        clientSubmissionDeadline: "2026-08-28",
        items: items.map((id) => ({
          outcome: null,
          quoteCount: counts.get(id)?.quoteCount ?? 0,
          noSupplierFoundCount: counts.get(id)?.noSupplierFoundCount ?? 0,
        })),
      });
    };

    await aWrittenQuote(store, { tenderItemId: items[0] });

    const doomed = await aWrittenQuote(store, { tenderItemId: items[1] });

    // Every Item has a price, so the Bid could be built today.
    expect(await progressNow()).toBe("quoted");

    expect(await deleteQuote({ quoteId: doomed }, store)).toEqual({ ok: true });

    // Absent, not zeroed: Not Yet Sourced is an absence, and `tenderProgress` reads a
    // missing entry as an Item with no Quote.
    expect((await countItemSourcing(items, store)).get(items[1])).toBeUndefined();
    expect(await progressNow()).toBe("sourcing");
  });
});

/**
 * The Owner's judgement that a Quote is unsuitable (ADR-0032).
 *
 * Read back through `listQuotes` rather than off the row: the mark exists to shorten a
 * screen, and a column a screen cannot see would not shorten anything. The one thing read
 * past the app is `selected_quote_id`, which belongs to the Item rather than the Quote.
 */
describe("ruling a Quote out", () => {
  it("records who judged it unsuitable, when, and why", async () => {
    const store = await signedInAs(assignee.email);
    const quoteId = await aWrittenQuote(store);

    expect(await ruleOutQuote({ quoteId, note: "Wrong voltage", ruledOutAt }, store)).toEqual(
      { ok: true },
    );

    expect(await ruledOutMark(quoteId, store)).toEqual({
      byUserId: assignee.id,
      at: ruledOutAt.toISOString(),
      note: "Wrong voltage",
    });
  });

  it("takes the judgement without a reason for it", async () => {
    // The note must never be what stops the discard: the Owner is scrolling a sheet and
    // judging fit several times per Item, and a required reason turns a tap into a form.
    const store = await signedInAs(assignee.email);
    const quoteId = await aWrittenQuote(store);

    expect(await ruleOutQuote({ quoteId, ruledOutAt }, store)).toEqual({ ok: true });

    expect(await ruledOutMark(quoteId, store)).toEqual({
      byUserId: assignee.id,
      at: ruledOutAt.toISOString(),
      note: null,
    });
  });

  it("reads a reason of nothing but spaces as no reason at all", async () => {
    const store = await signedInAs(assignee.email);
    const quoteId = await aWrittenQuote(store);

    await ruleOutQuote({ quoteId, note: "   ", ruledOutAt }, store);

    expect((await ruledOutMark(quoteId, store))?.note).toBeNull();
  });

  it("leaves every other Quote on the Item standing", async () => {
    const store = await signedInAs(assignee.email);
    const doomed = await aWrittenQuote(store, { supplierName: "Ace Medical" });
    const standing = await aWrittenQuote(store, { supplierName: "Beta Surgical" });

    await ruleOutQuote({ quoteId: doomed, ruledOutAt }, store);

    expect(await ruledOutMark(standing, store)).toBeNull();
  });

  it("gives another org's Quote the same answer as a deleted one", async () => {
    const store = await signedInAs(assignee.email);
    const quoteId = await aWrittenQuote(store);

    expect(
      await ruleOutQuote({ quoteId, ruledOutAt }, await signedInAs(outsider.email)),
    ).toEqual({ ok: false, reason: "not_found" });

    expect(await ruledOutMark(quoteId, store)).toBeNull();
  });

  it("takes a reason on the second pressing that the first did not have", async () => {
    const store = await signedInAs(assignee.email);
    const quoteId = await aWrittenQuote(store);

    await ruleOutQuote({ quoteId, ruledOutAt }, store);

    expect(
      await ruleOutQuote({ quoteId, note: "Wrong voltage", ruledOutAt }, store),
    ).toEqual({ ok: true });

    expect((await ruledOutMark(quoteId, store))?.note).toBe("Wrong voltage");
  });

  it("will not quietly rule out the Item's Selected Quote", async () => {
    // Selected is "the Quote we chose to build our Bid from" and Ruled Out means
    // unsuitable, so a Quote carrying both is a sentence the sheet cannot render. The cost
    // is a decision, which is what the second asking is for — the same one a delete asks.
    const store = await signedInAs(assignee.email);
    const quoteId = await aWrittenQuote(store);

    await service
      .from("tender_items")
      .update({ selected_quote_id: quoteId })
      .eq("id", itemId);

    expect(await ruleOutQuote({ quoteId, ruledOutAt }, store)).toEqual({
      ok: false,
      reason: "clears_selection",
    });

    expect(await ruledOutMark(quoteId, store)).toBeNull();
    expect(await selectionOf(itemId)).toBe(quoteId);
  });

  it("refuses a member who is not the Owner without telling them the Quote is Selected", async () => {
    // `rival` neither owns the Tender nor sourced the Quote.
    const quoteId = await aWrittenQuote(await signedInAs(assignee.email));
    const theirs = await signedInAs(rival.email);

    await service
      .from("tender_items")
      .update({ selected_quote_id: quoteId })
      .eq("id", itemId);

    expect(await ruleOutQuote({ quoteId, ruledOutAt }, theirs)).toEqual({
      ok: false,
      reason: "not_owner",
    });
    expect(await selectionOf(itemId)).toBe(quoteId);
  });

  it("goes ahead once the cost is confirmed, clearing the selection", async () => {
    const store = await signedInAs(assignee.email);
    const quoteId = await aWrittenQuote(store);

    await service
      .from("tender_items")
      .update({ selected_quote_id: quoteId })
      .eq("id", itemId);

    expect(
      await ruleOutQuote({ quoteId, ruledOutAt, clearingSelection: true }, store),
    ).toEqual({ ok: true });

    expect(await ruledOutMark(quoteId, store)).not.toBeNull();
    expect(await selectionOf(itemId)).toBeNull();
  });

  it("asks for no confirmation when the Quote is not the Selected one", async () => {
    const store = await signedInAs(assignee.email);
    const selected = await aWrittenQuote(store, { supplierName: "Ace Medical" });
    const doomed = await aWrittenQuote(store, { supplierName: "Beta Surgical" });

    await service
      .from("tender_items")
      .update({ selected_quote_id: selected })
      .eq("id", itemId);

    expect(await ruleOutQuote({ quoteId: doomed, ruledOutAt }, store)).toEqual({
      ok: true,
    });

    // The surviving selection is still the one that was made.
    expect(await selectionOf(itemId)).toBe(selected);
  });
});

/**
 * A correction arriving on a Quote the Owner has already judged (ADR-0032).
 *
 * The sharp part of the decision, and the reason it cannot be "clear it on every
 * correction": `mayCorrectQuote` lets **the Assignee who sourced the Quote** correct it, and
 * ADR-0032 keeps the Owner's judgement invisible to them. So the offer can change under a
 * standing judgement, silently, from somebody who does not know one was made — and equally,
 * an Assignee fixing a typo'd price must not resurrect a Quote the Owner discarded on
 * specification and re-lengthen the sheet for a reason that has nothing to do with why it
 * was shortened.
 *
 * The line is the offer's **identity**: who is selling, what they are selling, and the unit
 * they priced it in.
 */
describe("correcting a Quote that has been ruled out", () => {
  /** An Alternative, so the substitute's own name is one of the fields a test can move. */
  const anAlternative = {
    matchType: "alternative" as const,
    alternativeProductName: "Vinyl gloves, size M",
  };

  /**
   * Write an Alternative, have the Owner rule it out with a reason, correct it — and hand
   * back whatever is left of the judgement.
   */
  async function correctedUnderTheMark(
    overrides: Partial<Omit<QuoteCorrection, "quoteId">>,
    {
      owner,
      sourcedBy = owner,
    }: {
      owner: SessionCookieStore;
      /** Whoever rang the supplier, and so whoever the correction comes from. */
      sourcedBy?: SessionCookieStore;
    },
  ) {
    const quoteId = await aWrittenQuote(sourcedBy, anAlternative);
    const ruled = await ruleOutQuote(
      { quoteId, note: "Wrong voltage", ruledOutAt },
      owner,
    );

    if (!ruled.ok) throw new Error(`could not rule out a Quote: ${ruled.reason}`);

    const corrected = await updateQuote(
      { quoteId, ...aCorrection({ ...anAlternative, ...overrides }) },
      sourcedBy,
    );

    if (!corrected.ok) throw new Error(`could not correct a Quote: ${corrected.reason}`);

    return (await ruledOutMark(quoteId, owner)) ?? null;
  }

  it("clears the judgement when the correction changes the offer's identity", async () => {
    const store = await signedInAs(assignee.email);

    const changesTheOffer: Partial<Omit<QuoteCorrection, "quoteId">>[] = [
      { supplierName: "Beta Surgical" },
      { quotedUnit: "piece" },
      { matchType: "exact", alternativeProductName: null },
      { alternativeProductName: "Vinyl gloves, size L" },
    ];

    for (const overrides of changesTheOffer) {
      expect(await correctedUnderTheMark(overrides, { owner: store })).toBeNull();
    }
  });

  it("leaves the judgement standing when the offer is still the same one", async () => {
    const store = await signedInAs(assignee.email);

    const leavesTheOfferAlone: Partial<Omit<QuoteCorrection, "quoteId">>[] = [
      { unitPrice: 118.25 },
      { quotedAt: "2026-08-19" },
      { leadTimeDays: 21 },
      { detailNotes: "Ships from Shenzhen, 40ft container" },
    ];

    for (const overrides of leavesTheOfferAlone) {
      // The reason too: a mark that survived with its note emptied would lose the one thing
      // that tells the Owner why they discarded this months from now.
      expect(await correctedUnderTheMark(overrides, { owner: store })).toMatchObject({
        note: "Wrong voltage",
      });
    }
  });

  it("does not resurrect the Quote when its Assignee fixes the price", async () => {
    // The whole reason the rule is not "clear on every correction". `rival` sourced this
    // Quote and cannot see that a judgement exists; a digit in the price is not a claim
    // about the product the Owner ruled out on.
    const store = await signedInAs(assignee.email);

    expect(
      await correctedUnderTheMark(
        { unitPrice: 118.25 },
        { owner: store, sourcedBy: await signedInAs(rival.email) },
      ),
    ).toMatchObject({ note: "Wrong voltage" });
  });

  it("clears it when its Assignee changes the product, without telling them", async () => {
    // The other half, and the cost ADR-0032 accepts out loud: the judgement goes silently,
    // because the Quote the Owner judged is no longer the Quote on the row.
    const store = await signedInAs(assignee.email);

    expect(
      await correctedUnderTheMark(
        { alternativeProductName: "Vinyl gloves, size L" },
        { owner: store, sourcedBy: await signedInAs(rival.email) },
      ),
    ).toBeNull();
  });

  it("reads a supplier's name written differently as the same supplier", async () => {
    // `findOrCreateSupplier` keys on the name case-insensitively, so "ACE MEDICAL" is the
    // supplier already on the row. Nothing about the offer moved, and the judgement stands.
    const store = await signedInAs(assignee.email);

    expect(
      await correctedUnderTheMark({ supplierName: "ACE MEDICAL" }, { owner: store }),
    ).toMatchObject({ note: "Wrong voltage" });
  });
});

describe("putting a ruled-out Quote back", () => {
  async function aRuledOutQuote(store: SessionCookieStore): Promise<string> {
    const quoteId = await aWrittenQuote(store);
    const result = await ruleOutQuote({ quoteId, note: "Wrong voltage", ruledOutAt }, store);

    if (!result.ok) throw new Error(`could not rule out a Quote: ${result.reason}`);

    return quoteId;
  }

  it("takes the mark off, and the reason with it", async () => {
    const store = await signedInAs(assignee.email);
    const quoteId = await aRuledOutQuote(store);

    expect(await clearRuledOut(quoteId, store)).toEqual({ ok: true });

    expect(await ruledOutMark(quoteId, store)).toBeNull();
  });

  it("does not hand back a selection the Quote took with it", async () => {
    // Reopening says the Quote is under consideration again, not that the Owner chose it.
    const store = await signedInAs(assignee.email);
    const quoteId = await aWrittenQuote(store);

    await service
      .from("tender_items")
      .update({ selected_quote_id: quoteId })
      .eq("id", itemId);
    await ruleOutQuote({ quoteId, ruledOutAt, clearingSelection: true }, store);

    expect(await clearRuledOut(quoteId, store)).toEqual({ ok: true });

    expect(await selectionOf(itemId)).toBeNull();
  });

  it("gives another org's Quote the same answer as a deleted one", async () => {
    const store = await signedInAs(assignee.email);
    const quoteId = await aRuledOutQuote(store);

    expect(await clearRuledOut(quoteId, await signedInAs(outsider.email))).toEqual({
      ok: false,
      reason: "not_found",
    });

    expect(await ruledOutMark(quoteId, store)).not.toBeNull();
  });
});
