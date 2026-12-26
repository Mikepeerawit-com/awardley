#!/usr/bin/env node
//
// Fills an empty PREVIEW database with one invented company: three people, three Tenders,
// their Items, Assignees, Suppliers and Quotes. Every name is made up and every address
// is at example.com, which nobody can receive mail at.
//
// It refuses to run against the live project, and refuses while it cannot tell which
// project that is (LIVE_SUPABASE_PROJECT_REF, ADR-0043). The address and key come from
// NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment and nowhere
// else; README.md, Deploying step 1, has the commands.
//
//   node scripts/seed-preview.mjs
//
// Safe to run twice: every row has a fixed id and only the missing ones are written, so a
// second run repairs a half-finished first one and leaves what testers changed alone.
//
// Writes with the service role key, straight past RLS and the plan's caps. No Reminder
// rows: a preview runs no cron and can send nothing.

import { randomBytes } from "node:crypto";
import { realpathSync } from "node:fs";

import { createClient } from "@supabase/supabase-js";

import {
  databaseKind,
  isProjectRef,
  LIVE_SUPABASE_PROJECT_REF,
  projectRefOfAddress,
  projectRefOfKey,
} from "../src/lib/deploy/live-project.mts";

/** A fixed id per row, which is what makes a second run find the first one's work. */
const id = (group, n) =>
  `5eed0000-0000-4000-8000-${String(group).padStart(4, "0")}${String(n).padStart(8, "0")}`;

const org = id(1, 1);

const people = [
  { id: id(2, 1), name: "Nara Quillfeather", email: "nara@example.com", locale: "en", admin: true },
  { id: id(2, 2), name: "Tobin Marlowick", email: "tobin@example.com", locale: "en", admin: false },
  { id: id(2, 3), name: "云小棠", email: "xiaotang@example.com", locale: "zh-Hans", admin: false },
];

const [nara, tobin, xiaotang] = people.map((person) => person.id);

const suppliers = [
  { id: id(3, 1), name: "Paper Kite Instruments", country: "Thailand" },
  { id: id(3, 2), name: "Ninefold Harbour Medical", country: "China" },
  { id: id(3, 3), name: "Saltmarsh Surgical Works", country: "Germany" },
];

const [kite, harbour, saltmarsh] = suppliers.map((supplier) => supplier.id);

/** Baht per unit, roughly. Made up and frozen: no rate is fetched. */
const rates = { THB: 1, CNY: 4.6, EUR: 38 };

// Days are counted from the run. Each Tender is at a different point in its life, so the
// list, the working sheet and the decided view each have something to show.
const tenders = [
  {
    id: id(4, 1),
    client_name: "Lantern Hill Clinic",
    title: "Ward consumables, first quarter",
    received: -4,
    quoteBy: 6,
    submitBy: 14,
    owner: nara,
    items: [
      {
        id: id(5, 1),
        product_name: "Nitrile examination gloves, medium",
        quantity: 400,
        unit: "box of 100",
        assignees: [tobin, xiaotang],
        quotes: [
          { id: id(6, 1), by: tobin, supplier: kite, price: 118, currency: "THB", days: 7 },
          { id: id(6, 2), by: xiaotang, supplier: harbour, price: 21.5, currency: "CNY", days: 21 },
        ],
      },
      {
        id: id(5, 2),
        product_name: "Digital thermometer",
        quantity: 60,
        unit: "piece",
        assignees: [xiaotang],
        quotes: [
          {
            id: id(6, 3),
            by: xiaotang,
            supplier: harbour,
            price: 32,
            currency: "CNY",
            days: 18,
            alternative: "Infrared thermometer, forehead",
          },
        ],
      },
      // Nobody Sourcing, on purpose: it is a state the Tender screen has to draw.
      { id: id(5, 3), product_name: "Folding wheelchair", quantity: 5, unit: "piece" },
    ],
  },
  {
    id: id(4, 2),
    client_name: "Copper Fern Hospital",
    title: "Operating room lighting",
    received: -30,
    quoteBy: -16,
    submitBy: -8,
    decideBy: 12,
    submitted: -9,
    owner: nara,
    items: [
      {
        id: id(5, 4),
        product_name: "Ceiling surgical light, single dome",
        quantity: 2,
        unit: "piece",
        assignees: [tobin],
        quotes: [
          { id: id(6, 4), by: tobin, supplier: saltmarsh, price: 3150, currency: "EUR", days: 45 },
          { id: id(6, 5), by: tobin, supplier: harbour, price: 19800, currency: "CNY", days: 30 },
        ],
        bid: { quote: id(6, 5), landed: 101500, selling: 129000 },
      },
    ],
  },
  {
    id: id(4, 3),
    client_name: "Lantern Hill Clinic",
    title: "Treatment room refit",
    received: -75,
    quoteBy: -60,
    submitBy: -50,
    decideBy: -20,
    submitted: -51,
    owner: tobin,
    items: [
      {
        id: id(5, 5),
        product_name: "Examination couch",
        quantity: 4,
        unit: "piece",
        assignees: [tobin],
        quotes: [{ id: id(6, 6), by: tobin, supplier: kite, price: 14200, currency: "THB", days: 14 }],
        bid: { quote: id(6, 6), landed: 14900, selling: 18500, outcome: "won" },
      },
      {
        id: id(5, 6),
        product_name: "Instrument trolley",
        quantity: 4,
        unit: "piece",
        assignees: [xiaotang],
        quotes: [
          { id: id(6, 7), by: xiaotang, supplier: harbour, price: 980, currency: "CNY", days: 25 },
        ],
        bid: { quote: id(6, 7), landed: 5100, selling: 6900, outcome: "lost" },
      },
    ],
  },
];

