import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import BillPage from "@/app/(app)/accounting/bills/[billId]/page";
import { InThai } from "@/components/tax-invoice/invoice-parts";
import type { BillFormView, SavedBill } from "@/lib/accounting/load-bills";
import { blankBill } from "@/lib/accounting/money-out";
import th from "@/messages/th.json";
import { row, workbook } from "@/test/workbook";

import { BillForm } from "./bill-form";
import { BillsScreen } from "./bills-screen";

/** What the form of a bill asks to have saved, and what it does not until somebody has said it. */
const server = vi.hoisted(() => ({
  save: vi.fn(), cancel: vi.fn(), read: vi.fn(), remove: vi.fn(), push: vi.fn(), refresh: vi.fn(), land: vi.fn(), load: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: server.push, refresh: server.refresh }),
  notFound: () => {
    throw new Error("notFound");
  },
}));
vi.mock("next/headers", () => ({ cookies: async () => ({}) }));
vi.mock("@/lib/invoices/access", () => ({ invoiceAccess: async () => ({ user: { orgId: "an-org" } }) }));
vi.mock("@/lib/accounting/load-bills", () => ({ loadBill: server.load }));
vi.mock("@/lib/accounting/load-month", () => ({ loadSentMonths: async () => ({}) }));
vi.mock("@/app/actions/accounting", () => ({}));
vi.mock("@/app/actions/bills", () => ({
  addBillFileAction: async () => ({ id: "a-second-file", upload: { path: "a-path", token: "a-token" }, billId: null }),
  billOrdersAction: async () => [],
  billWithNumberAction: async () => null,
  cancelBillAction: server.cancel,
  readBillFileAction: server.read,
  removeBillFileAction: server.remove,
  saveBillAction: server.save,
}));
vi.mock("@/lib/supabase/storage-client", () => ({
  createStorageClient: () => ({ storage: { from: () => ({ uploadToSignedUrl: server.land }) } }),
}));

beforeEach(() => {
  sessionStorage.clear();
  for (const each of Object.values(server)) each.mockReset();
  server.save.mockResolvedValue({ id: "a-bill", wasSaved: false });
  server.read.mockResolvedValue({});
  server.land.mockResolvedValue({ error: null });
});

const view: BillFormView = {
  bill: null, files: [], read: null, unread: null,
  begun: {
    ...blankBill, supplierId: "bolts", number: "RB-1", billedOn: "2026-12-20", beforeVat: "1000.00", vat: "70.00", total: "1070.00",
  },
  offered: null,
  suppliers: [{ id: "bolts", name: "Rayong Bolts", legalName: "", taxNumber: "", branch: "" }],
  orders: [],
  company: { names: ["Sample Trading"], taxNumber: "0000000000001" },
  rates: [{ kind: "vat", startsOn: "1992-01-01", rate: 700 }, { kind: "withheld_service", startsOn: "2000-01-01", rate: 300 }],
  today: "2027-01-02", request: "a-request", heldAs: "a-bill",
};
const words = th.accounting.bill;
const problems = th.accounting.bills.problem;
const draw = (inside: ReactNode) => render(<InThai orgId="an-org">{inside}</InThai>);
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));
const asked = () => server.save.mock.calls.map(([{ bill }]) => bill);

it("is not saved for the supplier from before while a new one is being typed", async () => {
  draw(<BillForm view={view} />);
  await userEvent.selectOptions(screen.getByLabelText(words.supplier.label), words.supplier.another);
  await press(words.save);

  expect(server.save).not.toHaveBeenCalled();
  expect(screen.getByText(problems.supplier_open)).toBeTruthy();

  await press(words.supplier.cancel);
  await press(words.save);
  expect(asked()).toMatchObject([{ supplierId: "bolts" }]);
});

it("asks how much is held back where there is a rate and nothing to work it out on", async () => {
  draw(<BillForm view={{ ...view, begun: { ...view.begun, kind: "service", beforeVat: "", vat: "" } }} />);

  // Nobody is told to pay all of it.
  expect(screen.getByText(words.mustPay).textContent).toContain("–");
  await press(words.save);
  expect(server.save).not.toHaveBeenCalled();
  expect(screen.getByText(problems.no_held)).toBeTruthy();
  expect(screen.getByLabelText(words.held).getAttribute("aria-invalid")).toBe("true");

  await userEvent.type(screen.getByLabelText(words.held), "30");
  await press(words.save);
  expect(asked()).toMatchObject([{ withheldRate: 300, withheld: "30.00" }]);
});

it("names a bill's own number for what it is where its tax invoice is a paper of its own", () => {
  const bill: SavedBill = {
    id: "a-bill", version: 2, number: "RB-1", supplier: "Rayong Bolts", orderNumber: null, cancelled: null, toPay: "1070.00", payments: [],
    taxInvoice: { number: "TX-0099", on: "2027-01-05" },
  };

  draw(<BillForm view={{ ...view, bill, begun: { ...view.begun, taxInvoice: "full" } }} />);
  expect((screen.getByLabelText(words.number) as HTMLInputElement).value).toBe("RB-1");
  expect(screen.queryByLabelText(words.taxNumber)).toBeNull();
});

