import "server-only";

import { currentUser } from "@/lib/auth/session";
import { listQuotePhotosByQuote, type QuotePhoto } from "@/lib/images/quote-photos";
import { inOrg } from "@/lib/org/in-org";
import { decisionOn, decisionsOn, type ItemDecision } from "@/lib/quotes/decisions";
import {
  listItemSourcing,
  listQuotesByItem,
  type ItemSourcing,
  type Quote,
} from "@/lib/quotes/quotes";
import { standingDecision } from "@/lib/quotes/standing-decision";
import { everyRow } from "@/lib/supabase/in-batches";
import {
  createSessionClient,
  type SessionCookieStore,
} from "@/lib/supabase/session-client";
import { ownsTender } from "@/lib/tenders/viewer";

/**
 * The comparison working sheet's read, and the one decision it records.
 *
 * The whole Tender on one page: every Item, every competing Quote against it, and every
 * Quote's photos — assembled in nine kinds of query, each asked again only for every
 * hundred ids or thousand rows, because eight competing Quotes on each of four Items is what ADR-0004's
 * compete-not-divide model makes an ordinary Tender, and a per-Item read would be dozens
 * of round trips to draw one screen.
 *
 * Ranking is not done here. `@/lib/comparison/ranking` is where cheapest-first lives and
 * where the three refusals live with it, so that the rules can be tested as arithmetic
 * rather than staged as Tenders.
 */

/** One Tender Item as the sheet draws it: the row, and everything under it once opened. */
export type SheetItem = {
  id: string;
  productName: string;
  description: string | null;
  quantity: number;
  unit: string;
  /**
   * Null means the Item still needs a decision, which is what opens it expanded. That is the
   * Owner's reading: anybody else is told only of their own Quote, and is told no money.
   */
  selectedQuoteId: string | null;
  /**
   * The Tender's Reporting Currency, per unit. Hand-entered and never converted, so it is
   * denominated by the Tender it sits under and by nothing on the row itself (ADR-0036).
   * Pre-filled from the Selected Quote and then edited — see #28.
   */
  landedCostPerUnit: number | null;
  /** Null means Unconfirmed: nothing has been added for shipping, duty or handling. */
  landedCostConfirmedAt: string | null;
  sellingPricePerUnit: number | null;
  quotes: Quote[];
  sourcing: ItemSourcing;
};

export type ComparisonSheet = {
  items: SheetItem[];
  /** Every Quote's photos on the whole Tender, keyed by Quote. */
  photos: Map<string, QuotePhoto[]>;
  /**
   * The currency every figure on this sheet is in — the Tender's, stamped when it opened
   * (ADR-0036) and the same for every Item, Quote and total under it.
   *
   * Carried on the sheet rather than looked up by whatever draws a number, because it is
   * one fact about the whole read and a renderer re-querying for it would be asking the
   * database a question this query already answered.
   *
   * `null` only when the Tender itself could not be read — the same case that leaves
   * `items` empty, and which the screen above has already refused on. It is `null` rather
   * than `""` because an empty string is a currency code as far as the types are
   * concerned and `Intl.NumberFormat` only finds out at the throw; `null` makes the one
   * unreadable case a thing a caller has to answer for, which is the shape
   * {@link quoteStanding} already uses for the same fact.
   */
  reportingCurrency: string | null;
};

/**
 * Every reason selecting a Quote can be refused. Deliberately short: this is a decision,
 * not a workflow, and there is no confirm step for a refusal to interrupt.
 */
export const selectionProblems = [
  "forbidden",
  "not_owner",
  "not_found",
  /** Asked to take back a choice that is no longer the one. Nothing was changed. */
  "changed",
  /** Handed to somebody else while it was on its way. Nothing was changed. */
  "handed_over",
  "failed",
] as const;

/** What a button on the sheet asks for. The two never stand for each other. */
export const selectionActs = ["choose", "take_back"] as const;

export type SelectionAct = (typeof selectionActs)[number];

export type SelectionProblem = (typeof selectionProblems)[number];

export type SelectionResult = { ok: true } | { ok: false; reason: SelectionProblem };

