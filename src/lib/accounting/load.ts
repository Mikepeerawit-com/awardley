import "server-only";

import { invoiceAccess } from "@/lib/invoices/access";
import { clientsOf } from "@/lib/invoices/load";
import type { InvoiceClient } from "@/lib/invoices/po-form";
import { companySaid, type CompanyNow } from "@/lib/papers/company-details";
import type { PaperCompany, PaperParty } from "@/lib/papers/paper";
import { pagePictures, paperPicturePaths, type PagePictures } from "@/lib/papers/pictures";
import type { Money } from "@/lib/price-sheet/price-sheet";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";

import type { OpenInvoice, RateFrom } from "./money-in";
import type { Remembered } from "./old-list";
import { paymentBucket, type PaymentFileKind } from "./payment-file";
import type { ReceiptSays } from "./receipt-paper";

/**
 * What the pages of money in draw, for whoever may use the tax invoices (ADR-0051). Null is for
 * anybody else, and for what is not there. Amounts come as text and stay text.
 */

const id = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

// ── Who has not paid ────────────────────────────────────────────────────────────────

export type MoneyInView = { today: string; open: OpenInvoice[] };

export async function loadMoneyIn(store: SessionCookieStore): Promise<MoneyInView | null> {
  if (!(await invoiceAccess(store))) return null;

  const { data, error } = await createSessionClient(store).rpc("money_in");

  // Nobody owes anything, or nobody knows: that is not the same, here and below.
  if (error !== null) throw error;

  const now = data as { today: string; open: OpenNow[] } | null;

  return now && { today: now.today, open: now.open.map(openOf) };
}

// ── A payment that is coming in ─────────────────────────────────────────────────────

export type PaymentFormView = {
  client: PaperParty & { id: string };
  company: PaperCompany;
  today: string;
  /** The client's invoices with something left, the first due first. */
  open: OpenInvoice[];
  /** The one that the payment was begun from. */
  chosen: string | null;
  rates: RateFrom[];
  /** What a receipt of today would have. Nobody has it until one is made. */
  offeredNumber: string;
  /** What the receipt beside the form says, for the saving to be held to. */
  mark: string;
  isAdmin: boolean;
  pictures: PagePictures["pictures"];
  /** This page's own mark of the save, so that the same save sent twice is one payment. */
  request: string;
  /** Whose typing it is and on what, for the browser to hold it under until it is saved. */
  heldAs: string;
};

export async function loadPaymentForm(
  asked: { client: string; invoice: string | null },
  store: SessionCookieStore,
): Promise<PaymentFormView | null> {
  const access = await invoiceAccess(store);

  if (!access || !id.test(asked.client)) return null;

  const supabase = createSessionClient(store);
  const { data, error } = await supabase.rpc("payment_form", { client: asked.client });

  if (error !== null) throw error;

  const now = data as FormNow | null;

  if (now === null) return null;

  const [{ data: offered }, { pictures }] = await Promise.all([
    supabase.rpc("offered_receipt_number", { day: now.today }),
    pagePictures(now.company.logo_path, { signature: null, stamp: null }, store),
  ]);

  return {
    client: { id: asked.client, ...partyOf(now.client) },
    company: companySaid(now.company),
    today: now.today,
    open: now.open.map(openOf),
    chosen: now.open.some((invoice) => invoice.id === asked.invoice) ? asked.invoice : null,
    rates: now.rates.map(({ starts_on, rate }) => ({ startsOn: starts_on, rate })),
    offeredNumber: offered ?? "",
    mark: now.mark,
    isAdmin: !access.isAccountant,
    pictures,
    request: crypto.randomUUID(),
    heldAs: ["payment", access.user.id, access.user.orgId, asked.client, asked.invoice].join(":"),
  };
}

// ── What was received ───────────────────────────────────────────────────────────────

export type ReceivedPayment = {
  id: string;
  client: string;
  /** Null when an old list says that it was paid, and not when. */
  paidOn: string | null;
  amount: Money;
  withheld: Money;
  isImported: boolean;
  undone: { on: string; why: string } | null;
  receipt: { id: string; number: string } | null;
  lines: { number: string; amount: Money }[];
  files: { id: string; kind: PaymentFileKind }[];
};

