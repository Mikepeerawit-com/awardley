import "server-only";

import { isCalendarDate } from "@/lib/calendar-date";
import { cleanFileName } from "@/lib/files/files";
import { invoiceAccess } from "@/lib/invoices/access";
import { shownElsewhere } from "@/lib/org/shown-org";
import type { Money } from "@/lib/price-sheet/price-sheet";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";

import {
  billBucket,
  billKindOf,
  hashOf,
  maxBillFileBytes,
  unreadReasons,
  type BillFileKind,
  type Unread,
} from "./bill-file";
import type { BillKind, BillOrder, Special, TaxInvoice } from "./money-out";
import { openBill } from "./open-bill";
import { orderNamed, readBill, type BillRead, type BillSays } from "./read-bill";

/**
 * Writing what suppliers ask for and what was paid of it. Who may, that no bill is there or paid twice
 * over and that nothing saved is lost are the database's rules (20270102020000); what is asked first
 * here is what can be said in words.
 */

export const billProblems = [
  "not_found",
  "other_org",
  "changed",
  "exists",
  "is_paid",
  "cancelled",
  "file_gone",
  "slip_gone",
  "order_changed",
  "no_supplier",
  "no_number",
  "no_bill_date",
  "no_due_date",
  "no_total",
  "no_amount",
  "no_held",
  "held_too_much",
  "too_long",
  "name_missing",
  "no_date",
  "date_ahead",
  "nothing_chosen",
  "not_equal",
  "too_much",
  "paid_before",
  "no_reason",
  "already",
  "wrong_type",
  "too_large",
  "empty",
  "not_removed",
  "has_one",
  "differs",
  "no_invoice_date",
  "no_file",
  "failed",
] as const;

export type BillProblem = (typeof billProblems)[number];

/** `other` is the bill that is in the way, where there is one. */
export type BillRefusal = { ok: false; reason: BillProblem; other?: string };

type Answer<T = object> = ({ ok: true } & T) | BillRefusal;

const refused = (reason: BillProblem): BillRefusal => ({ ok: false, reason });
const known = ({ answer, id }: { answer: string; id?: string }): BillRefusal => ({
  ...refused(billProblems.find((problem) => problem === answer) ?? "failed"),
  other: id,
});

const money = /^\d{1,12}\.\d{2}$/;
const isMoney = (amount: Money | null) => amount === null || money.test(amount);

// ── The files ───────────────────────────────────────────────────────────────────────

export type SentFile = { name: string; kind: BillFileKind; size: number; sha256: string };

/** A place for one file, or where the same one is already. Its bytes go to Storage after this. */
export async function addBillFile(
  { file, shownOrgId }: { file: SentFile; shownOrgId: string },
  store: SessionCookieStore,
): Promise<Answer<{ id: string; upload: { path: string; token: string } | null; billId: string | null }>> {
  const access = await invoiceAccess(store);

  if (access === null) return refused("not_found");
  if (shownElsewhere(access.user, shownOrgId)) return refused("other_org");
  if (file.size === 0) return refused("empty");
  if (file.size > maxBillFileBytes) return refused("too_large");

  const supabase = createSessionClient(store);
  const { data, error } = await supabase.rpc("add_bill_file", {
    path: `${access.user.orgId}/${crypto.randomUUID()}.${file.kind}`,
    file_name: cleanFileName(file.name).slice(0, 200) || "–",
    kind: file.kind,
    sha256: file.sha256,
  });

  if (error !== null) return refused(problemOf(error));
  if (data.answer === "already") {
    return { ok: true, id: data.id, upload: null, billId: data.bill_id };
  }

  const signed = await supabase.storage.from(billBucket).createSignedUploadUrl(data.path);

  return signed.error === null && signed.data
    ? { ok: true, id: data.id, upload: { path: signed.data.path, token: signed.data.token }, billId: null }
    : refused("failed");
}

/** What the page opened by itself: a PDF with a password, or a workbook to see whether it opens. */
export type OpenedByPage = { says: BillSays } | { unread: Unread };

/** Far more than any bill says, and less than what the server takes at once. */
const mostCharacters = 700_000;

