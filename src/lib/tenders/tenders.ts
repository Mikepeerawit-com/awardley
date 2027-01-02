import "server-only";

import { createHash } from "node:crypto";

import { currentUser, type SessionUser } from "@/lib/auth/session";
import { isCalendarDate, todayIn } from "@/lib/calendar-date";
import {
  charactersIn,
  checkLines,
  codeKey,
  fieldLimits,
  isStorableQuantity,
  listLimits,
} from "@/lib/item-list/lines";
import { inOrg } from "@/lib/org/in-org";
import { orgSettingsOf } from "@/lib/org/org";
import { shownElsewhere } from "@/lib/org/shown-org";
import { rescheduleReminders, scheduleReminders } from "@/lib/reminders/reminders";
import type { Deadlines } from "@/lib/reminders/schedule";
import { countItemSourcing } from "@/lib/quotes/quotes";
import { everyRow, everyRowAbout, inBatches } from "@/lib/supabase/in-batches";
import { writeProblem } from "@/lib/supabase/plan-cap-refusal";
import { createServiceClient } from "@/lib/supabase/service-client";
import {
  createSessionClient,
  type SessionCookieStore,
} from "@/lib/supabase/session-client";
import { capReached } from "@/lib/plan/plan";
import { isAnnounced, isItemOutcome, tenderOutcome, type ItemOutcome } from "@/lib/tenders/outcome";
import { pricesThatGo } from "./goes-with-item";
import { lossesMark } from "./losses";
import { needsPrice } from "./next-step";
import { announceOutcome, markOf, outcomeAudience, type OutboundBoundary } from "./outcome-news";
import { itemAsSubmitted } from "./tender-form";
import { ownsTender } from "./viewer";

/**
 * Recording a Tender, its Items, and who is working it.
 *
 * Everything here reads and writes through the *session* client, so RLS is what keeps
 * one org out of another's Tenders. The checks in this file are therefore about the
 * rules RLS cannot express — a Tender always has at least one Item, the Internal Quote
 * Deadline comes first, and only the Owner may assign somebody other than themselves.
 * Under ten trusted users there is no editing gate beyond org membership: anyone who
 * can see a Tender may fix a typo in it. Who owns it, whether its Bid went out and how its
 * Items ended are the exceptions, and the database holds those too (ADR-0044).
 */

export type TenderItemFields = {
  productName: string;
  description: string | null;
  quantity: number;
  unit: string;
  /** The client's own code for the product. Left alone by an edit that does not name it. */
  materialCode?: string | null;
  /** The client's own number for the request this Item came from — per Item, because one list can hold several. */
  clientRequestNumber?: string | null;
};

export type TenderFields = {
  clientName: string;
  title: string;
  /** All four are `yyyy-mm-dd`: a deadline is a day in the org timezone, not an instant. */
  dateReceived: string;
  internalQuoteDeadline: string;
  clientSubmissionDeadline: string;
  expectedDecisionDate: string | null;
  ownerUserId: string;
  notes: string | null;
};

/**
 * Every way a write here can be refused, as a list rather than a bare union: the
 * wording lives in the message files, and a reason with none renders to the user as its
 * own key. `messages.test.ts` walks this to hold both locales to it.
 */
export const tenderProblems = [
  "forbidden",
  "other_org",
  "not_found",
  "not_owner",
  "not_owner_outcome",
  "unassignable",
  "nobody_picked",
  "someone_unassignable",
  "nothing_to_price",
  "incomplete",
  "invalid_date",
  "deadlines_out_of_order",
  "no_items",
  "invalid_quantity",
  "too_long",
  "too_many_items",
  "code_on_tender",
  "repeated_item",
  "last_item",
  "invalid_outcome",
  // The question asked before a win or a loss named other people than would be told now.
  "news_changed",
  // Decided otherwise since the page was read, there or in another tab.
  "outcome_changed",
  // The question asked before an Item is removed named other things than would go now.
  "losses_changed",
  "plan_limit",
  "failed",
  // No answer came, from the server or from the database behind it, so the save may have
  // worked. One for recording a Tender, one for adding Items to one that was there already.
  "connection_lost",
  "connection_lost_adding",
] as const;

export type TenderProblem = (typeof tenderProblems)[number];

export type TenderResult<T = Record<never, never>> =
  | ({ ok: true } & T)
  | {
      ok: false;
      reason: TenderProblem;
      /** With `code_on_tender`: the material codes that were already there. */
      codes?: string[];
    };

/** A Tender without what hangs off it — everything both reads return. */
export type TenderSummary = TenderFields & {
  id: string;
  reference: string;
  submittedAt: string | null;
  ownerName: string;
  /**
   * The Reporting Currency this Tender opened in — the organisation's answer at the
   * moment it was created, stamped by the database and never changed afterwards
   * (ADR-0036).
   *
   * On the summary rather than on the detail read alone, because it is the unit every
   * figure under this Tender is counted in: a screen that draws money without it draws
   * digits in whichever currency it happens to assume, which is the bug #176 exists to
   * remove. It rides along on the select the two reads already make, so nothing asks a
   * second question to find out what a Tender is priced in.
   */
  reportingCurrency: string;
};

/**
 * An Item as the list read carries it: enough to derive from, and nothing more.
 *
 * The Outcome rides along for the same reason it does on {@link TenderItem} — Progress
 * and both overdue conditions are readings of *all* of a Tender's Items (ADR-0001), so
 * fetching them per Tender would make the derivation depend on how many round trips the
 * caller made.
 */
export type TenderListItem = {
  id: string;
  outcome: ItemOutcome | null;
  /** Ids alone, as {@link TenderListRow.assigneeUserIds} is, and whose Item it is. */
  assigneeUserIds: string[];
};

export type TenderListRow = TenderSummary & {
  items: TenderListItem[];
  /**
   * The user ids of everybody working this Tender — ids alone, never names.
   *
   * The names are the page's to add, from the members it has already read (ADR-0045): a
   * name embedded here would come back once for every Item its person holds.
   *
   * Assignment lives on the Item (ADR-0033), so this is the union across the Tender's
   * Items — kept at the Tender level because Mine's question did not move: holding any
   * one Item of a Tender makes the Tender yours.
   */
  assigneeUserIds: string[];
};

/**
 * An Item as a reader gets it — its fields, and how it ended.
 *
 * The Outcome rides along with the Item rather than being fetched where it is shown,
 * because the Tender-level Outcome is a reading of *all* of them (ADR-0001) and a
 * per-Item read would make the derivation depend on how many round trips a caller made.
 */
export type TenderItem = { id: string } & Required<TenderItemFields> & {
    outcome: ItemOutcome | null;
    /** When it was decided. Always set with the Outcome and cleared with it. */
    outcomeAt: string | null;
    /**
     * Who is sourcing this Item, sorted {@link byNameThenId}. Empty is a state with a
     * name — Nobody Sourcing — and the screens say so rather than hiding the row
     * (ADR-0033): an Item nobody is working is the one with work outstanding on it.
     */
    assignees: { id: string; name: string }[];
  };

export type Tender = TenderSummary & {
  items: TenderItem[];
};

const tenderColumns =
  "id, reference, client_name, title, date_received, internal_quote_deadline, " +
  "client_submission_deadline, expected_decision_date, submitted_at, notes, " +
  "owner_user_id, reporting_currency";