it("waits with the save for a file that is on its way, and saves it with the bill", async () => {
  let land: (answer: { error: null }) => void = () => {};

  server.land.mockReturnValue(new Promise((done) => (land = done)));
  draw(<BillForm view={view} />);
  await userEvent.click(screen.getByText(words.more));
  await userEvent.upload(
    screen.getByLabelText(words.attach, { selector: "input" }),
    new File(["%PDF-1.4 sample"], "tax invoice.pdf", { type: "application/pdf" }),
  );
  // Its own button, and the one that saves.
  for (const button of await screen.findAllByRole("button", { name: words.attaching })) await userEvent.click(button);
  expect(screen.queryByRole("button", { name: words.save })).toBeNull();
  expect(server.save).not.toHaveBeenCalled();

  await act(async () => land({ error: null }));
  await press(words.save);
  expect(server.save).toHaveBeenCalledWith(expect.objectContaining({ files: ["a-second-file"] }));
});

it("is begun anew only when no file is on its way, and without that file", async () => {
  let land: (answer: { error: null }) => void = () => {};

  server.land.mockReturnValue(new Promise((done) => (land = done)));

  const number = () => screen.getByLabelText<HTMLInputElement>(words.taxNumber).value;
  const full = { ...view, begun: { ...view.begun, taxInvoice: "full" as const } };
  const { unmount } = draw(<BillForm view={full} />);

  await userEvent.type(screen.getByLabelText(words.taxNumber), "-A");
  unmount();
  draw(<BillForm view={full} />);
  await userEvent.click(screen.getByText(words.more));
  await userEvent.upload(
    screen.getByLabelText(words.attach, { selector: "input" }),
    new File(["%PDF-1.4 sample"], "tax invoice.pdf", { type: "application/pdf" }),
  );
  await screen.findAllByRole("button", { name: words.attaching });
  await press(words.startAgain);
  await act(async () => land({ error: null }));
  expect(number()).toBe("RB-1-A");

  await press(words.startAgain);
  expect(number()).toBe("RB-1");
  await press(words.save);
  expect(server.save).toHaveBeenCalledWith(expect.objectContaining({ files: [] }));
});

it("takes a file that was attached by mistake out again, and saves the bill without it", async () => {
  draw(<BillForm view={view} />);
  await userEvent.click(screen.getByText(words.more));
  await userEvent.upload(
    screen.getByLabelText(words.attach, { selector: "input" }),
    new File(["%PDF-1.4 sample"], "another.pdf", { type: "application/pdf" }),
  );
  await userEvent.click(await screen.findByRole("button", { name: `${words.leaveOut} another.pdf` }));
  expect(screen.queryByText(words.attached.replace("{name}", "another.pdf"))).toBeNull();

  await press(words.save);
  expect(server.save).toHaveBeenCalledWith(expect.objectContaining({ files: [] }));
  // It waits in the list as it did.
  expect(server.remove).not.toHaveBeenCalled();
});

it("tells several files of a bill apart by their names", () => {
  const files = ["bill.pdf", "tax invoice.pdf"].map((name) => ({ id: name, name, kind: "pdf" as const, address: "about:blank" }));
  const links = () => screen.getAllByRole("link", { name: new RegExp(`^${words.seeFile}`) }).map(({ textContent }) => textContent);
  const { unmount } = draw(<BillForm view={{ ...view, files }} />);

  expect(links()).toEqual(["bill.pdf", "tax invoice.pdf"]);
  unmount();
  draw(<BillForm view={{ ...view, files: files.slice(0, 1) }} />);
  expect(links()).toEqual([words.seeFile]);
});

it("shows one amount over two rows of a spreadsheet once, and a formula without its answer as that", async () => {
  const sheet = new Uint8Array(workbook([{
    data: [
      row(["Bolts", 1070]), row(["Washers"]),
      '<row><c t="inlineStr"><is><t>Total</t></is></c><c><f>SUM(B1:B2)</f></c></row>',
    ].join(""),
    after: '<mergeCells><mergeCell ref="B1:B2"/></mergeCells>',
  }]));

  vi.stubGlobal("fetch", async () => new Response(sheet));
  onTestFinished(() => void vi.unstubAllGlobals());
  draw(<BillForm view={{ ...view, files: [{ id: "a-file", name: "bill.xlsx", kind: "xlsx", address: "about:blank" }] }} />);
  await screen.findByText("Bolts");

  const rows = [...document.querySelectorAll("tr")].map(({ cells }) => [...cells].map(({ textContent }) => textContent));

  expect(rows).toEqual([["Bolts", "1070"], ["Washers", ""], ["Total", words.cellUnread]]);
});

