import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, expect, it, vi } from "vitest";

import type { OrderView } from "@/lib/orders/load";
import messages from "@/messages/en.json";

import { OrderScreen } from "./order-screen";

/** What the order's form does with what is typed, while its saves are on their way. */
const server = vi.hoisted(() => ({ save: vi.fn(), send: vi.fn(), remove: vi.fn(), details: vi.fn() }));

vi.mock("@/app/actions/orders", () => ({
  saveOrderAction: server.save,
  sendOrderAction: server.send,
  deleteDraftOrderAction: server.remove,
  saveSupplierDetailsAction: server.details,
}));

beforeEach(() => {
  server.save.mockReset().mockResolvedValue({ error: "failed" });
  server.send.mockReset().mockResolvedValue({ error: "changed" });
  server.remove.mockReset().mockResolvedValue({ error: "changed" });
  server.details.mockReset().mockResolvedValue({ status: "changed" });
});

const party = { address: "", taxNumber: "", branch: "" };
const supplier = {
  id: "a-supplier", name: "Thana Tools", legalName: "", ...party,
  contactPerson: "", phone: "", email: "", version: 1,
};
const unsaved: OrderView = {
  tender: { id: "a-tender", reference: "T-1012" },
  clientNames: ["Laem Chabang Packaging"],
  order: null,
  supplierName: "Thana Tools",
  supplier,
  date: "2027-01-12",
  currency: "THB",
  vatRate: 700,
  terms: { deliverBy: "", supplierReference: "", note: "", deliveryPlace: "", vat: "before" },
  says: {
    buyer: "Mali Chen",
    supplier: { name: "Thana Tools", ...party },
    company: { nameTh: "", nameEn: "", addressTh: "", addressEn: "", taxNumber: "", branch: "" },
  },
  lines: [
    { itemId: "one", name: "Blade", unit: "piece", asked: null, offered: 95, quantity: 30, unitPrice: 95 },
  ],
  stands: true,
  mark: "a-mark",
  source: "a-source",
  pictures: { logo: null, signature: null, stamp: null },
  signMark: "none",
  isLogoMissing: false,
  isSignatureOrStampMissing: false,
  mayStamp: true,
};

function draw(first: OrderView) {
  const page = (view: OrderView) => (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Bangkok">
      <OrderScreen view={view} today="2027-01-12" />
    </NextIntlClientProvider>
  );
  const { rerender } = render(page(first));

  return (view: OrderView) => rerender(page(view));
}

const price = () => screen.getByLabelText<HTMLInputElement>(messages.quotation.priceEach);
const retype = async (text: string) => {
  await userEvent.clear(price());
  await userEvent.type(price(), text);
  await userEvent.tab();
};

it("keeps a price that was put back while the save before it was on its way", async () => {
  let answer: (draft: object) => void = () => {};

  server.save
    .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    .mockResolvedValueOnce({ id: "an-order", version: 2 });
  draw(unsaved);

  await retype("92");
  await retype("95");
  expect(server.save).toHaveBeenCalledTimes(1);
  await act(async () => answer({ id: "an-order", version: 1 }));

  expect(server.save).toHaveBeenCalledTimes(2);
  expect(server.save).toHaveBeenLastCalledWith(
    expect.objectContaining({
      draft: { id: "an-order", version: 1 },
      typed: expect.objectContaining({
        lines: [expect.objectContaining({ unitPrice: "95" })],
      }),
    }),
  );
});

it("begins again when the prices are another supplier's by now", async () => {
  const readAgain = draw(unsaved);

  await userEvent.type(screen.getByLabelText(messages.purchaseOrder.note), "As agreed with Thana");
  await retype("92");
  // Their details alone are no reason to.
  readAgain({ ...unsaved, mark: "another-mark", supplier: { ...supplier, phone: "02", version: 2 } });
  expect(price().value).toBe("92");

  readAgain({ ...unsaved, mark: "a-third", supplier: { ...supplier, id: "another" } });
  expect(price().value).toBe("95.00");
  expect(screen.getByLabelText<HTMLTextAreaElement>(messages.purchaseOrder.note).value).toBe("");
});

it("leaves More open while the client's name is taken out of the delivery place", async () => {
  draw({ ...unsaved, terms: { ...unsaved.terms, deliveryPlace: "Laem Chabang Packaging, gate 2" } });

  const place = screen.getByLabelText<HTMLTextAreaElement>(messages.purchaseOrder.deliveryPlace);
  const more = place.closest("details")!;

  expect(more.open).toBe(true);
  await userEvent.clear(place);
  expect(screen.queryByText(messages.purchaseOrder.namesTheClient)).toBeNull();
  expect(more.open).toBe(true);
});

it("opens More on a draft that no longer stands, and deletes it as it was last saved", async () => {
  const draft = { ...unsaved, order: { id: "an-order", number: "PO1", version: 1, sentOn: null } };
  const readAgain = draw(draft);
  const button = screen.getByText(messages.quotation.delete);

  expect(button.closest("details")!.open).toBe(false);
  readAgain({ ...draft, stands: false });
  expect(button.closest("details")!.open).toBe(true);

  // Leaving the price for the button saves it first.
  server.save.mockResolvedValueOnce({ id: "an-order", version: 2 });
  await userEvent.type(price(), "1");
  await userEvent.click(button);
  expect(server.remove).toHaveBeenCalledWith({
    tenderId: "a-tender",
    draft: { id: "an-order", version: 2 },
  });
});

