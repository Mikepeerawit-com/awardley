import "server-only";

import { isCalendarDate } from "@/lib/calendar-date";
import { parseQuantity } from "@/lib/item-list/lines";
import { parseOrderPrice } from "@/lib/orders/paper";
import { shownElsewhere } from "@/lib/org/shown-org";
import type { KnownDraft } from "@/lib/papers/draft";
import type { PaperParty } from "@/lib/papers/paper";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";

import { invoiceAccess } from "./access";
import { savedPo } from "./load";
import type { InvoiceTerms } from "./paper";
import { poBucket, poFileProblem, type PoFileProblem } from "./po-file";
import { isBlank, poProblem, poProblems, quantityNow, type TypedPo } from "./po-form";

/**
 * Writing a client's PO and the tax invoices for it. Who may, how much may be invoiced, the number
 * and that an issued one stays as it is are the database's rules (20270101060000); what is asked
 * first here is what can be said in words.
 */

export const invoiceProblems = [
  ...poProblems,
  "not_found",
  "other_org",
  "changed",
  "invoiced",
  "number_used",
  "client_taken",
  "client_incomplete",
  "client_missing",
  "company_missing",
  "company_no_english",
  "no_english",
  "nothing_on_it",
  "too_many",
  "no_due_date",
  "too_long",
  "not_pdf",
  "too_large",
  "empty",
  "failed",
] as const;

export type InvoiceProblem = (typeof invoiceProblems)[number];

type Answer<T = object> = ({ ok: true } & T) | { ok: false; reason: InvoiceProblem };

const refused = (reason: InvoiceProblem) => ({ ok: false, reason }) as const;

// ── The file of a PO ────────────────────────────────────────────────────────────────

/** A place for one file, under a name of our own. What the person calls it is not kept. */
export async function signPoUpload(
  { file, shownOrgId }: { file: { name: string; size: number }; shownOrgId: string },
  store: SessionCookieStore,
): Promise<Answer<{ fileId: string; path: string; token: string }>> {
  const access = await invoiceAccess(store);

  if (access === null) return refused("not_found");
  if (shownElsewhere(access.user, shownOrgId)) return refused("other_org");

  const problem: PoFileProblem | null = poFileProblem(file);

  if (problem !== null) return refused(problem);

  const fileId = crypto.randomUUID();
  const { data, error } = await createSessionClient(store)
    .storage.from(poBucket)
    .createSignedUploadUrl(`${access.user.orgId}/${fileId}.pdf`);

  return error === null && data
    ? { ok: true, fileId, path: data.path, token: data.token }
    : refused("failed");
}

// ── A client ────────────────────────────────────────────────────────────────────────

export type TypedClient = PaperParty & { isVatRegistered: boolean; paymentDays: string };

/** Adds one to the saved clients, or puts right what a paper says of one. */
export async function saveInvoiceClient(
  {
    known,
    client,
    shownOrgId,
  }: {
    known: { id: string; version: number } | null;
    client: TypedClient;
    shownOrgId: string;
  },
  store: SessionCookieStore,
): Promise<Answer<{ id: string }>> {
  const access = await invoiceAccess(store);

  if (access === null) return refused("not_found");
  if (shownElsewhere(access.user, shownOrgId)) return refused("other_org");

  const days = client.paymentDays.trim();

  if (client.name.trim() === "" || !/^(|\d{1,3})$/.test(days) || Number(days) > 365) {
    return refused("client_incomplete");
  }

  const { data, error } = await createSessionClient(store).rpc("save_invoice_client", {
    client: known?.id ?? null,
    known: known?.version ?? null,
    says: {
      name: client.name,
      address: client.address,
      tax_number: client.taxNumber,
      branch: client.branch,
      is_vat_registered: client.isVatRegistered,
      payment_days: days === "" ? null : Number(days),
    },
  });

  if (error !== null) return refused(problemOf(error));

  return data.answer === "saved"
    ? { ok: true, id: data.id }
    : refused(data.answer === "taken" ? "client_taken" : "changed");
}

// ── A PO ────────────────────────────────────────────────────────────────────────────

/**
 * Saves a PO. A new one whose number the client has used before changes nothing and answers with
 * the one that is there. The total that was typed off the PO is held against the lines here once
 * more, whatever the page has made of it, and is not kept.
 */
