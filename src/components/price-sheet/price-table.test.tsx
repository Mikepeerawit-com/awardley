import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, expect, it, vi } from "vitest";

import type { PricingState } from "@/app/actions/comparison";
import messages from "@/messages/en.json";
import chinese from "@/messages/zh-Hans.json";
import { anItem, aPrice, ownersView } from "@/test/requests";

import { PriceSheetScreen } from "./price-sheet-screen";

const writes = vi.hoisted(() => vi.fn<(previous: PricingState, form: FormData) => Promise<PricingState>>());
vi.mock("@/app/actions/comparison", () => ({
  setSellingPriceAction: writes,
  setLandedCostAction: writes,
}));

beforeEach(() => { writes.mockReset(); });

function sheet(first = 12, second = 15) {
  const view = ownersView([first, second].map((sellingPricePerUnit, i) =>
    anItem({ id: String(i), sellingPricePerUnit, landedCostPerUnit: 10 }),
  ));
  if (view.screen !== "comparison") throw new Error("Expected the Owner's view");
  return (
    <NextIntlClientProvider locale="en" messages={messages}>
      <PriceSheetScreen view={view} today="2026-08-19" />
    </NextIntlClientProvider>
  );
}

const sales = () => screen.getAllByLabelText<HTMLInputElement>(/^Selling price, each/);
const costs = () => screen.getAllByLabelText<HTMLInputElement>(/^Cost to us, each/);
const download = () => screen.getByRole<HTMLButtonElement>("button", { name: "Download" });

it("keeps two edits apart whichever reply comes first and waits for the new page", async () => {
  const replies: ((state: PricingState) => void)[] = [];
  writes.mockImplementation(() => new Promise((resolve) => replies.push(resolve)));
  const user = userEvent.setup();
  const { rerender } = render(sheet());
  const [one, two] = sales();
  await user.click(one);
  await user.clear(one);
  await user.keyboard("18{Enter}");
  expect(document.activeElement).toBe(two);
  await user.clear(two);
  await user.keyboard("19{Tab}");
  expect(document.activeElement).toBe(costs()[1]);
  expect(writes.mock.calls.map(([, form]) => Object.fromEntries(form))).toMatchObject([
    { tenderItemId: "0", shown: "12", sellingPricePerUnit: "18" },
    { tenderItemId: "1", shown: "15", sellingPricePerUnit: "19" },
  ]);
  expect(download().disabled).toBe(true);
  expect(fireEvent.submit(download().form!)).toBe(false);
  await act(async () => replies[1]({}));
  rerender(sheet(12, 19));
  expect(one.value).toBe("18");
  expect(download().disabled).toBe(true);
  rerender(sheet(18, 19));
  expect(download().disabled).toBe(true);
  await act(async () => replies[0]({}));
  expect(download().disabled).toBe(false);
  expect(document.activeElement).toBe(costs()[1]);
});

it.each(["Enter", "Confirm"])("confirms an unchanged cost with %s but never on blur", async (key) => {
  writes.mockResolvedValue({ error: "changed" });
  const user = userEvent.setup();
  render(sheet());
  await user.click(costs()[0]);
  await user.tab();
  expect(writes).not.toHaveBeenCalled();
  await user.click(costs()[0]);
  if (key === "Enter") await user.keyboard("{Enter}");
  else await user.click(screen.getByRole("button", { name: /Confirm.*Product 0/ }));
  expect(writes).toHaveBeenCalledOnce();
  expect(Object.fromEntries(writes.mock.calls[0][1])).toMatchObject({
    shown: "10", confirmed: "", landedCostPerUnit: "10",
  });
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(download().disabled).toBe(true);
});

it("moves down with Enter and saves nothing where there is nothing to save or confirm", async () => {
  const user = userEvent.setup();
  const view = ownersView([
    anItem({ id: "0", sellingPricePerUnit: 12, landedCostPerUnit: 10, landedCostConfirmedAt: "2026-08-18T03:00:00Z" }),
    anItem({ id: "1", sellingPricePerUnit: null, landedCostPerUnit: null }),
  ]);
  if (view.screen !== "comparison") throw new Error("Expected the Owner's view");
  render(<NextIntlClientProvider locale="en" messages={messages}>
    <PriceSheetScreen view={view} today="2026-08-19" />
  </NextIntlClientProvider>);
  for (const [first, second] of [sales(), costs()]) {
    await user.click(first);
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(second);
    await user.keyboard("{Enter}");
  }
  expect(writes).not.toHaveBeenCalled();
  expect(download().disabled).toBe(false);
});

it.each(["lost", "changed", "invalid_amount"] as const)("keeps the digits after %s and a redraw", async (answer) => {
  if (answer === "lost") writes.mockRejectedValue(new Error("No reply"));
  else writes.mockResolvedValue({ error: answer });
  const { rerender } = render(sheet());
  const [one] = sales();
  fireEvent.change(one, { target: { value: "2075000.00" } });
  fireEvent.blur(one);
  await screen.findByRole("alert");
  rerender(sheet(20));
  expect(one.value).toBe("2075000.00");
  expect(download().disabled).toBe(true);
  expect(fireEvent.submit(download().form!)).toBe(false);
});

