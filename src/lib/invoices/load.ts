import "server-only";

import { plusDays, todayIn } from "@/lib/calendar-date";
import { plainForms } from "@/lib/item-list/lines";
import { orgSettingsOf } from "@/lib/org/org";
import { companySaid, type CompanyNow } from "@/lib/papers/company-details";
import type { KnownDraft } from "@/lib/papers/draft";
import { paperFigures } from "@/lib/papers/figures";
import type { PaperCompany } from "@/lib/papers/paper";
import { pagePictures, paperPicturePaths, type PagePictures } from "@/lib/papers/pictures";
import { vatPercent, type Money } from "@/lib/price-sheet/price-sheet";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";

import { invoiceAccess } from "./access";
import {
  withPoNamesAtFirst,
  type InvoiceLanguage,
  type InvoiceLine,
  type InvoiceSays,
  type InvoiceTerms,
} from "./paper";
import { poBucket } from "./po-file";
import { blankLine, vatOf, type InvoiceClient, type PoFormLine, type TypedPo } from "./po-form";
import { poWords, type PoWords } from "./po-words";
import { readPo, type PoRead } from "./read-po";
import { unitInThai } from "./units";

/**
 * What the tax invoice pages draw, for the company's Administrators and its accountant (ADR-0049).
 *
 * Everything comes from functions that were made for these pages and name no supplier, cost or
 * client request, so there is nothing of those to pass on. Null is for anybody else, and for what
 * is not there: the two are one answer.
 */

// ── The start ───────────────────────────────────────────────────────────────────────

export type InvoiceStart = {
  /** With something left to invoice. Those with a draft come first. Amounts are before VAT. */
  open: {
    id: string;
    number: string;
    client: string;
    hasDraft: boolean;
    invoiced: Money;
    left: Money;
  }[];
  latest: {
    id: string;
    number: string;
    client: string;
    poNumber: string;
    invoicedOn: string;
    amount: Money;
  }[];
};

export async function loadInvoiceStart(store: SessionCookieStore): Promise<InvoiceStart | null> {
  const { data } = await createSessionClient(store).rpc("tax_invoice_start");
  const start = data as StartNow | null;

  return (
    start && {
      open: start.open.map(({ id, number, client, has_draft, lines, issued }) => ({
        id,
        number,
        client,
        hasDraft: has_draft,
        // As their invoices add them up, and not once more together: each was rounded by itself.
        invoiced: beforeVat(issued.map((line) => [line.quantity, line.unit_price])),
        left: beforeVat(lines.map((line) => [line.quantity - line.invoiced, line.unit_price])),
      })),
      latest: start.latest.map(({ id, number, client, po_number, invoiced_on, lines }) => ({
        id,
        number,
        client,
        poNumber: po_number,
        invoicedOn: invoiced_on,
        amount: beforeVat(lines.map((line) => [line.quantity, line.unit_price])),
      })),
    }
  );
}

function beforeVat(lines: [quantity: number, unitPrice: number][]): Money {
  return paperFigures(
    lines.map(([quantity, unitPrice]) => ({ quantity, unitPrice })),
    { discount: "0.00", vat: "none", vatRate: 0 },
  )!.subtotal;
}

// ── A PO, read or typed ─────────────────────────────────────────────────────────────

export type PoFormView = {
  /** Null for one that is not saved. */
  po: { id: string; version: number; isInvoiced: boolean } | null;
  clients: InvoiceClient[];
  begun: TypedPo;
  /** All of it was read from its file, and is only to be checked. Otherwise it is typed. */
  isRead: boolean;
  /** What each line of the file says its VAT is, in percent, for none to be saved under another. */
  lineVats?: (string | null)[];
  /** The names that were checked before, by the words in the PO. */
  knownNames: Record<string, string>;
  /** Why a file that is there has to be typed from. */
  unread: Unread | null;
  /** Whether that file names another money, for the prices that are typed instead. */
  isInOtherMoney?: boolean;
  /** To look at beside the form, good for the hour. */
  fileAddress: string | null;
  /** Whose typing it is and on what, for the browser to hold it under until it is saved. */
  heldAs: string;
};

