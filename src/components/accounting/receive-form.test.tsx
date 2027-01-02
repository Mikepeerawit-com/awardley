import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";

import { InThai } from "@/components/tax-invoice/invoice-parts";
import type { PaymentFormView } from "@/lib/accounting/load";
import type { OpenInvoice } from "@/lib/accounting/money-in";
import th from "@/messages/th.json";

import { ReceiveForm } from "./receive-form";

/** What the form works out of the ticked invoices, and what it asks to have saved. */
const server = vi.hoisted(() => ({ save: vi.fn(), push: vi.fn(), land: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: server.push }) }));
vi.mock("@/app/actions/accounting", () => ({
  savePaymentAction: server.save,
  offeredReceiptNumberAction: async () => "RC-2700012",
  signPaymentFileAction: async () => ({ path: "a-slip.pdf", token: "a-token" }),
}));
vi.mock("@/lib/supabase/storage-client", () => ({
  createStorageClient: () => ({ storage: { from: () => ({ uploadToSignedUrl: server.land }) } }),
}));

beforeEach(() => {
  sessionStorage.clear();
  server.push.mockReset();
  server.save.mockReset().mockResolvedValue({ id: "a-payment", wasSaved: false });
});

const invoice = (number: string, beforeVat: string, total: string): OpenInvoice => ({
  id: number, isImported: false, number, clientId: "a-client", client: "Siam Lamp Works Co., Ltd.",
  invoicedOn: "2026-12-15", dueOn: "2027-01-14", vatRate: 700, beforeVat, total, left: total,
});
const view: PaymentFormView = {
  client: {
    id: "a-client", name: "Siam Lamp Works Co., Ltd.", address: "99/3 Sample Road", taxNumber: "0105550000000",
    branch: "",
  },
  company: {
    nameTh: "บริษัท ตัวอย่างการค้า จำกัด", nameEn: "", addressTh: "99 ถนนตัวอย่าง", addressEn: "",
    taxNumber: "0105550000001", branch: "",
  },
  today: "2027-01-20",
  open: [
    invoice("INV-2612041", "25000.00", "26750.00"),
    invoice("INV-2701007", "40000.00", "42800.00"),
  ],
  chosen: "INV-2612041",
  rates: [{ startsOn: "2000-01-01", rate: 100 }, { startsOn: "2000-01-01", rate: 300 }],
  offeredNumber: "RC-2700012",
  mark: "a-mark",
  isAdmin: true,
  pictures: { logo: null, signature: null, stamp: null },
  request: "a-request",
  heldAs: "a-payment-of-one-client",
};

const words = th.accounting.receive;
const draw = () => render(<InThai orgId="an-org"><ReceiveForm view={view} /></InThai>);
const money = () => screen.getByLabelText<HTMLInputElement>(words.money);
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));

it("takes 3% of the value before VAT off what two invoices bring in, and the receipt shows both", async () => {
  draw();
  expect(money().value).toBe("26,750.00");

  await userEvent.click(screen.getByRole("checkbox", { name: /INV-2701007/ }));
  await userEvent.click(screen.getByRole("radio", { name: "3%" }));

  expect(screen.getByLabelText<HTMLInputElement>(words.held).value).toBe("1,950.00");
  expect(money().value).toBe("67,600.00");
  expect(screen.getByText(words.rightWithHeld)).toBeTruthy();

  const receipt = screen.getByRole("article").textContent!;

  for (const text of ["65,000.00", "4,550.00", "69,550.00 บาท", "1,950.00", "67,600.00"]) {
    expect(receipt).toContain(text);
  }

  await press(words.save);
  expect(server.save).toHaveBeenCalledWith(expect.objectContaining({
    amount: "67600.00", withheld: "1950.00", withReceipt: true,
    lines: [{ id: "INV-2612041", amount: "26750.00" }, { id: "INV-2701007", amount: "42800.00" }],
  }));
});

it("says by how much one satang less is short, saves nothing, and then leaves the rest open", async () => {
  draw();
  await userEvent.clear(money());
  await userEvent.type(money(), "26,749.99");

  expect(screen.queryByText(words.right)).toBeNull();
  expect(screen.getByText(words.short.replace("{by}", "0.01"))).toBeTruthy();
  await press(words.save);
  expect(server.save).not.toHaveBeenCalled();

  await press(words.leaveRest);
  expect(screen.getByText(words.right)).toBeTruthy();
  await press(words.save);
  expect(server.save).toHaveBeenCalledWith(expect.objectContaining({
    amount: "26749.99", lines: [{ id: "INV-2612041", amount: "26749.99" }],
  }));
});

