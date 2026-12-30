import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { signIn } from "@/lib/auth/session";
import { clearRuledOut, ruleOutQuote } from "@/lib/quotes/quotes";
import { createServiceClient } from "@/lib/supabase/service-client";
import { memoryCookieStore } from "@/lib/supabase/session-client";
import { loadTenderScreen } from "@/lib/tenders/tender-screen";

import { selectQuote, setLandedCost, setSellingPrice } from "./sheet";

/**
 * Selecting, pricing and ruling out are the Owner's alone (ADR-0044), asked of the functions the
 * server actions call, by a real signed-in member of every kind.
 *
 * Every refusal is checked against the stored rows as well: an answer of "no" over a write
 * that went through is the failure this file is about.
 */

const service = createServiceClient();
const run = crypto.randomUUID().slice(0, 8);
const at = new Date("2026-08-22T09:00:00.000Z");
const moneyPlan = `owner-only-${run}`;
const plainPlan = `owner-only-${run}-plain`;

const roles = [
  "owner",
  // Holds the Item, and sourced the Quote everybody here is acting on.
  "sourcer",
  // Holds the Item too, and sourced nothing.
  "assignee",
  "bystander",
  // An Org Admin who is not the Owner.
  "admin",
  // A plain member here, and an Owner in the other organisation.
  "inBoth",
  // The Owner of a Tender here, Disabled after they signed in.
  "disabled",
] as const;

type Role = (typeof roles)[number];
type Staged = { tender: string; item: string; quote: string };

const nonOwners = ["sourcer", "assignee", "bystander", "admin", "inBoth"] as const;
const ids = {} as Record<Role, string>;
const stores = Object.fromEntries(
  roles.map((role) => [role, memoryCookieStore()]),
) as Record<Role, ReturnType<typeof memoryCookieStore>>;

let org = "";
let otherOrg = "";
let here: Staged;
let theirs: Staged;
let disabledOnes: Staged;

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

async function stagedTender(org_id: string, owner: Role, sourcedBy: Role): Promise<Staged> {
  const tender = await staged("tenders", {
    org_id,
    client_name: "Bangkok General",
    title: "Examination gloves",
    date_received: "2026-08-01",
    internal_quote_deadline: "2026-08-10",
    client_submission_deadline: "2026-08-17",
    owner_user_id: ids[owner],
  });
  const item = await staged("tender_items", {
    ...{ org_id, tender_id: tender, ordinal: 0 },
    ...{ product_name: "Gloves", quantity: 500, unit: "box of 50" },
  });
  const quote = await staged("quotes", {
    ...{ org_id, tender_item_id: item, created_by_user_id: ids[sourcedBy] },
    supplier_id: await staged("suppliers", { org_id, name: `Ace Medical ${tender}` }),
    ...{ unit_price: 125.5, currency: "THB", quoted_unit: "box of 50", match_type: "exact" },
    ...{ fx_rate_mid: 1, fx_rate_applied: 1, fx_rate_as_of: "2026-08-18" },
    quoted_at: "2026-08-18",
  });

  return { tender, item, quote };
}

/** The five acts, each on one Item or its Quote. */
const acts = {
  "set the Landed Cost": (on: Staged, who: ReturnType<typeof memoryCookieStore>) =>
    setLandedCost({ tenderItemId: on.item, landedCostPerUnit: 999, confirmedAt: at }, who),
  "set the selling price": (on, who) =>
    setSellingPrice({ tenderItemId: on.item, sellingPricePerUnit: 999 }, who),
  "rule a Quote out": (on, who) =>
    ruleOutQuote(
      { quoteId: on.quote, note: "Mine now", ruledOutAt: at, clearingSelection: true },
      who,
    ),
  "reopen a Quote": (on, who) => clearRuledOut(on.quote, who),
  // After reopening it, because a Ruled Out Quote cannot be Selected.
  "select a Quote": (on, who) =>
    selectQuote({ tenderItemId: on.item, quoteId: on.quote }, who),
} satisfies Record<
  string,
  (on: Staged, who: ReturnType<typeof memoryCookieStore>) => Promise<{ ok: boolean }>
>;

/** What all five answer one person about one Tender. */
async function answers(on: Staged, who: ReturnType<typeof memoryCookieStore>) {
  const said: Record<string, unknown> = {};

  for (const [act, attempt] of Object.entries(acts)) said[act] = await attempt(on, who);

  return said;
}

/** Run an act with every read of one table going through `answer` instead. */
async function withReadsOf<T>(
  table: string,
  answer: (real: () => Promise<Response>) => Promise<Response>,
  act: () => Promise<T>,
): Promise<T> {
  const real = globalThis.fetch;
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");

    return method === "GET" && url.includes(`/rest/v1/${table}?`)
      ? answer(() => real(input, init))
      : real(input, init);
  });

  try {
    return await act();
  } finally {
    spy.mockRestore();
  }
}