export type Unread = Exclude<PoWords, { ok: true }>["reason"] | NonNullable<PoRead["problem"]>;

const fileId = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** A new PO: an empty form, or what its file says. */
export async function loadNewPo(
  { file, at }: { file: string | null; at: Date },
  store: SessionCookieStore,
): Promise<PoFormView | null> {
  const access = await invoiceAccess(store);

  if (!access || (file !== null && !fileId.test(file))) return null;

  const supabase = createSessionClient(store);
  const [{ data: clients }, { timezone }] = await Promise.all([
    supabase.rpc("invoice_clients"),
    orgSettingsOf(access.user.orgId),
  ]);
  const view: PoFormView = {
    po: null,
    clients: clientsOf(clients),
    begun: {
      clientId: "",
      number: "",
      orderedOn: todayIn(timezone, at),
      vat: "7",
      fileId: null,
      lines: [blankLine],
      total: "",
    },
    isRead: false,
    knownNames: {},
    unread: null,
    fileAddress: null,
    heldAs: heldAs(access.user, file ?? "typed"),
  };

  if (file === null) return view;

  const path = `${access.user.orgId}/${file}.pdf`;
  const [{ data: bytes }, fileAddress] = await Promise.all([
    supabase.storage.from(poBucket).download(path),
    poFileAddress(path, store),
  ]);

  if (!bytes) return null;

  const words = await poWords(new Uint8Array(await bytes.arrayBuffer()));
  const po = words.ok ? readPo(words.words) : null;
  const unread = words.ok ? po!.problem : words.reason;

  if (po === null) {
    return {
      ...view,
      begun: { ...view.begun, orderedOn: "", fileId: file },
      unread,
      fileAddress,
    };
  }

  const { data: names } = await supabase.rpc("known_item_names", {
    names: po.lines.map(({ poName }) => poName),
  });
  const known = new Map(
    Object.entries((names ?? {}) as Record<string, { name_th: string; name_en: string }>),
  );
  const isOneRate = new Set(po.lines.map(({ rate }) => rate)).size === 1;

  return {
    ...view,
    begun: {
      ...view.begun,
      clientId: clientNamed(po.rows, view.clients),
      number: po.number,
      orderedOn: po.orderedOn,
      vat: po.vatRate === null ? "" : vatOf(po.vatRate),
      fileId: file,
      lines:
        po.lines.length === 0
          ? [blankLine]
          : po.lines.map(
              ({ label, poName, quantity, unit, unitPrice }): PoFormLine => ({
                id: null,
                label,
                poName,
                nameTh: known.get(poName)?.name_th ?? "",
                nameEn: known.get(poName)?.name_en ?? "",
                quantity,
                unit: unitInThai(unit),
                unitPrice: po.isInOtherMoney ? "" : unitPrice,
              }),
            ),
    },
    isRead: unread === null,
    // One rate that no invoice here has is asked for over all of them, and the page says so.
    lineVats:
      isOneRate && po.vatRate === null ? [] : po.lines.map(({ rate }) => vatPercent(rate)),
    knownNames: Object.fromEntries(
      [...known].map(([poName, { name_th }]) => [poName, name_th]),
    ),
    unread,
    isInOtherMoney: po.isInOtherMoney,
    fileAddress,
  };
}

/** The one saved client that the PO names, by its tax number or else by its name. Nobody, if two. */
export function clientNamed(rows: string[], clients: InvoiceClient[]): string {
  const plain = (text: string) => plainForms(text).toLowerCase().replaceAll(/\s+/g, " ").trim();
  const said = plain(rows.join(" "));
  const digits = said.replaceAll(/(?<=\d)[- ](?=\d)/g, "");
  const byNumber = clients.filter(({ taxNumber }) => {
    const number = taxNumber.replaceAll(/\D/g, "");

    return number.length === 13 && digits.includes(number);
  });
  const byName = (byNumber.length > 0 ? byNumber : clients).filter(
    ({ name }) => plain(name) !== "" && said.includes(plain(name)),
  );
  const found = byNumber.length === 1 ? byNumber : byName;

  return found.length === 1 ? found[0].id : "";
}

