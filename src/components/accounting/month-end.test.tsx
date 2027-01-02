import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { InThai } from "@/components/tax-invoice/invoice-parts";
import type { BillFormView, SavedBill } from "@/lib/accounting/load-bills";
import type { MonthView } from "@/lib/accounting/load-month";
import { blankBill, type TypedBill } from "@/lib/accounting/money-out";
import th from "@/messages/th.json";
import { drawnPapers } from "@/test/month-papers";

import { LateTaxInvoice } from "./late-tax-invoice";
import { GapRow } from "./month-gap";
import { MonthScreen } from "./month-screen";

/** What the page of a late tax invoice asks to have saved and when, and what a month offers. */
const server = vi.hoisted(() => ({ add: vi.fn(), land: vi.fn(), mark: vi.fn(), pack: vi.fn(), push: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: server.push, refresh: () => {} }) }));
vi.mock("@/app/actions/accounting", () => ({}));
vi.mock("@/app/actions/month", () => ({
  markMonthSentAction: server.mark, openPackAction: async () => ({ links: {} }),
}));
vi.mock("@/lib/accounting/make-pack", () => ({ isTooBig: () => null, makePack: server.pack }));
vi.mock("@/app/actions/bills", () => ({
  addBillFileAction: async ({ file }: { file: { name: string } }) => ({
    id: `the file ${file.name}`, upload: { path: "a-path", token: "a-token" }, billId: null,
  }),
  addTaxInvoiceAction: server.add,
  readBillFileAction: async () => ({}),
}));
vi.mock("@/lib/supabase/storage-client", () => ({
  createStorageClient: () => ({ storage: { from: () => ({ uploadToSignedUrl: server.land }) } }),
}));

beforeEach(() => {
  sessionStorage.clear();
  for (const each of Object.values(server)) each.mockReset();
  server.add.mockResolvedValue({});
  server.mark.mockResolvedValue({});
  server.land.mockResolvedValue({ error: null });
});

const draw = (inside: ReactNode) => render(<InThai orgId="an-org">{inside}</InThai>);
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));

