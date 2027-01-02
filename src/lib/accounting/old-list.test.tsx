import type { CellObject } from "xlsx";
import { describe, expect, it } from "vitest";

import { xlsGrid } from "@/lib/item-list/read-xls";
import { xlsxGrid } from "@/lib/item-list/read-xlsx";
import type { GridResult } from "@/lib/item-list/sheet";
import { oldWorkbook } from "@/test/old-workbook";
import { row, workbook } from "@/test/workbook";

import { checkedList, oldSheet, waitingFor, type Fix } from "./old-list";

/** A sales list kept in Excel, in both of its kinds, and what is said of it before it is saved. */

type Cell = string | number | { formula: string; gives: number };

const made: [string, (rows: Cell[][], merged?: string[]) => Uint8Array, (data: Uint8Array) => GridResult][] = [
  [
    ".xlsx",
    (rows, merged = []) =>
      workbook([
        {
          after: `<mergeCells>${merged.map((area) => `<mergeCell ref="${area}"/>`).join("")}</mergeCells>`,
          data: rows
            .map((cells) =>
              // The reader takes a formula's last answer, which is how both kinds keep it.
              row(cells.map((cell) => (typeof cell === "object" ? `=${cell.gives}` : cell))).replaceAll(
                /<c t="inlineStr"><is><t>=([^<]*)<\/t><\/is><\/c>/g,
                "<c><f>1+1</f><v>$1</v></c>",
              ),
            )
            .join(""),
        },
      ]),
    xlsxGrid,
  ],
  [
    ".xls",
    (rows, merged) =>
      oldWorkbook(
        rows.map((cells) =>
          cells.map((cell): string | number | CellObject =>
            typeof cell === "object" ? { t: "n", v: cell.gives, f: cell.formula } : cell,
          ),
        ),
        { merged },
      ),
    xlsGrid,
  ],
];

const clients = [
  { id: "packaging", name: "Laem Chabang Packaging Co., Ltd." },
  { id: "lamps", name: "Siam Lamp Works Co., Ltd." },
  { id: "one-branch", name: "Osprey Industrial Trading" },
  { id: "another-branch", name: "Osprey Industrial Trading" },
];
const heading = ["วันที่", "เลขที่ใบสั่งซื้อ", "เลขที่บิล", "ลูกค้า", "จำนวนเงิน", "จ่ายแล้ว", "วันที่จ่ายเงิน"];
const [packaging, lamps] = clients.map(({ name }) => name);
const waiting = (list: ReturnType<typeof checkedList>) =>
  waitingFor(list.rows).map(({ is, in: column, what, rows: [{ at }, ...others] }) =>
    [is, column, what, at, ...others.map((row) => row.at)]);