it("chooses a supplier that only stands in the file when a person says that they sold", async () => {
  const begun = { ...view.begun, supplierId: "" };
  const orders = [{ id: "an-order", number: "PO-2700004", orderedOn: "2026-12-12", total: "1070.00" }];

  draw(<BillForm view={{ ...view, begun, orders, offered: { supplierId: "bolts", orderId: "an-order" } }} />);
  await press(words.save);
  expect(server.save).not.toHaveBeenCalled();

  expect(screen.getByText(words.supplier.offered.replace("{name}", "Rayong Bolts"))).toBeTruthy();
  await press(`${words.supplier.yes} Rayong Bolts`);
  await press(words.save);
  expect(asked()).toMatchObject([{ supplierId: "bolts", orderId: "an-order" }]);
});

it("sends nothing of a workbook's cells to be read", async () => {
  const sheet = new Uint8Array(workbook([{ data: row(["Amount (THB)", 1000, "VAT 7%", 70, "Total", 1070]) }]));

  draw(<BillForm view={view} />);
  await userEvent.click(screen.getByText(words.more));
  await userEvent.upload(screen.getByLabelText(words.attach, { selector: "input" }), new File([sheet], "bills.xlsx"), { applyAccept: false });

  await screen.findByText(words.attached.replace("{name}", "bills.xlsx"));
  expect(server.read.mock.calls).toEqual([[{ id: "a-second-file", opened: undefined }]]);
});

it("speaks of a password only where one can be given", () => {
  const files = [{ id: "a-file", name: "bill.xlsx", kind: "xlsx" as const, address: null }];

  draw(<BillForm view={{ ...view, files, unread: "locked" }} />);
  expect(screen.getByText(words.lockedHere)).toBeTruthy();
  expect(screen.queryByText(words.unread.locked)).toBeNull();
});

describe("a saved bill", () => {
  const saved = (version: number): SavedBill => ({
    id: "a-bill", version, number: "RB-1", supplier: "Rayong Bolts", orderNumber: null, cancelled: null, toPay: "1070.00", payments: [],
  });
  const page = async (version: number, search: Record<string, string> = {}) => {
    server.load.mockResolvedValue({ ...view, bill: saved(version), request: `request-${version}` });

    return (
      <InThai orgId="an-org">
        {await BillPage({ params: Promise.resolve({ billId: "a-bill" }), searchParams: Promise.resolve(search) })}
      </InThai>
    );
  };

  it("can be changed again after the save whose answer was lost was sent once more", async () => {
    server.save.mockRejectedValueOnce(new Error("no answer")).mockResolvedValue({ id: "a-bill", wasSaved: true });

    const { rerender } = render(await page(1));

    await press(words.save);
    await press(words.save);
    expect(server.push).toHaveBeenCalledWith("/accounting/bills/a-bill?already");

    rerender(await page(2, { already: "" }));
    expect(screen.getByText(words.already)).toBeTruthy();
    await press(words.save);
    expect(server.save.mock.lastCall![0]).toMatchObject({ request: "request-2", known: { id: "a-bill", version: 2 } });
  });

  it("is cancelled as it stands in the boxes, and not as somebody else has changed it since", async () => {
    const sent = () => server.cancel.mock.calls.map(([, data]) => data.get("version"));

    server.cancel.mockResolvedValue({ error: "changed" });

    const { rerender } = render(await page(1));

    await press(words.cancel.press);
    await userEvent.type(screen.getByLabelText(th.accounting.payment.why), "ผิดใบ");
    rerender(await page(2));
    await press(words.cancel.yes);
    expect(sent()).toEqual(["1"]);

    // It is asked anew of the bill as it is now.
    await press(words.startAgain);
    await press(words.cancel.press);
    await userEvent.type(screen.getByLabelText(th.accounting.payment.why), "ผิดใบ");
    await press(words.cancel.yes);
    expect(sent()).toEqual(["1", "2"]);
  });

  it("that somebody else changed can be begun anew, and nothing refused stays on the page", async () => {
    server.save.mockResolvedValueOnce({ error: "changed" });

    const { rerender } = render(await page(1));

    await press(words.save);
    rerender(await page(2));
    await press(words.startAgain);
    expect(screen.queryByText(problems.changed)).toBeNull();
    await press(words.save);
    expect(server.save.mock.lastCall![0]).toMatchObject({ known: { id: "a-bill", version: 2 } });
  });
});

it("a file that was stuck leaves the list once it is removed", async () => {
  const file = {
    id: "a-file", name: "bill.pdf", kind: "pdf" as const, supplier: "", total: "" as const, state: "removing" as const, sameAs: null,
  };

  server.remove.mockResolvedValueOnce({ error: "not_removed" }).mockResolvedValueOnce({});
  draw(<BillsScreen view={{ today: "2027-01-02", files: [file], bills: [] }} />);

  const remove = () => userEvent.click(screen.getByRole("button", { name: /bill\.pdf/ }));

  await remove();
  expect(screen.getByText(problems.not_removed)).toBeTruthy();
  expect(server.refresh).not.toHaveBeenCalled();
  await remove();
  expect(server.refresh).toHaveBeenCalledOnce();
});
