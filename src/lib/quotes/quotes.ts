import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { currentUser } from "@/lib/auth/session";
import { isCalendarDate } from "@/lib/calendar-date";
import { isConvertibleCurrency } from "@/lib/fx/currencies";
import { freezeRate, type FrozenRate, type FxBoundary } from "@/lib/fx/rates";
import { inOrg } from "@/lib/org/in-org";
import { orgSettingsOf } from "@/lib/org/org";
import { everyRow, everyRowAbout } from "@/lib/supabase/in-batches";
import {
  createSessionClient,
  type SessionCookieStore,
} from "@/lib/supabase/session-client";
import { ownsTender } from "@/lib/tenders/viewer";

// Not `server-only`, unlike this module: the add-quote form renders the radio group in
// the browser. Re-exported below so server-side callers keep reading it from the module
// that owns Quotes.
import { mayCorrectQuote, type MatchType } from "./quote-form";
import { decisionOn, itemsWithQuotes, rulingsOn, type QuoteRuling } from "./decisions";
import { supplierOfQuote } from "./suppliers";
import { quoteIsIn, standingDecision, type ItemPlace } from "./standing-decision";

/**
 * Recording what a supplier said, and recording that nobody would say anything.
 *
 * An Assignee comes off the phone holding a price. The job of this module is to get that
 * price written down in the currency and the unit the supplier actually used, without
 * anybody doing conversion arithmetic mid-call and without anything in the way — which
 * is why the rate is frozen here rather than looked up at render time, and why a rate
 * service being down is not a refusal (see `@/lib/fx/rates`).
 *
 * Two rules from `CONTEXT.md` are enforced here and nowhere else:
 *
 * **Only an Assignee may enter a Quote on a Tender.** They are the one who actually rang
 * the supplier, and every Quote records which of them it was — because two Assignees
 * ringing the same supplier and getting different prices is expected, informative, and
 * the only thing distinguishing two otherwise identical rows.
 *
 * **No Supplier Found is a third state, not an absence.** "Nobody could supply this" and
 * "nobody tried" mean opposite things when deciding whether to Bid at all, and only one
 * of them is worth chasing an Assignee about.
 *
 * One act here is not the Assignee's at all. **Ruling a Quote out** is the Owner reading
 * what arrived and judging it unsuitable (ADR-0032), and it lives in this module because the
 * mark is columns on the Quote — which is also what makes a correction able to clear it. See
 * {@link ruleOutQuote}, and the rule in {@link updateQuote}.
 *
 * Everything reads and writes through the *session* client, so RLS is what keeps one org
 * out of another's Quotes, and keeps a Quote to its sourcer and the Owner (ADR-0044). The
 * checks in this file are what say why in words; the database refuses the same acts.
 */

export { mayCorrectQuote, type MatchType };

export type QuoteFields = {
  tenderItemId: string;
  /** Found or created within the org by name; see `supplierOfQuote`. */
  supplierName: string;
  /**
   * Whose name stood in the field, and how it was shown there: a supplier that was picked, or the
   * one a stored Quote is from. While that name is what is posted, it goes before the name.
   */
  supplierShown?: { id: string; name: string } | null;
  unitPrice: number;
  /** ISO 4217, and one ECB publishes — otherwise the price cannot be converted. */
  currency: string;
  /** The unit the *supplier* priced in, which is not always the Item's own. */
  quotedUnit: string;
  leadTimeDays: number | null;
  matchType: MatchType;
  /** Required when `matchType` is `alternative`, and never buried in the notes. */
  alternativeProductName: string | null;
  detailNotes: string | null;
  /** `yyyy-mm-dd`. The day the supplier gave the price, which sets the rate. */
  quotedAt: string;
};

/**
 * A correction to a Quote that already exists: every field of it that may be changed.
 *
 * Derived from {@link QuoteFields} rather than written out beside it, so a field added to
 * entry is a field this has to decide about rather than one it silently omits. Two are
 * subtracted, for different reasons:
 *
 * **`tenderItemId`** — moving a Quote to another Item is not a correction to this Quote.
 * The Item it was entered against is what it is a price *for*.
 *
 * **`currency`** — changing it changes what the stored `unit_price` means, which is a
 * different Quote rather than a correction to this one (ADR-0018). Delete and re-enter is
 * the honest path, and this module provides it.
 */
export type QuoteCorrection = Omit<QuoteFields, "tenderItemId" | "currency"> & {
  quoteId: string;
};

/**
 * Every way a write here can be refused, as a list rather than a bare union: the wording
 * lives in the message files, and a reason with none renders to the user as its own key.
 * `messages.test.ts` walks this to hold both locales to it.
 */
export const quoteProblems = [
  "forbidden",
  "not_owner",
  "not_found",
  "not_assignee",
  "not_sourced_by_you",
  "clears_selection",
  "incomplete",
  "supplier_gone",
  "invalid_price",
  "invalid_lead_time",
  "invalid_date",
  "unsupported_currency",
  "alternative_unnamed",
  "no_rate",
  "failed",
] as const;

export type QuoteProblem = (typeof quoteProblems)[number];

export type QuoteResult<T = Record<never, never>> =
  | ({ ok: true } & T)
  | { ok: false; reason: QuoteProblem };

/**
 * The Owner's standing judgement that a Quote is unsuitable (ADR-0032).
 *
 * One nullable fact rather than three nullable fields, because the three columns behind it
 * only ever move together — `ruled_out_together` in the schema is what lets a reader ask
 * `quote.ruledOut !== null` and be done.
 */
export type RuledOut = {
  /** The Owner who judged it. Written down even though only they can see the screen. */
  byUserId: string;
  /** When they judged it, in the timezone-bearing notation Postgres hands back. */
  at: string;
  /** The reason, which they were never made to give. */
  note: string | null;
};

/**
 * No judgement standing on this Quote, as the three columns spell it.
 *
 * Written once because the columns only ever move together, and because the two writes that
 * take a mark off — reopening a Quote, and a correction that changes what is on offer — are
 * saying the same thing and must not be able to drift into saying it differently.
 */
const noJudgement = {
  ruled_out_by_user_id: null,
  ruled_out_at: null,
  ruled_out_note: null,
} as const;

/** One Quote as a screen needs it. */
export type Quote = {
  id: string;
  tenderItemId: string;
  supplierId: string;
  supplierName: string;
  unitPrice: number;
  currency: string;
  quotedUnit: string;
  /**
   * `unit_price * fx_rate_applied`, computed by the database and never by hand, in the
   * Reporting Currency the Quote's **Tender** was stamped with (ADR-0036). The Quote does
   * not carry that currency — it is the Tender's, reachable by join — so a screen drawing
   * this figure takes the label from the same place it took the Tender.
   */
  unitPriceReporting: number;
  fxRateMid: number;
  fxRateApplied: number;
  fxRateAsOf: string;
  fxRateIsStale: boolean;
  leadTimeDays: number | null;
  matchType: MatchType;
  alternativeProductName: string | null;
  detailNotes: string | null;
  quotedAt: string;
  /** Who rang the supplier. A column, never dropped, never derived from anything else. */
  sourcedByUserId: string;
  sourcedByName: string;
  /** Null unless the Owner has ruled this Quote out. See {@link RuledOut}. */
  ruledOut: RuledOut | null;
};

