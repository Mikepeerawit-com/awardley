import "server-only";

import { invoiceAccess } from "@/lib/invoices/access";
import type { Money } from "@/lib/price-sheet/price-sheet";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";

import { billBucket, type BillFileKind, type Unread } from "./bill-file";
import { less } from "./money-in";
import {
  blankBill,
  monthsLater,
  workedOut,
  type BillCompany,
  type BillKind,
  type BillOrder,
  type BillRate,
  type OpenBill,
  type Special,
  type TaxInvoice,
  type TypedBill,
} from "./money-out";
import { openBill } from "./open-bill";
import type { PaymentFileKind } from "./payment-file";
import { isWhole, type BillRead } from "./read-bill";
import { billOrders, offeredOf, saidBy, supplierOf } from "./save-bills";

/**
 * What the pages of money out draw, for whoever may use the tax invoices (ADR-0052). Null is for
 * anybody else, and for what is not there. Amounts come as text and stay text.
 */

const id = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

// ── What waits ──────────────────────────────────────────────────────────────────────

/** A file that nobody has saved as a bill yet. */
export type WaitingFile = {
  id: string;
  name: string;
  kind: BillFileKind;
  /** Blank where the file did not say. */
  supplier: string;
  total: Money | "";
  /** What stands in the way first: where it is, whether its bill is there, and then what was read. */
  state: "removing" | "missing" | "same" | "whole" | "part" | "new" | Unread;
  /** The bill that it is another copy of. */
  sameAs: string | null;
};

export type MoneyOutView = { today: string; files: WaitingFile[]; bills: OpenBill[] };

export async function loadMoneyOut(store: SessionCookieStore): Promise<MoneyOutView | null> {
  if (!(await invoiceAccess(store))) return null;

  const supabase = createSessionClient(store);
  const [{ data, error }, { data: suppliers, error: other }] = await Promise.all([
    supabase.rpc("money_out"),
    supabase.rpc("bill_suppliers"),
  ]);

  // Nothing is to be paid, or nobody knows: that is not the same, here and below.
  if (error ?? other) throw error ?? other;

  const now = data as { today: string; files: FileNow[]; bills: OpenNow[] } | null;

  return (
    now && {
      today: now.today,
      files: now.files.map((file) => waitingOf(file, suppliers as SupplierNow[])),
      bills: now.bills.map(openOf),
    }
  );
}

function waitingOf(file: FileNow, suppliers: SupplierNow[]): WaitingFile {
  const { read } = file;
  const supplier = read && supplierOf(read, suppliers);

  return {
    id: file.id,
    name: file.name,
    kind: file.kind,
    supplier: suppliers.find((each) => each.id === supplier)?.name ?? read?.sellerName ?? "",
    total: read?.total ?? "",
    state: file.being_removed
      ? "removing"
      : !file.arrived
        ? "missing"
        : file.same_as !== null
          ? "same"
          : read !== null
            ? isWhole(read)
              ? "whole"
              : "part"
            : (file.unread ?? "new"),
    sameAs: file.same_as,
  };
}

// ── One bill ────────────────────────────────────────────────────────────────────────

/** All that is told of a supplier here. */
export type BillSupplier = {
  id: string;
  name: string;
  legalName: string;
  taxNumber: string;
  branch: string;
};

export type BillFile = { id: string; name: string; kind: BillFileKind; address: string | null };

export type SavedBill = {
  id: string;
  version: number;
  number: string;
  supplier: string;
  orderNumber: string | null;
  /** The one that came later, where it did. */
  taxInvoice?: { number: string; on: string } | null;
  cancelled: { on: string; why: string } | null;
  /** What the supplier still gets of it. Null once it is cancelled. */
  toPay: Money | null;
  payments: { id: string; paidOn: string; amount: Money; isUndone: boolean }[];
};

export type BillFormView = {
  bill: SavedBill | null;
  /** One that waits, or those of a saved bill. */
  files: BillFile[];
  read: BillRead | null;
  unread: Unread | null;
  begun: TypedBill;
  suppliers: BillSupplier[];
  /** A supplier that the file names without saying that they sold, and the order that goes with them. */
  offered: { supplierId: string; orderId: string } | null;
  /** Of the supplier it begins with, or of the one that is offered. */
  orders: BillOrder[];
  company: BillCompany;
  rates: BillRate[];
  today: string;
  request: string;
  heldAs: string;
};

