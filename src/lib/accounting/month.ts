import { isCalendarDate } from "@/lib/calendar-date";
import { asMoney, type Money } from "@/lib/price-sheet/price-sheet";

import type { BillFileKind } from "./bill-file";
import { sumOf } from "./money-in";
import { monthAfter, type BillKind } from "./money-out";

/**
 * **A month as its papers say it** (ADR-0053). The rows are the database's, from one function there.
 * Each figure is the sum of the rows that count, worked out here and nowhere else, so that the page,
 * the lists and the Excel file cannot differ.
 */

/** Only what counts is in a sum. Apart is a paper that is there and does not count, with the reason. */
export type PaperState = "counted" | "apart" | "cancelled";

/** One of our own tax invoices, or the record of one that was made elsewhere. */
export type Sale = {
  id: string;
  /** It has no PDF here. */
  isImported: boolean;
  number: string;
  /** `yyyy-mm-dd`, like every day here. */
  day: string;
  party: string;
  taxNumber: string;
  branch: string;
  /** Null for an import that was undone: nobody asks any more how its total was made up. */
  beforeVat: Money | null;
  vat: Money | null;
  total: Money;
  state: PaperState;
};

/** Why the VAT of a bill is not used in the month of its day. */
export const apartReasons = [
  "used_elsewhere",
  "no_tax_invoice",
  "short",
  "entertainment",
  "car",
  "not_used",
  "no_vat",
  "vat_not_said",
] as const;

export type ApartReason = (typeof apartReasons)[number];

export type Purchase = {
  id: string;
  /** The tax invoice's, where that is a paper of its own, and so is the day. */
  number: string;
  day: string;
  billNumber: string;
  billedOn: string;
  party: string;
  taxNumber: string;
  branch: string;
  beforeVat: Money | null;
  /** What the VAT was worked out on. */
  vatBase: Money | null;
  vat: Money | null;
  total: Money;
  /** The month its VAT is used in. Null where it is not. */
  usedIn: string | null;
  state: PaperState;
  why: ApartReason | null;
  files: { id: string; kind: BillFileKind }[];
};

/** A payment that came in or went out. */
export type Moved = {
  id: string;
  /** Null for one of an old list that does not say when. It counts in no month. */
  day: string | null;
  party: string;
  taxNumber: string;
  /** The numbers of what it paid. */
  papers: string[];
  amount: Money;
  withheld: Money;
  /** Of what came in only. */
  receipt: string | null;
  state: PaperState;
};

/** The tax that we held back of one bill in one payment. */
export type Held = {
  id: string;
  billId: string;
  day: string;
  number: string;
  party: string;
  taxNumber: string;
  branch: string;
  kind: BillKind;
  /** In hundredths of a per cent. Null where somebody typed the amount alone. */
  rate: number | null;
  base: Money;
  withheld: Money;
};

/** Numbers of a series that are missing, from one to another. */
export type Gap = { series: string; first: number; last: number; from: string; to: string; why: string | null };

export type MonthPapers = {
  sales: Sale[];
  purchases: Purchase[];
  moneyIn: Moved[];
  moneyOut: Moved[];
  held: Held[];
  missing: Gap[];
};

/** The lists that are behind a figure, each with a page of its own. */
export const monthLists = ["sales", "purchases", "held"] as const;

export type MonthList = (typeof monthLists)[number];

const satang = (money: Money) => BigInt(money.replace(".", ""));
const counted = <T extends { state: PaperState }>(papers: T[]) =>
  papers.filter(({ state }) => state === "counted");
/** An amount that nobody has said adds nothing. */
const sumOfSaid = (amounts: (Money | null)[]) => sumOf(amounts.filter((amount) => amount !== null));

/** The figures of a month. */
export function figuresOf({ sales, purchases, held, moneyIn, moneyOut }: MonthPapers) {
  const [sold, bought] = [counted(sales), counted(purchases)];
  const ours = sumOfSaid(sold.map(({ vat }) => vat));
  const theirs = sumOfSaid(bought.map(({ vat }) => vat));
  const difference = satang(ours) - satang(theirs);

  return {
    sales: { count: sold.length, base: sumOfSaid(sold.map(({ beforeVat }) => beforeVat)), vat: ours },
    purchases: {
      count: bought.length,
      base: sumOfSaid(bought.map(({ vatBase }) => vatBase)),
      vat: theirs,
    },
    /** VAT of the sales less that of the purchases, which may be less than nothing. */
    difference: {
      amount: asMoney(difference < 0 ? -difference : difference),
      isBelowNothing: difference < 0,
    },
    held: {
      count: held.length,
      base: sumOf(held.map(({ base }) => base)),
      vat: sumOf(held.map(({ withheld }) => withheld)),
    },
    received: movedIn(moneyIn),
    paid: movedIn(moneyOut),
  };
}

