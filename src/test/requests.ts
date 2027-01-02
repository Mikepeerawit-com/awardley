import type { SheetItem } from "@/lib/comparison/sheet";
import { offeredInstead, priceSheetSummary } from "@/lib/price-sheet/price-sheet";
import type { Quote } from "@/lib/quotes/quotes";
import type { RequestView } from "@/lib/tenders/request-items";
import type { SourcingItem, TenderScreenData } from "@/lib/tenders/tender-screen";
import type { Tender, TenderItem } from "@/lib/tenders/tenders";
import { yourQuotes } from "@/lib/tenders/viewer";

/**
 * **One made-up client request, and what each reader is handed of it**, for the tests of its
 * page. Mali owns it; Anan and Ploy find prices.
 *
 * An Item is written down once, whole, and the two views are cut from it the way
 * `loadTenderScreen` cuts them: the Owner's with everything, a colleague's with their own work
 * and no field for anybody else's (ADR-0020). So a test cannot hand a colleague a price the
 * loader would have kept back, and what is then missing from the page is missing for a reason.
 */
export const mali = { id: "mali", name: "Mali Srisuk" };
export const anan = { id: "anan", name: "Anan Wongchai" };
export const ploy = { id: "ploy", name: "Ploy Saetang" };

export type WholeItem = Omit<SheetItem, "sourcing"> &
  Pick<TenderItem, "outcome" | "outcomeAt" | "assignees"> & {
    noSupplierFound: SheetItem["sourcing"]["noSupplierFound"];
  };

export function aPrice(over: Partial<Quote> & { id: string }): Quote {
  const unitPrice = over.unitPrice ?? 100;

  return {
    tenderItemId: "item",
    supplierId: `supplier-${over.id}`,
    supplierName: `Supplier ${over.id}`,
    unitPrice,
    currency: "THB",
    quotedUnit: "piece",
    unitPriceReporting: unitPrice,
    fxRateMid: 1,
    fxRateApplied: 1,
    fxRateAsOf: "2026-08-11",
    fxRateIsStale: false,
    leadTimeDays: null,
    matchType: "exact",
    alternativeProductName: null,
    detailNotes: null,
    quotedAt: "2026-08-12",
    sourcedByUserId: anan.id,
    sourcedByName: anan.name,
    ruledOut: null,
    ...over,
  };
}

export const ruledOut = { byUserId: mali.id, at: "2026-08-13T02:00:00Z", note: null };

export function anItem(over: Partial<WholeItem> & { id: string }): WholeItem {
  return {
    productName: `Product ${over.id}`,
    description: null,
    quantity: 10,
    unit: "piece",
    quotes: [],
    selectedQuoteId: null,
    landedCostPerUnit: null,
    landedCostConfirmedAt: null,
    sellingPricePerUnit: null,
    outcome: null,
    outcomeAt: null,
    assignees: [anan],
    noSupplierFound: [],
    ...over,
  };
}

/** Nobody could find it, in this person's words. */
export function gaveUp(who: { id: string; name: string }, note: string | null = null) {
  return { userId: who.id, name: who.name, note, createdAt: "2026-08-12T03:00:00Z" };
}

function facts(items: WholeItem[], over: Partial<Tender>) {
  const tender: Tender = {
    id: "a-tender",
    reference: "T-1012",
    clientName: "Rayong Refinery",
    title: "Pump spare parts",
    dateReceived: "2026-08-03",
    internalQuoteDeadline: "2026-08-20",
    clientSubmissionDeadline: "2026-08-25",
    expectedDecisionDate: null,
    ownerUserId: mali.id,
    ownerName: mali.name,
    notes: null,
    submittedAt: null,
    reportingCurrency: "THB",
    items: items.map(({ id, productName, description, quantity, unit, outcome, outcomeAt, assignees }) => ({
      id,
      productName,
      description,
      quantity,
      unit,
      materialCode: null,
      clientRequestNumber: null,
      outcome,
      outcomeAt,
      assignees,
    })),
    ...over,
  };

  return {
    tender,
    members: [mali, anan, ploy],
    timezone: "Asia/Bangkok",
    referenceImages: [],
    pictureAllowance: null,
    files: [],
    asks: [],
  };
}

type OwnersOwn = Pick<
  Extract<TenderScreenData, { screen: "comparison" }>,
  "moneyLayer" | "priceSheet" | "groupMark" | "quotation" | "orders"
>;

export function ownersView(
  items: WholeItem[],
  {
    tender = {},
    moneyLayer = true,
    // The loader's own count, over the same Items: what the two reads say when they agree.
    priceSheet = priceSheetSummary(
      tender.clientName ?? "Rayong Refinery",
      items.map((item) => ({
        ...item,
        specification: item.description,
        materialCode: null,
        clientRequestNumber: null,
        offeredInstead: offeredInstead(
          item.quotes.find(({ id }) => id === item.selectedQuoteId) ?? null,
        ),
      })),
    ),
    groupMark = null,
    quotation = null,
    orders = null,
  }: { tender?: Partial<Tender> } & Partial<OwnersOwn> = {},
): RequestView {
  return {
    ...facts(items, tender),
    screen: "comparison",
    moneyLayer,
    priceSheet,
    groupMark,
    quotation,
    orders,
    sheet: {
      reportingCurrency: "THB",
      photos: new Map(),
      items: items.map(({ noSupplierFound, quotes, ...item }) => ({
        id: item.id,
        productName: item.productName,
        description: item.description,
        quantity: item.quantity,
        unit: item.unit,
        quotes,
        selectedQuoteId: item.selectedQuoteId,
        landedCostPerUnit: moneyLayer ? item.landedCostPerUnit : null,
        landedCostConfirmedAt: moneyLayer ? item.landedCostConfirmedAt : null,
        sellingPricePerUnit: moneyLayer ? item.sellingPricePerUnit : null,
        sourcing: { quoteCount: quotes.length, noSupplierFound },
      })),
    },
  };
}

export function colleaguesView(
  items: WholeItem[],
  readerId: string,
  { tender = {} }: { tender?: Partial<Tender> } = {},
): RequestView {
  return {
    ...facts(items, tender),
    screen: "sourcing",
    photos: new Map(),
    items: items.map(
      (item): SourcingItem => ({
        id: item.id,
        productName: item.productName,
        quantity: item.quantity,
        unit: item.unit,
        yourQuotes: yourQuotes(item.quotes, readerId),
        yourNoSupplierFound:
          item.noSupplierFound.find(({ userId }) => userId === readerId) ?? null,
      }),
    ),
  };
}