it("does not keep one supplier's details in the boxes of another", async () => {
  const readAgain = draw(unsaved);
  const address = () =>
    screen.getByLabelText<HTMLTextAreaElement>(messages.supplierDetails.address);

  await userEvent.click(screen.getByRole("button", { name: messages.quotation.change }));
  await userEvent.type(address(), "99/2 Sample Road");
  await userEvent.click(screen.getByRole("button", { name: messages.supplierDetails.save }));
  expect(await screen.findByRole("alert")).toBeTruthy();
  readAgain({ ...unsaved, supplier: { ...supplier, id: "another", name: "Bangna Belts" } });

  expect(address().value).toBe("");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("asks for the tick again when the same words were another tab's first save", async () => {
  const signed = {
    ...unsaved,
    pictures: { logo: null, signature: "data:image/png;base64,", stamp: null },
    signMark: "a-signature",
  };
  const readAgain = draw(signed);
  let answer: (refused: object) => void = () => {};

  server.save.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  await userEvent.click(screen.getByRole("checkbox"));
  await retype("92");
  // Of the other tab, and here before this one's own save is refused.
  readAgain({
    ...signed,
    order: { id: "theirs", number: "PO1", version: 1, sentOn: null },
    lines: [{ ...unsaved.lines[0], unitPrice: 92 }],
  });
  await act(async () => answer({ error: "changed" }));

  expect(screen.getByRole("alert").textContent).toBe(messages.purchaseOrder.problem.changed);
  expect(screen.getByRole<HTMLInputElement>("checkbox").checked).toBe(false);
});

it("signs one file for one tick", async () => {
  const assign = vi.fn();
  const query = (call: number) => new URL(assign.mock.calls[call][0], "http://here").searchParams;

  vi.stubGlobal("location", { ...window.location, assign });

  try {
    draw({
      ...unsaved,
      order: { id: "an-order", number: "PO1", version: 1, sentOn: null },
      pictures: { logo: null, signature: "data:image/png;base64,", stamp: null },
      signMark: "a-signature",
    });
    await userEvent.click(screen.getByRole("checkbox"));
    await userEvent.click(screen.getByRole("button", { name: messages.quotation.download }));
    await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
    expect(screen.getByRole<HTMLInputElement>("checkbox").checked).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: messages.quotation.download }));
    await waitFor(() => expect(assign).toHaveBeenCalledTimes(2));
  } finally {
    vi.unstubAllGlobals();
  }

  expect(query(0).get("sign")).toBe("a-signature");
  expect(query(1).has("sign")).toBe(false);
});

it("stays on the page, and says so, when deleting got no answer", async () => {
  draw({ ...unsaved, order: { id: "an-order", number: "PO1", version: 1, sentOn: null } });
  server.remove.mockRejectedValue(new TypeError("Failed to fetch"));
  await userEvent.click(screen.getByText(messages.quotation.delete));

  expect((await screen.findByRole("alert")).textContent).toBe(
    messages.purchaseOrder.problem.failed,
  );
});

it("asks for the quantity where the supplier sells by another unit", async () => {
  draw({
    ...unsaved,
    lines: [{ ...unsaved.lines[0], unit: "box", quantity: null, asked: { quantity: 100, unit: "piece" } }],
  });

  const quantity = screen.getByLabelText<HTMLInputElement>("Quantity, box");
  const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
  const both = () =>
    [messages.quotation.download, messages.purchaseOrder.send].map(
      (name) => button(name).getAttribute("aria-disabled") === "true",
    );

  expect(quantity.value).toBe("");
  expect(screen.getByText(/the client asked for 100 piece\./)).toBeTruthy();
  expect(both()).toEqual([true, true]);

  await userEvent.type(quantity, "2");
  expect(both()).toEqual([false, false]);
  await userEvent.tab();
  expect(server.save.mock.calls[0][0].typed.lines[0].quantity).toBe("2");
});

it("keeps what was typed of a supplier when a second save is refused too", async () => {
  const readAgain = draw(unsaved);
  const address = () =>
    screen.getByLabelText<HTMLTextAreaElement>(messages.supplierDetails.address);
  const save = () =>
    userEvent.click(screen.getByRole("button", { name: messages.supplierDetails.save }));

  await userEvent.click(screen.getByRole("button", { name: messages.quotation.change }));
  await save();
  // Somebody else's details have come, and the boxes begin again with them.
  readAgain({ ...unsaved, supplier: { ...supplier, address: "1 Sample Road", version: 2 } });
  expect(address().value).toBe("1 Sample Road");
  expect(screen.getByRole("alert").textContent).toBe(messages.supplierDetails.problem.changed);

  server.details.mockResolvedValue({ status: "failed" });
  await userEvent.clear(address());
  await userEvent.type(address(), "99/2 Sample Road");
  await save();

  expect((await screen.findByRole("alert")).textContent).toBe(
    messages.supplierDetails.problem.failed,
  );
  expect(address().value).toBe("99/2 Sample Road");
});