/** A saved PO, to be put right. Once something of it is invoiced only the names can be. */
export async function loadSavedPo(
  id: string,
  store: SessionCookieStore,
): Promise<PoFormView | null> {
  const [access, now, { data: clients }] = await Promise.all([
    invoiceAccess(store),
    poNow(id, store),
    createSessionClient(store).rpc("invoice_clients"),
  ]);

  if (!access || now === null) return null;

  return {
    po: {
      id,
      version: now.version,
      isInvoiced: Object.values(now.quantities).some(({ invoiced }) => invoiced > 0),
    },
    clients: clientsOf(clients),
    begun: asTyped(now),
    isRead: false,
    knownNames: {},
    unread: null,
    fileAddress: now.has_file ? await savedFileAddress(id, store) : null,
    heldAs: heldAs(access.user, id),
  };
}

/** A saved PO as the form has it, and as of when. */
export async function savedPo(
  id: string,
  store: SessionCookieStore,
): Promise<{ po: TypedPo; version: number } | null> {
  const now = await poNow(id, store);

  return now && { po: asTyped(now), version: now.version };
}

const asTyped = (now: PoNow): TypedPo => ({
  clientId: now.client_id,
  number: now.po_number,
  orderedOn: now.ordered_on,
  vat: vatOf(now.vat_rate),
  fileId: null,
  lines: now.lines.map((line) => ({
    id: line.id,
    label: line.label,
    poName: line.po_name,
    nameTh: line.name_th,
    nameEn: line.name_en,
    quantity: String(now.quantities[line.id].ordered),
    unit: line.unit,
    unitPrice: String(line.unit_price),
  })),
  total: "",
});

const heldAs = ({ id, orgId }: { id: string; orgId: string }, what: string) =>
  ["client-po", id, orgId, what].join(":");

/** An address of a PO's file that is good for the hour, or null where there is none. */
export async function savedFileAddress(
  id: string,
  store: SessionCookieStore,
): Promise<string | null> {
  if (!fileId.test(id)) return null;

  const { data } = await createSessionClient(store)
    .from("client_pos")
    .select("file_path")
    .eq("id", id)
    .maybeSingle();

  return data?.file_path ? poFileAddress(data.file_path, store) : null;
}

async function poFileAddress(path: string, store: SessionCookieStore): Promise<string | null> {
  const { data } = await createSessionClient(store)
    .storage.from(poBucket)
    .createSignedUrl(path, 60 * 60);

  return data?.signedUrl ?? null;
}

// ── What was delivered, and the invoice for it ──────────────────────────────────────

export type DeliveryView = {
  po: { id: string; hasFile: boolean };
  today: string;
  says: InvoiceSays;
  lines: (InvoiceLine & { id: string; ordered: number; invoiced: number })[];
  /** The draft that is there, and what the boxes begin with. */
  draft: KnownDraft;
  terms: InvoiceTerms;
  /** What was typed in place of the number offered, or null. */
  typedNumber: string | null;
  offeredNumber: string;
  paymentDays: number | null;
  /** The saved client, to put right what the invoice says of it. */
  client: InvoiceClient | null;
  /** The invoices that were issued from this PO, the last one first. */
  issued: { id: string; number: string; invoicedOn: string }[];
  /** What the page shows, for the issuing to be held to. */
  mark: string;
  /** An Administrator, who can fill in what is missing of the company. */
  isAdmin: boolean;
  /** The logo. Nobody signs a draft. */
  pictures: PagePictures["pictures"];
};