function movedIn(payments: Moved[]) {
  const moved = counted(payments);

  return {
    amount: sumOf(moved.map(({ amount }) => amount)),
    withheld: sumOf(moved.map(({ withheld }) => withheld)),
  };
}

/** What is left to do before a month goes to the accountant. */
export function leftToDo({ missing, purchases }: MonthPapers) {
  return {
    gaps: missing.filter(({ why }) => why === null),
    bills: purchases.filter(({ why }) => why === "no_tax_invoice"),
  };
}

export const isEmpty = (papers: MonthPapers) =>
  [papers.sales, papers.purchases, papers.moneyIn, papers.moneyOut].every(({ length }) => length === 0);

/** How many papers go into the pack as files, and how many of the month have none to go. */
export function filesOf({ sales, purchases }: MonthPapers) {
  const ours = counted(sales);
  const theirs = purchases.filter(goesAlong);

  return {
    invoices: ours.filter(({ isImported }) => !isImported).length,
    bills: theirs.reduce((sum, { files }) => sum + files.length, 0),
    importsWithout: ours.filter(({ isImported }) => isImported).length,
    /** But for those that are named already, as waiting for their tax invoice. */
    billsWithout: theirs.filter(({ files, why }) => files.length === 0 && why !== "no_tax_invoice").length,
  };
}

/** A bill whose VAT is used in another month goes with that one, and a cancelled one nowhere. */
export const goesAlong = ({ state, why }: Purchase) => state !== "cancelled" && why !== "used_elsewhere";

/** The `yyyy-mm` of an address as its first day. Null for one that no paper can be of. */
export const monthAsked = (typed: string | null): string | null =>
  typed !== null && typed >= "1990" && typed < "2200" && isCalendarDate(`${typed}-01`) ? `${typed}-01` : null;

/** `มกราคม 2027`, by the calendar that every day here is written in. */
export function monthName(month: string): string {
  const name = new Intl.DateTimeFormat("th", { month: "long", timeZone: "UTC" });

  return `${name.format(new Date(`${month}T00:00:00Z`))} ${month.slice(0, 4)}`;
}

export const numbersOf = ({ from, to }: Gap) => (from === to ? from : `${from} – ${to}`);

// ── What has changed since a month was marked as sent ───────────────────────────────

/** What can be another on a paper, in the order it is said. */
const saidOf = {
  sales: ["number", "day", "party", "taxNumber", "branch", "beforeVat", "vat", "total"],
  purchases: [
    "number", "day", "billNumber", "billedOn", "party", "taxNumber", "branch", "beforeVat", "vatBase", "vat",
    "total", "use", "files",
  ],
  moneyIn: ["day", "party", "taxNumber", "amount", "withheld", "receipt"],
  moneyOut: ["day", "party", "taxNumber", "amount", "withheld"],
} as const;

type PaperList = keyof typeof saidOf;
export type ChangedPart = (typeof saidOf)[PaperList][number];

/** What a bill says for itself, and what it is the same as until its tax invoice is a paper of its own. */
const ofTheBill = { billNumber: "number", billedOn: "day" } as const;

/** Whether and why the VAT of a bill counts. */
type Use = Pick<Purchase, "state" | "why" | "usedIn">;

/** One thing that a paper said and says. */
export type Differs =
  | { part: Exclude<ChangedPart, "use" | "files">; was: string | null; is: string | null }
  | { part: "use"; was: Use; is: Use }
  | { part: "files" };

export type Change = {
  list: PaperList | "held";
  id: string;
  /** What to call it by: its number, or those of what was paid. */
  numbers: string[];
  party: string;
  /** An invoice that was imported has none. */
  hasPage: boolean;
} & (
  | { is: "new" | "cancelled" }
  | { is: "moved"; to: string; differs: Differs[] }
  | { is: "changed"; differs: Differs[] }
);

/**
 * What is not any more as a month said it. `elsewhere` are the bills that it had then and has no more,
 * as the month says them that they are in now.
 */
