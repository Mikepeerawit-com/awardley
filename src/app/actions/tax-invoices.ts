"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";

import { postedShownOrg } from "@/lib/org/posted-shown-org";
import type { KnownDraft } from "@/lib/papers/draft";
import {
  issueInvoice,
  offeredNumber,
  saveInvoice,
  saveInvoiceClient,
  savePo,
  signPoUpload,
  type AskedInvoice,
  type InvoiceProblem,
} from "@/lib/invoices/save";
import type { TypedPo } from "@/lib/invoices/po-form";

/** The request boundary for a client's PO and its tax invoices (ADR-0049). */

type Refused = { error: InvoiceProblem };

export async function signPoUploadAction(asked: {
  file: { name: string; size: number };
  shownOrgId: string;
}): Promise<{ fileId: string; path: string; token: string } | Refused> {
  const result = await signPoUpload(asked, await cookies());

  return result.ok
    ? { fileId: result.fileId, path: result.path, token: result.token }
    : { error: result.reason };
}

export type InvoiceClientState = { saved?: string; status?: InvoiceProblem | "saved" };

export async function saveInvoiceClientAction(
  _previous: InvoiceClientState,
  formData: FormData,
): Promise<InvoiceClientState> {
  const id = text(formData, "knownId");
  const result = await saveInvoiceClient(
    {
      known: id === "" ? null : { id, version: Number(text(formData, "knownVersion")) },
      client: {
        name: text(formData, "name"),
        address: text(formData, "address"),
        taxNumber: text(formData, "taxNumber"),
        branch: text(formData, "branch"),
        // The box says the other way round, so that a client is registered when nobody ticks it.
        isVatRegistered: formData.get("isNotVatRegistered") === null,
        paymentDays: text(formData, "paymentDays"),
      },
      shownOrgId: postedShownOrg(formData),
    },
    await cookies(),
  );

  // Refused as well, so that what had changed is there to be looked at.
  drawAgain();

  return result.ok ? { status: "saved", saved: result.id } : { status: result.reason };
}

/** Answers which PO it is, and whether it was there before with the same number. */
export async function savePoAction(asked: {
  known: { id: string; version: number } | null;
  po: TypedPo;
}): Promise<{ id: string; isOld: boolean } | Refused> {
  const result = await savePo(asked, await cookies());

  drawAgain();

  return result.ok ? { id: result.id, isOld: result.isOld } : { error: result.reason };
}

/** Keep what was typed, and answer which draft it is now. */
export async function saveInvoiceAction(
  asked: AskedInvoice,
): Promise<NonNullable<KnownDraft> | Refused> {
  const result = await saveInvoice(asked, await cookies());

  drawAgain();

  return result.ok ? { id: result.id, version: result.version } : { error: result.reason };
}

/** Kept and issued in one press, so what is frozen is what was on the screen. */
export async function issueInvoiceAction(
  asked: AskedInvoice & { shown: string },
): Promise<{ issued: string } | (Refused & { draft?: KnownDraft })> {
  const result = await issueInvoice(asked, await cookies());

  // Not after an issue: the page goes on to the invoice, and this one would first begin again.
  if (result.ok) return { issued: result.id };

  drawAgain();

  return { error: result.reason, draft: result.draft };
}

export async function offeredNumberAction(day: string): Promise<string> {
  return offeredNumber(day, await cookies());
}

function drawAgain() {
  revalidatePath("/tax-invoices", "layout");
  // Who has not paid, and the clients that an old list can be for.
  revalidatePath("/accounting", "layout");
}

function text(formData: FormData, name: string): string {
  return String(formData.get(name) ?? "").trim();
}
