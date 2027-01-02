import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";

import PoPage from "@/app/(app)/tax-invoices/po/[poId]/page";
import type { DeliveryView } from "@/lib/invoices/load";
import th from "@/messages/th.json";

import { DeliveryForm } from "./delivery-form";
import { InThai } from "./invoice-parts";

/** What was typed about a delivery stays as it was typed, for as long as it is that delivery's. */
const server = vi.hoisted(() => ({
  issue: vi.fn(), number: vi.fn(), save: vi.fn(), load: vi.fn(),
}));

vi.mock("@/app/actions/tax-invoices", () => ({
  issueInvoiceAction: server.issue,
  offeredNumberAction: server.number,
  saveInvoiceAction: server.save,
}));
vi.mock("@/lib/invoices/access", () => ({
  invoiceAccess: async () => ({ user: { orgId: "an-org" }, isAccountant: false }),
}));
vi.mock("@/lib/invoices/load", () => ({ loadDelivery: server.load }));
vi.mock("next/headers", () => ({ cookies: async () => ({}) }));
vi.mock("next/navigation", () => ({ notFound: vi.fn(), useRouter: () => ({ push: vi.fn() }) }));

const t = th.taxInvoices;
const party = { address: "99/1 Sample Road", taxNumber: "0-0000-00000-00-0", branch: "สำนักงานใหญ่" };
const opened: DeliveryView = {
  po: { id: "a-po", hasFile: false },
  today: "2027-01-12",
  says: {
    poNumber: "SL-1",
    vatRate: 700,
    client: { name: "Siam Lamp Works Co., Ltd.", ...party },
    company: {
      nameTh: "ตัวอย่าง", nameEn: "Sample", addressTh: "99/1", addressEn: "99/1",
      taxNumber: party.taxNumber, branch: party.branch,
    },
    bankTh: "",
    bankEn: "",
  },
  lines: [{
    id: "lamp", place: 1, label: "", poName: "", nameTh: "หลอดไฟ LED 18 วัตต์", nameEn: "", unit: "หลอด",
    unitPrice: 95, quantity: 0, ordered: 40, invoiced: 0,
  }],
  draft: null,
  terms: { invoicedOn: "2027-01-12", dueOn: "2027-02-11", language: "th", withPoNames: true },
  typedNumber: null,
  offeredNumber: "INV-2701008",
  paymentDays: 30,
  client: null,
  issued: [],
  mark: "a-mark",
  isAdmin: true,
  pictures: { logo: null, signature: null, stamp: null },
};

function draw() {
  const page = (view: DeliveryView) => (
    <InThai orgId="an-org"><DeliveryForm view={view} isOld={false} /></InThai>
  );
  const { rerender } = render(page(opened));

  return (view: DeliveryView) => rerender(page(view));
}

const box = (id: string) => document.getElementById(id) as HTMLInputElement;
const setDate = (id: string, value: string) =>
  act(async () => void fireEvent.change(box(id), { target: { value } }));

beforeEach(() => {
  server.issue.mockReset().mockResolvedValue({ error: "changed" });
  server.save.mockReset().mockResolvedValue({ error: "failed" });
  server.number.mockReset().mockResolvedValue("INV-2701008");
});

it("moves the due date with the delivery until another is agreed, which it asks about once it is too early", async () => {
  draw();
  await setDate("invoiced-on", "2027-01-15");
  expect(box("due-on").value).toBe("2027-02-14");

  await setDate("due-on", "2027-01-31");
  await setDate("invoiced-on", "2027-01-20");
  expect(box("due-on").value).toBe("2027-01-31");
  expect(box("due-on").getAttribute("aria-invalid")).toBeNull();

  await setDate("invoiced-on", "2027-02-01");
  expect(box("due-on").value).toBe("2027-01-31");
  expect(box("due-on").getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByRole("alert").textContent).toBe(t.problem.no_due_date);
});

it("lets the number be cleared and typed anew, and offers it again where it is left empty", async () => {
  draw();
  await userEvent.clear(box("invoice-number"));
  expect(box("invoice-number").value).toBe("");
  await userEvent.type(box("invoice-number"), "INV-2701020");
  expect(box("invoice-number").value).toBe("INV-2701020");

  await userEvent.clear(box("invoice-number"));
  await userEvent.tab();
  expect(box("invoice-number").value).toBe("INV-2701008");
});

it("offers the number of the day that is there, whichever answer comes last", async () => {
  const answers: Record<string, (number: string) => void> = {};

  server.number.mockImplementation((day) => new Promise((resolve) => (answers[day] = resolve)));
  draw();
  await setDate("invoiced-on", "2027-02-01");
  await setDate("invoiced-on", "2027-03-01");
  await act(async () => answers["2027-03-01"]("INV-2703001"));
  await act(async () => answers["2027-02-01"]("INV-2702001"));

  expect(box("invoice-number").value).toBe("INV-2703001");
});

it("begins again at nothing once the delivery is invoiced, also where the answer was lost", async () => {
  const show = draw();

  server.issue.mockRejectedValueOnce(new Error("offline"));
  await userEvent.clear(box("now-lamp"));
  await userEvent.type(box("now-lamp"), "10");
  await userEvent.click(screen.getByRole("button", { name: t.delivery.issue }));
  expect(box("now-lamp").value).toBe("10");

  show({ ...opened, lines: [{ ...opened.lines[0], invoiced: 10 }], mark: "another", offeredNumber: "INV-2701009" });
  expect(box("now-lamp").value).toBe("0");
  expect(box("invoice-number").value).toBe("INV-2701009");
});

it("says that something has changed where another tab issued an invoice, and not where this one did", async () => {
  const page = async (view: DeliveryView) => {
    server.load.mockResolvedValue(view);

    return (
      <InThai orgId="an-org">
        {await PoPage({ params: Promise.resolve({ poId: "a-po" }), searchParams: Promise.resolve({}) })}
      </InThai>
    );
  };
  const after = (invoiced: number): DeliveryView => ({
    ...opened,
    lines: [{ ...opened.lines[0], invoiced }],
    issued: Array.from({ length: invoiced / 10 }, (_, at) => ({
      id: `invoice-${at}`, number: `INV-270100${at + 1}`, invoicedOn: "2027-01-12",
    })),
  });
  const { rerender } = render(await page(opened));
  // The page comes back with the answer, and is read before it.
  const press = async (answer: object, view: DeliveryView) => {
    const next = await page(view);

    server.issue.mockImplementationOnce(async () => {
      rerender(next);

      return answer;
    });
    await userEvent.clear(box("now-lamp"));
    await userEvent.type(box("now-lamp"), "10");
    await userEvent.click(screen.getByRole("button", { name: t.delivery.issue }));
  };

  await press({ error: "changed" }, after(10));
  expect(box("now-lamp").value).toBe("0");
  expect(screen.getByRole("alert").textContent).toBe(t.problem.changed);

  await press({ issued: "an-invoice" }, after(20));
  expect(box("now-lamp").value).toBe("0");
  expect(screen.queryByRole("alert")).toBeNull();
});