/**
 * Every reason a price can be refused. Short for the same reason the selection's list is:
 * these are two numbers typed into a row, not a form with a workflow behind it.
 *
 * There is no `failed` here, unlike the selection's list: a write that changes no row is
 * an Item this caller cannot see, which is `not_found` and is the answer to give.
 *
 * `not_on_plan` is the odd one out, and it is not an error: nothing was typed
 * wrongly and nothing is missing. It is the organisation's plan saying that cost, price
 * and Margin are not part of what it bought (#179, ADR-0040). An Owner on such a plan is
 * never handed these fields to type into — `loadTenderScreen` subtracts the figures and
 * the sheet draws no pricing at all — so reaching this refusal means a server action was
 * posted to directly, which is a public HTTP endpoint and therefore has to answer for
 * itself rather than trust the screen that usually calls it.
 */
export const pricingProblems = [
  "forbidden",
  "not_owner",
  "not_found",
  "not_on_plan",
  "invalid_amount",
  "changed",
] as const;

export type PricingProblem = (typeof pricingProblems)[number];

export type PricingResult = { ok: true } | { ok: false; reason: PricingProblem };

const itemColumns = "id, product_name, description, quantity, unit";

/** The whole Tender, ready to rank. */
export async function getComparisonSheet(
  tenderId: string,
  store: SessionCookieStore,
): Promise<ComparisonSheet> {
  const supabase = createSessionClient(store);
  const rows = await everyRow<SheetItemDbRow>((from, to) =>
    supabase
      .from("tender_items")
      .select(itemColumns)
      .eq("tender_id", tenderId)
      // `(ordinal, id)`, as every read of a Tender's Items sorts: the order somebody typed
      // them in is a stored fact, and ties are possible because two concurrent adds can read
      // the same max, so `ordinal` alone is not an order.
      .order("ordinal")
      .order("id")
      .range(from, to)
      .overrideTypes<SheetItemDbRow[], { merge: false }>(),
  ).catch((failure: Error) => {
    // A mistyped address is no Tender rather than a failure, and the page says not found.
    if ((failure.cause as { code?: string } | undefined)?.code === "22P02") return [];

    throw failure;
  });

  const itemIds = rows.map((row) => row.id);
  // Independent of each other, so they go together rather than one after the other. The
  // Tender's own row joins them rather than riding on the Item select above: a Tender with
  // no Items still has a Reporting Currency, and an embed would have handed back nothing
  // for exactly the Tender whose sheet is about to be drawn empty.
  const [tender, quotes, sourcing, decisions] = await Promise.all([
    supabase
      .from("tenders")
      .select("reporting_currency")
      .eq("id", tenderId)
      .maybeSingle(),
    listQuotesByItem({ tenderId, itemIds }, store),
    // Neither is asked of a Tender with no Items, which is what a mistyped address reads as.
    itemIds.length === 0 ? null : listItemSourcing(tenderId, store, itemIds),
    itemIds.length === 0 ? null : decisionsOn(tenderId, store),
  ]);
  // Signed URLs, minted on this render and good for the hour — the same reason this page
  // cannot be cached beyond the request that drew it.
  const photos = await listQuotePhotosByQuote(
    [...quotes.values()].flat().map((quote) => quote.id),
    store,
  );

  const items = rows.map((row) => ({
    id: row.id,
    productName: row.product_name,
    description: row.description,
    // `numeric` crosses the wire as a JSON number in a type wider than these columns
    // hold, and nullable ones cross as null. Narrowing here keeps it out of every caller.
    quantity: Number(row.quantity),
    unit: row.unit,
    ...decided(decisions?.get(row.id)),
    quotes: quotes.get(row.id) ?? [],
    sourcing: sourcing?.get(row.id) ?? { quoteCount: 0, noSupplierFound: [] },
  }));

  return { items, photos, reportingCurrency: tender.data?.reporting_currency ?? null };
}

