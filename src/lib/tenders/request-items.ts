import { rankQuotes, sameUnit } from "@/lib/comparison/ranking";
import type { SheetItem } from "@/lib/comparison/sheet";
import {
  offeredInstead,
  priceSheetSummary,
  type PriceSheetSummary,
} from "@/lib/price-sheet/price-sheet";
import type { NoSupplierFound, Quote } from "@/lib/quotes/quotes";
import {
  needsPrice,
  requestState,
  type PriceSheetRead,
  type RequestState,
} from "@/lib/tenders/next-step";
import { newsMark, toldOfOutcome } from "@/lib/tenders/outcome";
import type { SourcingItem, TenderScreenData } from "@/lib/tenders/tender-screen";
import type { Tender, TenderItem } from "@/lib/tenders/tenders";

/**
 * **What the page of one client request says about each of its Items**, worked out from what
 * `loadTenderScreen` returned to this reader and from nothing else (ADR-0045).
 *
 * The loader has already decided who may see what (ADR-0020). An Owner's Items carry every
 * Quote, the decision and the money; a colleague's carry their own Quotes and their own
 * answer, and there is no field here that could say more: `price` below has a set of words
 * for each reader, and the colleague's are about *their* prices only.
 */
export type RequestView = TenderScreenData & { tender: Tender };

/** Where one Item stands, in the words of its row. */
export type PriceWords =
  /** The Owner's: chosen, still to choose, or why there is nothing to choose from. */
  | "chosen"
  | "not_chosen"
  | "all_ruled_out"
  | "different_only"
  /** Both readers': nobody they can see has a price for it. */
  | "no_supplier"
  | "none"
  /** A colleague's: how many prices they gave, or an Item that is not theirs to price. */
  | "yours"
  | "not_yours";

export type RequestItem = Pick<
  TenderItem,
  "id" | "productName" | "quantity" | "unit" | "assignees" | "outcome" | "outcomeAt"
> & {
  /** Its place in the client's list, from 1: what every sentence calls it by. */
  number: number;
  words: PriceWords;
  /** The Selected Quote. Always null for a colleague, who is never told of one. */
  chosen: Quote | null;
  /** Every Quote this reader may see: the ones to choose from first, cheapest first. */
  prices: Quote[];
  /**
   * What the whole Item comes to at each price still to choose from, by Quote and in the
   * Tender's currency. `null` where the price is for another unit. Empty for a colleague.
   */
  lineTotals: ReadonlyMap<string, number | null>;
  /** Who answered "No supplier found", of the answers this reader may see. */
  noSupplier: NoSupplierFound[];
  /** Is this reader one of the people finding prices for it? */
  isFinder: boolean;
  /**
   * This reader still owes a price or a "No supplier found" on it, whatever anybody else has
   * answered: it is on their My work.
   */
  isOwed: boolean;
  /** The Owner's comparison and money. Null for everybody else. */
  sheet: SheetItem | null;
};

export function requestItems(view: RequestView, readerId: string): RequestItem[] {
  const byId = new Map(view.tender.items.map((item) => [item.id, item]));
  const rows = view.screen === "comparison" ? view.sheet.items : view.items;

  return rows.flatMap((row, index) => {
    const item = byId.get(row.id);

    // Two reads of one list, and an Item removed between them is on neither's page.
    if (item === undefined) return [];

    const isFinder = item.assignees.some((person) => person.id === readerId);
    const common = {
      id: item.id,
      // From the read its prices came with, so that what is shown is what is counted with.
      productName: row.productName,
      quantity: row.quantity,
      unit: row.unit,
      assignees: item.assignees,
      outcome: item.outcome,
      outcomeAt: item.outcomeAt,
      number: index + 1,
      isFinder,
      isOwed:
        isFinder &&
        item.outcome === null &&
        view.tender.submittedAt === null &&
        !hasAnswered(row, readerId),
    };

    return ["sourcing" in row ? owners(common, row) : colleagues(common, row)];
  });
}

/** Who is told of a win or a loss of an Item, for the question asked before it is recorded. */
export type OutcomeNews = {
  /** The colleagues who get an email, without the reader. Null when they could not be read. */
  people: string[] | null;
  /** Whether the reader gets one too. */
  you: boolean;
  /** Whether it is posted in the WeCom group. */
  group: boolean;
  /** Whether anybody gave a price for the Item: without one there is no news. */
  any: boolean;
  /**
   * All of that in short, sent back with the answer. {@link unreadMark} when there are prices and
   * the people could not be read.
   */
  mark: string;
};