const itemColumns =
  "id, product_name, description, quantity, unit, material_code, " +
  "client_request_number, outcome, outcome_at";

/**
 * The database shapes the two reads of a Tender and of its Items come back as, written out
 * rather than inferred. The Items are a query of their own and never an embed, because the
 * API cuts an embedded list at 1,000 rows too, and cannot be asked for the rest of it. This project has no generated `Database` types, so PostgREST's inference
 * from the select string has nothing to resolve an embed against and reports a to-one
 * join as an array. `overrideTypes` is where the two are reconciled.
 */
type OwnerEmbed = { name: string } | null;

type TenderItemDbRow = {
  id: string;
  product_name: string;
  description: string | null;
  quantity: number;
  unit: string;
  material_code: string | null;
  client_request_number: string | null;
  outcome: ItemOutcome | null;
  outcome_at: string | null;
  assignees: { user: { id: string; name: string } | null }[];
};

type TenderDbRow = {
  id: string;
  reference: string;
  client_name: string;
  title: string;
  date_received: string;
  internal_quote_deadline: string;
  client_submission_deadline: string;
  expected_decision_date: string | null;
  submitted_at: string | null;
  notes: string | null;
  owner_user_id: string;
  reporting_currency: string;
  owner: OwnerEmbed;
};

type TenderListItemDbRow = Omit<TenderListItem, "assigneeUserIds"> & {
  tender_id: string;
  ordinal: number;
  assignees: { user_id: string }[];
};

export async function createTender(
  input: TenderFields & { items: TenderItemFields[]; shownOrgId?: string },
  store: SessionCookieStore,
): Promise<TenderResult<{ tenderId: string; reference: string }>> {
  const caller = await currentUser(store);

  if (!caller) return { ok: false, reason: "forbidden" };
  if (shownElsewhere(caller, input.shownOrgId)) return { ok: false, reason: "other_org" };

  const supabase = createSessionClient(store);
  const problem =
    (await assignableProblem(input.ownerUserId, caller.orgId)) ??
    fieldProblem(input) ??
    listProblem(input.items);

  if (problem) return { ok: false, reason: problem };

  // The plan is asked after the form has been checked and before a single row is written.
  // After, because a half-filled form is not a customer who has outgrown their plan and
  // must not be told it is — `incomplete` is the sentence that gets them moving. Before,
  // because a cap refuses the *next* act (ADR-0040): a Tender inserted and then deleted
  // would burn a reference from the org's counter, and the counter never goes back.
  if (await openTenderCapReached(null, caller.orgId)) {
    return { ok: false, reason: "plan_limit" };
  }

  // `reference` is deliberately absent from the payload: a trigger issues it from the
  // org's counter, and anything sent here would be overwritten anyway.
  //
  // The id is chosen here so that a Tender whose reply was lost can still be taken back: it
  // has no Items yet, and would look saved to whoever checks the list for it.
  const id = crypto.randomUUID();
  const { data, error } = await supabase
    .from("tenders")
    .insert({
      id,
      org_id: caller.orgId,
      owner_user_id: input.ownerUserId,
      ...tenderRow(input),
    })
    .select("id, reference")
    .single();

  if (isUnconfirmed(error)) {
    await undoTender(id, caller.orgId);

    return { ok: false, reason: "connection_lost" };
  }

  if (error !== null || !data) return { ok: false, reason: writeProblem(error) };

  const { error: itemsError } = await supabase
    .from("tender_items")
    .insert(
      input.items.map((item, index) => itemRow(item, caller.orgId, data.id, index)),
    );

  if (itemsError) {
    // PostgREST has no transaction across the two inserts, and a Tender with no Items
    // is a shape the rest of the app is entitled to assume cannot exist.
    const gone = await undoTender(data.id, caller.orgId);

    return {
      ok: false,
      reason: gone && !isUnconfirmed(itemsError) ? "failed" : "connection_lost",
    };
  }

  // A Tender nobody will be reminded about is the failure this product exists to
  // prevent, and it is indistinguishable from a healthy one until the morning it is
  // too late — so it is rolled back here exactly like a Tender with no Items.
  const scheduled = await scheduleReminders(
    {
      tenderId: data.id,
      orgId: caller.orgId,
      deadlines: deadlinesOf(input),
    },
    supabase,
  );

  if (!scheduled) {
    const gone = await undoTender(data.id, caller.orgId);

    return { ok: false, reason: gone ? "failed" : "connection_lost" };
  }

  return { ok: true, tenderId: data.id, reference: data.reference };
}

/**
 * Take back a Tender this same request has just entered and could not finish, and say whether
 * it is gone.
 *
 * As the service role, because a member's own session may delete only a Tender they are the
 * Owner of, and the one entering it may have named somebody else. RLS does not stand
 * behind it, so the id must be the one this request chose for the Tender it was entering.
 *
 * Asked twice if it has to be: a Tender left behind has no Items, holds a place under the
 * plan's cap and is recorded again by the person who was told it was not saved.
 */
async function undoTender(tenderId: string, orgId: string): Promise<boolean> {
  const service = createServiceClient();

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { error } = await service
      .from("tenders")
      .delete()
      .eq("id", tenderId)
      .eq("org_id", orgId);

    if (error === null) return true;
  }

  console.warn(`Tender ${tenderId} could not be saved whole, and could not be removed.`);

  return false;
}

/**
 * May this person hand a Tender to somebody else (ADR-0044)?
 *
 * Its Owner may. So may an Org Admin once the Owner is Disabled, by their Membership here or
 * by the account, which is what `guard_tender_owner` asks. That trigger is what holds the
 * rule; this is what lets the app say so first, and leave the picker off a form it would be
 * refused on. An Owner who could not be read counts as gone, because the trigger still decides.
 */
export async function mayHandOver(
  ownerUserId: string,
  caller: Pick<SessionUser, "id" | "orgId" | "isOrgAdmin">,
): Promise<boolean> {
  if (ownerUserId === caller.id) return true;
  if (!caller.isOrgAdmin) return false;

  // Of the organisation they are an Org Admin of, whichever one is active by now (ADR-0037).
  const { data: liveOwner } = await createServiceClient()
    .from("users")
    .select("id, memberships!inner(disabled_at)")
    .eq("id", ownerUserId)
    .eq("memberships.org_id", caller.orgId)
    .is("disabled_at", null)
    .is("memberships.disabled_at", null)
    .maybeSingle();

  return liveOwner === null;
}

/**
 * Edit a Tender — and, when a deadline moves, re-date every reminder counted back from it.
 *
 * The instant is a parameter because the reschedule needs to know what day it is in the
 * org's timezone to decide whether a nudge already marked sent has become one that has
 * not happened yet (ADR-0005 rule 3, ADR-0010). A deadline pushed back that left its
 * reminders marked done takes a Tender quiet at exactly the point it has the most runway.
 *
 * No `ownerUserId` leaves the Owner as they are: it is what the form sends when it drew no
 * picker, so a Tender handed over while it was open is not handed back. A blank one is not
 * the same thing. It asks for a Tender with no Owner, and is refused.
 */