it("leaves the rest open on the other invoice than the one somebody typed a part for", async () => {
  const retype = async (label: string, amount: string) => {
    const box = screen.getByLabelText<HTMLInputElement>(label);

    await userEvent.clear(box);
    await userEvent.type(box, amount);
  };
  const partOf = (number: string) => words.partOf.replace("{number}", number);

  draw();
  await userEvent.click(screen.getByRole("checkbox", { name: /INV-2701007/ }));
  await retype(partOf("INV-2612041"), "6,750.00");
  await retype(words.money, "40,000.00");
  await press(words.leaveRest);

  const part = (number: string) => screen.getByLabelText<HTMLInputElement>(partOf(number)).value;

  expect([part("INV-2612041"), part("INV-2701007")]).toEqual(["6,750.00", "33,250.00"]);

  // What the page shared out it may share out again, and what was typed for both it may not.
  await retype(words.money, "39,000.00");
  await press(words.leaveRest);
  expect([part("INV-2612041"), part("INV-2701007")]).toEqual(["6,750.00", "32,250.00"]);
  await retype(partOf("INV-2701007"), "33,000.00");
  expect(screen.getByText(words.short.replace("{by}", "750.00"))).toBeTruthy();
  expect(screen.queryByRole("button", { name: words.leaveRest })).toBeNull();
});

it("waits with the save for a slip that is on its way, and saves it with the payment", async () => {
  let land: (answer: { error: null }) => void = () => {};

  server.land.mockReturnValue(new Promise((done) => (land = done)));
  draw();
  await userEvent.upload(
    screen.getByLabelText(th.accounting.file.attach.slip, { selector: "input" }),
    new File(["%PDF-1.4 sample"], "slip.pdf", { type: "application/pdf" }),
  );
  await screen.findAllByRole("button", { name: th.accounting.file.sending });
  // The button of the save is under the ones that send a file, whatever it says now.
  await userEvent.click(
    screen
      .getAllByRole("button")
      .filter(({ textContent }) =>
        [words.save, th.accounting.file.sending].includes(textContent ?? ""),
      )
      .at(-1)!,
  );
  expect(server.save).not.toHaveBeenCalled();

  await act(async () => land({ error: null }));
  await press(words.save);
  expect(server.save).toHaveBeenCalledWith(
    expect.objectContaining({ files: [{ kind: "slip", path: "a-slip.pdf" }] }),
  );
});

it("starts a payment that came back again only when no slip is on its way, and without that slip", async () => {
  let land: (answer: { error: null }) => void = () => {};

  server.land.mockReturnValue(new Promise((done) => (land = done)));

  const { unmount } = draw();

  await userEvent.clear(money());
  await userEvent.type(money(), "20,000.00");
  unmount();
  render(
    <InThai orgId="an-org"><ReceiveForm view={{ ...view, request: "another-request" }} /></InThai>,
  );
  await userEvent.upload(
    screen.getByLabelText(th.accounting.file.attach.slip, { selector: "input" }),
    new File(["%PDF-1.4 sample"], "slip.pdf", { type: "application/pdf" }),
  );
  await screen.findAllByRole("button", { name: th.accounting.file.sending });
  await press(words.startAgain);
  await act(async () => land({ error: null }));
  expect(money().value).toBe("20,000.00");

  // Now the slip is on the list, and goes with the rest.
  await press(words.startAgain);
  await press(words.save);
  expect(server.save).toHaveBeenCalledWith(
    expect.objectContaining({ request: "another-request", files: [] }),
  );
});

it("sends the same save again when its answer was lost, after the page was opened anew too", async () => {
  server.save.mockRejectedValueOnce(new Error("no answer"));

  const { unmount } = draw();

  await press(words.save);
  expect(await screen.findByText(th.accounting.problem.unanswered)).toBeTruthy();
  unmount();

  server.save.mockResolvedValueOnce({ id: "a-payment", wasSaved: true });
  render(
    <InThai orgId="an-org"><ReceiveForm view={{ ...view, request: "another-request" }} /></InThai>,
  );
  await press(words.save);
  await act(async () => {});

  expect(server.save.mock.calls.map(([asked]) => asked.request)).toEqual(["a-request", "a-request"]);
  expect(server.push).toHaveBeenCalledWith("/accounting/received/a-payment?already");
});