/** One Assignee's "I could not source this", with whatever they said about it. */
export type NoSupplierFound = {
  userId: string;
  name: string;
  note: string | null;
  createdAt: string;
};

/** What is known about one Tender Item's sourcing: the third state included. */
export type ItemSourcing = {
  quoteCount: number;
  noSupplierFound: NoSupplierFound[];
};

const quoteColumns =
  "id, tender_item_id, unit_price, currency, quoted_unit, unit_price_reporting, " +
  "fx_rate_mid, fx_rate_applied, fx_rate_as_of, fx_rate_is_stale, lead_time_days, " +
  "match_type, alternative_product_name, detail_notes, quoted_at, created_by_user_id, supplier_id, " +
  "supplier:suppliers(name), sourcedBy:users!quotes_created_by_user_id_fkey(name)";

/**
 * Record one supplier's price for one Tender Item.
 *
 * The rate is frozen into the row as it is written — `fx_rate_mid`, `fx_rate_applied` and
 * `fx_rate_as_of` — so the ranking somebody saw today is reproducible from the row a year
 * from now, and no dashboard total moves because a currency did. It is frozen against the
 * **Tender's** Reporting Currency (ADR-0036) rather than the org's current setting, so a
 * Quote entered onto a Tender opened last quarter converts into the currency that Tender's
 * other Quotes were ranked in. A Quote already in it stores both rates as 1 and is not
 * converted at all.
 *
 * Nothing about a supplier being quoted twice on the same Item is refused. There is no
 * unique index behind it and there is deliberately no check here either: the divergence
 * is the most interesting signal in the dataset, and the comparison view surfaces it with
 * a banner naming both Assignees rather than hiding it.
 */
export async function createQuote(
  input: QuoteFields,
  store: SessionCookieStore,
  boundary: FxBoundary = {},
): Promise<QuoteResult<{ quoteId: string }>> {
  const caller = await currentUser(store);

  if (!caller) return { ok: false, reason: "forbidden" };

  const supabase = createSessionClient(store);
  const standing = await assigneeStanding(input.tenderItemId, caller, supabase);

  if ("reason" in standing) return { ok: false, reason: standing.reason };

  const problem = fieldProblem(input, input.currency);

  if (problem) return { ok: false, reason: problem };

  const { fxBufferPct } = await orgSettingsOf(standing.orgId);
  const rate = await freezeRate(
    {
      currency: input.currency,
      // The Tender's stamped currency, read a line above with the Assignee check rather
      // than taken from the settings: the org setting is only what the *next* Tender
      // will open in, and an org that changed it must not re-denominate one already under
      // way. Nothing here writes the column either — a BEFORE INSERT trigger stamps it,
      // for the reason `assign_tender_reference` is a trigger.
      reporting: standing.reportingCurrency,
      on: input.quotedAt,
      bufferPct: fxBufferPct,
    },
    supabase,
    boundary,
  );

  // Frankfurter was unreachable *and* nothing stored can price this pair on any one day,
  // so there is no rate to freeze. `fx_rate_mid` is `not null` and every total in the app is
  // built on it, so the alternative to refusing is a stored price nothing can convert.
  if (rate === null) return { ok: false, reason: "no_rate" };

  const supplier = await supplierOfQuote(input, standing.orgId);

  if ("reason" in supplier) return { ok: false, reason: supplier.reason };

  const { data, error } = await supabase
    .from("quotes")
    .insert({
      org_id: caller.orgId,
      tender_item_id: input.tenderItemId,
      supplier_id: supplier.id,
      created_by_user_id: caller.id,
      unit_price: input.unitPrice,
      currency: input.currency,
      quoted_unit: input.quotedUnit.trim(),
      fx_rate_mid: rate.mid,
      fx_rate_applied: rate.applied,
      fx_rate_as_of: rate.asOf,
      fx_rate_is_stale: rate.isStale,
      lead_time_days: input.leadTimeDays,
      match_type: input.matchType,
      alternative_product_name:
        input.matchType === "alternative"
          ? (input.alternativeProductName?.trim() ?? null)
          : null,
      detail_notes: blankToNull(input.detailNotes),
      quoted_at: input.quotedAt,
    })
    .select("id")
    .single();

  if (error !== null || !data) return { ok: false, reason: "failed" };

  // The Assignee said they could not source this Item and has just sourced it. Leaving
  // both would have the Item read as Quoted and as impossible at the same time, and the
  // record is only ever an Assignee's own statement about their own attempt — so this
  // clears theirs and touches nobody else's.
  await supabase
    .from("no_supplier_found")
    .delete()
    .eq("tender_item_id", input.tenderItemId)
    .eq("user_id", caller.id);

  return { ok: true, quoteId: data.id };
}

/**
 * Correct a Quote that is already written down.
 *
 * A Quote used to be written once and never touched again, which mattered more than a
 * typo usually does: a wrong Quote is not inert. It feeds the comparison working sheet,
 * it can be an Item's Selected Quote, and a wrong price that happens to be the lowest is
 * the one most likely to be picked.
 *
 * ## The rate follows the date the Quote claims (ADR-0018)
 *
 * `createQuote` freezes against `quotedAt`, not against today, so `fx_rate_as_of` has
 * never meant "the day somebody typed this in" — it means the rate for the day this Quote
 * claims the supplier gave the price. Two rules follow, and both are here:
 *
 * - **`quotedAt` moved**, so the freeze is re-run against the new date and all four rate
 *   fields are rewritten together. Rewriting some but not others would leave the buffer
 *   applied to a mid it was not computed from.
 * - **Anything else moved**, so the rate is left exactly as it is — the price included. A
 *   correction to a digit is not a claim about a currency, and re-fetching could only
 *   introduce a later ECB revision or a Stale Rate where the original was live.
 *
 * A re-freeze can fail the way the first one can, and is refused the same way: the row is
 * left as it was, in every field, rather than half-corrected around a price nothing can
 * convert. A re-freeze that falls back to a last-known rate is recorded as stale rather
 * than refused — an Assignee fixing a date must no more be stopped by a service in
 * Frankfurt than one entering a price was.
 *
 * ## A correction can clear the Owner's judgement (ADR-0032)
 *
 * `supplierName`, `quotedUnit`, `matchType` and `alternativeProductName` say **what is on
 * offer**, and a Quote the Owner ruled out on fit stops being the Quote they judged when any
 * of them moves — so the mark goes. `unitPrice`, `quotedAt`, `leadTimeDays` and
 * `detailNotes` leave it standing, because they are the same offer written down more
 * accurately.
 *
 * Enforced here because this is the only place the two facts meet, and because the person
 * correcting cannot see the judgement they are clearing: `mayCorrectQuote` admits the
 * Assignee who sourced the Quote, and ADR-0032 keeps ruling out invisible to them. The
 * database clears it by the same rule (`guard_quote_ruling`, ADR-0044), because an Assignee's
 * own session may not write a mark: change one and change the other.
 */