export async function updateTender(
  {
    tenderId,
    ownerUserId,
    ...input
  }: Omit<TenderFields, "ownerUserId"> & { ownerUserId?: string; tenderId: string },
  at: Date,
  store: SessionCookieStore,
): Promise<TenderResult> {
  const caller = await currentUser(store);

  if (!caller) return { ok: false, reason: "forbidden" };

  const supabase = createSessionClient(store);

  // RLS turns "another org's Tender" into no row, which is the same answer as a Tender
  // deleted while the form was open.
  const { data: existing } = await supabase
    .from("tenders")
    .select("owner_user_id")
    .match(inOrg(caller.orgId, tenderId))
    .maybeSingle();

  if (!existing) return { ok: false, reason: "not_found" };

  // Only a *change* of Owner is an assignment. Somebody leaving is exactly when their
  // Tenders get edited, and if an untouched Owner had to pass the disabled check, the
  // dates on their Tenders could not be fixed without reassigning them first.
  const newOwner = ownerUserId === existing.owner_user_id ? undefined : ownerUserId;

  // Before anything is said about who they chose: that is not their business either.
  if (newOwner !== undefined && !(await mayHandOver(existing.owner_user_id, caller))) {
    return { ok: false, reason: "not_owner" };
  }

  const problem =
    (newOwner === undefined ? null : await assignableProblem(newOwner, caller.orgId)) ??
    fieldProblem(input);

  if (problem) return { ok: false, reason: problem };

  const { data, error } = await supabase
    .from("tenders")
    // The Owner is written only when it changes, so an edit never undoes a hand-over that
    // was made since the read above.
    .update({ ...tenderRow(input), ...(newOwner !== undefined && { owner_user_id: newOwner }) })
    .eq("id", tenderId)
    .select("id, org_id");

  // The database asks both questions again (ADR-0044), and answers for whatever changed
  // since they were asked here. Nothing was saved, so the form is still there to send again.
  if (error !== null) {
    if (newOwner !== undefined && error.code === "42501") return { ok: false, reason: "not_owner" };
    if (newOwner !== undefined && error.code === "23514") {
      return { ok: false, reason: "unassignable" };
    }

    return { ok: false, reason: "failed" };
  }

  // Still checked after the write: the read above and this update are two statements,
  // and the Tender can go between them.
  if (data.length !== 1) return { ok: false, reason: "not_found" };

  const { timezone } = await orgSettingsOf(caller.orgId);
  // Unconditional rather than only when a deadline changed: the reconcile is idempotent,
  // and a comparison against the old row is one more thing to get wrong on the one path
  // whose failure is silent by construction.
  const rescheduled = await rescheduleReminders(
    { tenderId, orgId: data[0].org_id, deadlines: deadlinesOf(input) },
    todayIn(timezone, at),
    supabase,
  );

  // Reported rather than swallowed, even though the edit itself has already been written.
  // Saying "saved" here would leave the Tender quieter than its dates say, with nothing
  // on any screen contradicting it — the silent failure ADR-0005 exists to remove. The
  // reconcile states the whole schedule rather than a diff, so the retry this sends the
  // user back for is safe and lands them in the right place.
  return rescheduled ? { ok: true } : { ok: false, reason: "failed" };
}

/**
 * Add a client's list to a Tender that already exists — all of it, or none.
 *
 * Adding Items to an open Tender opens nothing, so no plan cap is asked first (ADR-0040).
 * They arrive with nobody assigned, as any Item does (ADR-0033).
 */
export async function addTenderItems(
  { tenderId, items }: { tenderId: string; items: TenderItemFields[] },
  store: SessionCookieStore,
): Promise<TenderResult<{ added: number }>> {
  const caller = await currentUser(store);

  if (!caller) return { ok: false, reason: "forbidden" };

  const problem = listProblem(items);

  if (problem) return { ok: false, reason: problem };

  const supabase = createSessionClient(store);

  // RLS turns another org's Tender into no row, and this read is what ties the two ids
  // together: the org comes from the caller, and the Tender is one that org can see.
  const { data: tender } = await supabase
    .from("tenders")
    .select("id")
    .match(inOrg(caller.orgId, tenderId))
    .maybeSingle();

  if (!tender) return { ok: false, reason: "not_found" };

  const { data: existing } = await supabase
    .from("tender_items")
    .select("ordinal, material_code")
    .eq("tender_id", tenderId);

  // Without this read there is no saying whether a code is already here, or where the
  // list goes.
  if (existing === null) return { ok: false, reason: "failed" };

  if (existing.length + items.length > listLimits.onTender) {
    return { ok: false, reason: "too_many_items" };
  }

  const taken = new Set(existing.map((item) => codeKey(item.material_code ?? "")));
  const codes = items
    .map((item) => item.materialCode ?? "")
    .filter((code) => codeKey(code) !== "" && taken.has(codeKey(code)));

  if (codes.length > 0) return { ok: false, reason: "code_on_tender", codes };

  // Items added later belong at the end of the list, not wherever the heap puts them.
  // Two adds racing can read the same last place; readers break the tie on `id`, so the
  // worst case is two Items whose order between themselves is arbitrary but stable —
  // not a list that reshuffles on every read.
  const next = Math.max(-1, ...existing.map((item) => item.ordinal)) + 1;

  // One statement, so the database keeps every row or none of them.
  const { error } = await supabase
    .from("tender_items")
    .insert(
      items.map((item, index) => itemRow(item, caller.orgId, tenderId, next + index)),
    );

  if (isUnconfirmed(error)) return { ok: false, reason: "connection_lost_adding" };

  // Items added to a decided Tender reopen it, and the database refuses that at the cap.
  // Left to it rather than asked first: one insert is the whole act, so there is nothing to
  // undo, and the answer is the same `plan_limit`.
  return error === null
    ? { ok: true, added: items.length }
    : { ok: false, reason: writeProblem(error) };
}

export async function updateTenderItem(
  { itemId, ...item }: TenderItemFields & { itemId: string },
  store: SessionCookieStore,
): Promise<TenderResult> {
  const caller = await currentUser(store);

  if (!caller) return { ok: false, reason: "forbidden" };

  const problem = itemProblem(item);

  if (problem) return { ok: false, reason: problem };

  const { data, error } = await createSessionClient(store)
    .from("tender_items")
    .update(itemFields(item))
    .eq("id", itemId)
    .select("id");

  if (error !== null) return { ok: false, reason: "failed" };

  return data.length === 1 ? { ok: true } : { ok: false, reason: "not_found" };
}

/**
 * Remove an Item, unless it is the only one left. A Tender asks for at least one
 * product by definition, so emptying it is a delete of the Tender wearing a disguise.
 *
 * `named` is what the question said would go, as `lossesMark` writes it. What goes is looked up
 * again for the same reader first, and where it differs nothing is removed. Null from a page that
 * sends none, which is then not held to it.
 */
export async function removeTenderItem(
  itemId: string,
  store: SessionCookieStore,
  named: string | null = null,
): Promise<TenderResult> {
  const caller = await currentUser(store);

  if (!caller) return { ok: false, reason: "forbidden" };

  const supabase = createSessionClient(store);

  const { data: item } = await supabase
    .from("tender_items")
    .select("id, tender_id")
    .eq("id", itemId)
    .maybeSingle();

  if (!item) return { ok: false, reason: "not_found" };

  const { data: siblings } = await supabase
    .from("tender_items")
    .select("id")
    .eq("tender_id", item.tender_id);

  if ((siblings ?? []).length <= 1) return { ok: false, reason: "last_item" };

  if (named !== null) return removeAsNamed(itemId, named, caller.id, store);

  const { error } = await supabase.from("tender_items").delete().eq("id", itemId);

  // `plan_limit` only when somebody else removed the siblings since they were read, and
  // this delete would have emptied a decided Tender.
  return error === null ? { ok: true } : { ok: false, reason: writeProblem(error) };
}

