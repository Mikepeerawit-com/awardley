import "server-only";

import { isCalendarDate } from "@/lib/calendar-date";
import { invoiceAccess } from "@/lib/invoices/access";
import { listLimits } from "@/lib/item-list/lines";
import { shownElsewhere } from "@/lib/org/shown-org";
import type { Money } from "@/lib/price-sheet/price-sheet";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";

import type { Remembered, UsedNumber } from "./old-list";
import {
  maxPaymentFileBytes,
  paymentBucket,
  paymentFilePath,
  type PaymentFileEnding,
  type PaymentFileKind,
} from "./payment-file";

/**
 * Writing what came in. Who may, that no invoice is paid twice over, the receipt's number and that
 * nothing saved is changed are the database's rules (20270102010000); what is asked first here is
 * what can be said in words.
 */

export const accountingProblems = [
  "not_found",
  "other_org",
  "changed",
  "no_date",
  "date_ahead",
  "no_amount",
  "nothing_chosen",
  "not_equal",
  "too_much",
  "no_receipt",
  "company_missing",
  "client_missing",
  "no_reason",
  "already",
  "touched",
  "too_many_rows",
  "not_pdf_or_picture",
  "too_large",
  "empty",
  "file_gone",
  "failed",
] as const;

export type AccountingProblem = (typeof accountingProblems)[number];

type Answer<T = object> = ({ ok: true } & T) | { ok: false; reason: AccountingProblem };

const refused = (reason: AccountingProblem) => ({ ok: false, reason }) as const;
const known = (answer: string) =>
  refused(accountingProblems.find((problem) => problem === answer) ?? "failed");

const money = /^\d{1,12}\.\d{2}$/;

// ── A payment ───────────────────────────────────────────────────────────────────────

export type PaymentFile = { kind: PaymentFileKind; path: string };

export type AskedPayment = {
  /** The page's own mark of this save. The same one again is the same payment. */
  request: string;
  /** The mark of what the receipt on the page says. */
  shown: string;
  clientId: string;
  paidOn: string;
  amount: Money;
  withheld: Money;
  lines: { id: string; amount: Money }[];
  files: PaymentFile[];
  withReceipt: boolean;
};

/** Saves it, and answers which one it is. One that was saved before is the same one again. */
export async function savePayment(
  asked: AskedPayment,
  store: SessionCookieStore,
): Promise<Answer<{ id: string; wasSaved: boolean }>> {
  if (!isCalendarDate(asked.paidOn)) return refused("no_date");
  if (![asked.amount, asked.withheld, ...asked.lines.map(({ amount }) => amount)].every((each) => money.test(each))) {
    return refused("no_amount");
  }
  if (asked.lines.length === 0) return refused("nothing_chosen");

  const { data, error } = await createSessionClient(store).rpc("save_payment", {
    request: asked.request,
    shown: asked.shown,
    says: {
      client_id: asked.clientId,
      paid_on: asked.paidOn,
      amount: asked.amount,
      withheld: asked.withheld,
      lines: asked.lines.map(({ id, amount }) => ({ id, amount })),
      files: asked.files.map(({ kind, path }) => ({ kind, path })),
      receipt: asked.withReceipt,
    },
  });

  // Without a code the database has not answered, and it may have saved it.
  if (error !== null && !error.code) throw error;
  if (error !== null) return refused(problemOf(error));
  if (data.answer === "saved" || data.answer === "already") {
    return { ok: true, id: data.id, wasSaved: data.answer === "already" };
  }

  return known(data.answer);
}

/** Undoes one, with the reason. What it paid is open again and its receipt is cancelled. */
export async function undoPayment(
  { id, why }: { id: string; why: string },
  store: SessionCookieStore,
): Promise<Answer> {
  if (why.trim() === "") return refused("no_reason");

  const { data, error } = await createSessionClient(store).rpc("undo_payment", {
    payment: id,
    why: why.slice(0, 500),
  });

  if (error !== null) return refused(problemOf(error));

  return data.answer === "undone" ? { ok: true } : known(data.answer);
}

// ── Its papers ──────────────────────────────────────────────────────────────────────

/** A place for one file, under a name of our own. What the person calls it is not kept. */
export async function signPaymentFile(
  { file, shownOrgId }: { file: { ending: PaymentFileEnding; size: number }; shownOrgId: string },
  store: SessionCookieStore,
): Promise<Answer<{ path: string; token: string }>> {
  const access = await invoiceAccess(store);

  if (access === null) return refused("not_found");
  if (shownElsewhere(access.user, shownOrgId)) return refused("other_org");
  if (file.size === 0) return refused("empty");
  if (file.size > maxPaymentFileBytes) return refused("too_large");

  const path = `${access.user.orgId}/${crypto.randomUUID()}.${file.ending}`;

  if (!paymentFilePath.test(path)) return refused("not_pdf_or_picture");

  const { data, error } = await createSessionClient(store)
    .storage.from(paymentBucket)
    .createSignedUploadUrl(path);

  return error === null && data
    ? { ok: true, path: data.path, token: data.token }
    : refused("failed");
}