it("keeps a draft over a changed price and leaves the new price alone", () => {
  const { rerender } = render(sheet());
  const [one] = sales();
  fireEvent.change(one, { target: { value: "17" } });
  rerender(sheet(20));
  fireEvent.blur(one);
  expect(writes).not.toHaveBeenCalled();
  expect(one.value).toBe("17");
  expect(screen.getByRole("alert").textContent).toBe(messages.comparison.pricing.error.changed);
  expect(download().disabled).toBe(true);
});

it("keeps the warning through typing and leaving until the person saves their own figure", async () => {
  writes.mockResolvedValue({});
  const user = userEvent.setup();
  const { rerender } = render(sheet());
  const [one] = sales();
  await user.clear(one);
  await user.keyboard("1");
  rerender(sheet(17));
  // The digits pass through the newer figure on their way.
  for (const digit of "75") {
    await user.keyboard(digit);
    screen.getByText(/THB 17 saved/);
    expect(screen.getByRole("alert").textContent).toBe(messages.comparison.pricing.error.changed);
  }
  await user.tab();
  expect(writes).not.toHaveBeenCalled();
  expect(one.value).toBe("175");
  screen.getByText(/THB 17 saved/);
  await user.click(screen.getByRole("button", { name: /^Save my figure: Selling price, each.*Product 0/ }));
  expect(writes).toHaveBeenCalledOnce();
  expect(Object.fromEntries(writes.mock.calls[0][1])).toMatchObject({ shown: "17", sellingPricePerUnit: "175" });
});

it("keeps four decimal places and the last of 200 rows reachable in Chinese", () => {
  const view = ownersView(Array.from({ length: 200 }, (_, index) =>
    anItem({
      id: String(index),
      sellingPricePerUnit: 0.0062,
      landedCostPerUnit: 0.0041,
      productName: "医用手套".repeat(20),
      quotes: [aPrice({ id: "chosen", currency: "CNY", fxRateIsStale: true })],
      selectedQuoteId: "chosen",
    }),
  ));
  if (view.screen !== "comparison") throw new Error("Expected the Owner's view");
  render(
    <NextIntlClientProvider locale="zh-Hans" messages={chinese}>
      <PriceSheetScreen view={view} today="2026-08-19" />
    </NextIntlClientProvider>,
  );
  const boxes = document.querySelectorAll<HTMLInputElement>("input[name=sellingPricePerUnit]");
  expect(boxes).toHaveLength(200);
  expect(boxes[199].value).toBe("0.0062");
  expect(boxes[199].getAttribute("aria-label")).toContain("200.");
  fireEvent.focus(boxes[198]);
  fireEvent.keyDown(boxes[198], { key: "ArrowDown" });
  expect(document.activeElement).toBe(boxes[199]);
  expect(writes).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain(chinese.quotes.staleRate);
  expect(document.body.textContent).toContain(chinese.comparison.provisional);
});

it("keeps the VAT and digits when the item is withdrawn during an edit", () => {
  const { rerender } = render(sheet());
  const [one] = sales();
  const vat = screen.getByLabelText<HTMLInputElement>("VAT %");
  fireEvent.change(vat, { target: { value: "7.5" } });
  fireEvent.change(one, { target: { value: "21" } });
  const empty = ownersView([anItem({ id: "0", outcome: "cancelled" })]);
  if (empty.screen !== "comparison") throw new Error("Expected the Owner's view");
  rerender(
    <NextIntlClientProvider locale="en" messages={messages}>
      <PriceSheetScreen view={empty} today="2026-08-19" />
    </NextIntlClientProvider>,
  );
  expect(sales()[0].value).toBe("21");
  expect(screen.queryByRole("button", { name: "Download" })).toBeNull();
  rerender(sheet());
  expect(screen.getByLabelText<HTMLInputElement>("VAT %").value).toBe("7.5");
  expect(sales()[0].value).toBe("21");
});

it("does not treat half-typed digits as a request to empty the price", () => {
  render(sheet());
  const [one] = sales();
  fireEvent.change(one, { target: { value: "1e" } });
  fireEvent.blur(one);
  expect(writes).not.toHaveBeenCalled();
  expect(one.value).toBe("1e");
  expect(download().disabled).toBe(true);
  expect(screen.getByRole("alert").textContent).toContain("THB");
});

it("uses the file’s VAT arithmetic and submitted mark after a save", async () => {
  const { rerender } = render(sheet());
  const form = download().form!;
  const mark = new FormData(form).get("shown");
  expect(screen.getByText("THB 288.90")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("VAT %"), { target: { value: "7.5" } });
  expect(screen.getByText("THB 290.25")).toBeTruthy();
  writes.mockResolvedValue({});
  const [one] = sales();
  fireEvent.change(one, { target: { value: "20" } });
  await act(async () => { fireEvent.blur(one); });
  expect(download().disabled).toBe(true);
  rerender(sheet(20));
  expect(download().disabled).toBe(false);
  expect(new FormData(form).get("shown")).not.toBe(mark);
  expect(screen.getByText("THB 376.25")).toBeTruthy();
});