/**
 * Remove an Item if `named` is still what goes with it. What is on it is read first, and the
 * database removes it only while that is what is there: no other price, photo, picture or name. It
 * waits for a save that is under way, so nothing comes in between (`remove_item_as_seen`).
 */
async function removeAsNamed(
  itemId: string,
  named: string,
  callerId: string,
  store: SessionCookieStore,
): Promise<TenderResult> {
  const seen = await seenOn(itemId, store);

  if (seen === "unread") return { ok: false, reason: "failed" };
  if (seen === null) return { ok: false, reason: "not_found" };

  const now = await lossesNow(itemId, callerId, store);

  if (now === null) return { ok: false, reason: "failed" };
  if (now !== named) return { ok: false, reason: "losses_changed" };

  const { data: answer, error } = await createSessionClient(store).rpc("remove_item_as_seen", {
    item: itemId,
    seen: fingerprintOf(seen),
  });

  if (error !== null) return { ok: false, reason: writeProblem(error) };
  if (answer === "removed") return { ok: true };

  return { ok: false, reason: answer === "changed" ? "losses_changed" : "not_found" };
}

type SeenItem = { productName: string; ids: string[] };

/**
 * An Item's name and the id of every price, photo and picture this reader sees on it. Each list is
 * read to its end, because the database compares it with all there are. Null where there is no Item.
 */
async function seenOn(
  itemId: string,
  store: SessionCookieStore,
): Promise<SeenItem | null | "unread"> {
  const supabase = createSessionClient(store);
  const { data: item, error } = await supabase
    .from("tender_items")
    .select("product_name")
    .eq("id", itemId)
    .maybeSingle();

  if (error !== null) return "unread";
  if (item === null) return null;

  try {
    const lists = await Promise.all([
      everyRow<{ id: string }>((from, to) =>
        supabase
          .from("quotes")
          .select("id")
          .eq("tender_item_id", itemId)
          .order("id")
          .range(from, to),
      ),
      everyRow<{ id: string }>((from, to) =>
        supabase
          .from("quote_photos")
          .select("id, quotes!inner(id)")
          .eq("quotes.tender_item_id", itemId)
          .order("id")
          .range(from, to),
      ),
      everyRow<{ id: string }>((from, to) =>
        supabase
          .from("reference_images")
          .select("id")
          .eq("tender_item_id", itemId)
          .order("id")
          .range(from, to),
      ),
    ]);

    return { productName: item.product_name, ids: lists.flat().map(({ id }) => id) };
  } catch {
    return "unread";
  }
}

/**
 * Every row that was seen on an Item, and its name, as short for many as for none. The database
 * writes the same of what is there in `remove_item_as_seen`: change one, change the other.
 */
function fingerprintOf({ productName, ids }: SeenItem): string {
  return createHash("sha256")
    .update(`${ids.toSorted().join(",")}\n${productName}`)
    .digest("hex");
}

/**
 * What this reader would be told goes with an Item, were they asked now. By what they may know:
 * a colleague's answer is about their own prices, whatever else is on the Item. Null when it
 * could not be read.
 */
async function lossesNow(
  itemId: string,
  callerId: string,
  store: SessionCookieStore,
): Promise<string | null> {
  const supabase = createSessionClient(store);
  const [{ data: item }, { count, error }] = await Promise.all([
    supabase
      .from("tender_items")
      .select("product_name, tender_id, tender:tenders(owner_user_id)")
      .eq("id", itemId)
      .maybeSingle()
      .overrideTypes<
        { product_name: string; tender_id: string; tender: { owner_user_id: string } | null },
        { merge: false }
      >(),
    supabase
      .from("reference_images")
      .select("id", { count: "exact", head: true })
      .eq("tender_item_id", itemId),
  ]);

  if (!item?.tender || error !== null || count === null) return null;

  const prices = await pricesThatGo(
    { id: item.tender_id, ownerUserId: item.tender.owner_user_id, items: [{ id: itemId }] },
    [],
    callerId,
    store,
  );

  return prices === null
    ? null
    : lossesMark(item.product_name, prices.get(itemId) ?? [], count);
}

/**
 * Record that the Bid went out — or take that back.
 *
 * `submitted_at` is a **fact, not a plan**, and it is the only thing that distinguishes
 * "submitted on time" from "never submitted" once the Client Submission Deadline has
 * passed (ADR-0003). No column says a submission was missed; its absence is what says so,
 * which is why the undo exists: a submission recorded in error hides the one failure this
 * product is for, and nothing else in the data would contradict it.
 *
 * The instant is passed in rather than read here — the clock belongs to the request
 * boundary (ADR-0010), so a test can record a Bid as having gone out last Tuesday.
 *
 * The Owner is accountable for the Bid going out on time, is who the reminders reach, and is
 * the only one who may record that it did (ADR-0044). A colleague who pressed send for them
 * tells them so.
 *
 * **The first day recorded stands.** A page opened before then still offers the button, and
 * pressing it later is no second Bid: it is answered as done and the day is left alone. To
 * change the day, take it back and record it again.
 */
export async function recordSubmission(
  { tenderId, submittedAt }: { tenderId: string; submittedAt: Date | null },
  store: SessionCookieStore,
): Promise<TenderResult> {
  const caller = await currentUser(store);

  if (!caller) return { ok: false, reason: "forbidden" };

  const supabase = createSessionClient(store);
  const { data: tender, error: unread } = await supabase
    .from("tenders")
    .select("owner_user_id")
    .eq("id", tenderId)
    .maybeSingle();

  // A read that failed says nothing about whether the Tender is there.
  if (unread !== null) return { ok: false, reason: "failed" };

  // Another org's Tender and a deleted one are the same answer through RLS, and the same
  // answer is the right one to give.
  if (!tender) return { ok: false, reason: "not_found" };

  if (!ownsTender({ ownerUserId: tender.owner_user_id, callerId: caller.id })) {
    return { ok: false, reason: "not_owner_outcome" };
  }

  const write = supabase
    .from("tenders")
    .update({ submitted_at: submittedAt === null ? null : submittedAt.toISOString() })
    .eq("id", tenderId);

  // The condition is the write's own, so that two presses at once cannot both pass it.
  const { data, error } = await (
    submittedAt === null ? write : write.is("submitted_at", null)
  ).select("id");

  if (error !== null) return { ok: false, reason: outcomeWriteProblem(error) };
  if (data.length === 1) return { ok: true };
  if (submittedAt === null) return { ok: false, reason: "not_found" };

  // Nothing was written: the Bid is recorded already, or the Tender went since the read above.
  const { data: recorded, error: unreadAfter } = await supabase
    .from("tenders")
    .select("id")
    .eq("id", tenderId)
    .not("submitted_at", "is", null)
    .maybeSingle();

  if (unreadAfter !== null) return { ok: false, reason: "failed" };

  return recorded ? { ok: true } : { ok: false, reason: "not_found" };
}