/** Reads one that waits, and keeps what it says for a person to check. */
export async function readBillFile(
  { id, opened }: { id: string; opened?: OpenedByPage },
  store: SessionCookieStore,
): Promise<Answer> {
  const supabase = createSessionClient(store);
  const { data: file, error } = await supabase
    .from("bill_files")
    .select("path, kind, sha256")
    .eq("id", id)
    .is("bill_id", null)
    .maybeSingle();

  if (error !== null) return refused(problemOf(error));
  if (file === null) return refused("not_found");

  const stored = await supabase.storage.from(billBucket).download(file.path);

  if (!stored.data) return refused("failed");

  const bytes = new Uint8Array(await stored.data.arrayBuffer());
  const isItself = billKindOf(bytes) === file.kind && (await hashOf(bytes)) === file.sha256;
  // Of a workbook only why it does not open is taken from the page, and never what stands in it.
  const isSaid = opened !== undefined && (file.kind === "pdf" || "unread" in opened);
  const { read, unread } = isItself
    ? await saidBy(isSaid ? checked(opened) : await openBill(bytes), store)
    : { read: null, unread: "damaged" as const };
  const { data: kept, error: failed } = await supabase.rpc("set_bill_file_read", {
    file: id, says: read, why: unread,
  });

  if (failed !== null) return refused(problemOf(failed));

  return kept.answer === "saved" ? { ok: true } : known(kept);
}

function checked(opened: OpenedByPage): OpenedByPage {
  if ("unread" in opened) {
    return { unread: unreadReasons.find((reason) => reason === opened.unread) ?? "damaged" };
  }

  const rows = opened.says.rows.map(String);
  const xml = opened.says.xml.map(String);

  return [...rows, ...xml].reduce((sum, { length }) => sum + length, 0) > mostCharacters
    ? { unread: "too_long" }
    : { says: { rows, xml } };
}

/** What the file says, held against what the company knows of its suppliers and its orders. */
export async function saidBy(
  opened: OpenedByPage,
  store: SessionCookieStore,
): Promise<{ read: BillRead | null; unread: Unread | null }> {
  if ("unread" in opened) return { read: null, unread: opened.unread };

  const supabase = createSessionClient(store);
  const { data: suppliers, error } = await supabase.rpc("bill_suppliers");

  if (error) throw error;

  const listed = suppliers as { id: string; tax_number: string }[];
  const answer = readBill(opened.says, {
    supplierTaxNumbers: listed.map(({ tax_number }) => tax_number),
  });

  if (answer.read === null) return answer;

  const seller = supplierOf(answer.read, listed) ?? offeredOf(answer.read, listed);

  return {
    unread: null,
    read: {
      ...answer.read,
      orderNumber: seller
        ? orderNamed(opened.says, (await billOrders(seller, store)).map(({ number }) => number))
        : "",
    },
  };
}

type Listed = { id: string; tax_number: string }[];

/** The one supplier that the file says sold. With two of that tax number a person chooses. */
export const supplierOf = ({ sellerTaxNumber }: BillRead, suppliers: Listed) =>
  withTaxNumber(sellerTaxNumber, suppliers);

/** The one supplier that stands in the file without its saying who sold. A person is asked. */
export const offeredOf = ({ knownTaxNumber }: BillRead, suppliers: Listed) =>
  withTaxNumber(knownTaxNumber, suppliers);

function withTaxNumber(number: string, suppliers: Listed): string | null {
  const same = suppliers.filter(
    ({ tax_number }) => number !== "" && tax_number.replace(/\D/g, "") === number,
  );

  return same.length === 1 ? same[0].id : null;
}

/** The orders that were sent to a supplier: their number, date and total, and nothing else. */
export async function billOrders(supplier: string, store: SessionCookieStore): Promise<BillOrder[]> {
  const { data, error } = await createSessionClient(store).rpc("bill_orders", { supplier });

  if (error !== null) throw error;

  return (data as { id: string; number: string; ordered_on: string; total: Money }[]).map(
    ({ id, number, ordered_on, total }) => ({ id, number, orderedOn: ordered_on, total }),
  );
}

/**
 * Takes away one that was never saved as a bill. Storage answers a removal it refused with no error, so
 * the database looks for the bytes itself before the file is gone from the list.
 */
export async function removeBillFile(id: string, store: SessionCookieStore): Promise<Answer> {
  const supabase = createSessionClient(store);
  const remove = () => supabase.rpc("remove_bill_file", { file: id });
  const { data: marked, error } = await remove();

  if (error !== null) return refused(problemOf(error));
  if (marked.answer === "removed" || marked.answer === "not_found") return { ok: true };
  if (marked.answer === "on_a_bill") return { ...refused("exists"), other: marked.id };

  await supabase.storage.from(billBucket).remove([marked.path]);

  const { data } = await remove();

  return data?.answer === "removed" ? { ok: true } : refused("not_removed");
}

// ── A bill ──────────────────────────────────────────────────────────────────────────