describe.each(made)("an old sales list in %s", (_kind, make, read) => {
  const check = (
    rows: Cell[][],
    {
      merged, ...say
    }: {
      prefix?: string; fixes?: Record<number, Fix>; used?: Parameters<typeof checkedList>[1]["used"]; merged?: string[];
    } = {},
  ) => {
    const file = read(make(rows, merged));

    if (!file.ok) throw new Error(file.problem);

    const sheet = oldSheet(file.grid, {});

    return checkedList(sheet, {
      matched: sheet.matched, prefix: null, fixes: {}, used: [], saved: [], clients, today: "2027-01-20", ...say,
    });
  };

  it("adds up to the file's own total, with a formula read as its last answer", () => {
    const rows: Cell[][] = [
      ["Sales of the year"],
      heading,
      ["3/12/2026", "8800001801", "INV-2612009", packaging, { formula: "12000*1.07", gives: 12840 }, 12840, "28/12/2026"],
      ["15/12/2026", "SL-2612-118", "INV-2612041", lamps, "26,750.10", "", ""],
      ["", "", "", "", { formula: "SUM(E3:E4)", gives: 39590.1 }, "", ""],
    ];
    const list = check(rows);

    expect(list.sum).toEqual({ worked: "39590.10", counted: 2, said: "39590.10" });
    expect(list.rows).toMatchObject([
      { state: "ready", clientId: "packaging", number: "INV-2612009", invoicedOn: "2026-12-03", total: "12840.00", paid: "12840.00", paidOn: "2026-12-28" },
      { state: "ready", clientId: "lamps", number: "INV-2612041", invoicedOn: "2026-12-15", total: "26750.10", paid: "0.00", paidOn: null },
    ]);

    rows[4][4] = 39590.11;
    expect(check(rows).sum).toMatchObject({ worked: "39590.10", said: "39590.11" });
  });

  it("lets a row with a question wait with its reason, and the rest go in", () => {
    const rows = [
      heading,
      ["3/12/2026", "1", "INV-2612001", packaging, 100, "", ""],
      ["3/12/2026", "2", "INV-2612002", "", 100, "", ""],
      ["3/12/2569", "3", "INV-2612003", packaging, 100, "", ""],
      ["31/11/2026", "4", "INV-2612004", packaging, 100, "", ""],
      ["3/12/2026", "5", "INV-2612005", packaging, 100, "", ""],
      ["4/12/2026", "6", "INV-2612005", packaging, 100, "", ""],
      ["3/12/2026", "7", "2612007", packaging, 100, "", ""],
      ["3/12/2026", "8", "INV-2612008", packaging, "about 100", "", ""],
      ["3/12/2026", "9", "INV-2612009", packaging, 100, 100.01, "4/12/2026"],
      ["3/12/2026", "10", "INV-2612010", packaging, 100, 100, "20/1/2570"],
      ["3/12/2026", "11", "INV-2612011", "Osprey Industrial Trading", 100, "", ""],
    ];

    expect(waiting(check(rows))).toEqual([
      ["no_client", "client", "", 3, 12],
      ["short_number", "number", "", 8],
      ["twice", "number", "INV-2612005", 6, 7],
      ["no_such_day", "invoicedOn", "31/11/2026", 5],
      ["buddhist_year", "invoicedOn", "3/12/2569", 4],
      ["buddhist_year", "paidOn", "20/1/2570", 11],
      ["unreadable", "total", "", 9],
      ["paid_too_much", "paid", "", 10],
    ]);

    const list = check(rows, {
      prefix: "INV-",
      fixes: {
        3: { clientId: "lamps" }, 4: { invoicedOn: "2026-12-03" }, 5: { invoicedOn: "2026-11-30" },
        7: { leftOutFor: "number" }, 9: { total: "107" }, 10: { paid: "100" }, 11: { paidOn: "" },
        12: { clientId: "one-branch" },
      },
    });

    expect(waiting(list)).toEqual([]);
    expect(list.rows.map(({ state }) => state)).toEqual(
      rows.slice(1).map((_cells, index) => (index === 5 ? "out" : "ready")),
    );
    expect(list.rows[6].number).toBe("INV-2612007");
  });

  it("asks how much was paid where the file only has the day, and whose a name nearly the same is", () => {
    const rows = [
      heading.map((name) => (name === "จ่ายแล้ว" ? "หมายเหตุ" : name)),
      ["3/12/2026", "1", "INV-2612001", packaging.toUpperCase(), 100, "", "4/12/2026"],
      ["3/12/2026", "2", "INV-2612002", packaging, 100, "", "5/12/2026"],
      ["3/12/2026", "3", "INV-2612003", `THB ${lamps}`, 100, "", ""],
      ["3/12/1999", "4", "INV-9912004", lamps, 100, "", ""],
    ];

    expect(waiting(check(rows))).toEqual([
      ["no_client", "client", "", 4],
      ["unlikely_year", "invoicedOn", "3/12/1999", 5],
      ["day_without_amount", "paid", "", 2, 3],
    ]);

    const list = check(rows, { fixes: { 2: { isPaidWhole: true }, 3: { paid: "40" } } });

    expect(list.rows).toMatchObject([
      { state: "ready", paid: "100.00", paidOn: "2026-12-04" }, { state: "ready", paid: "40.00" },
      { state: "waiting" }, { state: "waiting" },
    ]);
  });

  it("finds nothing to add in a list that is in already, and keeps the numbers issued here", () => {
    const rows = [
      heading,
      ["3/12/2026", "1", "INV-2612001", packaging, 100, "", ""],
      ["3/12/2026", "2", "INV-2612002", lamps, 100, "", ""],
      ["3/12/2026", "3", "INV-2612003", lamps, 100, "", ""],
      // Whose it is, and what stands in front of it, are not said yet: it can be another invoice.
      ["3/12/2026", "4", "INV-2612004", "", 100, "", ""],
      ["3/12/2026", "5", "2612005", packaging, 100, "", ""],
    ];
    const used = [
      { number: "inv-2612001", clientId: "packaging" },
      { number: "inv-2612002", clientId: "packaging" },
      { number: "inv-2612003", clientId: null },
      { number: "inv-2612004", clientId: "packaging" },
      { number: "2612005", clientId: "packaging" },
    ];
    const states = (list: ReturnType<typeof check>) =>
      list.rows.map(({ state, problems }) => [state, ...problems.map(({ is }) => is)]);

    expect(states(check(rows, { used }))).toEqual([
      ["known"], ["waiting", "other_client"], ["waiting", "issued_here"], ["waiting", "no_client"],
      ["waiting", "short_number"],
    ]);
    expect(
      states(check(rows, { used, prefix: "", fixes: { 5: { clientId: "packaging" } } })).slice(3),
    ).toEqual([["known"], ["known"]]);
  });

  it("asks for an amount that is in one cell with another, beside it or under it", () => {
    const rows = [
      [...heading.slice(0, 6), "หมายเหตุ"],
      ["3/12/2026", "1", "INV-2612001", packaging, 100, "", ""],
      ["3/12/2026", "2", "INV-2612002", packaging, 3000, "20\n30", ""],
      ["3/12/2026", "3", "INV-2612003", packaging, 3000, "100 200", ""],
      ["3/12/2026", "4", "INV-2612004", packaging, 100, " ฿ 40.00 บาท ", ""],
      // A wide cell with nothing else of the list in it is one amount.
      ["3/12/2026", "5", "INV-2612005", packaging, 100, 100, ""],
    ];
    const merged = ["E2:F2", "F6:G6"];

    expect(waiting(check(rows, { merged }))).toEqual([
      ["unreadable", "paid", "", 3, 4],
      ["shared_amount", "total", "", 2],
      ["shared_amount", "paid", "", 2],
    ]);
    expect(
      check(rows, { merged, fixes: { 2: { total: "100", paid: "" }, 3: { paid: "50" }, 4: { paid: "300" } } }).rows,
    ).toMatchObject([
      { state: "ready", total: "100.00", paid: "0.00" }, { state: "ready", paid: "50.00" }, { state: "ready", paid: "300.00" },
      { state: "ready", paid: "40.00" }, { state: "ready", paid: "100.00" },
    ]);

    // Over two rows as well, and the cell begins in a column that is not of the list.
    const wide = [
      [...heading.slice(0, 4), "หมายเหตุ", "จำนวนเงิน"],
      ["3/12/2026", "1", "INV-2612001", packaging, 100, ""],
      ["3/12/2026", "2", "INV-2612002", packaging, "", ""],
    ];

    expect(waiting(check(wide, { merged: ["E2:F3"] }))).toEqual([["shared_amount", "total", "", 2, 3]]);
  });

  it("asks for a number that is on two lines, and takes one put right without the spaces around it", () => {
    const rows = [
      heading,
      ["3/12/2026", "1", "INV-2612001\nINV-2612002", packaging, 100, "", ""],
      ["3/12/2026", "2", "2612\n003", packaging, 100, "", ""],
      ["3/12/2026", "3", "", packaging, 100, "", ""],
      ["3/12/2026", "4", "", packaging, 100, "", ""],
    ];
    const used = [{ number: "inv-2612004", clientId: "packaging" }];

    expect(waiting(check(rows, { used, prefix: "INV-" }))).toEqual([
      ["no_number", "number", "", 4, 5], ["unreadable", "number", "", 2, 3],
    ]);

    const fixes = { 2: { number: "INV-2612001" }, 3: { number: "2612003" }, 4: { number: " INV-2612004 " }, 5: { number: "  " } };

    expect(check(rows, { used, prefix: "INV-", fixes }).rows).toMatchObject([
      { state: "ready", number: "INV-2612001" }, { state: "ready", number: "INV-2612003" },
      { state: "known", number: "INV-2612004" }, { state: "waiting", problems: [{ is: "no_number" }] },
    ]);
  });

  it("is refused when it is damaged", () => {
    const whole = make(Array.from({ length: 300 }, (_, at) => [...heading, String(at)]));

    expect(read(whole.slice(0, whole.length / 2))).toEqual({ ok: false, problem: "unreadable_file" });
  });
});