/** The database asks who the Owner is again, and answers for a hand-over made since the read. */
function outcomeWriteProblem(error: { code: string }): TenderProblem {
  return error.code === "42501" ? "not_owner_outcome" : writeProblem(error);
}

/**
 * Record how one Tender Item ended — or take the decision back off it.
 *
 * **Per Item, because a client awarding half a Tender to us and half to a competitor is
 * ordinary** (ADR-0001). What the Tender as a whole came to is derived from these by
 * `tenderOutcome`, and is stored nowhere.
 *
 * **`partial` is refused here.** It is a Tender-level display state that no row may hold,
 * and the `outcome` CHECK would refuse it too — but a refusal from the database arrives
 * as a failed save with nothing to say, and this one arrives as a sentence. Anything
 * outside the four stored values is refused the same way.
 *
 * `outcome_at` moves with the Outcome and is cleared with it, which the `outcome_dated`
 * CHECK requires and which metrics like "won this month" depend on: `updated_at` is not a
 * decision date. The instant comes from the request boundary (ADR-0010).
 *
 * The Owner's alone, as {@link recordSubmission} is, and asked before anything is written or
 * announced: the news it sends cannot be taken back.
 */
export async function setItemOutcome(
  {
    itemId,
    outcome,
    decidedAt,
    told = null,
    shown,
  }: {
    itemId: string;
    /**
     * As posted. A `string` rather than an `ItemOutcome`, because what arrives from a
     * form has not earned the narrower type — and a signature that claimed it had would
     * make `invalid_outcome` a refusal of something the caller had already promised
     * could not happen.
     */
    outcome: string | null;
    /** Ignored when the Outcome is being taken back off: there is no decision to date. */
    decidedAt: Date;
    /**
     * Whom and which Item the question named, as `newsMark` writes it. Null from a page that
     * sends none, which is then not held to it. It decides nothing about who may save.
     */
    told?: string | null;
    /**
     * The Outcome the page showed when this one was picked, as posted. Where another one is
     * saved by now nothing is written, and nobody is told twice. Undefined from a page that
     * sends none.
     */
    shown?: string | null;
  },
  store: SessionCookieStore,
  /** Both outbound transports, injected so a test can stand at them (ADR-0012, ADR-0034). */
  outbound: OutboundBoundary = {},
): Promise<TenderResult> {
  const caller = await currentUser(store);

  if (!caller) return { ok: false, reason: "forbidden" };

  if (outcome !== null && !isItemOutcome(outcome)) {
    return { ok: false, reason: "invalid_outcome" };
  }

  const supabase = createSessionClient(store);
  const { data: item, error: unread } = await supabase
    .from("tender_items")
    .select(
      "product_name, outcome, org_id, tender_id, tender:tenders(owner_user_id)",
    )
    .eq("id", itemId)
    .maybeSingle()
    .overrideTypes<
      {
        product_name: string;
        outcome: ItemOutcome | null;
        org_id: string;
        tender_id: string;
        tender: { owner_user_id: string } | null;
      },
      { merge: false }
    >();

  // A read that failed says nothing about whether the Item is there.
  if (unread !== null) return { ok: false, reason: "failed" };

  // Another org's Item and a deleted one are the same answer through RLS, and the same
  // answer is the right one to give.
  if (!item?.tender) return { ok: false, reason: "not_found" };

  if (!ownsTender({ ownerUserId: item.tender.owner_user_id, callerId: caller.id })) {
    return { ok: false, reason: "not_owner_outcome" };
  }

  if (shown !== undefined && shown !== item.outcome) {
    return { ok: false, reason: "outcome_changed" };
  }

  // Recording the Outcome an Item already has is not a decision, and must not re-date the
  // one that was really taken. `outcome_at` is what "won this month" is counted on, so a
  // save that changed nothing would quietly move a January win into August.
  if (item.outcome === outcome) return { ok: true };

  // **Taking an Outcome back off can open a Tender, and an opened Tender is an addition.**
  // The equality above has already settled the rest: reaching here with `null` means the
  // Item is decided today and is about to stop being, which is the only move in this
  // function that can raise the org's count of open Tenders. Recording an Outcome only
  // ever lowers it, and is refused by nothing here however far over a cap the org is —
  // a plan that stopped somebody closing work would hold their data hostage, which is the
  // opposite of what "a cap refuses the next act and never destroys data" means.
  if (outcome === null && (await reopeningCapReached(item.tender_id, item.org_id, supabase))) {
    return { ok: false, reason: "plan_limit" };
  }

  // Asked last before the write: a price, a colleague, a group or a name that came since the page
  // was read makes it another question, and what is sent cannot be taken back.
  const audience = isAnnounced(outcome)
    ? await outcomeAudience({ itemId, productName: item.product_name }, item.org_id)
    : null;

  if (isAnnounced(outcome)) {
    if (audience === null) return { ok: false, reason: "failed" };
    if (told !== null && markOf(audience) !== told) return { ok: false, reason: "news_changed" };
  }

  const update = supabase
    .from("tender_items")
    .update({
      outcome,
      outcome_at: outcome === null ? null : decidedAt.toISOString(),
    })
    .eq("id", itemId);
  // What was asked about is the Item by the name that was read.
  const write =
    audience !== null && told !== null ? update.eq("product_name", item.product_name) : update;
  // Only over the Outcome that was read: of two saves at once one writes, and one finds nothing.
  const { data, error } = await (
    item.outcome === null ? write.is("outcome", null) : write.eq("outcome", item.outcome)
  ).select("id");

  if (error !== null) return { ok: false, reason: outcomeWriteProblem(error) };

  // The read above and this update are two statements, and the Item can be decided, renamed
  // or go between them.
  if (data.length !== 1) {
    const { data: still, error: unknown } = await supabase
      .from("tender_items")
      .select("outcome")
      .eq("id", itemId)
      .maybeSingle();

    if (unknown !== null) return { ok: false, reason: "failed" };
    if (still === null) return { ok: false, reason: "not_found" };

    return {
      ok: false,
      reason: still.outcome === item.outcome ? "news_changed" : "outcome_changed",
    };
  }

  // Only `won` and `lost` are news, and only once: the equality check above has already
  // turned re-recording the same Outcome into a no-op, and the write went over the Outcome
  // read there, so this cannot post twice for one decision. The announcement is best effort and never fails the write — see
  // `./outcome-news.ts` for why that is the opposite call from the reminder schedule.
  if (isAnnounced(outcome) && audience !== null) {
    await announceOutcome({ itemId, outcome, audience }, outbound);
  }

  return { ok: true };
}

/**
 * Adding yourself to an Item is not a request anyone has to approve — it is how you
 * enrol in that Item's reminders before you start ringing suppliers (ADR-0004's rule,
 * re-resolved against the Item by ADR-0033). Adding or removing *somebody else* is the
 * Owner's call.
 */
export async function addAssignee(
  { tenderItemId, userId }: { tenderItemId: string; userId: string },
  store: SessionCookieStore,
): Promise<TenderResult> {
  const caller = await currentUser(store);

  if (!caller) return { ok: false, reason: "forbidden" };

  const supabase = createSessionClient(store);
  const problem =
    (await standingProblem({ tenderItemId, userId }, caller, supabase)) ??
    // Only on the way in. Taking a Disabled colleague *off* an Item has to keep
    // working — that is exactly when somebody wants to.
    (await assignableProblem(userId, caller.orgId));

  if (problem) return { ok: false, reason: problem };

  const { error } = await supabase
    .from("tender_item_assignees")
    // Idempotent on purpose: two people pressing "add me" is not a conflict to report.
    .upsert(
      { tender_item_id: tenderItemId, user_id: userId, org_id: caller.orgId },
      { onConflict: "tender_item_id,user_id", ignoreDuplicates: true },
    );

  return error === null ? { ok: true } : { ok: false, reason: "failed" };
}