/**
 * Select the winning Quote for one Tender Item, or take that selection back.
 *
 * One click, no confirmation. Deciding is not a workflow: the person doing it is looking
 * at eight ranked prices and has already decided, and a dialog asking whether they meant
 * it is a step that only ever gets clicked through. Taking the choice back is the undo.
 *
 * **What was pressed is what is asked for**, and not worked out from what stands when it
 * arrives, which another device may have moved. `choose` of the Selected Quote leaves it
 * Selected. `take_back` takes back this Quote and no other. A page from before the two were told
 * apart says neither, and there the Selected Quote pressed again is the undo, as it was.
 *
 * **Only the Tender's Owner may.** ADR-0020 makes comparing the Owner's act and draws
 * the button for nobody else. It is refused here too, and by the database (ADR-0044), which
 * asks who the Owner is in the write itself. So every write here is the caller's own session's.
 * Being an Assignee, or an Org Admin, does not come into it.
 *
 * What is Selected is read just before the write and is not a condition in it: no session may
 * ask about that column, not even the Owner's.
 *
 * Selecting also **pre-fills the Landed Cost**, and the database does that in the same
 * statement, by `prefillLandedCost`'s rule (ADR-0014). Only the selection is sent. The
 * database refuses a Quote that is Ruled Out (ADR-0032).
 */
export async function selectQuote(
  { tenderItemId, quoteId, act }: { tenderItemId: string; quoteId: string; act?: SelectionAct },
  store: SessionCookieStore,
): Promise<SelectionResult> {
  const caller = await currentUser(store);

  if (!caller) return { ok: false, reason: "forbidden" };

  const supabase = createSessionClient(store);
  const item = await itemToDecide(tenderItemId, caller, supabase);

  if ("reason" in item) return { ok: false, reason: item.reason };

  const place = { tenderItemId, tenderId: item.tender_id, orgId: item.org_id };

  let selection: string | null = quoteId;

  if (act !== "choose") {
    const { data: decision, error: unread } = await standingDecision(place);

    // The selection comes off only the Selected Quote, so what is Selected has to be known.
    if (unread !== null) return { ok: false, reason: "failed" };
    if (decision === null) return { ok: false, reason: "not_found" };
    if (decision.selected_quote_id === quoteId) selection = null;
    else if (act === "take_back") return { ok: false, reason: "changed" };
  }

  // Not there to read is not there to select. A Quote on another Item is readable, and is
  // refused below by the composite foreign key.
  if (selection !== null && !(await canReadQuote(selection, store))) {
    return { ok: false, reason: "not_found" };
  }

  const { data, error } = await supabase
    .from("tender_items")
    .update({ selected_quote_id: selection })
    .eq("id", tenderItemId)
    .select("id")
    .maybeSingle();

  // The Owner a moment ago, and no longer when it was written. A page from before that had words
  // of its own is told what it can say.
  if (error?.code === "42501") {
    return { ok: false, reason: act === undefined ? "not_owner" : "handed_over" };
  }

  // A Quote belonging to a *different* Item fails the composite foreign key rather than
  // being written, which is the schema doing what a check here would have had to. From
  // this side it is the same thing as no such Quote, and says so. So is one Ruled Out.
  if (error !== null) return { ok: false, reason: "not_found" };

  return data ? { ok: true } : { ok: false, reason: "failed" };
}

/**
 * Write the Landed Cost somebody has typed onto an Item, and confirm it by that act.
 *
 * **Hand-edited and Confirmed are one fact** (ADR-0014). Somebody who has typed a Landed
 * Cost has looked at the supplier's price and said what the goods actually cost us, so
 * the same call stamps `landed_cost_confirmed_at` — which is what turns a provisional
 * Margin into a number, and what stops the next Selected Quote overwriting the figure.
 *
 * Emptying the field takes the confirmation off with it: there is nothing left to have
 * confirmed, and a stamp over a null cost would silence the provisional Margin for a
 * Landed Cost that no longer exists.
 *
 * `confirmedAt` is passed in rather than read here — the clock belongs to the request
 * boundary (ADR-0010).
 */
