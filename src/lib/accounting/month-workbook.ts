import { day, digits, look, text, writeWorkbook, type Cell, type Sheet } from "@/lib/files/write-workbook";
import { thai } from "@/lib/invoices/thai";
import { groupedMoney } from "@/lib/papers/figures";
import type { Money } from "@/lib/price-sheet/price-sheet";

import { branchInWords } from "./branch";
import { figuresOf, monthName, numbersOf, type MonthPapers, type Moved, type PaperState, type Purchase } from "./month";
import { packedFiles } from "./pack-names";

/**
 * **The lists of a month as one Excel file** (ADR-0053), from the rows and the sums of its page.
 *
 * An amount stands in its column only where it counts, so that a column adds up to its last row. What
 * is cancelled or does not count is there too: a note says why, and what its amounts are.
 */
export function monthWorkbook(papers: MonthPapers, month: string): Uint8Array<ArrayBuffer> {
  return writeWorkbook(monthSheets(papers, month));
}

const t = thai("accounting");

export function monthSheets(papers: MonthPapers, month: string): Sheet[] {
  const figures = figuresOf(papers);
  const files = packedFiles(papers, month);
  const namesOf = (id: string) =>
    files.filter(({ paperId }) => paperId === id).map(({ name }) => name).join("\n");

  return [
    sheet(t("month.list.sales"), [
      ...lead("client", t("month.list.number")),
      { heading: t("month.excel.branch"), width: 18 },
      ...amounts(t("month.base"), t("month.vat"), t("month.list.total")),
      { heading: t("month.excel.note"), width: 44 },
      { heading: t("month.excel.file"), width: 28 },
    ], [
      ...papers.sales.map((sale) => [
        day(sale.day), text(sale.number), text(sale.party), text(sale.taxNumber), text(branchInWords(sale.branch)),
        ...counting(sale.state, [sale.beforeVat, sale.vat, sale.total]),
        sale.state === "counted"
          ? null
          : note(t("month.list.cancelled"), t("month.excel.notCounted"), amountsOf(sale.beforeVat, sale)),
        text(sale.isImported ? t("month.excel.noPdf") : namesOf(sale.id)),
      ]),
      ...papers.missing.map((gap) => [
        null, text(numbersOf(gap)), null, null, null, null, null, null,
        note(
          t("month.excel.notThere"),
          gap.why === null ? t("month.gap.none") : t("month.excel.why", { why: gap.why }),
        ),
      ]),
    ], [null, null, null, null, sum(figures.sales.base), sum(figures.sales.vat)]),

    sheet(t("month.list.purchases"), [
      ...lead("supplier", t("month.list.number")),
      { heading: t("month.excel.branch"), width: 18 },
      { heading: t("month.excel.billNumber"), width: 18 },
      ...amounts(t("month.base"), t("month.vat"), t("month.list.total")),
      { heading: t("month.excel.note"), width: 44 },
      { heading: t("month.excel.file"), width: 28 },
    ], papers.purchases.map((bill) => [
      day(bill.day), text(bill.number), text(bill.party), text(bill.taxNumber), text(branchInWords(bill.branch)),
      text(bill.billNumber),
      ...counting(bill.state, [bill.vatBase, bill.vat, bill.total]),
      note(...noteOf(bill)),
      text(filesOf(bill, namesOf(bill.id))),
    ]), [null, null, null, null, null, sum(figures.purchases.base), sum(figures.purchases.vat)]),

    moved(t("month.list.moneyIn"), papers.moneyIn, {
      party: "client", papers: t("month.excel.invoices"), amount: t("month.excel.received"),
      withheld: t("month.excel.withheldFromUs"), sums: figures.received, hasReceipt: true,
    }),
    moved(t("month.list.moneyOut"), papers.moneyOut, {
      party: "supplier", papers: t("month.excel.billNumber"), amount: t("month.excel.paid"),
      withheld: t("month.excel.heldByUs"), sums: figures.paid, hasReceipt: false,
    }),

    sheet(t("month.list.held"), [
      ...lead("supplier", t("month.excel.billNumber")),
      { heading: t("month.excel.branch"), width: 18 },
      { heading: t("month.excel.kind"), width: 18 },
      { heading: t("month.excel.rate"), width: 10, figures: true },
      ...amounts(t("month.list.heldBase"), t("month.list.heldVat")),
    ], papers.held.map((held) => [
      day(held.day), text(held.number), text(held.party), text(held.taxNumber), text(branchInWords(held.branch)),
      text(t(`bill.kinds.${held.kind}`)),
      held.rate === null ? null : { figure: digits(held.rate / 100, 2), look: look.decimal },
      money(held.base), money(held.withheld),
    ]), [null, null, null, null, null, null, sum(figures.held.base), sum(figures.held.vat)]),
  ];
}

