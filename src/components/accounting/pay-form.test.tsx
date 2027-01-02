import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";

import { InThai } from "@/components/tax-invoice/invoice-parts";
import type { BillPaymentFormView } from "@/lib/accounting/load-bills";
import th from "@/messages/th.json";

import { PayForm } from "./pay-form";

/** What the form of a payment to a supplier keeps to, as the one of money in does. */
const server = vi.hoisted(() => ({ pay: vi.fn(), push: vi.fn(), land: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: server.push }) }));
vi.mock("@/app/actions/bills", () => ({ payBillsAction: server.pay }));
vi.mock("@/app/actions/accounting", () => ({
  signPaymentFileAction: async () => ({ path: "a-slip.pdf", token: "a-token" }),
}));
vi.mock("@/lib/supabase/storage-client", () => ({
  createStorageClient: () => ({ storage: { from: () => ({ uploadToSignedUrl: server.land }) } }),
}));

beforeEach(() => {
  sessionStorage.clear();
  for (const each of Object.values(server)) each.mockReset();
  server.pay.mockResolvedValue({ id: "a-payment", wasSaved: false });
});

const bill = (number: string, left: string, withheld = "0.00"): BillPaymentFormView["open"][number] => ({
  id: number, version: 1, number, supplierId: "bolts", supplier: "Rayong Bolts", billedOn: "2026-12-20",
  dueOn: null, hasTaxInvoice: true, left, withheld, paidBefore: [],
});
const view: BillPaymentFormView = {
  supplier: { id: "bolts", name: "Rayong Bolts" },
  open: [bill("RB-1", "1070.00", "30.00"), bill("RB-2", "500.00")],
  chosen: "RB-1", today: "2027-01-02", request: "a-request", heldAs: "a-payment-to-one-supplier",
};
const words = th.accounting.pay;
const draw = (over: Partial<BillPaymentFormView> = {}) =>
  render(<InThai orgId="an-org"><PayForm view={{ ...view, ...over }} /></InThai>);
const press = async (name: string) => userEvent.click(await screen.findByRole("button", { name }));
const box = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const retype = async (label: string, amount: string) => {
  await userEvent.clear(box(label));
  await userEvent.type(box(label), amount);
};

it("leaves the rest open on the other bill than the one somebody typed a part for", async () => {
  const partOf = (number: string) => words.partOf.replace("{number}", number);
  const parts = () => ["RB-1", "RB-2"].map((number) => box(partOf(number)).value);

  draw();
  await userEvent.click(screen.getByRole("checkbox", { name: /RB-2/ }));
  await retype(partOf("RB-2"), "400.00");
  await retype(words.money, "1,000.00");
  await press(words.leaveRest);
  expect(parts()).toEqual(["600.00", "400.00"]);

  // What the page shared out it may share out again, and what was typed for both it may not.
  await retype(words.money, "900.00");
  await press(words.leaveRest);
  expect(parts()).toEqual(["500.00", "400.00"]);
  await retype(partOf("RB-1"), "700.00");
  expect(screen.getByText(words.short.replace("{by}", "200.00"))).toBeTruthy();
  expect(screen.queryByRole("button", { name: words.leaveRest })).toBeNull();
});

it("asks again about a bill that was paid since somebody looked, and sends each that they looked at", async () => {
  const like = (id: string) => [{ id: `bill-${id}`, number: `OLD-${id}`, paymentId: `payment-${id}`, paidOn: "2027-01-01" }];
  const form = (second: BillPaymentFormView["open"][number]["paidBefore"]) => (
    <InThai orgId="an-org">
      <PayForm view={{ ...view, open: [{ ...view.open[0], paidBefore: like("A") }, { ...view.open[1], paidBefore: second }] }} />
    </InThai>
  );
  const sure = () => screen.getByRole<HTMLInputElement>("checkbox", { name: words.sure });

  server.pay.mockResolvedValueOnce({ error: "paid_before" });

  const { rerender } = render(form([]));

  await userEvent.click(screen.getByRole("checkbox", { name: /RB-2/ }));
  await userEvent.click(sure());
  await press(words.save);
  expect(server.pay.mock.lastCall![0].sure).toEqual([{ bill: "RB-1", payment: "payment-A" }]);

  // The refusal draws the page again, with what a colleague has paid by now.
  rerender(form(like("B")));
  expect(screen.getByRole("link", { name: words.seeCopy.replace("{other}", "OLD-B") })).toBeTruthy();
  expect(sure().checked).toBe(false);
  await press(words.save);
  expect(server.pay).toHaveBeenCalledOnce();

  await userEvent.click(sure());
  await press(words.save);
  expect(server.pay.mock.lastCall![0].sure).toEqual([
    { bill: "RB-1", payment: "payment-A" }, { bill: "RB-2", payment: "payment-B" },
  ]);
});

it("starts a payment that came back again only when no slip is on its way, and without that slip", async () => {
  let land: (answer: { error: null }) => void = () => {};

  server.land.mockReturnValue(new Promise((done) => (land = done)));

  const { unmount } = draw();

  await retype(words.money, "1,000.00");
  unmount();
  draw({ request: "another-request" });
  await userEvent.upload(
    screen.getByLabelText(th.accounting.file.attach.slip, { selector: "input" }),
    new File(["%PDF-1.4 sample"], "slip.pdf", { type: "application/pdf" }),
  );
  await screen.findAllByRole("button", { name: th.accounting.file.sending });
  await press(th.accounting.receive.startAgain);
  await act(async () => land({ error: null }));
  expect(box(words.money).value).toBe("1,000.00");

  // Now the slip is on the list, and goes with the rest. So does what was refused.
  await press(words.save);
  expect(screen.getByText(th.accounting.bills.problem.not_equal)).toBeTruthy();
  await press(th.accounting.receive.startAgain);
  expect(screen.queryByText(th.accounting.bills.problem.not_equal)).toBeNull();
  await press(words.save);
  expect(server.pay).toHaveBeenCalledWith(expect.objectContaining({ request: "another-request", files: [] }));
});
