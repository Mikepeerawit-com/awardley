import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createSessionClient } from "@/lib/supabase/session-client";
import { sampleCompany } from "@/test/invoice-org";
import { invoiceOver, pay } from "@/test/money-in";
import { drawnMonth, markSent } from "@/test/month";
import { drawnPapers } from "@/test/month-papers";
import { quotationOrg, type QuotationOrg } from "@/test/quotation-org";
import { saveBill } from "@/test/supplier-bills";

import { loadMonth, loadSentMonths } from "./load-month";
import { changedSince, figuresOf, filesOf, leftToDo, monthName, type MonthPapers } from "./month";

/** The figures of a month are the sums of its rows, and nothing that changed after it was sent is silent. */

let its: QuotationOrg;
let drawn: Awaited<ReturnType<typeof drawnMonth>>;

beforeAll(async () => {
  its = await quotationOrg();
  await sampleCompany(its.orgId);
  drawn = await drawnMonth(its);
});
afterAll(() => its?.clean());

const january = async () => (await loadMonth("2027-01", its.owner))!;

describe("a month", () => {
  it("comes to what was drawn, to the satang", async () => {
    const { papers, sent, changes } = await january();

    expect(figuresOf(papers)).toEqual({
      sales: { count: 3, base: "110320.00", vat: "7722.40" },
      purchases: { count: 3, base: "15500.00", vat: "1085.00" },
      difference: { amount: "6637.40", isBelowNothing: false },
      held: { count: 1, base: "4000.00", vat: "120.00" },
      received: { amount: "0.00", withheld: "0.00" },
      paid: { amount: "4160.00", withheld: "120.00" },
    });
    expect(leftToDo(papers)).toMatchObject({ gaps: [{ from: "INV-2701006" }], bills: [{ number: "RP-27010031", vat: "546.00" }] });
    expect(filesOf(papers)).toEqual({ invoices: 3, bills: 3, importsWithout: 0, billsWithout: 0 });
    expect([sent, changes]).toEqual([[], []]);
    expect(monthName("2027-01-01")).toBe("มกราคม 2027");

    // The screens are tried with the same papers.
    const withoutIds = (each: typeof papers) => JSON.parse(JSON.stringify(each, (key, value) => (/^(id|billId)$/.test(key) ? "" : value)));

    expect(withoutIds(papers)).toEqual(withoutIds(drawnPapers));
  });

  it("is below nothing where more was bought, and leaves every paper out of the sums that does not count", () => {
    const [first, ...rest] = drawnPapers.sales;

    expect(figuresOf({ ...drawnPapers, sales: [{ ...first, state: "cancelled" }] })).toMatchObject({
      sales: { count: 0, base: "0.00", vat: "0.00" }, difference: { amount: "1085.00", isBelowNothing: true },
    });
    expect(figuresOf({ ...drawnPapers, sales: [{ ...first, state: "cancelled" }, ...rest] }).sales).toMatchObject({ count: 2, vat: "5432.00" });
  });

  it("is the usual one where the address has none that a paper can be of", async () => {
    const usual = (await loadMonth(null, its.owner))!.month;

    for (const typed of ["0000-01", "2027-13", "9999-01", "soon"]) {
      expect((await loadMonth(typed, its.owner))?.month, typed).toBe(usual);
    }
  });

  it("is nothing, and no error, for somebody who is signed out", async () => {
    const signedOut = { getAll: () => [], set: () => {} };

    expect([await loadMonth(null, signedOut), await loadSentMonths(signedOut)]).toEqual([null, {}]);
  });

  it("tells a bill's own number and day from its tax invoice's, and a branch that only the payment has", () => {
    const [cleaners, belts] = drawnPapers.purchases;
    const late = { ...belts!, number: "TX-0099", day: "2027-01-20" };
    const said: MonthPapers = { ...drawnPapers, purchases: [cleaners!, late] };
    const now: MonthPapers = {
      ...said, purchases: [{ ...cleaners!, number: "RC-1", billNumber: "RC-1" }, { ...late, billNumber: "BB-1", billedOn: "2027-01-16" }],
      held: [{ ...drawnPapers.held[0]!, branch: "00002" }],
    };

    expect(changedSince(said, now, [])).toMatchObject([
      // Said once, where the bill is the tax invoice.
      { list: "purchases", differs: [{ part: "number", was: "RC-0127", is: "RC-1" }] },
      {
        list: "purchases", differs: [
          { part: "billNumber", was: "BB-2701-015", is: "BB-1" }, { part: "billedOn", was: "2027-01-15", is: "2027-01-16" },
        ],
      },
      { list: "held", id: "payment-1", numbers: ["RC-0127"], differs: [{ part: "branch", was: "สำนักงานใหญ่", is: "00002" }] },
    ]);
  });

  it("says of a bill that another month has now what else was put right on it, and whether its VAT is used", () => {
    const [cleaners, belts, parts, tools] = drawnPapers.purchases;
    const later = { ...cleaners!, number: "RC-0128", billNumber: "RC-0128", total: "4281.00", usedIn: "2027-02-01", state: "apart", why: "used_elsewhere" } as const;
    const elsewhere = [
      { ...belts!, day: "2027-02-15", billedOn: "2027-02-15", usedIn: null, state: "apart", why: "not_used" } as const,
      { ...parts!, usedIn: "2027-03-01", state: "counted", why: null } as const,
      { ...tools!, usedIn: "2027-02-01" },
    ];
    const use = ({ state, why, usedIn }: (typeof elsewhere)[number]) => ({ state, why, usedIn });

    expect(changedSince(drawnPapers, { ...drawnPapers, purchases: [later] }, elsewhere)).toMatchObject([
      {
        is: "moved", to: "2027-02-01", numbers: ["RC-0128"],
        differs: [{ part: "number", was: "RC-0127", is: "RC-0128" }, { part: "total", was: "4280.00", is: "4281.00" }],
      },
      {
        is: "moved", to: "2027-02-01",
        differs: [{ part: "day", was: "2027-01-15", is: "2027-02-15" }, { part: "use", was: { state: "counted" }, is: use(elsewhere[0]!) }],
      },
      {
        is: "moved", to: "2027-03-01",
        differs: [{ part: "use", was: { why: "no_tax_invoice" }, is: { state: "apart", why: "used_elsewhere", usedIn: "2027-03-01" } }],
      },
      // Nothing but the month.
      { is: "moved", to: "2027-02-01", differs: [] },
    ]);
  });

  it("says after it was sent which papers are new, changed, cancelled or moved", async () => {
    const as = createSessionClient(its.owner);

    expect((await markSent(its.owner)).data).toEqual({ answer: "sent" });
    expect(await january()).toMatchObject({ changes: [], isMissingOtherwise: false, sent: [{ by: "Mali Chen" }] });

    const invoice = await invoiceOver(its, drawn.clients.lampWorks, 100, { number: "INV-2701006", invoiced_on: "2027-01-08", due_on: "2027-02-08" });

    await pay(its.owner, drawn.clients.lampWorks, [{ id: invoice, amount: "107.00" }], { amount: "107.00" });
    await as.rpc("undo_bill_payment", { payment: drawn.payment, why: "Wrong day" });
    expect((await saveBill(its.owner, drawn.suppliers.belts, {
      bill: drawn.bills.belts, known: 1, number: "BB-2701-015", billed_on: "2027-01-15", due_on: null,
      before_vat: "5040.00", vat_base: "5040.00", vat: "352.80", total: "5392.80", claimed_in: "2027-02-01",
    })).data).toMatchObject({ answer: "saved" });
    expect((await saveBill(its.owner, drawn.suppliers.tools, {
      bill: drawn.bills.tools, known: 1, number: "TT-2701-0142", billed_on: "2027-01-19", due_on: null,
      before_vat: "6400.00", vat_base: "6400.00", vat: "448.00", total: "6848.00", claimed_in: "2027-01-01",
    })).data).toMatchObject({ answer: "saved" });
    expect((await saveBill(its.owner, drawn.suppliers.cleaners, {
      bill: drawn.bills.cleaners, known: 1, number: "RC-0127", billed_on: "2026-12-30", claimed_in: "2026-12-01",
    })).data).toMatchObject({ answer: "saved" });

    const { changes, isMissingOtherwise } = await january();

    expect(isMissingOtherwise).toBe(true);
    expect(changes.map(({ list, numbers, ...change }) => [list, ...numbers, change.is, "to" in change ? change.to : ""].join(" ").trim())).toEqual([
      "sales INV-2701006 new", "purchases BB-2701-015 moved 2027-02-01", "purchases TT-2701-0142 changed",
      "purchases RC-0127 moved 2026-12-01", "moneyIn INV-2701006 new", "moneyOut RC-0127 cancelled",
    ]);
    // What else was put right on it in the same change, also where the month has it no more.
    expect(changes[3]).toMatchObject({
      differs: [
        { part: "day", was: "2027-01-02", is: "2026-12-30" }, { part: "beforeVat", was: "4000.00", is: "1000.00" },
        { part: "vatBase" }, { part: "vat" }, { part: "total", was: "4280.00", is: "1070.00" },
      ],
    });
    expect(changes[2]).toMatchObject({
      differs: [
        { part: "beforeVat", was: "6460.00", is: "6400.00" }, { part: "vatBase", was: "6460.00", is: "6400.00" },
        { part: "vat", was: "452.20", is: "448.00" }, { part: "total", was: "6912.20", is: "6848.00" },
      ],
    });
  });
});