export async function savePo(
  { known, po }: { known: { id: string; version: number } | null; po: TypedPo },
  store: SessionCookieStore,
): Promise<Answer<{ id: string; isOld: boolean }>> {
  const [access, saved] = await Promise.all([
    invoiceAccess(store),
    known === null ? null : savedPo(known.id, store),
  ]);

  if (access === null || (known !== null && saved === null)) return refused("not_found");

  // Somebody else has saved it since, and what was typed is about what stood there before.
  if (saved !== null && saved.version !== known?.version) return refused("changed");

  const problem = poProblem(po, saved && saved.po);

  if (problem !== null) return refused(problem);

  const { data, error } = await createSessionClient(store).rpc("save_client_po", {
    client_po: known?.id ?? null,
    known: known?.version ?? null,
    says: {
      client_id: po.clientId,
      number: po.number,
      ordered_on: po.orderedOn,
      vat_rate: Number(po.vat) * 100,
      file_path: po.fileId === null ? null : `${access.user.orgId}/${po.fileId}.pdf`,
    },
    lines: po.lines
      .filter((line) => !isBlank(line))
      .map((line) => ({
        ...(line.id === null ? {} : { id: line.id }),
        label: line.label,
        po_name: line.poName,
        name_th: line.nameTh,
        name_en: line.nameEn,
        quantity: parseQuantity(line.quantity),
        unit: line.unit,
        unit_price: parseOrderPrice(line.unitPrice),
      })),
  });

  if (error !== null) return refused(problemOf(error));
  if (data.answer === "saved" || data.answer === "already") {
    return { ok: true, id: data.id, isOld: data.answer === "already" };
  }

  return refused(invoiceProblems.find((known) => known === data.answer) ?? "failed");
}

// ── An invoice ──────────────────────────────────────────────────────────────────────

/** What is on the screen of an invoice, as it was typed. */
export type TypedInvoice = InvoiceTerms & {
  /** In place of the number offered, or null. */
  number: string | null;
  quantities: Record<string, string>;
};

export type AskedInvoice = { poId: string; draft: KnownDraft; typed: TypedInvoice };

/** Kept as a draft, which takes no number. */
export async function saveInvoice(
  asked: AskedInvoice,
  store: SessionCookieStore,
): Promise<Answer<NonNullable<KnownDraft>>> {
  const says = saidOf(asked.typed);

  if (typeof says === "string") return refused(says);

  const { data, error } = await createSessionClient(store).rpc("save_tax_invoice", {
    ...draftOf(asked),
    says,
  });

  return error === null
    ? { ok: true, id: data.id, version: data.version }
    : refused(problemOf(error));
}

/**
 * Keeps what is on the screen, gives it its number and freezes it, in one step. One that is kept
 * and not issued answers with the draft it is now. Where the page is no longer as it was `shown`,
 * nothing is kept either.
 */
export async function issueInvoice(
  { shown, ...asked }: AskedInvoice & { shown: string },
  store: SessionCookieStore,
): Promise<{ ok: true; id: string } | { ok: false; reason: InvoiceProblem; draft?: KnownDraft }> {
  const says = saidOf(asked.typed);

  if (typeof says === "string") return refused(says);

  const { data, error } = await createSessionClient(store).rpc("issue_tax_invoice", {
    ...draftOf(asked),
    shown,
    says,
  });

  if (error !== null) return refused(problemOf(error));
  if (data.answer === "issued") return { ok: true, id: data.id };

  return {
    ...refused(invoiceProblems.find((known) => known === data.answer) ?? "failed"),
    ...(data.id ? { draft: { id: data.id, version: data.version } } : {}),
  };
}

/** The number that an invoice of that day would get now. Nobody has it until one is issued. */
export async function offeredNumber(day: string, store: SessionCookieStore): Promise<string> {
  if (!isCalendarDate(day)) return "";

  const { data } = await createSessionClient(store).rpc("next_invoice_number", { day });

  return data ?? "";
}

const draftOf = ({ poId, draft }: AskedInvoice) => ({
  client_po: poId,
  tax_invoice: draft?.id ?? null,
  known: draft?.version ?? null,
});

function saidOf(typed: TypedInvoice) {
  const quantities = Object.entries(typed.quantities).map(
    ([line, written]) => [line, quantityNow(written)] as const,
  );

  if (!isCalendarDate(typed.invoicedOn)) return "no_date";
  if (!isCalendarDate(typed.dueOn) || typed.dueOn < typed.invoicedOn) return "no_due_date";
  if (quantities.some(([, quantity]) => quantity === null)) return "too_many";

  return {
    number: typed.number?.trim() || null,
    invoiced_on: typed.invoicedOn,
    due_on: typed.dueOn,
    language: typed.language,
    with_po_names: typed.withPoNames,
    quantities: Object.fromEntries(quantities),
  };
}

function problemOf({ code, message }: { code: string; message: string }): InvoiceProblem {
  // Not theirs to write, or a client or a PO of another organisation.
  if (code === "42501" || code === "23503") return "not_found";
  // Another tab or another person was first.
  if (code === "40001") return "changed";
  if (code !== "23514") return "failed";
  if (message.includes("more than was ordered")) return "too_many";

  return message.includes("been invoiced") ? "invoiced" : "too_long";
}
