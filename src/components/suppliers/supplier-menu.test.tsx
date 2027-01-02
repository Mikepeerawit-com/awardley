import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";

import messages from "@/messages/en.json";

import { SupplierMenu } from "./supplier-menu";

const remove = vi.hoisted(() => vi.fn());

vi.mock("@/app/actions/suppliers", () => ({ deleteSupplierAction: remove }));

const t = messages.suppliers.delete;
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));

it("asks again without the refusal that was read the last time", async () => {
  const refused = t.problem.changed.replace("{name}", "Thana Tools");

  remove.mockImplementation(async () => ({ error: "changed" }));
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Bangkok">
      <SupplierMenu supplier={{ id: "thana", version: 1, name: "Thana Tools" }} />
    </NextIntlClientProvider>,
  );

  await press(messages.tenders.request.more);
  await press(t.do);
  await press(t.confirm);
  expect(await screen.findByText(refused)).toBeTruthy();

  await press(t.keep);
  await press(messages.tenders.request.more);
  await press(t.do);
  expect(screen.queryByText(refused)).toBeNull();

  // The same one again is said again.
  await press(t.confirm);
  expect(await screen.findByText(refused)).toBeTruthy();
});