it("asks for what a formula without an answer would say, and takes an empty answer as nothing", () => {
  const text = (cell: string) => `<c t="inlineStr"><is><t>${cell}</t></is></c>`;
  const day = text("3/12/2026");
  const unsolved = ["<c><f>1+1</f></c>", "<c><f>1+1</f><v></v></c>"];
  const cells = [
    [day, "<c/>", text("INV-2612001"), text(packaging), "<c><v>100</v></c>", ...unsolved],
    [day, "<c/>", text("INV-2612002"), text(packaging), unsolved[1], "<c/>", "<c/>"],
    [day, "<c/>", text("INV-2612003"), text(packaging), "<c><v>100</v></c>", '<c t="str"><f>""</f><v></v></c>', "<c/>"],
    [day, "<c/>", text("INV-2612004"), text(packaging), "<c><v>100</v></c>", unsolved[0], "<c/>"],
    [day, "<c/>", text("INV-2612005"), text(packaging), "<c><v>100</v></c>", "<c/>", "<c/>"],
    // A whole row of them is an invoice, and the sums under the rows are none.
    Array.from({ length: 7 }, () => unsolved[0]),
    ["<c/>", "<c/>", "<c/>", "<c/>", unsolved[0], unsolved[0], "<c/>"],
    ["<c/>", "<c/>", "<c/>", text("Total"), unsolved[0], unsolved[0], "<c/>"],
  ];
  const file = xlsxGrid(
    workbook([{
      data: [row(heading), ...cells.map((each) => `<row>${each.join("")}</row>`)].join(""),
      after: '<mergeCells><mergeCell ref="F5:F6"/></mergeCells>',
    }]),
  );

  if (!file.ok) throw new Error(file.problem);

  const sheet = oldSheet(file.grid, {});
  const list = (fixes: Record<number, Fix>) =>
    checkedList(sheet, { matched: sheet.matched, prefix: null, fixes, used: [], saved: [], clients, today: "2027-01-20" });

  expect(waiting(list({}))).toEqual([
    ["no_client", "client", "", 7], ["no_number", "number", "", 7], ["no_day", "paidOn", "", 2, 7],
    ["no_day", "invoicedOn", "", 7], ["unreadable", "paid", "", 2, 5, 6, 7], ["unreadable", "total", "", 3, 7],
    ["unreadable", "poNumber", "", 7],
  ]);
  expect(
    list({ 2: { paid: "50", paidOn: "" }, 3: { total: "100" }, 5: { paid: "" }, 6: { paid: "100" } }).rows,
  ).toMatchObject([
    { state: "ready", paid: "50.00", paidOn: null }, { state: "ready", total: "100.00" },
    { state: "ready", paid: "0.00" }, { state: "ready", paid: "0.00" }, { state: "ready", paid: "100.00" },
    { at: 7, state: "waiting" },
  ]);
});
