"use server";

import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

import { postedShownOrg } from "@/lib/org/posted-shown-org";
import {
  setCompanyDetails,
  type CompanyDetailsStatus,
  type TypedCompany,
} from "@/lib/papers/company-details";
import type { KnownDraft } from "@/lib/papers/draft";
import {
  changeSentQuotation,
  deleteDraftQuotation,
  saveClientDetails,
  saveQuotation,
  sendQuotation,
  type QuotationProblem,
} from "@/lib/quotation/save";
import type { TypedTerms } from "@/lib/quotation/terms";
import { runInstantFromHeaders } from "@/lib/run-instant";

/** The request boundary for the company's papers and what goes on them. */

export type QuotationState = { error?: QuotationProblem };

type Asked = {
  tenderId: string;
  draft: KnownDraft;
  clientName: string;
  terms: TypedTerms;
};

/** Keep what was typed, and answer which draft it is now. */
export async function saveQuotationAction(
  asked: Asked,
): Promise<{ id: string; version: number } | { error: QuotationProblem }> {
  const result = await saveQuotation({ ...asked, at: await now() }, await cookies());

  drawAgain(asked.tenderId);

  return result.ok ? { id: result.id, version: result.version } : { error: result.reason };
}

/**
 * Kept and marked in one press, so what is recorded is what was on the screen. One that was kept
 * and then not marked is answered with the draft it is now.
 */
export async function sendQuotationAction({
  shown,
  ...asked
}: Asked & { shown: string }): Promise<QuotationState & { draft?: KnownDraft }> {
  const [at, store] = [await now(), await cookies()];
  const saved = await saveQuotation({ ...asked, at }, store);
  const result = saved.ok
    ? await sendQuotation({ draft: saved, shown }, store)
    : saved;

  drawAgain(asked.tenderId);

  if (result.ok) return {};

  return {
    error: result.reason,
    ...(saved.ok ? { draft: { id: saved.id, version: saved.version } } : {}),
  };
}

export async function changeSentQuotationAction(
  _previous: QuotationState,
  formData: FormData,
): Promise<QuotationState> {
  const named = namedIn(formData);
  const result = await changeSentQuotation({ ...named, at: await now() }, await cookies());

  drawAgain(named.tenderId);

  // The sent one may have been opened by its own address, which goes on showing it.
  if (result.ok) redirect(`/tenders/${named.tenderId}/quotation`);

  return { error: result.reason };
}

export async function deleteDraftQuotationAction(asked: {
  tenderId: string;
  draft: KnownDraft;
}): Promise<QuotationState> {
  const result = await deleteDraftQuotation(asked, await cookies());

  drawAgain(asked.tenderId);

  return result.ok ? {} : { error: result.reason };
}

export type ClientDetailsState = { status?: "saved" | QuotationProblem };

export async function saveClientDetailsAction(
  _previous: ClientDetailsState,
  formData: FormData,
): Promise<ClientDetailsState> {
  const tenderId = text(formData, "tenderId");
  const result = await saveClientDetails(
    {
      tenderId,
      known: {
        name: text(formData, "knownName"),
        id: text(formData, "knownId") || null,
        version: Number(text(formData, "knownVersion")) || null,
      },
      client: {
        name: text(formData, "name"),
        address: text(formData, "address"),
        taxNumber: text(formData, "taxNumber"),
        branch: text(formData, "branch"),
      },
    },
    await cookies(),
  );

  // Refused as well, so that what had changed is there to be looked at.
  drawAgain(tenderId);

  return { status: result.ok ? "saved" : result.reason };
}

/** `known` is what this form last saved itself, if it did. */
export type CompanyDetailsState = { status?: CompanyDetailsStatus; known?: TypedCompany };

export async function setCompanyDetailsAction(
  previous: CompanyDetailsState,
  formData: FormData,
): Promise<CompanyDetailsState> {
  const details = {
    nameTh: text(formData, "nameTh"),
    nameEn: text(formData, "nameEn"),
    addressTh: text(formData, "addressTh"),
    addressEn: text(formData, "addressEn"),
    taxNumber: text(formData, "taxNumber"),
    branch: text(formData, "branch"),
    bankTh: text(formData, "bankTh"),
    bankEn: text(formData, "bankEn"),
  };
  // A page from before this was asked does not say it.
  const known = text(formData, "known");
  const status = await setCompanyDetails(
    {
      details,
      known: known === "" ? null : (JSON.parse(known) as TypedCompany),
      shownOrgId: postedShownOrg(formData),
    },
    await cookies(),
  );

  if (status !== "saved") return { ...previous, status };

  revalidatePath("/settings/papers");

  return { status, known: details };
}

function drawAgain(tenderId: string) {
  revalidatePath(`/tenders/${tenderId}`, "layout");
  revalidatePath("/tenders");
}

function namedIn(formData: FormData) {
  return {
    tenderId: text(formData, "tenderId"),
    quotationId: text(formData, "quotationId"),
  };
}

function text(formData: FormData, name: string): string {
  return String(formData.get(name) ?? "").trim();
}

async function now(): Promise<Date> {
  return runInstantFromHeaders(await headers());
}