export async function setLandedCost(
  {
    tenderItemId,
    landedCostPerUnit,
    confirmedAt,
    shown,
    confirmed,
  }: {
    tenderItemId: string;
    landedCostPerUnit: number | null;
    confirmedAt: Date;
    shown?: number | null;
    confirmed?: string | null;
  },
  store: SessionCookieStore,
): Promise<PricingResult> {
  if (!isMoney(landedCostPerUnit)) return { ok: false, reason: "invalid_amount" };

  return writePricing(
    tenderItemId,
    {
      landed_cost_per_unit: landedCostPerUnit,
      landed_cost_confirmed_at:
        landedCostPerUnit === null ? null : confirmedAt.toISOString(),
    },
    store,
    shown,
    confirmed,
  );
}

/**
 * Write the selling price somebody has typed onto an Item.
 *
 * Nothing is confirmed by it and no Margin is stored beside it: the Margin is this figure
 * less the Landed Cost, computed wherever it is shown.
 */
export async function setSellingPrice(
  {
    tenderItemId,
    sellingPricePerUnit,
    shown,
  }: { tenderItemId: string; sellingPricePerUnit: number | null; shown?: number | null },
  store: SessionCookieStore,
): Promise<PricingResult> {
  if (!isMoney(sellingPricePerUnit)) return { ok: false, reason: "invalid_amount" };

  return writePricing(
    tenderItemId,
    { selling_price_per_unit: sellingPricePerUnit },
    store,
    shown,
  );
}

/**
 * The one write both prices go through: signed in, the Tender's Owner, on a plan with the
 * money, and the row was really there. The database refuses the same (ADR-0044).
 *
 * **The Owner is asked for before the plan is**: cost, price and Margin are the Owner's alone
 * (ADR-0020), so what the plan includes is no part of the answer to anybody else.
 *
 * **The plan is asked after the caller is known and before anything is written.** After,
 * because a signed-out request has no organisation to have a plan, and answering it with
 * anything but `forbidden` would be telling somebody who is not here what this
 * organisation bought. Before the write, because the whole of what the money layer means
 * — and after `isMoney`, which each caller applies to its own field before it gets here,
 * so a malformed figure is still reported as malformed. That order is arguable and is the
 * cheaper of the two to be wrong about: `isMoney` costs no round trip, and a plan read
 * spent on a figure that was never going to be written is a read spent for nothing
 * is that these two columns are not this plan's to set — and a refusal that arrived after
 * the update would be a Landed Cost stored on a Tender whose sheet will never draw it.
 *
 * Selecting a Quote is deliberately *not* gated the same way. The free tier keeps the
 * entire sourcing mechanism — Quotes ranked, converted into the Reporting Currency,
 * selected, ruled out — and loses only what we pay and what we charge. Deciding which
 * supplier wins is the sourcing, not the money.
 */
async function writePricing(
  tenderItemId: string,
  patch: PricingPatch,
  store: SessionCookieStore,
  shown?: number | null,
  confirmed?: string | null,
): Promise<PricingResult> {
  const caller = await currentUser(store);

  if (!caller) return { ok: false, reason: "forbidden" };

  const supabase = createSessionClient(store);
  const item = await itemToDecide(tenderItemId, caller, supabase);

  if ("reason" in item) return { ok: false, reason: item.reason };
  if (!item.moneyLayer) return { ok: false, reason: "not_on_plan" };

  // On the sheet, check just the figure being saved. Saving its neighbour is independent.
  // As on the request, read the decision through the session function (ADR-0044).
  if (shown !== undefined) {
    const { data, error } = await decisionOn({ tenderId: item.tender_id, tenderItemId }, supabase);
    if (error || !data || data.landed_cost_is_confirmed === null) {
      return { ok: false, reason: "not_found" };
    }
    const cost = patch.landed_cost_per_unit !== undefined;
    const amount = cost ? data.landed_cost_per_unit : data.selling_price_per_unit;
    if (asNumber(amount) !== shown || (cost && data.landed_cost_confirmed_at !== confirmed)) {
      return { ok: false, reason: "changed" };
    }
  }

  const { data, error } = await supabase
    .from("tender_items")
    .update(patch)
    .eq("id", tenderItemId)
    .select("id")
    .maybeSingle();

  // The Owner on a plan with the money a moment ago, and no longer when it was written. Asked
  // again, because the database has one answer for both.
  if (error?.code === "42501") {
    const now = await itemToDecide(tenderItemId, caller, supabase);
    const isOffPlan = !("reason" in now) && !now.moneyLayer;

    return { ok: false, reason: isOffPlan ? "not_on_plan" : "not_owner" };
  }

  // A CHECK the app did not catch first, which is the schema being the last word on what
  // a price may be rather than this function being the only word.
  if (error !== null) return { ok: false, reason: "invalid_amount" };

  return data ? { ok: true } : { ok: false, reason: "not_found" };
}