/**
 * The same people on every Item of a Tender that has no price yet, for its Owner. It only adds.
 *
 * Which Items those are is read here, at the moment of saving, and never taken from the page:
 * one added since gets the people too, and one priced since does not. `added` is what was new:
 * how many people, and on how many Items. One statement for all of it, so that either all of it is saved or nothing is.
 */
export async function addAssigneesToUnpriced(
  { tenderId, userIds }: { tenderId: string; userIds: string[] },
  store: SessionCookieStore,
): Promise<TenderResult<{ added: { people: number; items: number } }>> {
  const caller = await currentUser(store);

  if (!caller) return { ok: false, reason: "forbidden" };

  const supabase = createSessionClient(store);
  const { data: tender, error: unread } = await supabase
    .from("tenders")
    .select("owner_user_id, submitted_at")
    .match(inOrg(caller.orgId, tenderId))
    .maybeSingle();

  if (unread !== null) return { ok: false, reason: "failed" };
  if (!tender) return { ok: false, reason: "not_found" };

  if (!ownsTender({ ownerUserId: tender.owner_user_id, callerId: caller.id })) {
    return { ok: false, reason: "forbidden" };
  }

  const people = [...new Set(userIds)];

  if (people.length === 0) return { ok: false, reason: "nobody_picked" };

  const problem = await assignableProblem(people, caller.orgId);

  if (problem !== null) {
    return { ok: false, reason: problem === "failed" ? "failed" : "someone_unassignable" };
  }

  const items = await everyRow<{ id: string; outcome: ItemOutcome | null }>((from, to) =>
    supabase
      .from("tender_items")
      .select("id, outcome")
      .eq("tender_id", tenderId)
      .order("id")
      .range(from, to),
  );
  const answers = await countItemSourcing(
    items.map((item) => item.id),
    store,
  );
  const unpriced = items.filter(({ id, outcome }) =>
    needsPrice(tender.submitted_at, {
      outcome,
      priced: (answers.get(id)?.quoteCount ?? 0) > 0,
      noSupplier: (answers.get(id)?.noSupplierFoundCount ?? 0) > 0,
    }),
  );

  if (unpriced.length === 0) return { ok: false, reason: "nothing_to_price" };

  // What comes back are the rows that were not there before.
  const { data: rows, error } = await supabase
    .from("tender_item_assignees")
    .upsert(
      unpriced.flatMap(({ id }) =>
        people.map((userId) => ({ tender_item_id: id, user_id: userId, org_id: caller.orgId })),
      ),
      { onConflict: "tender_item_id,user_id", ignoreDuplicates: true },
    )
    .select("tender_item_id, user_id");

  if (error !== null) return { ok: false, reason: "failed" };

  return {
    ok: true,
    added: {
      people: new Set(rows.map((row) => row.user_id)).size,
      items: new Set(rows.map((row) => row.tender_item_id)).size,
    },
  };
}

export async function removeAssignee(
  { tenderItemId, userId }: { tenderItemId: string; userId: string },
  store: SessionCookieStore,
): Promise<TenderResult> {
  const caller = await currentUser(store);

  if (!caller) return { ok: false, reason: "forbidden" };

  const supabase = createSessionClient(store);
  const problem = await standingProblem({ tenderItemId, userId }, caller, supabase);

  if (problem) return { ok: false, reason: problem };

  const { error } = await supabase
    .from("tender_item_assignees")
    .delete()
    .eq("tender_item_id", tenderItemId)
    .eq("user_id", userId);

  return error === null ? { ok: true } : { ok: false, reason: "failed" };
}

/**
 * Every Tender `orgId`, the caller's own org, has, soonest Client Submission Deadline first, and
 * ties on that date broken rather than left to the heap.
 *
 * A plain list, and deliberately so: the worklist blocks that decide what a Tender is
 * *doing* need the Quotes and the No Supplier Found records they are derived from, which
 * are two more reads. `@/lib/tenders/worklist` is where that assembly lives, over this.
 */
export async function listTenders(
  orgId: string,
  store: SessionCookieStore,
): Promise<TenderListRow[]> {
  // Signed out is an empty list rather than a read that fails.
  if (!(await currentUser(store))) return [];

  const supabase = createSessionClient(store);
  const rows = await everyRow<TenderDbRow>((from, to) =>
    supabase
      .from("tenders")
      .select(`${tenderColumns}, owner:users!tenders_owner_user_id_fkey(name)`)
      .eq("org_id", orgId)
      // The reader's screen states two dates on every row, and the client's is only the
      // first of them: two Tenders due to the client on the same day are told apart by
      // which one the office has to finish pricing first. `id` is not a fact about any
      // screen — it is the last resort that keeps a list whose every date matches from
      // reordering itself between two reads.
      .order("client_submission_deadline")
      .order("internal_quote_deadline")
      .order("id")
      .range(from, to)
      .overrideTypes<TenderDbRow[], { merge: false }>(),
  );
  const items = await everyRowAbout<TenderListItemDbRow>(
    rows.map((row) => row.id),
    (ids, from, to) =>
      supabase
        .from("tender_items")
        .select("id, tender_id, ordinal, outcome, assignees:tender_item_assignees(user_id)")
        .in("tender_id", ids)
        .order("id")
        .range(from, to)
        .overrideTypes<TenderListItemDbRow[], { merge: false }>(),
  );
  const byTender = new Map<string, TenderListItemDbRow[]>(rows.map((row) => [row.id, []]));

  for (const item of items) byTender.get(item.tender_id)?.push(item);

  return rows.map((row) => {
    // Read in the order of their ids, which is what pages safely, and handed over in the
    // order the client gave them, which is what "the first one" means on a screen.
    const itsItems = (byTender.get(row.id) ?? []).sort((a, b) => a.ordinal - b.ordinal);

    return {
      ...tenderSummary(row),
      items: itsItems.map(({ id, outcome, assignees }) => ({
        id,
        outcome,
        assigneeUserIds: assignees.map((assignee) => assignee.user_id),
      })),
      // The union, deduplicated: under competing the same person holds every Item, and
      // Mine asks about them once.
      assigneeUserIds: [
        ...new Set(
          itsItems.flatMap((item) => item.assignees.map((assignee) => assignee.user_id)),
        ),
      ],
    };
  });
}

/**
 * The day each of these Tenders was decided: when its last Outcome was recorded. The list puts
 * every finished Tender in this order, and says the day only to its Owner.
 */
export async function decidedAt(
  tenderIds: string[],
  store: SessionCookieStore,
): Promise<Map<string, string>> {
  const supabase = createSessionClient(store);
  const rows = await everyRowAbout<{ tender_id: string; outcome_at: string | null }>(
    tenderIds,
    (ids, from, to) =>
      supabase
        .from("tender_items")
        .select("tender_id, outcome_at")
        .in("tender_id", ids)
        .order("id")
        .range(from, to),
  );
  const last = new Map<string, string>();

  for (const { tender_id, outcome_at } of rows) {
    if (outcome_at === null) continue;

    const known = last.get(tender_id);
    if (known === undefined || new Date(known) < new Date(outcome_at)) {
      last.set(tender_id, outcome_at);
    }
  }

  return last;
}