/** A bill to type in, one file to check, or a bill that was saved. */
export async function loadBill(
  asked: { file?: string; bill?: string },
  store: SessionCookieStore,
): Promise<BillFormView | { isOn: string } | null> {
  const access = await invoiceAccess(store);
  const what = asked.file ?? asked.bill ?? null;

  if (!access || (what !== null && !id.test(what))) return null;

  const supabase = createSessionClient(store);
  const [{ data: start, error }, { data: listed, error: other }] = await Promise.all([
    supabase.rpc("bill_start"),
    supabase.rpc("bill_suppliers"),
  ]);

  if (error ?? other) throw error ?? other;

  const { today, company, rates } = start as StartNow;
  const suppliers = listed as SupplierNow[];
  const view: BillFormView = {
    bill: null,
    files: [],
    read: null,
    unread: null,
    begun: blankBill,
    suppliers: suppliers.map(({ id, name, legal_name, tax_number, branch }) => ({
      id, name, legalName: legal_name, taxNumber: tax_number, branch,
    })),
    offered: null,
    orders: [],
    company: { names: [company.name_th, company.name_en], taxNumber: company.tax_number },
    rates: rates.map(({ kind, starts_on, rate }) => ({ kind, startsOn: starts_on, rate })),
    today,
    request: crypto.randomUUID(),
    heldAs: ["bill", access.user.id, access.user.orgId, what ?? "typed"].join(":"),
  };

  if (asked.bill !== undefined) return savedBill(asked.bill, view, store);
  if (asked.file === undefined) return view;

  const { data: file, error: failed } = await supabase
    .from("bill_files")
    .select("id, path, file_name, kind, read, unread, bill_id")
    .eq("id", asked.file)
    .maybeSingle()
    .overrideTypes<FileRow, { merge: false }>();

  if (failed) throw failed;
  if (file === null) return null;
  if (file.bill_id !== null) return { isOn: file.bill_id };

  const { read, unread } =
    file.read === null && file.unread === null && file.kind === "pdf"
      ? // Sent, and its reading was cut off.
        await readAgain(file.path, store)
      : file;
  const supplierId = (read && supplierOf(read, suppliers)) ?? "";
  const offered = supplierId === "" && read ? offeredOf(read, suppliers) : null;
  const orders = supplierId || offered ? await billOrders(supplierId || offered!, store) : [];
  const orderId = orders.find(({ number }) => number === read?.orderNumber)?.id ?? "";

  return {
    ...view,
    files: [await withAddress({ id: file.id, name: file.file_name, kind: file.kind, path: file.path }, store)],
    read,
    unread,
    offered: offered === null ? null : { supplierId: offered, orderId },
    orders,
    begun: read === null ? blankBill : {
      ...blankBill,
      supplierId,
      branch: read.sellerBranch,
      number: read.number,
      billedOn: read.billedOn,
      dueOn: read.dueOn,
      beforeVat: read.beforeVat,
      vatBase: read.vatBase === read.beforeVat || read.vatBase === "" ? null : read.vatBase,
      vat: read.vat,
      total: read.total,
      buyerName: read.buyerName,
      buyerTaxNumber: read.buyerTaxNumber,
      taxInvoice: read.taxInvoice || "none",
      orderId: supplierId === "" ? "" : orderId,
    },
  };
}

async function readAgain(path: string, store: SessionCookieStore) {
  const { data } = await createSessionClient(store).storage.from(billBucket).download(path);

  return data
    ? saidBy(await openBill(new Uint8Array(await data.arrayBuffer())), store)
    : { read: null, unread: null };
}