export async function loadDelivery(
  id: string,
  store: SessionCookieStore,
): Promise<DeliveryView | null> {
  const [access, now] = await Promise.all([invoiceAccess(store), poNow(id, store)]);

  if (!access || now === null) return null;

  const { draft } = now;
  const invoicedOn = draft?.invoiced_on ?? now.today;
  const supabase = createSessionClient(store);
  const [{ data: offered }, { data: clients }, { data: issued }, { pictures }] = await Promise.all([
    supabase.rpc("next_invoice_number", { day: invoicedOn }),
    supabase.rpc("invoice_clients"),
    supabase
      .from("tax_invoices")
      .select("id, number, invoiced_on")
      .match({ org_id: access.user.orgId, client_po_id: id })
      .not("issued_at", "is", null)
      .order("issued_at", { ascending: false }),
    pagePictures(now.company.logo_path, { signature: null, stamp: null }, store),
  ]);

  return {
    po: { id, hasFile: now.has_file },
    today: now.today,
    says: {
      poNumber: now.po_number,
      vatRate: now.vat_rate,
      client: partyOf(now.client),
      company: companySaid(now.company),
      bankTh: now.bank_th,
      bankEn: now.bank_en,
    },
    lines: now.lines.map((line, index) => ({
      ...lineOf(line),
      place: index + 1,
      id: line.id,
      ordered: now.quantities[line.id].ordered,
      invoiced: now.quantities[line.id].invoiced,
      quantity: draft?.quantities[line.id] ?? 0,
    })),
    draft: draft && { id: draft.id, version: draft.version },
    terms: {
      invoicedOn,
      dueOn:
        draft?.due_on ??
        (now.payment_days === null ? "" : plusDays(invoicedOn, now.payment_days)),
      language: draft?.language ?? "th",
      withPoNames: draft?.with_po_names ?? withPoNamesAtFirst,
    },
    typedNumber: draft?.number ?? null,
    offeredNumber: offered ?? "",
    paymentDays: now.payment_days,
    client: clientsOf(clients).find((client) => client.id === now.client_id) ?? null,
    issued: (issued ?? []).map(({ id, number, invoiced_on }) => ({
      id,
      number: number ?? "",
      invoicedOn: invoiced_on,
    })),
    mark: now.mark,
    isAdmin: !access.isAccountant,
    pictures,
  };
}

// ── One that was issued ─────────────────────────────────────────────────────────────

export type IssuedView = PagePictures & {
  id: string;
  number: string;
  poId: string;
  version: number;
  issuedOn: string;
  says: InvoiceSays;
  lines: InvoiceLine[];
  terms: InvoiceTerms;
  /** An Administrator, who may put their signature and the stamp on a download of it. */
  maySign: boolean;
};

/** As it was issued: nothing on it is read from anywhere else. */
export async function loadIssued(
  id: string,
  store: SessionCookieStore,
): Promise<IssuedView | null> {
  const access = await invoiceAccess(store);

  if (!access || !fileId.test(id)) return null;

  const { orgId } = access.user;
  const [{ data: row }, { timezone }, paths] = await Promise.all([
    createSessionClient(store)
      .from("tax_invoices")
      .select(issuedColumns)
      .match({ org_id: orgId, id })
      .not("issued_at", "is", null)
      .maybeSingle()
      .overrideTypes<IssuedRow, { merge: false }>(),
    orgSettingsOf(orgId),
    access.isAccountant
      ? { signature: null, stamp: null }
      : paperPicturePaths(access.user, store),
  ]);

  if (row === null) return null;

  return {
    id,
    number: row.number,
    poId: row.client_po_id,
    version: row.version,
    issuedOn: todayIn(timezone, new Date(row.issued_at)),
    says: {
      poNumber: row.po_number,
      vatRate: row.vat_rate,
      client: {
        name: row.client_name,
        address: row.client_address,
        taxNumber: row.client_tax_number,
        branch: row.client_branch,
      },
      company: companyOf(row),
      bankTh: row.bank_th,
      bankEn: row.bank_en,
    },
    lines: [...row.lines]
      .sort((one, other) => one.line - other.line)
      .map((line) => ({ ...lineOf(line), place: line.line, quantity: Number(line.quantity) })),
    terms: {
      invoicedOn: row.invoiced_on,
      dueOn: row.due_on,
      language: row.language,
      withPoNames: row.with_po_names,
    },
    maySign: !access.isAccountant,
    ...(await pagePictures(row.company_logo_path, paths, store)),
  };
}