/**
 * The Item somebody is about to decide on, if it is theirs to decide.
 *
 * Another org's Item and a deleted one are both no row through RLS, and so is one whose
 * Tender this session cannot read: all three are `not_found`, and only somebody who can see
 * the Tender is told that it is the Owner's to decide.
 *
 * The plan is the Item's own organisation's and comes with it in the one query. A plan that
 * cannot be read is one without the money.
 */
async function itemToDecide(
  tenderItemId: string,
  caller: { id: string; orgId: string },
  supabase: ReturnType<typeof createSessionClient>,
): Promise<{ reason: "not_found" | "not_owner" } | ItemToDecide> {
  const { data: item } = await supabase
    .from("tender_items")
    .select(
      "tender_id, org_id, unit, " +
        "tender:tenders!tender_items_tender_id_fkey(owner_user_id), " +
        "org:orgs!tender_items_org_id_fkey(plan:plans(money_layer))",
    )
    .match(inOrg(caller.orgId, tenderItemId))
    .maybeSingle()
    .overrideTypes<ItemToDecideDbRow, { merge: false }>();

  if (!item?.tender) return { reason: "not_found" };

  if (!ownsTender({ ownerUserId: item.tender.owner_user_id, callerId: caller.id })) {
    return { reason: "not_owner" };
  }

  return {
    tender_id: item.tender_id,
    org_id: item.org_id,
    unit: item.unit,
    moneyLayer: item.org?.plan?.money_layer ?? false,
  };
}

/**
 * An amount in the Tender's Reporting Currency, or the field left empty.
 *
 * Zero is allowed and is not an oversight: a line bid at nothing is a real way to bid,
 * and the schema says the same with `>= 0`. The ceiling is `numeric(14,4)`'s — a figure
 * past it is refused here rather than by a database error somebody has to read.
 */
function isMoney(amount: number | null): boolean {
  return (
    amount === null ||
    (Number.isFinite(amount) && amount >= 0 && amount < 10 ** 10)
  );
}

/** The three columns a price may touch, named so a fourth cannot arrive by typo. */
type PricingPatch = {
  landed_cost_per_unit?: number | null;
  landed_cost_confirmed_at?: string | null;
  selling_price_per_unit?: number | null;
};

/** Whether the caller can read this Quote now. */
async function canReadQuote(quoteId: string, store: SessionCookieStore): Promise<boolean> {
  const { data } = await createSessionClient(store)
    .from("quotes")
    .select("id")
    .eq("id", quoteId)
    .maybeSingle();

  return data !== null;
}

type ItemToDecide = {
  tender_id: string;
  org_id: string;
  unit: string;
  /** Whether the Item's own organisation is on a plan with the money. */
  moneyLayer: boolean;
};

type ItemToDecideDbRow = Omit<ItemToDecide, "moneyLayer"> & {
  tender: { owner_user_id: string } | null;
  org: { plan: { money_layer: boolean } | null } | null;
};

type SheetItemDbRow = {
  id: string;
  product_name: string;
  description: string | null;
  quantity: number;
  unit: string;
};

/** What was decided on an Item, or the same four facts undecided when there is no row. */
function decided(decision: ItemDecision | undefined) {
  return {
    selectedQuoteId: decision?.selected_quote_id ?? null,
    landedCostPerUnit: asNumber(decision?.landed_cost_per_unit ?? null),
    landedCostConfirmedAt: decision?.landed_cost_confirmed_at ?? null,
    sellingPricePerUnit: asNumber(decision?.selling_price_per_unit ?? null),
  };
}

function asNumber(value: number | null): number | null {
  return value === null ? null : Number(value);
}