export async function updateQuote(
  input: QuoteCorrection,
  store: SessionCookieStore,
  boundary: FxBoundary = {},
): Promise<QuoteResult> {
  const caller = await currentUser(store);

  if (!caller) return { ok: false, reason: "forbidden" };

  const supabase = createSessionClient(store);
  const standing = await correctableQuote(input.quoteId, caller, supabase);

  if ("reason" in standing) return { ok: false, reason: standing.reason };

  const problem = fieldProblem(input, null);

  if (problem) return { ok: false, reason: problem };

  // Null unless `quotedAt` moved, which is the only correction that re-freezes.
  let rate: FrozenRate | null = null;

  if (input.quotedAt !== standing.quote.quoted_at) {
    // Both ends of the pair come off the stored row, never from the caller:
    // `QuoteCorrection` has a field for neither the Quote's currency nor the Tender's, and
    // this is the only place either value could otherwise come from. A Tender whose row did
    // not come back with the Quote is one RLS is not showing this caller, and `not_found`
    // is the answer it already gave.
    if (standing.quote.reportingCurrency === null) {
      return { ok: false, reason: "not_found" };
    }

    rate = await freezeRate(
      {
        currency: standing.quote.currency,
        reporting: standing.quote.reportingCurrency,
        on: input.quotedAt,
        bufferPct: (await orgSettingsOf(standing.quote.orgId)).fxBufferPct,
      },
      supabase,
      boundary,
    );

    // Refused before anything is written, which is what makes "the row is left as it was"
    // true of the price as well as of the rate — they moved in the same submit.
    if (rate === null) return { ok: false, reason: "no_rate" };
  }

  const supplier = await supplierOfQuote(input, standing.quote.orgId);

  if ("reason" in supplier) return { ok: false, reason: supplier.reason };

  const quotedUnit = input.quotedUnit.trim();
  // Cleared when a correction takes the Quote back to an exact match. Left behind, it is a
  // substitute's name on a row that no longer offers one — and the comparison view's
  // QUOTED PRODUCT column reads this and nothing else.
  const alternativeProductName =
    input.matchType === "alternative"
      ? (input.alternativeProductName?.trim() ?? null)
      : null;

  // Whether this correction changes **what is on offer**: who is selling, what they are
  // selling, and the unit they priced it in. A price, a date, a lead time or a note is the
  // same offer written down more accurately.
  //
  // The supplier is compared by id rather than by name, so the same supplier typed in a
  // different case is what `supplierOfQuote` says it is — the one already on the row.
  const changesTheOffer =
    supplier.id !== standing.quote.supplier_id ||
    quotedUnit !== standing.quote.quoted_unit ||
    input.matchType !== standing.quote.match_type ||
    alternativeProductName !== standing.quote.alternative_product_name;

  const { data, error } = await supabase
    .from("quotes")
    .update({
      supplier_id: supplier.id,
      unit_price: input.unitPrice,
      quoted_unit: quotedUnit,
      lead_time_days: input.leadTimeDays,
      match_type: input.matchType,
      alternative_product_name: alternativeProductName,
      detail_notes: blankToNull(input.detailNotes),
      quoted_at: input.quotedAt,
      // ADR-0032: an Owner's standing judgement is about *this* offer, so a correction that
      // changes the offer's identity takes the judgement with it — the same treatment
      // `alternative_product_name` gets one line up, and for the same reason: a claim left
      // behind on a row that no longer bears it out is a claim the sheet reads as current.
      //
      // Not cleared on every correction, which is the opposite failure: `mayCorrectQuote`
      // lets the Assignee who sourced the Quote correct it, ADR-0032 keeps the judgement
      // invisible to them, and one of them fixing a typo'd price would silently resurrect a
      // Quote the Owner discarded on specification.
      ...(changesTheOffer ? noJudgement : {}),
      // All four together or none of them, which is why this is one spread rather than
      // four assignments guarded separately.
      ...(rate === null
        ? {}
        : {
            fx_rate_mid: rate.mid,
            fx_rate_applied: rate.applied,
            fx_rate_as_of: rate.asOf,
            fx_rate_is_stale: rate.isStale,
          }),
    })
    .eq("id", input.quoteId)
    .select("id")
    .maybeSingle();

  if (error !== null) return { ok: false, reason: "failed" };

  // No row and no error is a Quote deleted, or an organisation switched away from in another
  // tab, since it was read. Nothing was saved, and saying otherwise would lose the correction.
  return data ? { ok: true } : { ok: false, reason: "not_found" };
}

/**
 * Take a Quote back.
 *
 * The path for the corrections an edit cannot make — a Quote entered against the wrong
 * Item, or in the wrong currency, both of which change what the row *is* rather than what
 * it says.
 *
 * **Deleting an Item's Selected Quote is refused until it is asked for twice.** Nothing
 * dangles either way: `tender_items.selected_quote_id` has a composite foreign key with
 * `on delete set null`, so the selection clears itself and no orphan is possible. The
 * refusal is not about integrity. It is that the Item would otherwise lose the one
 * decision anybody made about it with nothing said to anyone — so the first attempt
 * reports what the delete would cost, and `clearingSelection` is the caller having been
 * told and come back.
 *
 * Deleting the last Quote on an Item takes it back to **Not Yet Sourced**, which regresses
 * the Tender's derived Progress. That needs nothing here: the derivation counts Quote
 * rows, and there is one fewer.
 */
export async function deleteQuote(
  {
    quoteId,
    clearingSelection = false,
  }: {
    quoteId: string;
    /** The caller has been told this clears the Item's selection, and means it. */
    clearingSelection?: boolean;
  },
  store: SessionCookieStore,
): Promise<QuoteResult> {
  const caller = await currentUser(store);

  if (!caller) return { ok: false, reason: "forbidden" };

  const supabase = createSessionClient(store);
  const standing = await correctableQuote(quoteId, caller, supabase);

  if ("reason" in standing) return { ok: false, reason: standing.reason };

  if (!clearingSelection) {
    const reason = await selectionProblem(quoteId, standing.quote.place);

    if (reason) return { ok: false, reason };
  }

  const { data, error } = await supabase
    .from("quotes")
    .delete()
    .eq("id", quoteId)
    .select("id")
    .maybeSingle();

  if (error !== null) return { ok: false, reason: "failed" };

  // As in `updateQuote`: no row is a Quote this did not delete.
  return data ? { ok: true } : { ok: false, reason: "not_found" };
}