const pageOf = 50;

export type ReceivedView = {
  payments: ReceivedPayment[];
  /** How many stand before these, and before the next ones when there are any. */
  skipped: number;
  next: number | null;
};

export async function loadReceived(
  skipped: number,
  store: SessionCookieStore,
): Promise<ReceivedView | null> {
  if (!(await invoiceAccess(store))) return null;

  const { data, error } = await createSessionClient(store).rpc("money_received", { skip: skipped });

  if (error !== null) throw error;

  const payments = (data as PaymentNow[]).map(paymentOf);

  return {
    payments: payments.slice(0, pageOf),
    skipped,
    next: payments.length > pageOf ? skipped + pageOf : null,
  };
}

export type PaymentView = {
  payment: ReceivedPayment;
  /** As it was given, and the pictures for a download of it. Null when none was made. */
  receipt: (PagePictures & { number: string; says: ReceiptSays; maySign: boolean }) | null;
};

export async function loadPayment(
  paymentId: string,
  store: SessionCookieStore,
): Promise<PaymentView | null> {
  const access = await invoiceAccess(store);

  if (!access || !id.test(paymentId)) return null;

  const supabase = createSessionClient(store);
  const [{ data: now, error }, { data: row, error: receiptError }] = await Promise.all([
    supabase.rpc("payment_now", { payment: paymentId }),
    supabase
      .from("receipts")
      .select(receiptColumns)
      .match({ org_id: access.user.orgId, payment_id: paymentId })
      .maybeSingle()
      .overrideTypes<ReceiptRow, { merge: false }>(),
  ]);

  if (error ?? receiptError) throw error ?? receiptError;
  if (!now) return null;

  const payment = paymentOf(now);

  if (row === null) return { payment, receipt: null };

  // Nobody signs a receipt that is cancelled.
  const maySign = !access.isAccountant && payment.undone === null;
  const paths = maySign
    ? await paperPicturePaths(access.user, store)
    : { signature: null, stamp: null };

  return {
    payment,
    receipt: {
      number: row.number,
      says: {
        receivedOn: row.received_on,
        amount: row.amount,
        withheld: row.withheld,
        vat:
          row.before_vat === null || row.vat === null
            ? null
            : { before: row.before_vat, amount: row.vat, rate: row.vat_rate },
        lines: row.lines.map(({ number, invoiced_on, amount }) => ({
          number,
          invoicedOn: invoiced_on,
          amount,
        })),
        client: {
          name: row.client_name,
          address: row.client_address,
          taxNumber: row.client_tax_number,
          branch: row.client_branch,
        },
        company: companySaid({
          name_th: row.company_name_th,
          name_en: row.company_name_en,
          address_th: row.company_address_th,
          address_en: row.company_address_en,
          tax_number: row.company_tax_number,
          branch: row.company_branch,
          logo_path: null,
        }),
      },
      maySign,
      ...(await pagePictures(row.company_logo_path, paths, store)),
    },
  };
}

/** An address of one of a payment's papers that is good for the hour, or null. */
export async function paymentFileAddress(
  file: { paymentId: string; fileId: string },
  store: SessionCookieStore,
): Promise<string | null> {
  if (!id.test(file.paymentId) || !id.test(file.fileId)) return null;

  const supabase = createSessionClient(store);
  const { data: row } = await supabase
    .from("payment_files")
    .select("path")
    .match({ id: file.fileId, payment_id: file.paymentId })
    .maybeSingle();

  if (!row) return null;

  const { data } = await supabase.storage.from(paymentBucket).createSignedUrl(row.path, 60 * 60);

  return data?.signedUrl ?? null;
}

// ── An old list ─────────────────────────────────────────────────────────────────────

export type ImportBatch = {
  id: string;
  fileName: string;
  rowsIn: number;
  importedOn: string;
  undone: { on: string; why: string } | null;
  /** Until something in it was paid, undone or changed. */
  canUndo: boolean;
};

export type ImportView = {
  today: string;
  /** What the company's last list called its columns. */
  remembered: Remembered;
  /** What goes in front of a short number, for a person to agree with. */
  prefix: string;
  batches: ImportBatch[];
  clients: InvoiceClient[];
};