/**
 * One of this organisation's Tenders with its Items and their Assignees, or null if it is not
 * one or the caller cannot see it. `orgId` is the caller's own, see {@link inOrg}.
 */
export async function getTender(
  tenderId: string,
  orgId: string,
  store: SessionCookieStore,
): Promise<Tender | null> {
  const supabase = createSessionClient(store);
  const { data } = await supabase
    .from("tenders")
    .select(`${tenderColumns}, owner:users!tenders_owner_user_id_fkey(name)`)
    .match(inOrg(orgId, tenderId))
    .maybeSingle()
    .overrideTypes<TenderDbRow, { merge: false }>();

  if (!data) return null;

  // After the Tender rather than beside it: a mistyped address is answered above, as no
  // Tender, before it can be a read of Items that fails.
  const items = await everyRow<TenderItemDbRow>((from, to) =>
    supabase
      .from("tender_items")
      .select(`${itemColumns}, assignees:tender_item_assignees(user:users(id, name))`)
      .eq("tender_id", tenderId)
      // `ordinal` is the order the Items were typed in; `id` only breaks a tie between two
      // that were added concurrently, so the list is never arbitrary twice running.
      .order("ordinal")
      .order("id")
      .range(from, to)
      .overrideTypes<TenderItemDbRow[], { merge: false }>(),
  );

  return {
    ...tenderSummary(data),
    items: items.map((item) => ({
      id: item.id,
      productName: item.product_name,
      description: item.description,
      // `numeric` crosses the wire as a JSON number, but a wider one than `quantity`
      // will ever hold. Narrowing here keeps the coercion out of every caller.
      quantity: Number(item.quantity),
      unit: item.unit,
      materialCode: item.material_code,
      clientRequestNumber: item.client_request_number,
      outcome: item.outcome,
      outcomeAt: item.outcome_at,
      assignees: item.assignees
        .map((row) => row.user)
        .filter((user) => user !== null)
        .sort(byNameThenId),
    })),
  };
}

/**
 * The order Assignees are read in: by name, and by `id` where two share one.
 *
 * The embed this sorts comes back in no order at all, so this comparator is the whole of
 * the list's order — and `localeCompare` calls two colleagues who share a name equal,
 * which a stable sort settles by handing back the heap. `id` is the last resort behind
 * the name, as it is for the Items above.
 *
 * Exported because it is a rule rather than a step, and a rule has to be checkable. The
 * database cannot answer for this one: an untiebroken read of `tender_item_assignees`
 * returns ascending `user_id` or heap order depending on which plan Postgres picks that
 * morning, so a test that removed the `id` key and watched the read went green 11 times
 * in 25 (#105). Here the failing case is a two-line array, and it fails every time.
 */
export function byNameThenId(
  a: { id: string; name: string },
  b: { id: string; name: string },
): number {
  return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
}

/**
 * Whether a write may have been carried out although it came back as an error.
 *
 * The client resolves a lost reply instead of throwing, and a gateway that gave up waiting
 * answers for the database. Neither carries the code a real refusal always has. The two
 * codes named are PostgREST and Postgres saying the connection between them was lost.
 */
function isUnconfirmed(error: { code?: string } | null): boolean {
  return error !== null && (!error.code || /^(PGRST001|08)/.test(error.code));
}

/** snake_case off the wire to the camelCase the app speaks, in one place for both reads. */
function tenderSummary(row: TenderDbRow): TenderSummary {
  return {
    id: row.id,
    reference: row.reference,
    clientName: row.client_name,
    title: row.title,
    dateReceived: row.date_received,
    internalQuoteDeadline: row.internal_quote_deadline,
    clientSubmissionDeadline: row.client_submission_deadline,
    expectedDecisionDate: row.expected_decision_date,
    submittedAt: row.submitted_at,
    notes: row.notes,
    ownerUserId: row.owner_user_id,
    reportingCurrency: row.reporting_currency,
    // An Owner with no name means the embed came back empty, which RLS cannot produce
    // for a Tender the caller can already see.
    ownerName: row.owner?.name ?? "",
  };
}

function tenderRow(input: Omit<TenderFields, "ownerUserId">) {
  return {
    client_name: input.clientName.trim(),
    title: input.title.trim(),
    date_received: input.dateReceived,
    internal_quote_deadline: input.internalQuoteDeadline,
    client_submission_deadline: input.clientSubmissionDeadline,
    expected_decision_date: blankToNull(input.expectedDecisionDate),
    notes: blankToNull(input.notes),
  };
}

function itemFields(item: TenderItemFields) {
  return {
    product_name: item.productName.trim(),
    description: blankToNull(item.description),
    quantity: item.quantity,
    unit: item.unit.trim(),
    // `undefined` is not sent at all, so an edit that says nothing about a code leaves
    // the one that is there; blank is the instruction to take it off.
    material_code: optional(item.materialCode),
    client_request_number: optional(item.clientRequestNumber),
  };
}

function optional(value: string | null | undefined): string | null | undefined {
  return value === undefined ? undefined : blankToNull(value);
}

function itemRow(
  item: TenderItemFields,
  orgId: string,
  tenderId: string,
  ordinal: number,
) {
  return { org_id: orgId, tender_id: tenderId, ordinal, ...itemFields(item) };
}

/**
 * Has the caller the standing to change who is on this Item?
 *
 * Adding or removing *yourself* asks nobody: ADR-0004 makes self-assignment the step
 * that enrols you in the Item's reminders, and its mirror has to exist or "add me"
 * becomes a decision you cannot take back. Doing it to somebody else is the Owner's —
 * the Item's Tender's Owner, resolved here rather than handed in, so the rule cannot
 * be asked about one Tender and applied to another's Item.
 */
async function standingProblem(
  { tenderItemId, userId }: { tenderItemId: string; userId: string },
  caller: Pick<SessionUser, "id" | "orgId">,
  supabase: ReturnType<typeof createSessionClient>,
): Promise<TenderProblem | null> {
  const { data: item } = await supabase
    .from("tender_items")
    .select("id, tender:tenders(owner_user_id)")
    .match(inOrg(caller.orgId, tenderItemId))
    .maybeSingle()
    .overrideTypes<
      { id: string; tender: { owner_user_id: string } | null },
      { merge: false }
    >();

  if (!item?.tender) return "not_found";

  return userId === caller.id || item.tender.owner_user_id === caller.id
    ? null
    : "forbidden";
}

/**
 * Can this person be given a Tender — as its Owner, or as an Assignee? Of several, can each?
 *
 * Asked of `orgId`, which is the caller's own and the organisation the save writes to, so
 * "no such person" and "somebody else's colleague" are the same answer, which is the answer
 * we want to give either way. Not of whichever organisation is active at that moment
 * (ADR-0037): being live in the other one says nothing about this one.
 *
 * A live Membership has to be checked here and not only in the pickers. A Disabled
 * colleague still has a Membership, so a posted id would otherwise hand a Tender to somebody
 * who reads nothing and can act on none of it. `users.disabled_at` is not what Disabling
 * writes and is not consulted.
 *
 * The refusal is `unassignable`, never `not_found`: what is missing is the *person*, and
 * on /tenders/new there is no Tender to report as gone. The two share a shape and cannot
 * share a sentence. A read that failed says nothing about the person, and is `failed`.
 */