async function savedBill(
  bill: string,
  view: BillFormView,
  store: SessionCookieStore,
): Promise<BillFormView | null> {
  const supabase = createSessionClient(store);
  const [{ data, error }, { data: paths, error: other }] = await Promise.all([
    supabase.rpc("bill_now", { bill }),
    supabase.from("bill_files").select("id, path").eq("bill_id", bill),
  ]);

  if (error ?? other) throw error ?? other;
  if (!data) return null;

  const now = data as BillNow;
  const begun = typedOf(now);
  // For as long as it is what would be worked out, it goes on following what it is worked out on.
  const { workedHeld } = workedOut(begun, { company: view.company, rates: view.rates, orders: [] });
  const pathOf = new Map(paths!.map((file) => [file.id as string, file.path as string]));

  return {
    ...view,
    bill: {
      id: now.id,
      version: now.version,
      number: now.number,
      supplier: now.supplier,
      orderNumber: now.purchase_order,
      taxInvoice:
        now.tax_invoice_number === null || now.tax_invoice_on === null
          ? null
          : { number: now.tax_invoice_number, on: now.tax_invoice_on },
      cancelled:
        now.cancelled_on === null ? null : { on: now.cancelled_on, why: now.cancelled_why ?? "" },
      toPay: now.to_pay,
      payments: now.payments.map(({ id, paid_on, amount, undone }) => ({
        id, paidOn: paid_on, amount, isUndone: undone,
      })),
    },
    files: await Promise.all(
      now.files.map((file) => withAddress({ ...file, path: pathOf.get(file.id) ?? null }, store)),
    ),
    orders: await billOrders(now.supplier_id, store),
    begun: now.withheld === (workedHeld ?? "0.00") ? begun : { ...begun, held: now.withheld },
  };
}

/** What stands in its boxes. */
const typedOf = (now: BillNow): TypedBill => ({
  supplierId: now.supplier_id,
  branch: now.supplier_branch,
  number: now.number,
  billedOn: now.billed_on,
  invoicedOn: now.tax_invoice_on ?? "",
  dueOn: now.due_on ?? "",
  beforeVat: now.before_vat ?? "",
  vatBase: now.vat_base === null || now.vat_base === now.before_vat ? null : now.vat_base,
  vat: now.vat ?? "",
  total: now.total,
  buyerName: now.buyer_name,
  buyerTaxNumber: now.buyer_tax_number,
  kind: now.kind,
  rate: now.withheld_rate === null ? "none" : String(now.withheld_rate),
  held: null,
  taxInvoice: now.tax_invoice,
  special: now.special ?? "",
  // Nobody decided it for one that had nothing to use.
  claims: now.tax_invoice === "full" ? now.claims_vat : null,
  claimLater:
    now.claimed_in === null ? 0 : monthsLater(now.tax_invoice_on ?? now.billed_on, now.claimed_in),
  orderId: now.purchase_order_id ?? "",
  note: now.note,
});

/** An address that is good for the hour. */
async function withAddress(
  { path, ...file }: Omit<BillFile, "address"> & { path: string | null },
  store: SessionCookieStore,
): Promise<BillFile> {
  if (path === null) return { ...file, address: null };

  const { data } = await createSessionClient(store)
    .storage.from(billBucket)
    .createSignedUrl(path, 60 * 60);

  return { ...file, address: data?.signedUrl ?? null };
}

// ── A payment that goes out ─────────────────────────────────────────────────────────

/** A paid bill that another one looks like, with the latest payment of it. */
export type PaidBefore = { id: string; number: string; paymentId: string; paidOn: string };

export type BillPaymentFormView = {
  supplier: { id: string; name: string };
  today: string;
  /** The supplier's bills with something left, the first due first. */
  open: (OpenBill & { paidBefore: PaidBefore[] })[];
  /** The one that the payment was begun from. */
  chosen: string | null;
  request: string;
  heldAs: string;
};

export async function loadBillPaymentForm(
  bill: string,
  store: SessionCookieStore,
): Promise<BillPaymentFormView | null> {
  const access = await invoiceAccess(store);

  if (!access || !id.test(bill)) return null;

  const { data, error } = await createSessionClient(store).rpc("bill_payment_form", { bill });

  if (error !== null) throw error;

  const now = data as PaymentFormNow | null;

  return (
    now && {
      supplier: { id: now.supplier_id, name: now.supplier },
      today: now.today,
      open: now.open.map((open) => ({
        ...openOf(open),
        paidBefore: open.paid_before.map(({ id, number, payment, paid_on }) => ({
          id, number, paymentId: payment, paidOn: paid_on,
        })),
      })),
      chosen: now.open.some((open) => open.id === bill) ? bill : null,
      request: crypto.randomUUID(),
      heldAs: ["bill-payment", access.user.id, access.user.orgId, bill].join(":"),
    }
  );
}

export type BillPayment = {
  id: string;
  supplier: string;
  paidOn: string;
  amount: Money;
  withheld: Money;
  undone: { on: string; why: string } | null;
  lines: { id: string; number: string; money: Money; withheld: Money }[];
  files: { id: string; kind: PaymentFileKind }[];
};

const pageOf = 50;