/**
 * Rule a Quote out: the Owner has read it and judged it unsuitable (ADR-0032).
 *
 * A judgement about **fit**, never about price — the wrong product, an Alternative that is
 * not near enough, photographs that do not show what the client described. The Quote stays
 * under its Item, last and in grey, so nothing is hidden by price and nothing is deleted; what the
 * mark buys is that the Owner stops carrying an offer they have already dismissed.
 *
 * **Only the Tender's Owner may**, as with `selectQuote`: ADR-0020 keeps everybody
 * else off the working sheet where this control lives, and it is refused
 * here too. That goes for the Assignee who sourced the Quote, and
 * the refusal says nothing about whether it is Selected or already Ruled Out.
 *
 * **The note never blocks the discard.** Optional here and optional in the schema: the
 * judgement is made several times per Item on a screen the Owner is already scrolling, and
 * a required reason turns a tap into a form — friction landing exactly on the behaviour
 * that shortens the sheet.
 *
 * **Ruling out an Item's Selected Quote clears the selection, and is refused until it is
 * asked for twice.** `Selected` is "the Quote we chose to build our Bid from" and Ruled Out
 * means unsuitable, so a Quote carrying both is a sentence the sheet cannot render. This is
 * the confirm `deleteQuote` already asks for, down to the `clears_selection` reason, and
 * `clearingSelection` is the caller having been told and come back.
 *
 * The clearing itself is not done here, exactly as it is not done in `deleteQuote`: a
 * trigger nulls the Item's `selected_quote_id` as the mark goes on, the way the composite
 * foreign key nulls it as the row goes away. So this function writes one row, the two states
 * cannot both be true of a Quote even if this process dies mid-call, and the refusal above is
 * about what the act costs rather than about integrity.
 *
 * `ruledOutAt` is passed in rather than read here — the clock belongs to the request
 * boundary (ADR-0010). It stamps a human act, which is why it is the app's to write and not
 * `touch_updated_at`'s.
 *
 * Ruling out a Quote that is already ruled out restamps all three columns rather than being
 * a conflict to report, the way `recordNoSupplierFound` is an upsert: pressing it again with
 * a reason is somebody adding the one they did not have the first time, and the judgement
 * recorded is the one most recently made.
 */
export async function ruleOutQuote(
  {
    quoteId,
    note = null,
    ruledOutAt,
    clearingSelection = false,
  }: {
    quoteId: string;
    /** Optional, and trimmed to nothing is nothing. */
    note?: string | null;
    ruledOutAt: Date;
    /** The caller has been told this clears the Item's selection, and means it. */
    clearingSelection?: boolean;
  },
  store: SessionCookieStore,
): Promise<QuoteResult> {
  const caller = await currentUser(store);

  if (!caller) return { ok: false, reason: "forbidden" };

  const supabase = createSessionClient(store);
  const target = await judgeableQuote(quoteId, caller, supabase);

  if ("reason" in target) return { ok: false, reason: target.reason };

  if (!clearingSelection) {
    const reason = await selectionProblem(quoteId, target.place);

    if (reason) return { ok: false, reason };
  }

  const { data, error } = await supabase
    .from("quotes")
    .update({
      ruled_out_by_user_id: caller.id,
      ruled_out_at: ruledOutAt.toISOString(),
      ruled_out_note: blankToNull(note),
    })
    .eq("id", quoteId)
    .select("id")
    .maybeSingle();

  if (error !== null) return { ok: false, reason: "failed" };

  return data ? { ok: true } : { ok: false, reason: "not_found" };
}

/**
 * Put a ruled-out Quote back under consideration.
 *
 * The undo, and there is nothing to confirm: the Quote rejoins the ranking and the sheet
 * gets longer, both of which are visible in the act of asking. Nothing is restored to the
 * Item either — a Quote that took a selection with it on the way out does not bring it
 * back, because the Owner has not said they chose it again.
 *
 * The note goes with the mark. It was a reason for a judgement that no longer stands, and
 * the schema refuses to keep one without the other.
 *
 * The Tender's Owner may, exactly as for {@link ruleOutQuote}, whosever name the mark
 * carries: a Tender that has changed hands is its new Owner's to judge. The attribution is
 * there to say who did it, never to say who may undo it.
 */
export async function clearRuledOut(
  quoteId: string,
  store: SessionCookieStore,
): Promise<QuoteResult> {
  const caller = await currentUser(store);

  if (!caller) return { ok: false, reason: "forbidden" };

  const supabase = createSessionClient(store);
  const target = await judgeableQuote(quoteId, caller, supabase);

  if ("reason" in target) return { ok: false, reason: target.reason };

  const { data, error } = await supabase
    .from("quotes")
    .update(noJudgement)
    .eq("id", quoteId)
    .select("id")
    .maybeSingle();

  if (error !== null) return { ok: false, reason: "failed" };

  return data ? { ok: true } : { ok: false, reason: "not_found" };
}

/**
 * An Assignee's explicit "I could not source this", with an optional note.
 *
 * Idempotent, and an upsert rather than an insert: pressing it twice is not a conflict to
 * report, and pressing it again with a note is somebody adding the reason they did not
 * have the first time.
 */
export async function recordNoSupplierFound(
  { tenderItemId, note }: { tenderItemId: string; note: string | null },
  store: SessionCookieStore,
): Promise<QuoteResult> {
  const caller = await currentUser(store);

  if (!caller) return { ok: false, reason: "forbidden" };

  const supabase = createSessionClient(store);
  const standing = await assigneeStanding(tenderItemId, caller, supabase);

  if ("reason" in standing) return { ok: false, reason: standing.reason };

  const { error } = await supabase.from("no_supplier_found").upsert(
    {
      tender_item_id: tenderItemId,
      user_id: caller.id,
      org_id: caller.orgId,
      note: blankToNull(note),
    },
    { onConflict: "tender_item_id,user_id" },
  );

  return error === null ? { ok: true } : { ok: false, reason: "failed" };
}

/**
 * Take back your own No Supplier Found.
 *
 * Yours and only yours: the record is one Assignee's statement about their own attempt,
 * so one of them giving up says nothing about what another has tried. There is no
 * standing check beyond that, because clearing a record you left is not an act anybody
 * has to approve — and it has to keep working after you have been taken off the Tender.
 */
export async function clearNoSupplierFound(
  tenderItemId: string,
  store: SessionCookieStore,
): Promise<QuoteResult> {
  const caller = await currentUser(store);

  if (!caller) return { ok: false, reason: "forbidden" };

  const { error } = await createSessionClient(store)
    .from("no_supplier_found")
    .delete()
    .eq("tender_item_id", tenderItemId)
    .eq("user_id", caller.id);

  return error === null ? { ok: true } : { ok: false, reason: "failed" };
}