describe("a tax invoice that comes after its bill", () => {
  const words = th.accounting.late;
  const inBill = th.accounting.bill;
  const bill: SavedBill = {
    id: "a-bill", version: 1, number: "RB-1", supplier: "Rayong Bolts", orderNumber: null, cancelled: null, toPay: "0.00",
    payments: [{ id: "a-payment", paidOn: "2027-01-02", amount: "1070.00", isUndone: false }],
  };
  const view: BillFormView = {
    bill, files: [], read: null, unread: null, offered: null, suppliers: [], orders: [], rates: [],
    begun: { ...blankBill, supplierId: "bolts", number: "RB-1", billedOn: "2026-12-20", beforeVat: "1000.00", vat: "70.00", total: "1070.00" },
    company: { names: ["Sample Trading"], taxNumber: "0000000000001" }, today: "2027-01-02", request: "a-request", heldAs: "a-bill",
  };
  const page = (its = bill, begun = view.begun) => (
    <LateTaxInvoice view={{ ...view, bill: its, begun }} bill={its} month={null} sent={{}} />
  );
  const type = (label: string, text: string) => userEvent.type(screen.getByLabelText(label), text);
  const pick = (name: string) => userEvent.upload(
    screen.getByLabelText(words.file, { selector: "input" }), new File([`%PDF-1.4 ${name}`], name, { type: "application/pdf" }),
  );
  async function fill() {
    await type(inBill.taxNumber, "TX-0099");
    await type(words.invoicedOn, "2027-01-05");
    await type(inBill.vat, "70");
    await type(inBill.total, "1070");
    await pick("first.pdf");
  }

  it("is not asked for an amount that the bill does not say", async () => {
    const drawn = draw(page(bill, { ...view.begun, beforeVat: "", vatBase: "1000.00" }));

    // The month counts the base that the bill does say, and leaves it out only where there is none.
    expect(screen.getByText(words.noBeforeVat)).toBeTruthy();
    expect(screen.queryByText(words.noBase, { exact: false })).toBeNull();
    drawn.unmount();

    draw(page(bill, { ...view.begun, beforeVat: "" }));
    await fill();
    expect(screen.queryByLabelText(inBill.beforeVat)).toBeNull();
    expect(screen.getByText(`${words.noBeforeVat} ${words.noBase}`)).toBeTruthy();

    await press(words.save);
    expect(server.add).toHaveBeenCalledWith(expect.objectContaining({
      file: "the file first.pdf", says: expect.objectContaining({ beforeVat: null, vat: "70.00", total: "1070.00" }),
    }));
  });

  it("uses the VAT by itself only where the bill says that the buyer is the company", async () => {
    const savedFor = async (buyer: Partial<TypedBill>, chosen?: string) => {
      sessionStorage.clear();
      server.add.mockClear();

      const drawn = draw(page(bill, { ...view.begun, ...buyer }));

      await fill();
      await type(inBill.beforeVat, "1000");
      if (chosen !== undefined) await userEvent.selectOptions(screen.getByLabelText(inBill.claimedIn), chosen);

      const isSaid = screen.queryByText(inBill.claimBuyer) !== null;

      await press(words.save);
      drawn.unmount();

      return [server.add.mock.calls[0]![0].says.claimedIn, isSaid];
    };
    const ours = { buyerName: "Sample Trading", buyerTaxNumber: "0000000000001" };

    expect(await savedFor(ours)).toEqual(["2027-01-01", false]);
    // Somebody else's name or number, or none that the bill says.
    for (const other of [{ buyerName: "Trat Tape" }, { buyerTaxNumber: "0000000000019" }, { buyerTaxNumber: "" }]) {
      expect(await savedFor({ ...ours, ...other })).toEqual([null, true]);
    }
    // A person can still choose the month.
    expect(await savedFor({ ...ours, buyerName: "Trat Tape" }, "1")).toEqual(["2027-02-01", false]);
  });

  it("waits for the file that takes the place of another, and never saves the one from before", async () => {
    draw(page());
    await fill();
    await type(inBill.beforeVat, "1000");

    let land: (answer: { error: object | null }) => void = () => {};

    server.land.mockReturnValue(new Promise((done) => (land = done)));
    await pick("second.pdf");
    // Its own button, and the one that saves.
    for (const button of await screen.findAllByRole("button", { name: inBill.attaching })) await userEvent.click(button);
    expect(screen.queryByRole("button", { name: words.save })).toBeNull();

    // It did not arrive, and the first one is not taken for it.
    await act(async () => land({ error: {} }));
    await press(words.save);
    expect(server.add).not.toHaveBeenCalled();

    server.land.mockResolvedValue({ error: null });
    await pick("second.pdf");
    await press(words.save);
    expect(server.add).toHaveBeenCalledWith(expect.objectContaining({ file: "the file second.pdf" }));
  });

  it("is not saved on a bill that somebody else changed since it was typed", async () => {
    const before = draw(page());

    await fill();
    await type(inBill.beforeVat, "1000");
    before.unmount();

    // What was typed is held through a reload, and the bill has another supplier by now.
    draw(page({ ...bill, version: 2, supplier: "Trat Tape" }));
    expect((await screen.findByLabelText(inBill.taxNumber) as HTMLInputElement).value).toBe("TX-0099");
    expect(screen.getByRole("alert").textContent).toContain(th.accounting.bills.problem.changed);
    await press(words.save);
    expect(server.add).not.toHaveBeenCalled();

    await press(inBill.startAgain);
    await fill();
    await type(inBill.beforeVat, "1000");
    await press(words.save);
    expect(server.add).toHaveBeenCalledWith(expect.objectContaining({ bill: { id: "a-bill", version: 2 } }));
  });

  it("does not begin again with a file that was still on its way for what was typed before", async () => {
    const drawn = draw(page());

    await fill();

    let land: (answer: { error: null }) => void = () => {};

    server.land.mockReturnValue(new Promise((done) => (land = done)));
    await pick("second.pdf");
    await screen.findAllByRole("button", { name: inBill.attaching });

    const other = { ...bill, version: 2, supplier: "Trat Tape" };

    drawn.rerender(<InThai orgId="an-org">{page(other)}</InThai>);
    await press(inBill.startAgain);
    await act(async () => land({ error: null }));

    const again = screen.queryByRole("button", { name: inBill.startAgain });

    if (again) await userEvent.click(again);

    server.land.mockResolvedValue({ error: null });

    for (const [label, text] of [[inBill.taxNumber, "TX-0100"], [inBill.beforeVat, "1000"], [inBill.vat, "70"], [inBill.total, "1070"]]) {
      await type(label!, text!);
    }
    await type(words.invoicedOn, "2027-01-05");
    await press(words.save);
    expect(server.add).not.toHaveBeenCalled();

    await pick("theirs.pdf");
    await press(words.save);
    expect(server.add).toHaveBeenCalledWith(expect.objectContaining({ bill: { id: "a-bill", version: 2 }, file: "the file theirs.pdf" }));
  });
});