/**
 * What a page says that does not know who is told. It is never who the server finds, so nothing
 * is saved on it: the page is read again and asks with the names.
 */
const unreadMark = "unread";

/**
 * By the rule the emails are sent by, out of what the Owner was handed. Anybody else was handed
 * no comparison, and there is nothing to say to them. `names` are the organisation's people
 * without the disabled ones, whom nothing is sent to.
 */
export function outcomeNews(
  { sheet, productName }: Pick<RequestItem, "sheet" | "productName">,
  {
    names,
    readerId,
    groupMark,
  }: { names: ReadonlyMap<string, string>; readerId: string; groupMark: string | null },
): OutcomeNews {
  const quotes = sheet?.quotes ?? [];
  const told = toldOfOutcome(
    quotes.map((quote) => quote.sourcedByUserId),
    names,
  );

  // The reader is one of these people. Not among them, they were not read.
  const isRead = names.has(readerId);
  const group = quotes.length > 0 ? groupMark : null;

  return {
    people: isRead
      ? told
          .flatMap(([id, name]) => (id === readerId ? [] : [name]))
          .sort((a, b) => a.localeCompare(b))
      : null,
    you: told.some(([id]) => id === readerId),
    group: group !== null,
    any: quotes.length > 0,
    // Without a price nobody is told, whoever the people are.
    mark:
      isRead || quotes.length === 0
        ? newsMark(
            told.map(([id]) => id),
            group,
            productName,
          )
        : unreadMark,
  };
}

/** Whether this reader has given a price or said that nobody has it. */
function hasAnswered(row: SheetItem | SourcingItem, readerId: string): boolean {
  return "sourcing" in row
    ? row.quotes.some((quote) => quote.sourcedByUserId === readerId) ||
        row.sourcing.noSupplierFound.some(({ userId }) => userId === readerId)
    : row.yourQuotes.length > 0 || row.yourNoSupplierFound !== null;
}

type Common = Omit<RequestItem, "words" | "chosen" | "prices" | "lineTotals" | "noSupplier" | "sheet">;

function owners(common: Common, sheet: SheetItem): RequestItem {
  const standing = sheet.quotes.filter((quote) => quote.ruledOut === null);
  const ruledOut = sheet.quotes.filter((quote) => quote.ruledOut !== null);
  const chosen = sheet.quotes.find((quote) => quote.id === sheet.selectedQuoteId) ?? null;
  const ranked = rankQuotes(sheet, standing);
  const { noSupplierFound } = sheet.sourcing;

  return {
    ...common,
    words:
      chosen !== null
        ? "chosen"
        : sheet.quotes.length === 0
          ? noSupplierFound.length > 0
            ? "no_supplier"
            : "none"
          : standing.length === 0
            ? "all_ruled_out"
            : standing.every((quote) => quote.matchType === "alternative")
              ? "different_only"
              : "not_chosen",
    chosen,
    prices: [...ranked.map(({ quote }) => quote), ...ruledOut],
    lineTotals: new Map(ranked.map((row) => [row.quote.id, row.lineTotalReporting])),
    noSupplier: noSupplierFound,
    sheet,
  };
}

function colleagues(
  common: Common,
  { yourQuotes, yourNoSupplierFound }: SourcingItem,
): RequestItem {
  return {
    ...common,
    words:
      yourQuotes.length > 0
        ? "yours"
        : yourNoSupplierFound !== null
          ? "no_supplier"
          : common.isFinder
            ? "none"
            : "not_yours",
    chosen: null,
    prices: yourQuotes,
    lineTotals: new Map(),
    noSupplier: yourNoSupplierFound === null ? [] : [yourNoSupplierFound],
    sheet: null,
  };
}

/**
 * The next step, the ring and the counts of the page: `requestState`, asked with the same
 * facts the work list asks it with, so a row and the page behind it never disagree.
 *
 * Nothing is called ready on a read that failed or that another one contradicts: see
 * {@link sheetRead} and {@link readsAgree}.
 */