/**
 * Every Quote on one Tender Item, oldest first.
 *
 * Deliberately *not* ranked. Cheapest-first in the Tender's Reporting Currency is the
 * comparison view's job and it cannot be done here: an Item carrying one Quote in "box of
 * 50" and another in "piece" has no ranking at all, and a list that quietly sorted by
 * `unit_price_reporting` would put a number beside two prices that are not comparable.
 * Entry order is the one order that claims nothing.
 *
 * **Ruled-out Quotes are in it.** Every Quote is drawn somewhere — ADR-0030's finding is that
 * the Owner reads all of them — and which of them a ranking is computed over is the caller's
 * decision, not this read's (ADR-0032). Each one carries its own `ruledOut`, for the Owner,
 * and null for anybody else.
 *
 * `tenderId` is the Item's own Tender, from a caller that has it: the rulings are then read
 * beside the Quotes rather than after them.
 */
export async function listQuotes(
  tenderItemId: string,
  store: SessionCookieStore,
  tenderId?: string,
): Promise<Quote[]> {
  type Row = QuoteDbRow & { item: { tender_id: string } | null };

  const supabase = createSessionClient(store);
  const [rows, known] = await Promise.all([
    everyRow<Row>((from, to) =>
      supabase
        .from("quotes")
        .select(`${quoteColumns}, item:tender_items!quotes_tender_item_id_fkey(tender_id)`)
        .eq("tender_item_id", tenderItemId)
        .order("created_at")
        .order("id")
        .range(from, to)
        .overrideTypes<Row[], { merge: false }>(),
    ),
    tenderId === undefined ? null : rulingsOn(tenderId, store),
  ]);
  const itsTender = rows[0]?.item?.tender_id;
  const rulings = known ?? (itsTender ? await rulingsOn(itsTender, store) : null);

  return rows.map((row) => asQuote(row, rulings?.get(row.id)));
}

/**
 * Every Quote on a set of Tender Items, keyed by Item.
 *
 * One query for every hundred Items rather than one per Item, and it takes
 * the ids as well as the Tender because its caller has already read them — the same shape,
 * and for the same reason, as `listQuotePhotosByQuote`. The Tender is what the rulings are
 * asked by, beside the Quotes.
 *
 * Unranked here for the same reason `listQuotes` is — ordering is `@/lib/comparison`'s
 * job, and it is the only caller in a position to know that an Item carrying one Quote in
 * "box of 50" cannot be ranked at all.
 */
export async function listQuotesByItem(
  { tenderId, itemIds }: { tenderId: string; itemIds: string[] },
  store: SessionCookieStore,
): Promise<Map<string, Quote[]>> {
  const byItem = new Map<string, Quote[]>();

  if (itemIds.length === 0) return byItem;

  const supabase = createSessionClient(store);
  const [rows, rulings] = await Promise.all([
    everyRowAbout<QuoteDbRow>(itemIds, (ids, from, to) =>
      supabase
        .from("quotes")
        .select(quoteColumns)
        .in("tender_item_id", ids)
        .order("created_at")
        .order("id")
        .range(from, to)
        .overrideTypes<QuoteDbRow[], { merge: false }>(),
    ),
    rulingsOn(tenderId, store),
  ]);

  for (const row of rows) {
    const quote = asQuote(row, rulings.get(row.id));

    byItem.set(quote.tenderItemId, [...(byItem.get(quote.tenderItemId) ?? []), quote]);
  }

  return byItem;
}

/**
 * Which of these Items have Quotes and every one of them Ruled Out, so that there is nothing to
 * choose. Only the Owner is told what is Ruled Out, and for anybody else there is never one.
 */
export async function itemsAllRuledOut(
  { tenderId, itemIds }: { tenderId: string; itemIds: string[] },
  store: SessionCookieStore,
): Promise<Set<string>> {
  const rulings = await rulingsOn(tenderId, store);

  if (rulings.size === 0) return new Set();

  const supabase = createSessionClient(store);
  const quotes = await everyRowAbout<{ id: string; tender_item_id: string }>(
    itemIds,
    (ids, from, to) =>
      supabase
        .from("quotes")
        .select("id, tender_item_id")
        .in("tender_item_id", ids)
        .order("id")
        .range(from, to),
  );
  const standing = new Set(
    quotes.filter(({ id }) => !rulings.has(id)).map((quote) => quote.tender_item_id),
  );

  return new Set(
    quotes.map((quote) => quote.tender_item_id).filter((itemId) => !standing.has(itemId)),
  );
}

/**
 * What is known about the sourcing of every Item on a Tender, however many there are.
 *
 * Returns an entry only for Items something is known about. An Item absent from the map
 * is **Not Yet Sourced** — the third state, and the only one that is overdue: nobody has
 * quoted it and nobody has said they could not. That absence is the whole point, so it is
 * left as an absence rather than materialised into a row of zeroes.
 *
 * `known` is every Item of the Tender, from a caller who has just read them. Without it they are
 * read here first, and everything else waits for that.
 */
export async function listItemSourcing(
  tenderId: string,
  store: SessionCookieStore,
  known?: string[],
): Promise<Map<string, ItemSourcing>> {
  const supabase = createSessionClient(store);
  const itemIds = known ?? (await itemIdsOf(tenderId, supabase));
  const sourcing = new Map<string, ItemSourcing>();

  if (itemIds.length === 0) return sourcing;

  const entry = (itemId: string): ItemSourcing => {
    const existing = sourcing.get(itemId) ?? { quoteCount: 0, noSupplierFound: [] };

    sourcing.set(itemId, existing);

    return existing;
  };

  const [quotes, refusals] = await Promise.all([
    everyRowAbout<{ tender_item_id: string }>(itemIds, (ids, from, to) =>
      supabase
        .from("quotes")
        .select("tender_item_id")
        .in("tender_item_id", ids)
        .order("id")
        .range(from, to),
    ),
    everyRowAbout<NoSupplierFoundDbRow>(itemIds, (ids, from, to) =>
      supabase
        .from("no_supplier_found")
        .select("tender_item_id, user_id, note, created_at, user:users(name)")
        .in("tender_item_id", ids)
        // Oldest first, so the refusals read in the order they were entered. `no_supplier_found`
        // has no `id`; `user_id` is the other half of its key, and it is what settles two
        // colleagues who answered inside the same clock tick. The Item is the rest of the key.
        .order("created_at")
        .order("user_id")
        .order("tender_item_id")
        .range(from, to)
        .overrideTypes<NoSupplierFoundDbRow[], { merge: false }>(),
    ),
  ]);

  for (const quote of quotes) entry(quote.tender_item_id).quoteCount += 1;

  for (const refusal of refusals) {
    entry(refusal.tender_item_id).noSupplierFound.push({
      userId: refusal.user_id,
      name: refusal.user?.name ?? "",
      note: refusal.note,
      createdAt: refusal.created_at,
    });
  }

  return sourcing;
}