/** A paper that came after the payment was saved. */
export async function addPaymentFile(
  { paymentId, file }: { paymentId: string; file: PaymentFile },
  store: SessionCookieStore,
): Promise<Answer> {
  const { data, error } = await createSessionClient(store).rpc("add_payment_file", {
    payment: paymentId,
    kind: file.kind,
    path: file.path,
  });

  if (error !== null) return refused(problemOf(error));

  return data.answer === "saved" ? { ok: true } : known(data.answer);
}

/** The number that a receipt of that day would get now. */
export async function offeredReceiptNumber(day: string, store: SessionCookieStore): Promise<string> {
  if (!isCalendarDate(day)) return "";

  const { data } = await createSessionClient(store).rpc("offered_receipt_number", { day });

  return data ?? "";
}

// ── An old list ─────────────────────────────────────────────────────────────────────

export type AskedImport = {
  /** The page's own mark of this import. The same one again is the same import. */
  request: string;
  fileName: string;
  /** How many rows are left for later. */
  waiting: number;
  /** Whether the amounts have VAT in them. */
  withVat: boolean;
  columns: Remembered;
  prefix: string;
  rows: {
    /** Where it stands in the file. */
    at: number;
    clientId: string;
    number: string;
    poNumber: string;
    invoicedOn: string;
    dueOn: string | null;
    total: Money;
    paid: Money;
    paidOn: string | null;
  }[];
};

/**
 * Saves the rows that can go in. One that is there already is not written again, and nor is one whose
 * number is taken: `used` says whose each number of them is now.
 */
export async function saveImport(
  { asked, shownOrgId }: { asked: AskedImport; shownOrgId: string },
  store: SessionCookieStore,
): Promise<Answer<{ added: number; used: UsedNumber[] }>> {
  const access = await invoiceAccess(store);

  if (access === null) return refused("not_found");
  if (shownElsewhere(access.user, shownOrgId)) return refused("other_org");
  if (asked.rows.length === 0) return refused("nothing_chosen");
  if (asked.rows.length > listLimits.lines) return refused("too_many_rows");
  if (!asked.rows.every(({ total, paid }) => money.test(total) && money.test(paid))) {
    return refused("no_amount");
  }

  const { data, error } = await createSessionClient(store).rpc("import_invoices", {
    request: asked.request,
    says: {
      file_name: asked.fileName.slice(0, 200) || "–",
      waiting: asked.waiting,
      with_vat: asked.withVat,
      columns: asked.columns,
      prefix: asked.prefix,
    },
    listed: asked.rows.map((row) => ({
      row: row.at,
      client_id: row.clientId,
      number: row.number,
      po_number: row.poNumber,
      invoiced_on: row.invoicedOn,
      due_on: row.dueOn,
      total: row.total,
      paid: row.paid,
      paid_on: row.paidOn,
    })),
  });

  // Without a code the database has not answered, and it may have saved them.
  if (error !== null && !error.code) throw error;
  if (error !== null) return refused(problemOf(error));

  return { ok: true, added: data.added, used: usedOf(data.used) };
}

/** Takes a whole import out again, which goes only while nothing in it was changed. */
export async function undoImport(
  { id, why }: { id: string; why: string },
  store: SessionCookieStore,
): Promise<Answer> {
  if (why.trim() === "") return refused("no_reason");

  const { data, error } = await createSessionClient(store).rpc("undo_import", {
    batch: id,
    why: why.slice(0, 500),
  });

  if (error !== null) return refused(problemOf(error));

  return data.answer === "undone" ? { ok: true } : known(data.answer);
}

/** Which of these numbers are used. Only to say it early: the import looks again by itself. */
export async function usedNumbers(
  numbers: string[],
  store: SessionCookieStore,
): Promise<UsedNumber[]> {
  const { data, error } = await createSessionClient(store).rpc("invoice_numbers_used", {
    numbers: numbers.slice(0, listLimits.lines),
  });

  // None of them, or nobody knows: the page then keeps what it knew.
  if (error !== null) throw error;

  return usedOf(data);
}

const usedOf = (used: { number: string; client_id: string | null }[]): UsedNumber[] =>
  used.map(({ number, client_id }) => ({ number, clientId: client_id }));

function problemOf({ code, message }: { code: string; message: string }): AccountingProblem {
  // Not theirs to write, or something of another organisation.
  if (code === "42501" || code === "23503") return "not_found";
  if (code === "23514" && message.includes("more than is left")) return "too_much";

  return "failed";
}