const companyOf = (row: IssuedRow): PaperCompany =>
  companySaid({
    name_th: row.company_name_th,
    name_en: row.company_name_en,
    address_th: row.company_address_th,
    address_en: row.company_address_en,
    tax_number: row.company_tax_number,
    branch: row.company_branch,
    logo_path: null,
  });

// ── What the database answers ───────────────────────────────────────────────────────

async function poNow(id: string, store: SessionCookieStore): Promise<PoNow | null> {
  if (!fileId.test(id)) return null;

  const { data } = await createSessionClient(store).rpc("client_po_now", { client_po: id });

  return data as PoNow | null;
}

const partyOf = (party: PartyNow) => ({
  name: party.name,
  address: party.address,
  taxNumber: party.tax_number,
  branch: party.branch,
});

/** Each field by name, so that one added to the answer cannot travel along. */
const lineOf = (line: LineNow) => ({
  label: line.label,
  poName: line.po_name,
  nameTh: line.name_th,
  nameEn: line.name_en,
  unit: line.unit,
  unitPrice: Number(line.unit_price),
});

export const clientsOf = (data: unknown): InvoiceClient[] =>
  ((data ?? []) as ClientNow[]).map((client) => ({
    ...partyOf(client),
    id: client.id,
    isVatRegistered: client.is_vat_registered,
    paymentDays: client.payment_days,
    version: client.version,
  }));

const issuedColumns =
  "number, client_po_id, version, issued_at, invoiced_on, due_on, language, with_po_names, " +
  "po_number, vat_rate, client_name, client_address, client_tax_number, client_branch, " +
  "company_name_th, company_name_en, company_address_th, company_address_en, " +
  "company_tax_number, company_branch, company_logo_path, bank_th, bank_en, " +
  "lines:tax_invoice_lines(line, label, po_name, name_th, name_en, unit, unit_price, quantity)";

type PartyNow = { name: string; address: string; tax_number: string; branch: string };

type ClientNow = PartyNow & {
  id: string;
  is_vat_registered: boolean;
  payment_days: number | null;
  version: number;
};

type LineNow = {
  label: string;
  po_name: string;
  name_th: string;
  name_en: string;
  unit: string;
  unit_price: number;
};

type StartNow = {
  open: {
    id: string;
    number: string;
    client: string;
    has_draft: boolean;
    lines: { quantity: number; invoiced: number; unit_price: number }[];
    issued: { quantity: number; unit_price: number }[];
  }[];
  latest: {
    id: string;
    number: string;
    client: string;
    po_number: string;
    invoiced_on: string;
    lines: { quantity: number; unit_price: number }[];
  }[];
};

type PoNow = {
  version: number;
  po_number: string;
  ordered_on: string;
  vat_rate: number;
  client_id: string;
  client: PartyNow;
  company: CompanyNow;
  bank_th: string;
  bank_en: string;
  payment_days: number | null;
  has_file: boolean;
  today: string;
  mark: string;
  lines: (LineNow & { id: string })[];
  quantities: Record<string, { ordered: number; invoiced: number }>;
  draft: {
    id: string;
    version: number;
    number: string | null;
    invoiced_on: string;
    due_on: string;
    language: InvoiceLanguage;
    with_po_names: boolean;
    quantities: Record<string, number>;
  } | null;
};

type IssuedRow = {
  number: string;
  client_po_id: string;
  version: number;
  issued_at: string;
  invoiced_on: string;
  due_on: string;
  language: InvoiceLanguage;
  with_po_names: boolean;
  po_number: string;
  vat_rate: number;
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
  bank_th: string;
  bank_en: string;
  lines: (LineNow & { line: number; quantity: number })[];
};