/** Why this environment may not be seeded, naming variables and never values. */
export function refusal(env, liveRef = LIVE_SUPABASE_PROJECT_REF) {
  const address = env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;

  if (!isProjectRef(liveRef)) {
    return "LIVE_SUPABASE_PROJECT_REF in src/lib/deploy/live-project.mts is not filled in, so the live database cannot be told from the preview one.";
  }
  if (!address?.trim() || !key?.trim()) {
    return "NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must both be set, to the preview project's values.";
  }

  const kind = databaseKind(address, liveRef);

  if (kind === "live") {
    return "NEXT_PUBLIC_SUPABASE_URL is the LIVE project. This script writes made-up rows and must never touch it.";
  }
  if (kind !== "preview") {
    return "NEXT_PUBLIC_SUPABASE_URL is not the https://<ref>.supabase.co address of a Supabase project.";
  }

  const keyRef = projectRefOfKey(key);

  if (keyRef !== null && keyRef !== projectRefOfAddress(address)) {
    return "SUPABASE_SERVICE_ROLE_KEY belongs to a different project than NEXT_PUBLIC_SUPABASE_URL.";
  }

  return null;
}

/**
 * Write whatever is missing. `now` is the day everything is counted from; `say` gets the
 * lines a person should read.
 */
export async function seedPreview({ env, liveRef, now = new Date(), say = console.log }) {
  const refused = refusal(env, liveRef);

  if (refused !== null) throw new Error(refused);

  const db = createClient(
    env.NEXT_PUBLIC_SUPABASE_URL.trim(),
    env.SUPABASE_SERVICE_ROLE_KEY.trim(),
    { auth: { persistSession: false, autoRefreshToken: false } },
  );

  /** `days` from now, as an instant and as a `yyyy-mm-dd` day. */
  const at = (days) => new Date(now.getTime() + days * 86_400_000).toISOString();
  const on = (days) => at(days).slice(0, 10);

  /** Insert the rows that are not there yet, and leave the ones that are exactly alone. */
  async function fill(table, rows, onConflict = "id") {
    const { error } = await db.from(table).upsert(rows, { onConflict, ignoreDuplicates: true });

    if (error) throw new Error(`could not write ${table}: ${error.message}`);
  }

  await fill("orgs", [
    {
      id: org,
      name: "Juniper & Lark Medical Supply (sample)",
      reporting_currency: "THB",
      // Every screen drawn, money included, and no cap to trip over.
      plan_id: "paid",
    },
  ]);

  // ── the people ──────────────────────────────────────────────────────────
  // One random password per run, shown once and stored nowhere: this repository is public,
  // and a fixed one here would open every preview to whoever read the file.
  const password = randomBytes(12).toString("base64url");
  let created = 0;

  for (const person of people) {
    const { data: found, error: lookupError } = await db.auth.admin.getUserById(person.id);

    if (found?.user) continue;
    if (lookupError && lookupError.status !== 404) {
      throw new Error(`could not look up ${person.email}: ${lookupError.message}`);
    }

    const { data, error } = await db.auth.admin.createUser({
      id: person.id,
      email: person.email,
      password,
      email_confirm: true,
    });

    if (error) throw new Error(`could not create ${person.email}: ${error.message}`);
    if (data.user?.id !== person.id) {
      throw new Error(`${person.email} was created under another id, so a second run would not find it.`);
    }

    created += 1;
    // Said as it happens, so a run that dies further down has not lost the password.
    say(`Created ${person.email}, password ${password}`);
  }

  await fill(
    "users",
    people.map(({ id: userId, name, email, locale }) => ({
      id: userId,
      name,
      email,
      locale,
      active_org_id: org,
    })),
  );

  await fill(
    "memberships",
    people.map((person, index) => ({
      id: id(7, index + 1),
      user_id: person.id,
      org_id: org,
      is_org_admin: person.admin,
    })),
  );

  await fill("suppliers", suppliers.map((supplier) => ({ ...supplier, org_id: org })));

  // ── the Tenders ─────────────────────────────────────────────────────────
  // Looked up first rather than left to the conflict: `tenders_assign_reference` fires
  // before a duplicate is noticed, so every run would use up three reference numbers.
  const { data: existing, error: tendersError } = await db
    .from("tenders")
    .select("id")
    .in("id", tenders.map((tender) => tender.id));

  if (tendersError) throw new Error(`could not read tenders: ${tendersError.message}`);

  const present = new Set(existing.map((tender) => tender.id));
  const missing = tenders.filter((tender) => !present.has(tender.id));

  if (missing.length > 0) {
    await fill(
      "tenders",
      missing.map((tender) => ({
        id: tender.id,
        org_id: org,
        reference: "PENDING", // overwritten by the tenders_assign_reference trigger
        client_name: tender.client_name,
        title: tender.title,
        date_received: on(tender.received),
        internal_quote_deadline: on(tender.quoteBy),
        client_submission_deadline: on(tender.submitBy),
        expected_decision_date: tender.decideBy === undefined ? null : on(tender.decideBy),
        submitted_at: tender.submitted === undefined ? null : at(tender.submitted),
        owner_user_id: tender.owner,
        notes: "Made-up data, written by scripts/seed-preview.mjs.",
      })),
    );
  }

  await fill(
    "tender_items",
    tenders.flatMap((tender) =>
      tender.items.map((item, ordinal) => ({
        id: item.id,
        org_id: org,
        tender_id: tender.id,
        product_name: item.product_name,
        quantity: item.quantity,
        unit: item.unit,
        ordinal,
      })),
    ),
  );

  const items = tenders.flatMap((tender) => tender.items.map((item) => ({ ...item, tender })));

  await fill(
    "tender_item_assignees",
    items.flatMap((item) =>
      (item.assignees ?? []).map((userId) => ({
        tender_item_id: item.id,
        user_id: userId,
        org_id: org,
      })),
    ),
    "tender_item_id,user_id",
  );

  await fill(
    "quotes",
    items.flatMap((item) =>
      (item.quotes ?? []).map((quote) => {
        const quotedOn = on(item.tender.received + 2);
        const mid = rates[quote.currency];

        return {
          id: quote.id,
          org_id: org,
          tender_item_id: item.id,
          supplier_id: quote.supplier,
          created_by_user_id: quote.by,
          unit_price: quote.price,
          currency: quote.currency,
          quoted_unit: item.unit,
          fx_rate_mid: mid,
          // The organisation's default 2% buffer; a home-currency Quote carries none.
          fx_rate_applied: mid === 1 ? 1 : Number((mid * 1.02).toFixed(8)),
          fx_rate_as_of: quotedOn,
          lead_time_days: quote.days,
          match_type: quote.alternative ? "alternative" : "exact",
          alternative_product_name: quote.alternative ?? null,
          quoted_at: quotedOn,
        };
      }),
    ),
  );

  // Last, because an Item can only select a Quote that exists. `landed_cost_per_unit`
  // being empty is what says this step has not happened yet, so a second run finishes an
  // interrupted first one and never undoes a decision a tester made since.
  for (const item of items) {
    if (!item.bid) continue;

    const { error } = await db
      .from("tender_items")
      .update({
        selected_quote_id: item.bid.quote,
        landed_cost_per_unit: item.bid.landed,
        landed_cost_confirmed_at: at(item.tender.submitted),
        selling_price_per_unit: item.bid.selling,
        outcome: item.bid.outcome ?? null,
        outcome_at: item.bid.outcome ? at(item.tender.decideBy) : null,
      })
      .eq("id", item.id)
      .is("landed_cost_per_unit", null);

    if (error) throw new Error(`could not finish ${item.product_name}: ${error.message}`);
  }

  say(
    `The preview database holds the sample company: ${missing.length} of ${tenders.length} Tenders written now.` +
      (created === 0
        ? " The accounts were already there; a lost password is reset in the preview project's dashboard."
        : ""),
  );
}

if (process.argv[1] && realpathSync(process.argv[1]) === import.meta.filename) {
  try {
    await seedPreview({ env: process.env });
  } catch (error) {
    console.error(`\n  ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