const everyAct = (answer: unknown) =>
  Object.fromEntries(Object.keys(acts).map((act) => [act, answer]));

/** Everything the five acts write, as it is stored. */
async function stored(on: Staged) {
  const item = await service
    .from("tender_items")
    .select(
      "selected_quote_id, landed_cost_per_unit, landed_cost_confirmed_at, selling_price_per_unit",
    )
    .eq("id", on.item)
    .single();
  const quote = await service
    .from("quotes")
    .select("ruled_out_by_user_id, ruled_out_at, ruled_out_note")
    .eq("id", on.quote)
    .single();

  if (item.error ?? quote.error) throw item.error ?? quote.error;

  return { ...item.data, ...quote.data };
}

const undecided = {
  selected_quote_id: null,
  landed_cost_per_unit: 140,
  landed_cost_confirmed_at: "2026-08-19T00:00:00+00:00",
  selling_price_per_unit: 200,
};
const judged = { ruled_out_at: "2026-08-19T00:00:00+00:00", ruled_out_note: "Wrong size" };
const unjudged = { ruled_out_by_user_id: null, ruled_out_at: null, ruled_out_note: null };

beforeAll(async () => {
  const caps = { membership_cap: null, open_tender_cap: null, photos_per_item_cap: null };

  await must(
    service.from("plans").insert([
      { id: moneyPlan, money_layer: true, ...caps },
      { id: plainPlan, money_layer: false, ...caps },
    ]),
  );
  org = await staged("orgs", { name: `Owner only ${run}`, plan_id: moneyPlan });
  otherOrg = await staged("orgs", { name: `Owner only other ${run}`, plan_id: moneyPlan });

  for (const role of roles) {
    const account = {
      email: `owner-only-${role.toLowerCase()}-${run}@example.test`,
      password: "correct-horse-battery-staple",
    };
    const { data, error } = await service.auth.admin.createUser({
      ...account,
      email_confirm: true,
    });

    if (error) throw error;

    const id = data.user.id;

    ids[role] = id;
    await staged("users", { id, active_org_id: org, name: role, email: account.email });
    await staged("memberships", { user_id: id, org_id: org, is_org_admin: role === "admin" });
    expect(await signIn(account, stores[role])).toMatchObject({ ok: true });
  }

  await staged("memberships", { user_id: ids.inBoth, org_id: otherOrg });

  here = await stagedTender(org, "owner", "sourcer");
  theirs = await stagedTender(otherOrg, "inBoth", "inBoth");
  disabledOnes = await stagedTender(org, "disabled", "disabled");

  for (const role of ["sourcer", "assignee"] as const) {
    await must(
      service
        .from("tender_item_assignees")
        .insert({ org_id: org, tender_item_id: here.item, user_id: ids[role] }),
    );
  }

  await must(
    service
      .from("memberships")
      .update({ disabled_at: "2026-08-20T00:00:00Z" })
      .match({ user_id: ids.disabled, org_id: org }),
  );
});

