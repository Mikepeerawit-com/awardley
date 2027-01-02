import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";

import messages from "@/messages/en.json";

import { RequestOrders } from "./request-orders";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  useRouter: () => router,
}));

it("tells two orders to one supplier apart by their currency", () => {
  const group = (supplier: string, currency: string) => ({
    supplier, currency, items: [`${supplier}-${currency}`], total: "1.00" as const,
  });

  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Bangkok">
      <RequestOrders
        tenderId="a-tender"
        orders={{
          toOrder: [group("Ningbo", "CNY"), group("Ningbo", "USD"), group("Thana", "THB")],
          withoutPrice: [],
          orders: [],
          isUnread: false,
        }}
        items={[]}
        today="2027-01-12"
        timezone="Asia/Bangkok"
      />
    </NextIntlClientProvider>,
  );

  expect(screen.getAllByRole("link").map((link) => link.getAttribute("aria-label"))).toEqual([
    "Order from Ningbo in CNY", "Order from Ningbo in USD", "Order from Thana",
  ]);
});

it("says that the orders could not all be read, and reads them again", async () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Bangkok">
      <RequestOrders
        tenderId="a-tender"
        orders={{
          toOrder: [],
          withoutPrice: [],
          orders: [{ id: "one", number: "PO1", supplier: "Thana", sentAt: null }],
          isUnread: true,
        }}
        items={[]}
        today="2027-01-12"
        timezone="Asia/Bangkok"
      />
    </NextIntlClientProvider>,
  );

  expect(screen.getByRole("alert").textContent).toBe(messages.purchaseOrder.unread);
  expect(screen.getByRole("link", { name: "PO1" })).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: messages.app.error.retry }));
  expect(router.refresh).toHaveBeenCalledTimes(1);
});