async function itemIdsOf(tenderId: string, supabase: SupabaseClient): Promise<string[]> {
  const items = await everyRow<{ id: string }>((from, to) =>
    supabase
      .from("tender_items")
      .select("id")
      .eq("tender_id", tenderId)
      .order("id")
      .range(from, to),
  );

  return items.map((item) => item.id);
}

/**
 * Which Quote an Item has been **Selected** from, or null when nobody has chosen yet.
 *
 * A fact about the Item rather than about any Quote — a Quote does not know it was picked,
 * which is why this cannot be read off {@link listQuotes}. `tender_items.selected_quote_id`
 * is the single column A8 chose over a `quotes.is_selected` boolean, so that "one Selected
 * Quote per Item" is structural rather than a rule the app has to remember.
 *
 * Null too when it is somebody else's Quote and the reader is not the Owner.
 *
 * Named here rather than issued inline by the screen that wants it: every other read the
 * sourcing screen makes is a function in this module, and a raw table query in a loader is
 * how the next one comes to be written there too.
 */
export async function selectedQuoteId(
  item: { tenderId: string; tenderItemId: string },
  store: SessionCookieStore,
): Promise<string | null> {
  const { data } = await decisionOn(item, createSessionClient(store));

  return data?.selected_quote_id ?? null;
}

/**
 * How one Item's sourcing stands, counted rather than read. `quoteCount` is 1 for an Item
 * that is Quoted however many Quotes it has: Progress only ever asks whether there is one.
 */
export type ItemSourcingCount = { quoteCount: number; noSupplierFoundCount: number };

/**
 * The same two facts as {@link listItemSourcing}, counted rather than read, across as
 * many Items as you like rather than one Tender's.
 *
 * The worklist asks this of every Item in the org at once, and only ever asks whether a
 * row *exists*: pulling prices, notes and names back to answer that would be most of the
 * Quote table for a screen that shows none of it. The refusals are still counted
 * separately and never folded in with the Quotes — "nobody could supply this" and
 * "nobody tried" mean opposite things, and Sourcing Overdue is exactly the difference.
 *
 * An Item absent from the map is **Not Yet Sourced**, as it is in `listItemSourcing`, and
 * for the same reason: the absence is the state, not a gap in the answer.
 */
export async function countItemSourcing(
  itemIds: string[],
  store: SessionCookieStore,
): Promise<Map<string, ItemSourcingCount>> {
  const counts = new Map<string, ItemSourcingCount>();

  if (itemIds.length === 0) return counts;

  const supabase = createSessionClient(store);
  const entry = (itemId: string): ItemSourcingCount => {
    const existing = counts.get(itemId) ?? { quoteCount: 0, noSupplierFoundCount: 0 };

    counts.set(itemId, existing);

    return existing;
  };

  // Independent of each other, so they go together rather than one after the other.
  const [quoted, refusals] = await Promise.all([
    itemsWithQuotes(itemIds, supabase),
    everyRowAbout<{ tender_item_id: string }>(itemIds, (ids, from, to) =>
      supabase
        .from("no_supplier_found")
        .select("tender_item_id")
        .in("tender_item_id", ids)
        .order("tender_item_id")
        .order("user_id")
        .range(from, to),
    ),
  ]);

  for (const itemId of quoted) entry(itemId).quoteCount = 1;

  for (const refusal of refusals) {
    entry(refusal.tender_item_id).noSupplierFoundCount += 1;
  }

  return counts;
}

/**
 * Which of these Items **one Assignee** has already answered for — Quoted, or marked No
 * Supplier Found.
 *
 * The per-reader half of the sourcing read, and it lives here beside
 * {@link countItemSourcing} for the reason `worklist.ts` gives about its own half: the
 * third sourcing state is defined in this module, so every question about it is asked
 * here. What My work needs is the same two tables narrowed by one column each —
 * `created_by_user_id` on the Quote, `user_id` on the refusal — and that column is the
 * whole of the difference between the two screens.
 *
 * **A set rather than counts, and the two folded together**, which is where this parts
 * company with `countItemSourcing`. That one keeps Quotes and refusals apart because the
 * worklist has to tell "nobody could supply this" from "nobody tried", and Sourcing
 * Overdue is exactly the difference. Here the distinction has already been made, by the
 * reader, and either answer ends their row: both are answers and only silence is not.
 *
 * It takes the client rather than a session, because the list in WeChat asks the same question
 * without one (ADR-0046).
 */
export async function answeredBy(
  itemIds: string[],
  who: { userId: string; orgId: string },
  supabase: SupabaseClient,
): Promise<Set<string>> {
  const { priced, noSupplier } = await answersBy(itemIds, who, supabase);

  return new Set([...priced, ...noSupplier]);
}

/**
 * The same person's answers with the two kept apart: which of these Items they have Quoted,
 * and which they have marked No Supplier Found. Their own rows, and nobody else's: each
 * read names the organisation as well as the person.
 */
export async function answersBy(
  itemIds: string[],
  who: { userId: string; orgId: string },
  supabase: SupabaseClient,
): Promise<{ priced: Set<string>; noSupplier: Set<string> }> {
  if (itemIds.length === 0) return { priced: new Set(), noSupplier: new Set() };

  // Independent of each other, so they go together rather than one after the other.
  const [quotes, refusals] = await Promise.all([
    everyRowAbout<{ tender_item_id: string }>(itemIds, (ids, from, to) =>
      supabase
        .from("quotes")
        .select("tender_item_id")
        .in("tender_item_id", ids)
        .eq("org_id", who.orgId)
        .eq("created_by_user_id", who.userId)
        .order("id")
        .range(from, to),
    ),
    everyRowAbout<{ tender_item_id: string }>(itemIds, (ids, from, to) =>
      supabase
        .from("no_supplier_found")
        .select("tender_item_id")
        .in("tender_item_id", ids)
        .eq("org_id", who.orgId)
        .eq("user_id", who.userId)
        // One person says it once an Item, so the Item alone settles the order.
        .order("tender_item_id")
        .range(from, to),
    ),
  ]);

  return {
    priced: new Set(quotes.map((row) => row.tender_item_id)),
    noSupplier: new Set(refusals.map((row) => row.tender_item_id)),
  };
}