export type BillsPaidView = {
  payments: BillPayment[];
  /** How many stand before these, and before the next ones when there are any. */
  skipped: number;
  next: number | null;
};

export async function loadBillsPaid(
  skipped: number,
  store: SessionCookieStore,
): Promise<BillsPaidView | null> {
  if (!(await invoiceAccess(store))) return null;

  const { data, error } = await createSessionClient(store).rpc("bills_paid", { skip: skipped });

  if (error !== null) throw error;

  const payments = (data as PaymentNow[]).map(paymentOf);

  return {
    payments: payments.slice(0, pageOf),
    skipped,
    next: payments.length > pageOf ? skipped + pageOf : null,
  };
}

export async function loadBillPayment(
  payment: string,
  store: SessionCookieStore,
): Promise<BillPayment | null> {
  if (!(await invoiceAccess(store)) || !id.test(payment)) return null;

  const { data, error } = await createSessionClient(store).rpc("bill_payment_now", { payment });

  if (error !== null) throw error;

  return data && paymentOf(data);
}

// ── What the database answers ───────────────────────────────────────────────────────

const openOf = (bill: OpenNow): OpenBill => ({
  id: bill.id,
  version: bill.version,
  number: bill.number,
  supplierId: bill.supplier_id,
  supplier: bill.supplier,
  billedOn: bill.billed_on,
  dueOn: bill.due_on,
  hasTaxInvoice: bill.tax_invoice !== "none",
  left: bill.left,
  withheld: bill.withheld,
});

const paymentOf = (payment: PaymentNow): BillPayment => ({
  id: payment.id,
  supplier: payment.supplier,
  paidOn: payment.paid_on,
  amount: payment.amount,
  withheld: payment.withheld,
  undone:
    payment.undone_on === null
      ? null
      : { on: payment.undone_on, why: payment.undone_why ?? "" },
  lines: payment.lines.map(({ id, number, amount, withheld }) => ({
    id, number, money: less(amount, withheld), withheld,
  })),
  files: payment.files,
});

type SupplierNow = {
  id: string;
  name: string;
  legal_name: string;
  tax_number: string;
  branch: string;
};

type FileNow = {
  id: string;
  name: string;
  kind: BillFileKind;
  read: BillRead | null;
  unread: Unread | null;
  arrived: boolean;
  being_removed: boolean;
  same_as: string | null;
};

type FileRow = {
  id: string;
  path: string;
  file_name: string;
  kind: BillFileKind;
  read: BillRead | null;
  unread: Unread | null;
  bill_id: string | null;
};

type OpenNow = {
  id: string;
  version: number;
  number: string;
  supplier_id: string;
  supplier: string;
  billed_on: string;
  due_on: string | null;
  tax_invoice: TaxInvoice;
  left: Money;
  withheld: Money;
};

type StartNow = {
  today: string;
  company: { name_th: string; name_en: string; tax_number: string };
  rates: { kind: string; starts_on: string; rate: number }[];
};

type BillNow = {
  id: string;
  version: number;
  supplier_id: string;
  supplier: string;
  supplier_branch: string;
  number: string;
  billed_on: string;
  due_on: string | null;
  before_vat: Money | null;
  vat_base: Money | null;
  vat: Money | null;
  total: Money;
  buyer_name: string;
  buyer_tax_number: string;
  kind: BillKind;
  withheld_rate: number | null;
  withheld: Money;
  tax_invoice: TaxInvoice;
  tax_invoice_number: string | null;
  tax_invoice_on: string | null;
  special: Special | null;
  claims_vat: boolean;
  claimed_in: string | null;
  purchase_order_id: string | null;
  purchase_order: string | null;
  note: string;
  cancelled_on: string | null;
  cancelled_why: string | null;
  to_pay: Money | null;
  files: { id: string; name: string; kind: BillFileKind }[];
  payments: { id: string; paid_on: string; amount: Money; undone: boolean }[];
};

type PaymentFormNow = {
  supplier_id: string;
  supplier: string;
  today: string;
  open: (OpenNow & {
    paid_before: { id: string; number: string; payment: string; paid_on: string }[];
  })[];
};

type PaymentNow = {
  id: string;
  supplier: string;
  paid_on: string;
  amount: Money;
  withheld: Money;
  undone_on: string | null;
  undone_why: string | null;
  lines: { id: string; number: string; amount: Money; withheld: Money }[];
  files: { id: string; kind: PaymentFileKind }[];
};