// ── The sheets ──────────────────────────────────────────────────────────────────────

type Column = { heading: string; width: number; figures?: true };

/** Its headings, its rows, and what they come to. */
const sheet = (name: string, columns: Column[], rows: Cell[][], sums: Cell[]): Sheet => ({
  name,
  widths: columns.map(({ width }) => width),
  rows: [
    columns.map(({ heading, figures }) => ({
      text: heading, look: figures ? look.figureHeading : look.heading,
    })),
    ...rows,
    [{ text: t("month.excel.sum"), look: look.label }, ...sums],
  ],
});

/** What every sheet begins with: the day, the paper, and whose it is. */
const lead = (party: "client" | "supplier", number: string): Column[] => [
  { heading: t("month.list.day"), width: 12 },
  { heading: number, width: 20 },
  { heading: t(`month.list.${party}`), width: 34 },
  { heading: t("month.excel.taxNumber"), width: 20 },
];

const amounts = (...headings: string[]): Column[] =>
  headings.map((heading) => ({ heading, width: 17, figures: true }));

function moved(
  name: string,
  rows: Moved[],
  its: {
    party: "client" | "supplier"; papers: string; amount: string; withheld: string;
    sums: { amount: Money; withheld: Money }; hasReceipt: boolean;
  },
): Sheet {
  return sheet(name, [
    ...lead(its.party, its.papers),
    ...amounts(its.amount, its.withheld),
    ...(its.hasReceipt ? [{ heading: t("month.excel.receipt"), width: 18 }] : []),
    { heading: t("month.excel.note"), width: 44 },
  ], rows.map(({ day: on, papers, party, taxNumber, amount, withheld, receipt, state }) => [
    on === null ? null : day(on), text(papers.join("\n")), text(party), text(taxNumber),
    ...counting(state, [amount, withheld]),
    ...(its.hasReceipt ? [text(receipt)] : []),
    state === "counted"
      ? null
      : note(
          t(state === "cancelled" ? "month.excel.undone" : "month.notCounted.noDay"),
          t("month.excel.notCounted"),
          t("month.excel.moved", { amount: groupedMoney(amount), withheld: groupedMoney(withheld) }),
        ),
  ]), [null, null, null, sum(its.sums.amount), sum(its.sums.withheld)]);
}

// ── What a cell says ────────────────────────────────────────────────────────────────

const money = (amount: Money | null): Cell => (amount === null ? null : { figure: amount, look: look.money });
const sum = (amount: Money): Cell => ({ figure: amount, look: look.total });

/** Amounts that count, and nothing where they do not. */
const counting = (state: PaperState, said: (Money | null)[]): Cell[] =>
  said.map((amount) => (state === "counted" ? money(amount) : null));

const note = (...parts: string[]): Cell => text(parts.join(" · "));

const amountsOf = (base: Money | null, { vat, total }: { vat: Money | null; total: Money }) =>
  t("month.excel.amounts", {
    base: base === null ? "–" : groupedMoney(base), vat: vat === null ? "–" : groupedMoney(vat),
    total: groupedMoney(total),
  });

function noteOf(bill: Purchase): string[] {
  if (bill.state === "counted") {
    // With VAT on a part of it, the amounts of the row are not the whole of the bill.
    return bill.beforeVat === null || bill.beforeVat === bill.vatBase
      ? []
      : [t("month.list.wholeBill", { amount: groupedMoney(bill.beforeVat) })];
  }

  return [
    bill.state === "cancelled" || bill.why === null
      ? t("month.list.cancelled")
      : t(`month.apart.${bill.why}`, { month: bill.usedIn === null ? "" : monthName(bill.usedIn) }),
    t("month.excel.notCounted"),
    amountsOf(bill.beforeVat, bill),
  ];
}

function filesOf({ state, why, usedIn, files }: Purchase, names: string): string {
  if (state === "cancelled") return "";
  // No pack has one. The note says which month uses its VAT.
  if (files.length === 0) return t("month.list.noFile");

  return why === "used_elsewhere" && usedIn !== null
    ? t("month.excel.inPackOf", { month: monthName(usedIn) })
    : names;
}