/**
 * Is the caller an Assignee on this Item, and what currency is its Tender priced in?
 *
 * The Item's own Assignees, no longer the Tender's (ADR-0033): holding a different
 * Item on the same Tender does not earn a Quote on this one. Asked as one embedded
 * read rather than two: RLS turns another org's Item into no row, which is the same
 * answer as an Item deleted while the form was open, and the embed turns "not on this
 * Item" into an empty array without a second round trip.
 *
 * The Reporting Currency rides along on that same read rather than costing a round trip of
 * its own. It is two joins away from the Item and it is needed on exactly the path this
 * check already guards — a Quote about to be written — so the alternative was a second
 * query asking the same database the same question about the same row.
 *
 * `not_assignee` is a different refusal from `forbidden` on purpose. Nothing is wrong
 * with the person — Assignees enrol themselves (ADR-0004) — so the sentence a user reads
 * is one that tells them to put themselves on the Item, not one that says no.
 */
async function assigneeStanding(
  tenderItemId: string,
  caller: { id: string; orgId: string },
  supabase: ReturnType<typeof createSessionClient>,
): Promise<{ reason: QuoteProblem } | { orgId: string; reportingCurrency: string }> {
  if (!tenderItemId) return { reason: "not_found" };

  const { data } = await supabase
    .from("tender_items")
    .select(
      "id, org_id, assignees:tender_item_assignees(user_id), " +
        "tender:tenders(reporting_currency)",
    )
    .match(inOrg(caller.orgId, tenderItemId))
    .maybeSingle()
    .overrideTypes<ItemStandingDbRow, { merge: false }>();

  if (!data) return { reason: "not_found" };

  if (!data.assignees.some((row) => row.user_id === caller.id)) {
    return { reason: "not_assignee" };
  }

  // Every Item is on a Tender and the column is `not null`, so an absent embed is a row
  // RLS declined to show rather than a Tender without a currency — which is `not_found`,
  // the same answer an Item the caller cannot see gets one branch up.
  if (!data.tender) return { reason: "not_found" };

  return { orgId: data.org_id, reportingCurrency: data.tender.reporting_currency };
}

/**
 * May the caller correct this Quote, and what does correcting it need to know?
 *
 * A narrower question than {@link assigneeProblem}, and deliberately not that one. Being
 * an Assignee is what earns you the right to *enter* a Quote; changing one somebody else
 * entered is a different act.
 *
 * **Only the Assignee who sourced it, with the Tender's Owner as the override.**
 * `created_by_user_id` is
 * "sourced by" and it is load-bearing: there is deliberately no unique index on (Item,
 * supplier) because two Assignees ringing the same supplier is expected and informative
 * (ADR-0004), which makes that column the only thing distinguishing two otherwise
 * identical rows. If any Assignee could edit any Quote, the duplicate banner in the
 * comparison view would stop reporting what it claims.
 *
 * **The Org Admin is not an override.** An Org Admin has no extra visibility and no say
 * over Tenders they do not own, so there is nothing to read here about them — which is
 * why this asks only two questions and neither of them is about a role.
 *
 * One embedded read rather than three. RLS turns another org's Quote into no row, which
 * is the same answer as a Quote already deleted, and is the right answer to give.
 */
async function correctableQuote(
  quoteId: string,
  caller: { id: string; orgId: string },
  supabase: ReturnType<typeof createSessionClient>,
): Promise<{ reason: QuoteProblem } | { quote: StandingQuote }> {
  if (!quoteId) return { reason: "not_found" };

  const { data } = await supabase
    .from("quotes")
    .select(
      // Named rather than inferred: `quotes` and `tender_items` reference each other —
      // this Quote's Item, and that Item's Selected Quote — so an unqualified embed is
      // ambiguous and PostgREST refuses it, which arrives here as no row at all.
      "id, org_id, currency, quoted_at, created_by_user_id, " +
        "supplier_id, quoted_unit, match_type, alternative_product_name, tender_item_id, " +
        "item:tender_items!quotes_tender_item_id_fkey(" +
        "tender_id, org_id, tender:tenders(owner_user_id, reporting_currency))",
    )
    .match(inOrg(caller.orgId, quoteId))
    .maybeSingle()
    .overrideTypes<CorrectableQuoteDbRow, { merge: false }>();

  if (!data) return { reason: "not_found" };

  const permitted = mayCorrectQuote({
    sourcedByUserId: data.created_by_user_id,
    callerId: caller.id,
    ownerUserId: data.item?.tender?.owner_user_id ?? null,
  });

  if (!permitted) return { reason: "not_sourced_by_you" };

  return {
    quote: {
      orgId: data.org_id,
      currency: data.currency,
      // Null only when the Tender's row did not come back, which RLS cannot produce for a
      // Quote this caller can already see. Left nullable rather than defaulted, because a
      // default here would be a second answer to a question the Tender has already
      // answered — see the refusal in {@link updateQuote}.
      reportingCurrency: data.item?.tender?.reporting_currency ?? null,
      quoted_at: data.quoted_at,
      supplier_id: data.supplier_id,
      quoted_unit: data.quoted_unit,
      match_type: data.match_type,
      alternative_product_name: data.alternative_product_name,
      place: placeOf(data),
    },
  };
}

/**
 * Is this Quote there and the caller's to judge, and which Item would lose its selection by
 * it?
 *
 * Deliberately not {@link correctableQuote}: that also admits the Assignee who sourced the
 * Quote, and judging it is the Owner's alone.
 *
 * RLS shows a Quote to its sourcer and the Owner only (ADR-0044), so one that is in the caller's
 * organisation and not shown to them is somebody else's to judge, and that is what they are
 * told: an Owner who has just handed the Tender over still has the button on their screen.
 * Another org's Quote is the same answer as a deleted one, and so is one whose Tender cannot
 * be read.
 */
async function judgeableQuote(
  quoteId: string,
  caller: { id: string; orgId: string },
  supabase: ReturnType<typeof createSessionClient>,
): Promise<{ reason: QuoteProblem } | { place: ItemPlace | null }> {
  if (!quoteId) return { reason: "not_found" };

  const { data } = await supabase
    .from("quotes")
    // The embed is named for the same reason it is in `correctableQuote`: `quotes` and
    // `tender_items` reference each other, so an unqualified one is ambiguous and
    // PostgREST refuses it.
    .select(
      "tender_item_id, item:tender_items!quotes_tender_item_id_fkey(" +
        "tender_id, org_id, tender:tenders!tender_items_tender_id_fkey(owner_user_id))",
    )
    .match(inOrg(caller.orgId, quoteId))
    .maybeSingle()
    .overrideTypes<JudgeableQuoteDbRow, { merge: false }>();

  if (!data) {
    return { reason: (await quoteIsIn(caller.orgId, quoteId)) ? "not_owner" : "not_found" };
  }

  if (!data.item?.tender) return { reason: "not_found" };

  if (!ownsTender({ ownerUserId: data.item.tender.owner_user_id, callerId: caller.id })) {
    return { reason: "not_owner" };
  }

  return { place: placeOf(data) };
}