export async function loadImport(store: SessionCookieStore): Promise<ImportView | null> {
  if (!(await invoiceAccess(store))) return null;

  const supabase = createSessionClient(store);
  const [{ data: now, error }, { data: clients, error: clientsError }] = await Promise.all([
    supabase.rpc("import_start"),
    supabase.rpc("invoice_clients"),
  ]);

  if (error ?? clientsError) throw error ?? clientsError;
  if (!now) return null;

  return {
    today: now.today,
    remembered: now.columns ?? {},
    prefix: now.prefix,
    batches: (now.batches as BatchNow[]).map((batch) => ({
      id: batch.id,
      fileName: batch.file_name,
      rowsIn: batch.rows_in,
      importedOn: batch.imported_on,
      undone:
        batch.undone_on === null
          ? null
          : { on: batch.undone_on, why: batch.undone_why ?? "" },
      canUndo: batch.can_undo,
    })),
    clients: clientsOf(clients),
  };
}

// ── What the database answers ───────────────────────────────────────────────────────

const openOf = (invoice: OpenNow): OpenInvoice => ({
  id: invoice.id,
  isImported: invoice.imported,
  number: invoice.number,
  clientId: invoice.client_id,
  client: invoice.client,
  invoicedOn: invoice.invoiced_on,
  dueOn: invoice.due_on,
  vatRate: invoice.vat_rate,
  beforeVat: invoice.before_vat,
  total: invoice.total,
  left: invoice.left,
});

const paymentOf = (payment: PaymentNow): ReceivedPayment => ({
  id: payment.id,
  client: payment.client,
  paidOn: payment.paid_on,
  amount: payment.amount,
  withheld: payment.withheld,
  isImported: payment.imported,
  undone:
    payment.undone_on === null
      ? null
      : { on: payment.undone_on, why: payment.undone_why ?? "" },
  receipt: payment.receipt && { id: payment.receipt.id, number: payment.receipt.number },
  lines: payment.lines.map(({ number, amount }) => ({ number, amount })),
  files: payment.files.map(({ id, kind }) => ({ id, kind })),
});

const partyOf = (party: PartyNow): PaperParty => ({
  name: party.name,
  address: party.address,
  taxNumber: party.tax_number,
  branch: party.branch,
});

// Amounts as text: as a number each would pass through floating point.
const receiptColumns =
  "number, received_on, amount::text, withheld::text, before_vat::text, vat::text, vat_rate, " +
  "lines, client_name, client_address, client_tax_number, client_branch, company_name_th, " +
  "company_name_en, company_address_th, company_address_en, company_tax_number, " +
  "company_branch, company_logo_path";

type PartyNow = { name: string; address: string; tax_number: string; branch: string };

type BatchNow = {
  id: string;
  file_name: string;
  rows_in: number;
  imported_on: string;
  undone_on: string | null;
  undone_why: string | null;
  can_undo: boolean;
};

type OpenNow = {
  id: string;
  imported: boolean;
  number: string;
  client_id: string;
  client: string;
  invoiced_on: string;
  due_on: string;
  vat_rate: number;
  before_vat: Money;
  total: Money;
  left: Money;
};

type FormNow = {
  client: PartyNow;
  company: CompanyNow;
  mark: string;
  today: string;
  open: OpenNow[];
  rates: { starts_on: string; rate: number }[];
};

type PaymentNow = {
  id: string;
  client: string;
  paid_on: string | null;
  amount: Money;
  withheld: Money;
  imported: boolean;
  undone_on: string | null;
  undone_why: string | null;
  receipt: { id: string; number: string } | null;
  lines: { number: string; amount: Money }[];
  files: { id: string; kind: PaymentFileKind }[];
};

type ReceiptRow = {
  number: string;
  received_on: string;
  amount: Money;
  withheld: Money;
  before_vat: Money | null;
  vat: Money | null;
  vat_rate: number | null;
  lines: { number: string; invoiced_on: string; amount: Money }[];
  client_name: string;
  client_address: string;
  client_tax_number: string;
  client_branch: string;
  company_name_th: string;
  company_name_en: string;
  company_address_th: string;
  company_address_en: string;
  company_tax_number: string;
  company_branch: string;
  company_logo_path: string | null;
};