it("explains which supplier prices and costs are included", () => {
  const view = ownersView([
    anItem({ id: "a", landedCostPerUnit: 7 }),
    anItem({ id: "b", quotes: [aPrice({ id: "b" })] }),
    anItem({ id: "c", selectedQuoteId: "c", quotes: [aPrice({ id: "c", currency: "CNY" })] }),
    anItem({ id: "d", sellingPricePerUnit: 12, landedCostPerUnit: 10 }),
  ]);
  if (view.screen !== "comparison") throw new Error("Expected the Owner's view");
  const { rerender } = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <PriceSheetScreen view={view} today="2026-08-19" />
    </NextIntlClientProvider>,
  );
  expect(screen.getByText(messages.priceSheet.confirm).compareDocumentPosition(screen.getByRole("table")))
    .toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  const rows = screen.getAllByRole("rowheader");
  expect(rows[0].textContent).toContain("No price yet");
  expect(rows[1].textContent).toContain("Not chosen yet");
  expect(rows[2].textContent).toContain("Supplier price, each");
  expect(screen.getAllByText("It goes on the price sheet without a selling price.")).toHaveLength(3);
  const note = messages.comparison.derivedNote.replace("{currency}", "THB");
  screen.getByText(note);
  // Ten of "d" at 10, and nothing of "a", which has a cost and no selling price.
  const leftOut = "The cost total leaves out items without a selling price.";
  screen.getByText(leftOut);
  expect(screen.getByText(messages.comparison.totals.landedCost).nextElementSibling?.textContent)
    .toBe("THB 100.00");
  rerender(sheet());
  expect(screen.queryByText(note)).toBeNull();
  expect(screen.queryByText(leftOut)).toBeNull();
});

it("shows a total too long for a number with the digits of the file", () => {
  const view = ownersView([
    anItem({
      id: "a", quantity: 98_765.432, sellingPricePerUnit: 1_234_567_890.1234,
      landedCostPerUnit: 0.0001, landedCostConfirmedAt: "2026-08-22T09:00:00Z",
    }),
  ]);
  if (view.screen !== "comparison") throw new Error("Expected the Owner's view");
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <PriceSheetScreen view={view} today="2026-08-19" />
    </NextIntlClientProvider>,
  );
  const { bidTotal, landedCost, margin } = messages.comparison.totals;
  const total = (label: string) => screen.getByText(label).nextElementSibling?.textContent;
  // The file's own figure for this line, in price-sheet.test.ts.
  expect(total(bidTotal)).toBe("THB 121,932,631,001,366.13");
  expect(total(landedCost)).toBe("THB 9.88");
  expect(total(margin)).toContain("121,932,631,001,356.25");
});

it("shows the newer price beside the draft and retries against that price", async () => {
  writes.mockResolvedValueOnce({ error: "changed" }).mockResolvedValue({});
  const { rerender } = render(sheet());
  const [one] = sales();
  fireEvent.change(one, { target: { value: "17" } });
  await act(async () => { fireEvent.blur(one); });
  rerender(sheet(20));
  expect(one.value).toBe("17");
  screen.getByText(/THB 20 saved/);
  await act(async () => { fireEvent.keyDown(one, { key: "Enter" }); });
  expect(Object.fromEntries(writes.mock.calls[1][1])).toMatchObject({ shown: "20", sellingPricePerUnit: "17" });
  rerender(sheet(17));
  expect(download().disabled).toBe(false);
});

it("acknowledges a save even when another item was cancelled during the redraw", async () => {
  writes.mockResolvedValue({});
  const { rerender } = render(sheet());
  const [one] = sales();
  fireEvent.change(one, { target: { value: "17" } });
  await act(async () => { fireEvent.blur(one); });
  const view = ownersView([anItem({ id: "0", sellingPricePerUnit: 17 }), anItem({ id: "1", outcome: "cancelled" })]);
  if (view.screen !== "comparison") throw new Error("Expected the Owner's view");
  rerender(<NextIntlClientProvider locale="en" messages={messages}>
    <PriceSheetScreen view={view} today="2026-08-19" />
  </NextIntlClientProvider>);
  expect(screen.queryAllByRole("alert")).toHaveLength(0);
  expect(download().disabled).toBe(false);
  expect(sales()).toHaveLength(1);
});

it("shows profit while editing an unconfirmed cost, before blur", () => {
  render(sheet());
  const [cost] = costs();
  fireEvent.change(cost, { target: { value: "9" } });
  const row = cost.closest('[role="row"]')!;
  expect(row.textContent).not.toContain("Provisional");
  expect(row.textContent).toContain("3.00");
  expect(row.textContent).toContain("30.00");
  expect(writes).not.toHaveBeenCalled();
});