async function assignableProblem(
  people: string | string[],
  orgId: string,
): Promise<TenderProblem | null> {
  const userIds = [people].flat();

  if (userIds.some((userId) => !userId)) return "incomplete";

  const service = createServiceClient();
  let isUnread = false;
  const live = await inBatches(userIds, async (some) => {
    const { data, error } = await service
      .from("memberships")
      .select("user_id")
      .in("user_id", some)
      .eq("org_id", orgId)
      .is("disabled_at", null)
      .eq("is_accountant", false);

    // An id that is no uuid is an answer too: there is no such person.
    if (error !== null && error.code !== "22P02") isUnread = true;

    return data ?? [];
  });

  if (isUnread) return "failed";

  return live.length === userIds.length ? null : "unassignable";
}

/**
 * Would one more open Tender put this organisation over its plan (ADR-0040)?
 *
 * **Counted, never stored.** "Open" here is exactly what the Tender list means by it —
 * `tenderOutcome(items) === null`, no Outcome recorded — so the cap and the screens are
 * reading the same rows and can never disagree about which Tenders are open. A column on
 * `orgs` holding the total would be a second answer to a question the Items already
 * answer, and the first thing that would drift the day somebody deleted a Tender in the
 * dashboard.
 *
 * The plan and the count are both read for `orgId`, the organisation the Tender is or will be
 * in, with the org filtered by hand: the Active Org can change between two reads (ADR-0037),
 * and a cap held against another organisation's Tenders answers nothing.
 *
 * `exceptTenderId` is the one the caller is about to change — left out because the
 * question is what the org will hold *afterwards*, and a Tender being reopened must not
 * be counted once in the total and once again as the addition.
 */
async function openTenderCapReached(
  exceptTenderId: string | null,
  orgId: string,
): Promise<boolean> {
  const { plan } = await orgSettingsOf(orgId);

  // Asked before the count, because an uncapped plan has no count to take: the free
  // tier's figure is a row and `null` is how that row says "no cap" (ADR-0040), so most
  // organisations pay nothing for this check at all.
  if (plan.openTenderCap === null) return false;

  const { data } = await createServiceClient()
    .from("tenders")
    .select("id, items:tender_items(outcome)")
    .eq("org_id", orgId)
    .overrideTypes<
      { id: string; items: { outcome: ItemOutcome | null }[] }[],
      { merge: false }
    >();

  // A read that failed is answered as the cap being reached, not as nothing being open:
  // every plan check fails closed (ADR-0040, `noPlan`), because a count that failed open
  // is a cap nobody can tell from a lifted one. The Membership and photo counts make the
  // same call.
  if (data === null) return true;

  const open = data.filter(
    (row) => row.id !== exceptTenderId && tenderOutcome(row.items) === null,
  );

  return capReached(plan.openTenderCap, open.length);
}

/**
 * Would clearing an Outcome on this Tender open one more than the plan allows?
 *
 * Two questions in order, and the order is what keeps the refusal honest. **Is the Tender
 * closed today?** Only a closed one is opened by this, and a Tender still half out with
 * the client is already counted among the org's open ones — clearing an Item on it adds
 * nothing, and an organisation sitting on its cap has to stay able to correct a typo.
 * Then, and only then, the cap.
 *
 * An unreadable Item list is refused, like every other plan read that fails (ADR-0040).
 * The lenient direction was considered — the act is somebody undoing a decision they
 * recorded by mistake, and the overshoot would be one — and refused, because a check
 * that fails open is a cap nobody can tell from a lifted one, and one rule everywhere is
 * worth more than a kinder sentence on a read that fails almost never.
 */
async function reopeningCapReached(
  tenderId: string,
  orgId: string,
  supabase: ReturnType<typeof createSessionClient>,
): Promise<boolean> {
  const { data: items } = await supabase
    .from("tender_items")
    .select("outcome")
    .eq("tender_id", tenderId)
    .overrideTypes<{ outcome: ItemOutcome | null }[], { merge: false }>();

  // Unreadable siblings fail closed like every other plan read (ADR-0040): the act is
  // undoing a mistake, but a check that cannot tell whether it reopens anything is a
  // check that has not been made.
  if (items === null) return true;

  if (tenderOutcome(items) === null) return false;

  return openTenderCapReached(tenderId, orgId);
}

/**
 * The dates the schedule is built from, with the optional one normalised.
 *
 * An expected decision date that arrives blank is the Owner *not* asking to be chased,
 * and `""` is not that — it is a date the schedule would try to count from. The same
 * `blankToNull` the row write uses, so what is stored and what is scheduled can never
 * disagree about whether the chase is on.
 */
function deadlinesOf(input: Omit<TenderFields, "ownerUserId">): Deadlines {
  return {
    internalQuoteDeadline: input.internalQuoteDeadline,
    clientSubmissionDeadline: input.clientSubmissionDeadline,
    expectedDecisionDate: blankToNull(input.expectedDecisionDate),
  };
}

function fieldProblem(input: Omit<TenderFields, "ownerUserId">): TenderProblem | null {
  if (!input.clientName.trim() || !input.title.trim()) return "incomplete";

  const dates = [
    input.dateReceived,
    input.internalQuoteDeadline,
    input.clientSubmissionDeadline,
    ...(blankToNull(input.expectedDecisionDate) === null ? [] : [input.expectedDecisionDate!]),
  ];

  if (!dates.every(isCalendarDate)) return "invalid_date";

  // The Internal Quote Deadline exists so the team can pick what to Bid *before* the Bid
  // goes out. Behind the submission deadline it chases nobody, and the Tender reads as
  // healthy right up to the day it is lost.
  if (input.internalQuoteDeadline > input.clientSubmissionDeadline) {
    return "deadlines_out_of_order";
  }

  return null;
}

/**
 * Whether a list may be saved, asked again here because a Server Action is a public
 * endpoint. The first line that fails fails all of them.
 */
function listProblem(items: TenderItemFields[]): TenderProblem | null {
  if (items.length === 0) return "no_items";
  if (items.length > listLimits.lines) return "too_many_items";

  for (const item of items) {
    const problem = itemProblem(item);

    if (problem) return problem;
  }

  const lines = items.map(itemAsSubmitted);

  if (charactersIn(lines) > listLimits.characters) return "too_long";

  const problems = new Set(checkLines(lines).flat());

  if (problems.has("too_long")) return "too_long";

  return problems.has("repeated_line") ? "repeated_item" : null;
}

function itemProblem(item: TenderItemFields): TenderProblem | null {
  if (!item.productName.trim() || !item.unit.trim()) return "incomplete";
  // The column keeps three decimals and would round a fourth away without a word.
  if (!isStorableQuantity(item.quantity)) return "invalid_quantity";

  if (
    (item.materialCode ?? "").length > fieldLimits.materialCode ||
    (item.clientRequestNumber ?? "").length > fieldLimits.clientRequestNumber
  ) {
    return "too_long";
  }

  return null;
}

function blankToNull(value: string | null): string | null {
  const trimmed = value?.trim() ?? "";

  return trimmed === "" ? null : trimmed;
}
