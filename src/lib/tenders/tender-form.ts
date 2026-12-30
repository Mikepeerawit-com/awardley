import { fieldNames, parseQuantity, type LineFields } from "@/lib/item-list/lines";

import type { TenderFields, TenderItemFields, TenderProblem } from "./tenders";

/**
 * The Tender forms' half of a submit: what was typed, and what came back.
 *
 * Separate from `@/app/actions/tenders` because that file is `"use server"`, where every
 * export is an endpoint — and because the shape of what a refused form gives back is the
 * part worth testing, which a module that reaches for `cookies()` cannot be.
 *
 * Everything here is raw strings, exactly as the browser posted them. The parsed
 * `TenderItemFields` are the wrong thing to hand back: `Number("")` is 0, so an Item
 * whose quantity was left blank would return pre-filled with a zero the user never typed.
 */

export type SubmittedItem = LineFields;

/** The Tender's own fields, as posted. Every one is a string, `expectedDecisionDate` included. */
export type SubmittedTender = {
  clientName: string;
  title: string;
  dateReceived: string;
  internalQuoteDeadline: string;
  clientSubmissionDeadline: string;
  expectedDecisionDate: string;
  ownerUserId: string;
  notes: string;
};

export type Submitted = { tender?: SubmittedTender; items?: SubmittedItem[] };

export type TenderFormState = {
  error?: TenderProblem;
  /**
   * What the user typed, when the server refused it. React resets the form on every
   * submit, restoring each input from its `defaultValue`, so this is what those defaults
   * are read from — and its absence after a success is what leaves the form blank for
   * the next Item.
   */
  submitted?: Submitted;
  /** With `code_on_tender`: the codes that were taken, so the screen can mark their lines. */
  takenCodes?: string[];
  /** How many Items a list added. The only success that has something to say. */
  added?: number;
};

/** The refusal, and the form as the user left it. */
export function refused(error: TenderProblem, submitted: Submitted): TenderFormState {
  return { error, submitted };
}

/** The Item rows exactly as posted, in document order. */
export function submittedItems(formData: FormData): SubmittedItem[] {
  const count = formData.getAll("itemProductName").length;

  return Array.from({ length: count }, (_unused, index) => ({
    productName: at(formData, "itemProductName", index),
    description: at(formData, "itemDescription", index),
    quantity: at(formData, "itemQuantity", index),
    unit: at(formData, "itemUnit", index),
    materialCode: at(formData, "itemMaterialCode", index),
    clientRequestNumber: at(formData, "itemClientRequestNumber", index),
  }));
}

/** The Tender's own fields exactly as posted. */
export function submittedTender(formData: FormData): SubmittedTender {
  return {
    clientName: text(formData, "clientName"),
    title: text(formData, "title"),
    dateReceived: text(formData, "dateReceived"),
    internalQuoteDeadline: text(formData, "internalQuoteDeadline"),
    clientSubmissionDeadline: text(formData, "clientSubmissionDeadline"),
    expectedDecisionDate: text(formData, "expectedDecisionDate"),
    ownerUserId: text(formData, "ownerUserId"),
    notes: text(formData, "notes"),
  };
}

/**
 * The Owner a form names, or undefined from one that drew no picker. A picker sent back
 * empty stays a blank, which is refused, rather than passing for a form that never asked.
 */
export function postedOwner(formData: FormData): string | undefined {
  return formData.has("ownerUserId") ? text(formData, "ownerUserId") : undefined;
}

/**
 * An Item that is already saved, as the form shows it.
 *
 * The domain says `description: string | null` and `quantity: number`; a form has
 * strings and nothing else. Converting in one place is what keeps a null out of a text
 * input, where it renders as the word.
 */
export function itemAsSubmitted(item: TenderItemFields): SubmittedItem {
  return {
    productName: item.productName,
    description: item.description ?? "",
    quantity: String(item.quantity),
    unit: item.unit,
    materialCode: item.materialCode ?? "",
    clientRequestNumber: item.clientRequestNumber ?? "",
  };
}

/** A Tender that is already saved, as the form shows it. */
export function tenderAsSubmitted(tender: TenderFields): SubmittedTender {
  return {
    clientName: tender.clientName,
    title: tender.title,
    dateReceived: tender.dateReceived,
    internalQuoteDeadline: tender.internalQuoteDeadline,
    clientSubmissionDeadline: tender.clientSubmissionDeadline,
    expectedDecisionDate: tender.expectedDecisionDate ?? "",
    ownerUserId: tender.ownerUserId,
    notes: tender.notes ?? "",
  };
}

/** The one field a confirmed list is posted in. 500 rows of six inputs is not a form. */
export const listField = "itemList";

/**
 * The confirmed lines, or null when what was posted is not a list of them.
 *
 * A Server Action is a public endpoint, so every field has to be there and be text. A
 * quantity that cannot be read becomes `NaN`, which the domain refuses.
 */
export function postedList(formData: FormData): TenderItemFields[] | null {
  let posted: unknown;

  try {
    posted = JSON.parse(String(formData.get(listField) ?? ""));
  } catch {
    return null;
  }

  if (!Array.isArray(posted) || !posted.every(isLine)) return null;

  return posted.map(postedLine);
}

/** One confirmed line as the domain takes it, and as the screen counts it beforehand. */
export function postedLine(line: LineFields): TenderItemFields {
  return {
    productName: line.productName.trim(),
    description: line.description.trim() || null,
    quantity: parseQuantity(line.quantity) ?? Number.NaN,
    unit: line.unit.trim(),
    materialCode: line.materialCode.trim() || null,
    clientRequestNumber: line.clientRequestNumber.trim() || null,
  };
}

function isLine(value: unknown): value is LineFields {
  return (
    typeof value === "object" &&
    value !== null &&
    fieldNames.every((name) => typeof (value as Record<string, unknown>)[name] === "string")
  );
}

function text(formData: FormData, name: string): string {
  return String(formData.get(name) ?? "").trim();
}

function at(formData: FormData, name: string, index: number): string {
  return String(formData.getAll(name)[index] ?? "").trim();
}
