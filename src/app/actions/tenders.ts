"use server";

import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

import { postedShownOrg } from "@/lib/org/posted-shown-org";
import { runInstantFromHeaders } from "@/lib/run-instant";

import {
  postedList,
  postedOwner,
  refused,
  submittedItems,
  submittedTender,
  type Submitted,
  type TenderFormState,
} from "@/lib/tenders/tender-form";
import {
  addAssignee,
  addAssigneesToUnpriced,
  addTenderItems,
  createTender,
  recordSubmission,
  removeAssignee,
  removeTenderItem,
  setItemOutcome,
  updateTender,
  updateTenderItem,
  type TenderFields,
  type TenderItemFields,
  type TenderProblem,
} from "@/lib/tenders/tenders";

/**
 * The request boundary for Tenders. `cookies()` is resolved here and handed down, so
 * everything under `@/lib/tenders` is reachable from a test without a Next request
 * context — the same shape as the auth actions and as ADR-0010's run instant.
 *
 * Every refusal of a plain form carries back what was typed. React resets an uncontrolled form on every
 * function-action submit, refused ones included, restoring each input from its
 * `defaultValue` — so a refusal that returns only a reason is a refusal that empties the
 * form it is complaining about.
 */

export type { TenderFormState };

export async function createTenderAction(
  _previous: TenderFormState,
  formData: FormData,
): Promise<TenderFormState> {
  const items = postedList(formData);

  if (items === null) return refused("failed", {});

  const result = await createTender(
    { ...tenderFields(formData), items, shownOrgId: postedShownOrg(formData) },
    await cookies(),
  );

  // The reason alone. The record screen holds everything typed on it itself — the list
  // came out of a file or a paste, and there is no form reset for it to survive.
  if (!result.ok) {
    // The menu still names the organisation this form was drawn for. Drawn again, it offers
    // the way back to it.
    if (result.reason === "other_org") revalidatePath("/", "layout");

    return refused(result.reason, {});
  }

  revalidatePath("/tenders");

  redirect(`/tenders/${result.tenderId}`);
}

export async function updateTenderAction(
  _previous: TenderFormState,
  formData: FormData,
): Promise<TenderFormState> {
  const tenderId = text(formData, "tenderId");
  const result = await updateTender(
    { ...tenderFields(formData), tenderId, ownerUserId: postedOwner(formData) },
    // A deadline moved here re-dates every reminder counted back from it, and whether a
    // nudge already marked sent is un-sent by the move is a question about today.
    runInstantFromHeaders(await headers()),
    await cookies(),
  );

  if (!result.ok) return refused(result.reason, { tender: submittedTender(formData) });

  revalidatePath("/tenders");

  redirect(`/tenders/${tenderId}`);
}

/** The list box on a Tender that already exists. Every line of it is saved, or none. */
export async function addTenderItemsAction(
  _previous: TenderFormState,
  formData: FormData,
): Promise<TenderFormState> {
  const tenderId = text(formData, "tenderId");
  const items = postedList(formData);

  if (items === null) return refused("failed", {});

  const result = await addTenderItems({ tenderId, items }, await cookies());

  if (!result.ok) return { ...refused(result.reason, {}), takenCodes: result.codes };

  return { ...afterTenderWrite(result, tenderId), added: result.added };
}

export async function updateTenderItemAction(
  _previous: TenderFormState,
  formData: FormData,
): Promise<TenderFormState> {
  const result = await updateTenderItem(
    { itemId: text(formData, "itemId"), ...itemAt(formData, 0) },
    await cookies(),
  );

  return afterTenderWrite(result, text(formData, "tenderId"), {
    items: submittedItems(formData),
  });
}

export async function removeTenderItemAction(
  _previous: TenderFormState,
  formData: FormData,
): Promise<TenderFormState> {
  const tenderId = text(formData, "tenderId");
  const named = formData.get("named");
  const result = await removeTenderItem(
    text(formData, "itemId"),
    await cookies(),
    typeof named === "string" ? named : null,
  );

  // The page is read again, so that the question stands there with what goes now.
  if (!result.ok && result.reason === "losses_changed") {
    revalidatePath(`/tenders/${tenderId}`, "layout");
  }

  return afterTenderWrite(result, tenderId);
}

/**
 * Assignment is per Item (ADR-0033), so the write takes `itemId` — `tenderId` still
 * rides along, because what has to be revalidated is the Tender's subtree and the
 * module deliberately resolves the Item's Tender itself rather than trusting a posted
 * pairing.
 */
export async function addAssigneeAction(
  _previous: TenderFormState,
  formData: FormData,
): Promise<TenderFormState> {
  const result = await addAssignee(
    { tenderItemId: text(formData, "itemId"), userId: text(formData, "userId") },
    await cookies(),
  );

  return afterTenderWrite(result, text(formData, "tenderId"));
}

/** The people ticked, on every Item with no price yet. Which Items those are is not posted. */
export async function addAssigneesToUnpricedAction(
  _previous: { error?: TenderProblem },
  formData: FormData,
): Promise<{ error?: TenderProblem; added?: { people: number; items: number } }> {
  const tenderId = text(formData, "tenderId");
  const result = await addAssigneesToUnpriced(
    { tenderId, userIds: formData.getAll("userId").map(String) },
    await cookies(),
  );
  const { error } = afterTenderWrite(result, tenderId);

  return result.ok ? { added: result.added } : { error };
}