export function changedSince(
  said: MonthPapers,
  now: MonthPapers,
  elsewhere: Purchase[],
): Change[] {
  const papers = (Object.keys(saidOf) as PaperList[]).flatMap((list) => {
    const before = new Map(papersIn(said, list).map((paper) => [paper.id, paper]));
    const after = new Map(papersIn(now, list).map((paper) => [paper.id, paper]));

    return [
      ...[...after.values()].map((paper) => changeOf(list, before.get(paper.id), paper)),
      ...[...before.values()]
        .filter(({ id, state }) => !after.has(id) && state !== "cancelled")
        .map((paper): Change => {
          const bill = elsewhere.find(({ id }) => id === paper.id);

          return bill ? movedTo(paper as Purchase, bill) : { ...called(list, paper), is: "cancelled" };
        }),
    ].filter((change) => change !== null);
  });

  return [...papers, ...now.held.flatMap((held) => branchSince(said.held, held))];
}

/**
 * What was held back goes with its payment, which says whether it is new or undone, and a bill is not
 * changed while it is paid. Only the branch may come from what is known of the supplier, and be another.
 */
function branchSince(said: Held[], held: Held): Change[] {
  const was = said.find(({ id, billId }) => id === held.id && billId === held.billId);

  return was === undefined || was.branch === held.branch ? [] : [{
    list: "held", id: held.id, numbers: [held.number], party: held.party, hasPage: true, is: "changed",
    differs: [{ part: "branch", was: was.branch, is: held.branch }],
  }];
}

type Paper = Sale | Purchase | Moved;

const papersIn = (papers: MonthPapers, list: PaperList): Paper[] => papers[list];

const called = (list: PaperList, paper: Paper) => ({
  list,
  id: paper.id,
  numbers: "papers" in paper ? paper.papers : [paper.number],
  party: paper.party,
  hasPage: !("isImported" in paper && paper.isImported),
});

function changeOf(list: PaperList, was: Paper | undefined, is: Paper): Change | null {
  const its = called(list, is);

  if (is.state === "cancelled") return was?.state === "cancelled" ? null : { ...its, is: "cancelled" };
  if (was === undefined) return { ...its, is: "new" };
  if (was.state === "counted" && "usedIn" in is && is.why === "used_elsewhere") {
    return movedTo(was as Purchase, is);
  }

  const differs = differencesIn(list, was, is);

  return differs.length === 0 ? null : { ...its, is: "changed", differs };
}

/** A bill that another month has now, and what else is another on it. */
function movedTo(was: Purchase, is: Purchase): Change {
  // As the month sees it that it has left.
  const seen: Purchase = is.usedIn === null ? is : { ...is, state: "apart", why: "used_elsewhere" };

  return {
    ...called("purchases", is), is: "moved", to: is.usedIn ?? monthAfter(is.billedOn, 0),
    // That another month uses its VAT is said already. That none does, or one does now, is not.
    differs: differencesIn("purchases", was, seen).filter(
      ({ part }) => part !== "use" || was.usedIn === null || is.usedIn === null,
    ),
  };
}

const differencesIn = (list: PaperList, was: Paper, is: Paper): Differs[] =>
  saidOf[list].map((part) => differenceIn(part, was, is)).filter((each) => each !== null);

function differenceIn(part: ChangedPart, was: Paper, is: Paper): Differs | null {
  if (part === "use" || part === "files") {
    const [then, now] = [was as Purchase, is as Purchase];

    if (part === "files") {
      return idsOf(then) === idsOf(now) ? null : { part };
    }

    return then.state === now.state && then.why === now.why && then.usedIn === now.usedIn
      ? null
      : { part, was: then, is: now };
  }

  const [then, now] = [was, is].map((paper) => saidIn(paper, part));

  if (then === now) return null;
  if (part === "billNumber" || part === "billedOn") {
    const own = ofTheBill[part];

    // The bill is the tax invoice, and it is said of that already.
    if (then === saidIn(was, own) && now === saidIn(is, own)) return null;
  }

  return { part, was: then, is: now };
}

const saidIn = (paper: Paper, part: Exclude<ChangedPart, "use" | "files">): string | null =>
  (paper as Partial<Record<typeof part, string | null>>)[part] ?? null;

const idsOf = ({ files }: Purchase) => files.map(({ id }) => id).join(" ");

/** Whether a number is missing now that was there, the other way round, or has another reason. */
export const isMissingOtherwise = (said: MonthPapers, now: MonthPapers) =>
  JSON.stringify(said.missing.map(reasonOf)) !== JSON.stringify(now.missing.map(reasonOf));

const reasonOf = ({ from, to, why }: Gap) => [from, to, why];