/** The Item a Quote is on, or null when the Item's own row was not shown to this caller. */
function placeOf(row: {
  tender_item_id: string;
  item: { tender_id: string; org_id: string } | null;
}): ItemPlace | null {
  return (
    row.item && {
      tenderItemId: row.tender_item_id,
      tenderId: row.item.tender_id,
      orgId: row.item.org_id,
    }
  );
}

/**
 * What to answer somebody about to take this Quote out of the running unconfirmed: that it
 * is the Selected one, that nobody could tell, or null to go ahead.
 *
 * Asked only once the caller is known to have the standing: the Tender's Owner, or the
 * Assignee whose own Quote it is. Both may be told that it is Selected.
 */
async function selectionProblem(
  quoteId: string,
  place: ItemPlace | null,
): Promise<QuoteProblem | null> {
  if (place === null) return null;

  const { data, error } = await standingDecision(place);

  if (error !== null) return "failed";

  return data?.selected_quote_id === quoteId ? "clears_selection" : null;
}

/**
 * What both write paths refuse, and the one thing only entry can.
 *
 * `currency` is null on a correction — there is no field for it there, so there is
 * nothing to check — and a string on entry, where it is checked in the position it has
 * always been checked in: before the rate is fetched, so a currency ECB does not publish
 * is refused with a sentence about the currency rather than after a round trip that could
 * not have helped.
 */
function fieldProblem(
  input: Omit<QuoteFields, "tenderItemId" | "currency">,
  currency: string | null,
): QuoteProblem | null {
  if (!input.supplierName.trim() || !input.quotedUnit.trim()) return "incomplete";

  // `Number("")` is 0, which this refuses: a Quote *is* a price, and the absence of one
  // is recorded as No Supplier Found, never as zero.
  if (!Number.isFinite(input.unitPrice) || input.unitPrice <= 0) return "invalid_price";

  if (
    input.leadTimeDays !== null &&
    (!Number.isInteger(input.leadTimeDays) || input.leadTimeDays < 0)
  ) {
    return "invalid_lead_time";
  }

  if (!isCalendarDate(input.quotedAt)) return "invalid_date";

  // THB is in the set and never fetched — it is not converted at all.
  if (currency !== null && !isConvertibleCurrency(currency)) {
    return "unsupported_currency";
  }

  // An Alternative carries the substitute's own name, in its own column. Buried in the
  // notes it is invisible to the comparison view's `QUOTED PRODUCT` column, which is the
  // one place a reviewer finds out they are being shown a different product.
  if (
    input.matchType === "alternative" &&
    !(input.alternativeProductName ?? "").trim()
  ) {
    return "alternative_unnamed";
  }

  return null;
}

function asQuote(row: QuoteDbRow, ruling: QuoteRuling | undefined): Quote {
  return {
    id: row.id,
    tenderItemId: row.tender_item_id,
    supplierId: row.supplier_id,
    // A supplier or sourcer with no name means the embed came back empty, which RLS
    // cannot produce for a Quote the caller can already see.
    supplierName: row.supplier?.name ?? "",
    // `numeric` crosses the wire as a JSON number in a type wider than these columns
    // hold. Narrowing here keeps the coercion out of every caller.
    unitPrice: Number(row.unit_price),
    currency: row.currency,
    quotedUnit: row.quoted_unit,
    unitPriceReporting: Number(row.unit_price_reporting),
    fxRateMid: Number(row.fx_rate_mid),
    fxRateApplied: Number(row.fx_rate_applied),
    fxRateAsOf: row.fx_rate_as_of,
    fxRateIsStale: row.fx_rate_is_stale,
    leadTimeDays: row.lead_time_days,
    matchType: row.match_type,
    alternativeProductName: row.alternative_product_name,
    detailNotes: row.detail_notes,
    quotedAt: row.quoted_at,
    sourcedByUserId: row.created_by_user_id,
    sourcedByName: row.sourcedBy?.name ?? "",
    ruledOut:
      ruling === undefined
        ? null
        : {
            byUserId: ruling.ruled_out_by_user_id,
            at: ruling.ruled_out_at,
            note: ruling.ruled_out_note,
          },
  };
}

/**
 * The row shapes the reads come back as, written out rather than inferred: this project
 * has no generated `Database` types, so PostgREST reports a to-one embed as an array and
 * `overrideTypes` is where the two are reconciled.
 */
type QuoteDbRow = {
  id: string;
  tender_item_id: string;
  supplier_id: string;
  unit_price: number;
  currency: string;
  quoted_unit: string;
  unit_price_reporting: number;
  fx_rate_mid: number;
  fx_rate_applied: number;
  fx_rate_as_of: string;
  fx_rate_is_stale: boolean;
  lead_time_days: number | null;
  match_type: MatchType;
  alternative_product_name: string | null;
  detail_notes: string | null;
  quoted_at: string;
  created_by_user_id: string;
  supplier: { name: string } | null;
  sourcedBy: { name: string } | null;
};

/**
 * The Quote a correction is about to overwrite, as the correction needs to know it: the two
 * fields ADR-0018's re-freeze rule turns on, the Tender's Reporting Currency that a
 * re-freeze converts into, the four that make up the offer's identity under ADR-0032, and
 * where the Quote sits.
 */
type StandingQuote = {
  orgId: string;
  place: ItemPlace | null;
  currency: string;
  /** The Tender's, stamped when it opened (ADR-0036) — never the org's setting today. */
  reportingCurrency: string | null;
  quoted_at: string;
  supplier_id: string;
  quoted_unit: string;
  match_type: MatchType;
  alternative_product_name: string | null;
};

/** What {@link correctableQuote} reads: the permission facts, and what an edit needs. */
type CorrectableQuoteDbRow = {
  id: string;
  org_id: string;
  currency: string;
  quoted_at: string;
  created_by_user_id: string;
  supplier_id: string;
  quoted_unit: string;
  match_type: MatchType;
  alternative_product_name: string | null;
  tender_item_id: string;
  item: {
    tender_id: string;
    org_id: string;
    tender: { owner_user_id: string; reporting_currency: string } | null;
  } | null;
} | null;

/** What {@link assigneeStanding} reads: who is on the Item, and what its Tender prices in. */
type ItemStandingDbRow = {
  id: string;
  org_id: string;
  assignees: { user_id: string }[];
  tender: { reporting_currency: string } | null;
};

/** What {@link judgeableQuote} reads: whether it is there, where, and whose to judge. */
type JudgeableQuoteDbRow = {
  tender_item_id: string;
  item: {
    tender_id: string;
    org_id: string;
    tender: { owner_user_id: string } | null;
  } | null;
} | null;

type NoSupplierFoundDbRow = {
  tender_item_id: string;
  user_id: string;
  note: string | null;
  created_at: string;
  user: { name: string } | null;
};

function blankToNull(value: string | null): string | null {
  const trimmed = value?.trim() ?? "";

  return trimmed === "" ? null : trimmed;
}