export async function removeAssigneeAction(
  _previous: TenderFormState,
  formData: FormData,
): Promise<TenderFormState> {
  const result = await removeAssignee(
    { tenderItemId: text(formData, "itemId"), userId: text(formData, "userId") },
    await cookies(),
  );

  return afterTenderWrite(result, text(formData, "tenderId"));
}

/**
 * The Bid went out.
 *
 * The instant is resolved here, at the request boundary, and passed down (ADR-0010) —
 * `submitted_at` is a fact about when something happened, and a clock read further in
 * would put the moment out of reach of any test.
 */
export async function recordSubmissionAction(
  _previous: TenderFormState,
  formData: FormData,
): Promise<TenderFormState> {
  const tenderId = text(formData, "tenderId");
  const result = await recordSubmission(
    { tenderId, submittedAt: runInstantFromHeaders(await headers()) },
    await cookies(),
  );

  return afterTenderWrite(result, tenderId);
}

/**
 * It did not, after all.
 *
 * The undo is not a nicety: nothing in the data contradicts a submission recorded in
 * error, and its presence is the only thing standing between a Tender and being reported
 * as Submission Missed.
 */
export async function clearSubmissionAction(
  _previous: TenderFormState,
  formData: FormData,
): Promise<TenderFormState> {
  const tenderId = text(formData, "tenderId");
  const result = await recordSubmission({ tenderId, submittedAt: null }, await cookies());

  return afterTenderWrite(result, tenderId);
}

/**
 * How one Tender Item ended, as the picker posted it.
 *
 * An empty field is "not decided yet" and clears both columns. Anything else goes down
 * as it arrived and is checked against the four stored values there — including
 * `partial`, which is a Tender-level display state no row may hold and which only a
 * hand-posted form could offer.
 */
export async function setItemOutcomeAction(
  _previous: TenderFormState,
  formData: FormData,
): Promise<TenderFormState> {
  const tenderId = text(formData, "tenderId");
  const posted = text(formData, "outcome");
  const told = formData.get("told");
  const shown = formData.get("shown");
  const result = await setItemOutcome(
    {
      itemId: text(formData, "itemId"),
      outcome: posted === "" ? null : posted,
      decidedAt: runInstantFromHeaders(await headers()),
      told: typeof told === "string" ? told : null,
      shown: typeof shown === "string" ? shown || null : undefined,
    },
    await cookies(),
  );

  // The page is read again, so that the question stands there with today's names, or the picker
  // with what is saved.
  if (!result.ok && (result.reason === "news_changed" || result.reason === "outcome_changed")) {
    revalidatePath(`/tenders/${tenderId}`, "layout");
  }

  return afterTenderWrite(result, tenderId);
}

/**
 * Report the refusal, or refresh the Tender.
 *
 * The whole `/tenders/[id]` subtree, not just the page the form is on: an Item edited
 * from `/tenders/[id]/edit` changes what `/tenders/[id]` says, and revalidating only the
 * page you can see is how the detail screen ends up showing the Items you just replaced.
 */
function afterTenderWrite(
  result: { ok: true } | { ok: false; reason: TenderProblem },
  tenderId: string,
  submitted: Submitted = {},
): TenderFormState {
  if (!result.ok) return refused(result.reason, submitted);

  revalidatePath(`/tenders/${tenderId}`, "layout");
  revalidatePath("/tenders");

  return {};
}

function tenderFields(formData: FormData): TenderFields {
  return {
    clientName: text(formData, "clientName"),
    title: text(formData, "title"),
    dateReceived: text(formData, "dateReceived"),
    internalQuoteDeadline: text(formData, "internalQuoteDeadline"),
    clientSubmissionDeadline: text(formData, "clientSubmissionDeadline"),
    expectedDecisionDate: optionalText(formData, "expectedDecisionDate"),
    ownerUserId: text(formData, "ownerUserId"),
    notes: optionalText(formData, "notes"),
  };
}

/** One Item's own form, as it was posted. */
function itemAt(formData: FormData, index: number): TenderItemFields {
  return {
    productName: at(formData, "itemProductName", index),
    description: at(formData, "itemDescription", index) || null,
    // `Number("")` is 0, which the quantity check refuses — an Item with no quantity
    // cannot be turned into what the line is worth.
    quantity: Number(at(formData, "itemQuantity", index)),
    unit: at(formData, "itemUnit", index),
    materialCode: at(formData, "itemMaterialCode", index) || null,
    clientRequestNumber: at(formData, "itemClientRequestNumber", index) || null,
  };
}

function at(formData: FormData, name: string, index: number): string {
  return String(formData.getAll(name)[index] ?? "").trim();
}

function text(formData: FormData, name: string): string {
  return String(formData.get(name) ?? "").trim();
}

function optionalText(formData: FormData, name: string): string | null {
  return text(formData, name) || null;
}