// Already priced and already Ruled Out, so that every one of the five has something to undo.
beforeEach(async () => {
  await update("tenders", here.tender, { owner_user_id: ids.owner });

  for (const on of [here, theirs, disabledOnes]) {
    await update("tender_items", on.item, undecided);
    // Whoever Ruled it Out is a member of the Quote's own organisation.
    await update("quotes", on.quote, {
      ruled_out_by_user_id: on === theirs ? ids.inBoth : ids.owner,
      ...judged,
    });
  }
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

describe("somebody who is not the Tender's Owner", () => {
  it.each(nonOwners)("is refused all five as %s, and nothing is written", async (who) => {
    const before = await stored(here);

    expect(await answers(here, stores[who])).toEqual(
      everyAct({ ok: false, reason: "not_owner" }),
    );
    expect(await stored(here)).toEqual(before);
  });

  it.each(nonOwners)("cannot take a selection off as %s", async (who) => {
    await update("quotes", here.quote, unjudged);
    await update("tender_items", here.item, { selected_quote_id: here.quote });

    const before = await stored(here);
    const unconfirmed = { quoteId: here.quote, ruledOutAt: at };

    // The same answer as every other act of the Owner's.
    expect(await ruleOutQuote(unconfirmed, stores[who])).toEqual({
      ok: false,
      reason: "not_owner",
    });
    expect(await answers(here, stores[who])).toEqual(
      everyAct({ ok: false, reason: "not_owner" }),
    );
    expect(await stored(here)).toEqual(before);
  });

  it.each(nonOwners)("is drawn the screen with none of the five on it as %s", async (who) => {
    expect((await loadTenderScreen(here.tender, { id: ids[who], orgId: org }, stores[who])).screen).toBe("sourcing");
  });

  it("is told it is the Owner's, and not what the plan includes", async () => {
    await update("orgs", org, { plan_id: plainPlan });

    try {
      expect(await answers(here, stores.admin)).toEqual(
        everyAct({ ok: false, reason: "not_owner" }),
      );
    } finally {
      await update("orgs", org, { plan_id: moneyPlan });
    }
  });
});

it("refuses a Disabled Owner and somebody signed out, on any Tender", async () => {
  for (const who of [stores.disabled, memoryCookieStore()]) {
    for (const on of [here, disabledOnes]) {
      const before = await stored(on);

      expect(await answers(on, who)).toEqual(everyAct({ ok: false, reason: "forbidden" }));
      expect(await stored(on)).toEqual(before);
    }
  }
});

describe("the Owner", () => {
  it("may do all five", async () => {
    expect(await answers(here, stores.owner)).toEqual(everyAct({ ok: true }));
    expect(await stored(here)).toMatchObject({
      selected_quote_id: here.quote,
      landed_cost_per_unit: 999,
      selling_price_per_unit: 999,
      ...unjudged,
    });
  });

  it("may still decide on a plan without the money, and may not price", async () => {
    await update("orgs", org, { plan_id: plainPlan });

    try {
      expect(await answers(here, stores.owner)).toEqual({
        ...everyAct({ ok: true }),
        "set the Landed Cost": { ok: false, reason: "not_on_plan" },
        "set the selling price": { ok: false, reason: "not_on_plan" },
      });
    } finally {
      await update("orgs", org, { plan_id: moneyPlan });
    }
  });

  it("is whoever the Tender names now, whoever Ruled the Quote out", async () => {
    await update("tenders", here.tender, { owner_user_id: ids.assignee });

    expect(await answers(here, stores.owner)).toEqual(
      everyAct({ ok: false, reason: "not_owner" }),
    );
    expect(await clearRuledOut(here.quote, stores.assignee)).toEqual({ ok: true });
    expect(await stored(here)).toMatchObject(unjudged);
  });

  it("is one only in the organisation they own the Tender in", async () => {
    const before = await stored(theirs);

    // Looking at the first organisation, their own Tender in the other is not there.
    expect(await answers(theirs, stores.inBoth)).toEqual(
      everyAct({ ok: false, reason: "not_found" }),
    );
    expect(await stored(theirs)).toEqual(before);

    try {
      await update("users", ids.inBoth, { active_org_id: otherOrg });
      expect(await answers(theirs, stores.inBoth)).toEqual(everyAct({ ok: true }));
      expect(await answers(here, stores.inBoth)).toEqual(
        everyAct({ ok: false, reason: "not_found" }),
      );
    } finally {
      await update("users", ids.inBoth, { active_org_id: org });
    }
  });

  it("prices by the plan of the Item's organisation, whichever one is active", async () => {
    await update("orgs", otherOrg, { plan_id: plainPlan });

    const before = await stored(theirs);

    try {
      for (const act of ["set the Landed Cost", "set the selling price"] as const) {
        await update("users", ids.inBoth, { active_org_id: otherOrg });

        // The Item supplies its own organisation's plan, whichever one is active by then.
        const answer = await withReadsOf(
          "tender_items",
          async (real) => {
            const item = await real();

            await update("users", ids.inBoth, { active_org_id: org });

            return item;
          },
          () => acts[act](theirs, stores.inBoth),
        );

        expect(answer, act).toEqual({ ok: false, reason: "not_on_plan" });

        // Let in for the first organisation, the Item of the other is not there to price,
        // even once that one is active.
        await update("users", ids.inBoth, { active_org_id: org });

        const elsewhere = await withReadsOf(
          "tender_items",
          async (real) => {
            await new Promise((resolve) => setTimeout(resolve, 500));
            await update("users", ids.inBoth, { active_org_id: otherOrg });

            return real();
          },
          () => acts[act](theirs, stores.inBoth),
        );

        expect(elsewhere, act).toEqual({ ok: false, reason: "not_found" });
      }

      expect(await stored(theirs)).toEqual(before);
    } finally {
      await update("users", ids.inBoth, { active_org_id: org });
      await update("orgs", otherOrg, { plan_id: moneyPlan });
    }
  });

  it("does not select a Quote that could not be read, or empty the cost for it", async () => {
    await update("tender_items", here.item, { landed_cost_confirmed_at: null });
    // Reopened, so that nothing but the missing read is in the way of selecting it.
    await update("quotes", here.quote, unjudged);

    const before = await stored(here);

    expect(
      await withReadsOf(
        "quotes",
        async () => Response.json([]),
        () => acts["select a Quote"](here, stores.owner),
      ),
    ).toEqual({ ok: false, reason: "not_found" });
    expect(await stored(here)).toEqual(before);
  });
});