describe("a month that was sent", () => {
  const words = th.accounting.month;
  const view: MonthView = {
    month: "2026-10-01", thisMonth: "2027-01-01", months: ["2027-01-01", "2026-10-01"],
    papers: { sales: [], purchases: [], moneyIn: [], moneyOut: [], held: [], missing: [] }, mark: "a-mark",
    sent: [{ id: "first", on: "2026-11-03", at: "09:05", by: "Mali Chen" }],
    changes: [
      { list: "purchases", id: "moved", numbers: ["LL-1"], party: "Loei Logs", hasPage: true, is: "moved", to: "2026-11-01", differs: [{ part: "total", was: "1070.00", is: "1284.00" }] },
      { list: "held", id: "paid", numbers: ["LL-2"], party: "Loei Logs", hasPage: true, is: "changed", differs: [{ part: "branch", was: "00000", is: "00002" }] },
    ],
    isMissingOtherwise: false, drafts: [], filesWaiting: 0, ahead: [], request: "a-request",
  };

  it("can be marked again after its last paper has gone, with no pack of nothing", async () => {
    draw(<MonthScreen view={view} />);
    expect(screen.queryByRole("button", { name: words.pack.download })).toBeNull();
    await press(words.mark.again);
    await press(words.mark.yes);
    expect(server.mark).toHaveBeenCalledWith(expect.objectContaining({ month: "2026-10-01", seen: "first", shown: "a-mark" }));
  });

  it("does not hand over a pack of papers that changed while it was made", async () => {
    const handedOver = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const page = (mark: string) => (
      <InThai orgId="an-org">
        <MonthScreen view={{ ...view, mark, papers: { ...view.papers, sales: [drawnPapers.sales[0]!] } }} />
      </InThai>
    );
    let made: (pack: object) => void = () => {};

    URL.createObjectURL = () => "blob:a-pack";
    URL.revokeObjectURL = () => {};
    server.pack.mockImplementation(() => new Promise((done) => (made = done)));

    const drawn = render(page("a-mark"));
    const download = async (meanwhile: () => void) => {
      await press(words.pack.download);
      await vi.waitFor(() => expect(server.pack).toHaveBeenCalled());
      server.pack.mockClear();
      meanwhile();
      await act(async () => made({ ok: true, name: "a-pack.zip", file: new Blob() }));
    };

    await download(() => drawn.rerender(page("another-mark")));
    expect(handedOver).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe(words.problem.changed);

    // Made again, it is that of the page.
    await download(() => {});
    expect(handedOver).toHaveBeenCalledOnce();
    expect(screen.getByText(words.pack.made)).toBeTruthy();
    handedOver.mockRestore();
  });

  it("says what else was put right on a bill that went to another month", () => {
    draw(<MonthScreen view={view} />);
    expect(screen.getAllByRole("listitem").map(({ textContent }) => textContent)).toEqual(
      expect.arrayContaining(["ย้ายไปเดือนพฤศจิกายน 2026", "ยอดรวม จาก 1,070.00 เป็น 1,284.00"]),
    );
  });

  it("has the reason for a missing number in its box that stands by now", async () => {
    const row = (why: string) => (
      <InThai orgId="an-org">
        <GapRow gap={{ ...drawnPapers.missing[0]!, why }} month={view.month}>a number</GapRow>
      </InThai>
    );
    const drawn = render(row("Spoilt"));

    // Somebody else put it right, and the page was read again.
    drawn.rerender(row("Torn, and thrown away"));
    await press(`${words.gap.change} INV-2701006`);
    expect((screen.getByLabelText(words.gap.label) as HTMLInputElement).value).toBe("Torn, and thrown away");
  });

  it("says the branch in words, as everywhere else", () => {
    draw(<MonthScreen view={view} />);
    expect(screen.getByText(/จาก สำนักงานใหญ่ เป็น สาขาที่ 00002/)).toBeTruthy();
  });
});