export type AskedBill = {
  /** The page's own mark of this save. The same one again is the same save. */
  request: string;
  /** The bill that is changed, as the page showed it. */
  known: { id: string; version: number } | null;
  files: string[];
  bill: {
    supplierId: string;
    branch: string;
    number: string;
    billedOn: string;
    dueOn: string | null;
    beforeVat: Money | null;
    vatBase: Money | null;
    vat: Money | null;
    total: Money;
    buyerName: string;
    buyerTaxNumber: string;
    kind: BillKind;
    withheldRate: number | null;
    withheld: Money;
    taxInvoice: TaxInvoice;
    special: Special | null;
    /** The month its VAT is used in, or null when it is not. */
    claimedIn: string | null;
    orderId: string | null;
    note: string;
  };
};

/** Saves it, and answers which one it is. One that was saved before is the same one again. */
export async function saveBill(
  { request, known: shown, files, bill }: AskedBill,
  store: SessionCookieStore,
): Promise<Answer<{ id: string; wasSaved: boolean }>> {
  if (bill.supplierId === "") return refused("no_supplier");
  if (bill.number.trim() === "") return refused("no_number");
  if (!isCalendarDate(bill.billedOn)) return refused("no_bill_date");
  if (![bill.beforeVat, bill.vatBase, bill.vat, bill.total, bill.withheld].every(isMoney)) {
    return refused("no_amount");
  }
  if (bill.withheldRate && bill.withheld === "0.00") return refused("no_held");

  const { data, error } = await createSessionClient(store).rpc("save_bill", {
    request,
    bill: shown?.id ?? null,
    known: shown?.version ?? null,
    files,
    says: {
      supplier_id: bill.supplierId,
      supplier_branch: bill.branch,
      number: bill.number.trim(),
      billed_on: bill.billedOn,
      due_on: bill.dueOn,
      before_vat: bill.beforeVat,
      vat_base: bill.vatBase,
      vat: bill.vat,
      total: bill.total,
      buyer_name: bill.buyerName,
      buyer_tax_number: bill.buyerTaxNumber,
      kind: bill.kind,
      withheld_rate: bill.withheldRate,
      withheld: bill.withheld,
      tax_invoice: bill.taxInvoice,
      special: bill.special,
      claims_vat: bill.claimedIn !== null,
      claimed_in: bill.claimedIn,
      purchase_order_id: bill.orderId,
      note: bill.note,
    },
  });

  if (error !== null) return lostOr(error);
  if (data.answer === "saved" || data.answer === "already") {
    return { ok: true, id: data.id, wasSaved: data.answer === "already" };
  }

  return known(data);
}

export type AskedTaxInvoice = {
  /** The page's own mark of this save. The same one again is the same save. */
  request: string;
  bill: { id: string; version: number };
  file: string;
  /** What stands on it. Its amounts have to be those of the bill. */
  says: {
    number: string;
    invoicedOn: string;
    /** The month its VAT is used in, or null when it is not. */
    claimedIn: string | null;
    beforeVat: Money | null;
    vat: Money | null;
    total: Money | null;
  };
};

/** Puts a tax invoice that came later on its bill, paid or not. Nothing else of the bill changes. */
export async function addTaxInvoice(
  { request, bill, file, says }: AskedTaxInvoice,
  store: SessionCookieStore,
): Promise<Answer> {
  if (says.number.trim() === "") return refused("no_number");
  if (!isCalendarDate(says.invoicedOn)) return refused("no_invoice_date");
  if (![says.beforeVat, says.vat, says.total].every(isMoney)) return refused("no_amount");

  const { data, error } = await createSessionClient(store).rpc("add_tax_invoice", {
    request,
    bill: bill.id,
    known: bill.version,
    file,
    says: {
      number: says.number.trim(),
      invoiced_on: says.invoicedOn,
      claimed_in: says.claimedIn,
      before_vat: says.beforeVat,
      vat: says.vat,
      total: says.total,
    },
  });

  if (error !== null) return lostOr(error);

  return data.answer === "saved" || data.answer === "already" ? { ok: true } : known(data);
}

/** The bill that has this number already, or null. Only to say it early: the saving looks again. */
export async function billWithNumber(
  { supplierId, number }: { supplierId: string; number: string },
  store: SessionCookieStore,
): Promise<string | null> {
  const { data } = await createSessionClient(store).rpc("bill_with_number", {
    supplier: supplierId, number: number.slice(0, 60),
  });

  return data ?? null;
}