export function requestPageState(
  view: RequestView,
  items: RequestItem[],
  readerId: string,
  today: string,
): RequestState {
  const { tender } = view;
  const isOwner = view.screen === "comparison";

  return requestState(
    {
      submittedAt: tender.submittedAt,
      internalQuoteDeadline: tender.internalQuoteDeadline,
      clientSubmissionDeadline: tender.clientSubmissionDeadline,
      incomplete: tender.items.some(({ id }) => !items.some((item) => item.id === id)),
      items: items.map((item) => ({
        id: item.id,
        outcome: item.outcome,
        finders: item.assignees.map((person) => person.id),
        ...answers(item),
        ...(item.sheet === null
          ? {}
          : {
              choosable: item.prices.some((quote) => quote.ruledOut === null),
              chosen: item.chosen !== null,
              sold: item.sheet.sellingPricePerUnit !== null,
            }),
      })),
    },
    {
      id: readerId,
      isOwner,
      priceSheet: !isOwner
        ? "no"
        : readsAgree(view, items)
          ? sheetRead(view.priceSheet, tender, items)
          : "unread",
      members: new Set(view.members.map(({ id }) => id)),
    },
    today,
  );
}

/** What the Items this reader sees have by way of an answer. */
function answers({ prices, noSupplier }: RequestItem) {
  return { priced: prices.length > 0, noSupplier: noSupplier.length > 0 };
}

/** The Items with no price yet, by the next step's own rule. The Owner's question. */
export function withoutPrice(tender: Tender, items: RequestItem[]): RequestItem[] {
  return items.filter((item) =>
    needsPrice(tender.submittedAt, { outcome: item.outcome, ...answers(item) }),
  );
}

/**
 * Whether the request and the comparison under it, which are two reads, are of the same Items.
 * Somebody who changes ten pieces to twenty between them leaves prices chosen for ten.
 */
function readsAgree({ tender, ...view }: RequestView, items: RequestItem[]): boolean {
  const rows = view.screen === "comparison" ? view.sheet.items : view.items;
  const shown = new Map(items.map((item) => [item.id, item]));

  return (
    rows.length === tender.items.length &&
    tender.items.every((item) => {
      const other = shown.get(item.id);

      return (
        other !== undefined &&
        (["productName", "quantity", "unit"] as const).every((fact) => item[fact] === other[fact])
      );
    })
  );
}

/**
 * What the price sheet would say by this page's own figures: what the reader has in front of
 * them when they press Download, and so what the download carries the mark of.
 */
export function shownPriceSheet(tender: Tender, items: RequestItem[]): PriceSheetSummary {
  const asked = new Map(tender.items.map((item) => [item.id, item]));

  return priceSheetSummary(
    tender.clientName,
    items.map(({ id, productName, quantity, unit, outcome, chosen, sheet }) => ({
      productName,
      specification: asked.get(id)?.description ?? null,
      materialCode: asked.get(id)?.materialCode ?? null,
      clientRequestNumber: asked.get(id)?.clientRequestNumber ?? null,
      quantity,
      unit,
      outcome,
      sellingPricePerUnit: sheet?.sellingPricePerUnit ?? null,
      offeredInstead: offeredInstead(chosen),
    })),
  );
}

/**
 * Whether the price sheet can be believed. It comes from a read of its own, and what it would
 * hold has to be what this page shows: the same lines at the same prices, by their mark, and as
 * many Items left out.
 */
function sheetRead(
  sheet: Extract<RequestView, { screen: "comparison" }>["priceSheet"],
  tender: Tender,
  items: RequestItem[],
): PriceSheetRead {
  if (sheet === null) return "no";
  if (sheet === "unreadable" || sheet === "unknown") return "unread";

  const shown = shownPriceSheet(tender, items);

  return (["mark", "total", "priced", "leftOut"] as const).every(
    (fact) => sheet[fact] === shown[fact],
  )
    ? "yes"
    : "unread";
}

/**
 * Which Item stands open when the page arrives: the one the address names, or the only one,
 * or for the Owner the first with a price to choose, and failing that the first whose every
 * price is ruled out, because that one still has work left on it. One, never all of them: a
 * page that opened every undecided Item was a page nobody could see the end of.
 */
export function openedItem(items: RequestItem[], asked: string | null): string | null {
  if (asked !== null && items.some((item) => item.id === asked)) return asked;
  if (items.length === 1) return items[0].id;

  const first = (...states: RequestItem["words"][]) =>
    items.find(({ words, outcome }) => outcome === null && states.includes(words))?.id;

  return first("not_chosen", "different_only") ?? first("all_ruled_out") ?? null;
}

/** The unit a price is for, where that is not the Item's own: a box of 50, not a piece. */
export function otherUnit(item: Pick<RequestItem, "unit">, quote: Quote): string | null {
  return sameUnit(item.unit, quote.quotedUnit) ? null : quote.quotedUnit;
}