/** Cancels one that nothing is paid on, as the page showed it, with the reason. It keeps its place. */
export async function cancelBill(
  { id, version, why }: { id: string; version: number; why: string },
  store: SessionCookieStore,
): Promise<Answer> {
  return withReason("cancel_bill", { bill: id, known: version }, why, store);
}

export type NewSupplier = { name: string; legalName: string; taxNumber: string; branch: string };

/** Adds a supplier with these four. One that looks the same is answered, to be asked about. */
export async function addBillSupplier(
  { says, sure, shownOrgId }: { says: NewSupplier; sure: boolean; shownOrgId: string },
  store: SessionCookieStore,
): Promise<Answer<{ id: string } | { alike: { id: string; name: string }[] }>> {
  const access = await invoiceAccess(store);

  if (access === null) return refused("not_found");
  if (shownElsewhere(access.user, shownOrgId)) return refused("other_org");

  const { data, error } = await createSessionClient(store).rpc("add_bill_supplier", {
    says: { name: says.name, legal_name: says.legalName, tax_number: says.taxNumber, branch: says.branch },
    sure,
    // The one just compared. Another tab can have changed it since.
    in_org: access.user.orgId,
  });

  if (error !== null) return refused(problemOf(error));
  if (data.answer === "saved" || data.answer === "already") return { ok: true, id: data.id };
  if (data.answer === "alike") return { ok: true, alike: data.suppliers };

  return known(data);
}

// ── Paying ──────────────────────────────────────────────────────────────────────────

export type AskedBillPayment = {
  /** The page's own mark of this save. The same one again is the same payment. */
  request: string;
  supplierId: string;
  paidOn: string;
  amount: Money;
  withheld: Money;
  /** Each with the version of its bill that the page showed. */
  lines: { id: string; version: number; amount: Money; withheld: Money }[];
  /** Where its slips are. */
  files: string[];
  /** Each bill that may be a second copy, with the payment of the other one that somebody looked at. */
  sure: { bill: string; payment: string }[];
};

/** Saves that bills were paid. The app pays nothing itself. */
export async function payBills(
  asked: AskedBillPayment,
  store: SessionCookieStore,
): Promise<Answer<{ id: string; wasSaved: boolean }>> {
  if (!isCalendarDate(asked.paidOn)) return refused("no_date");
  if (asked.lines.length === 0) return refused("nothing_chosen");
  if (
    ![asked.amount, asked.withheld, ...asked.lines.flatMap(({ amount, withheld }) => [amount, withheld])].every(
      (each) => money.test(each),
    )
  ) {
    return refused("no_amount");
  }

  const { data, error } = await createSessionClient(store).rpc("pay_bills", {
    request: asked.request,
    says: {
      supplier_id: asked.supplierId,
      paid_on: asked.paidOn,
      amount: asked.amount,
      withheld: asked.withheld,
      lines: asked.lines.map(({ id, version, amount, withheld }) => ({ id, version, amount, withheld })),
      files: asked.files.map((path) => ({ path })),
      sure: asked.sure.map(({ bill, payment }) => ({ bill, payment })),
    },
  });

  if (error !== null) return lostOr(error);
  if (data.answer === "saved" || data.answer === "already") {
    return { ok: true, id: data.id, wasSaved: data.answer === "already" };
  }

  return known(data);
}

/** Undoes one, with the reason. What it paid is open again. */
export async function undoBillPayment(
  { id, why }: { id: string; why: string },
  store: SessionCookieStore,
): Promise<Answer> {
  return withReason("undo_bill_payment", { payment: id }, why, store);
}

async function withReason(
  name: "cancel_bill" | "undo_bill_payment",
  what: object,
  why: string,
  store: SessionCookieStore,
): Promise<Answer> {
  if (why.trim() === "") return refused("no_reason");

  const { data, error } = await createSessionClient(store).rpc(name, {
    ...what, why: why.slice(0, 500),
  });

  if (error !== null) return refused(problemOf(error));

  return data.answer === "cancelled" || data.answer === "undone" ? { ok: true } : known(data);
}

type Failed = { code: string; message: string };

/** Without a code the database has not answered, and it may have saved it. */
function lostOr(error: Failed): BillRefusal {
  if (!error.code) throw error;

  return refused(problemOf(error));
}

function problemOf({ code, message }: Failed): BillProblem {
  if (message.includes("something is paid on this bill")) return "is_paid";
  // Not theirs to write, or something of another organisation.
  if (code === "42501" || code === "23503") return "not_found";
  if (code !== "23514") return "failed";
  if (message.includes("more than is left")) return "too_much";

  return message.includes("words_are_short") || message.includes("number_is_text")
    ? "too_long"
    : "failed";
}
