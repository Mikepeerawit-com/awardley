import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Askable } from "@/lib/suppliers/load";
import messages from "@/messages/en.json";

import { WhomToAsk } from "./whom-to-ask";

const ask = vi.hoisted(() => vi.fn());
const search = vi.fn<typeof fetch>();

vi.mock("@/app/actions/suppliers", () => ({ askSupplierAction: ask }));

beforeEach(() => {
  ask.mockReset();
  search.mockReset();
  vi.stubGlobal("fetch", search);
});
afterEach(() => vi.unstubAllGlobals());

const t = messages.suppliers.ask;

const bangPhli: Askable = {
  id: "bang-phli", name: "Bang Phli Sensors", sells: "Sensors", contactPerson: "Nid", phone: "",
  lineId: "@sample-nid", wechatId: "", email: "",
  price: { amount: 640, currency: "THB", on: "2026-11-18" }, askedOn: null, isPriced: false,
};
const thana: Askable = { ...bangPhli, id: "thana", name: "Thana Tools", price: null, isPriced: true };

const panel = (suggested: Askable[], gone?: { id: string; name: string }) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Bangkok">
      <form>
        <WhomToAsk
          id="supplierName" tenderId="a-tender" itemId="sensor" today="2027-01-14"
          suggested={suggested} picked={gone ?? null} isGone={gone !== undefined} mayAsk
        />
        <input name="unitPrice" aria-label="Price" />
      </form>
    </NextIntlClientProvider>,
  );

const posted = (name: string) => new FormData(document.querySelector("form")!).get(name);
const supplier = () => screen.getByPlaceholderText<HTMLInputElement>(t.placeholder);
const price = () => screen.getByLabelText<HTMLInputElement>("Price");

it("fills in the name of whoever is pressed, and never what they gave last time", async () => {
  search.mockResolvedValue(Response.json([thana]));
  panel([bangPhli]);
  expect(screen.getByText("Gave THB 640.00 on 18 Nov")).toBeDefined();
  await userEvent.click(screen.getByRole("button", { name: "Bang Phli Sensors" }));
  expect([supplier().value, price().value, document.activeElement]).toEqual(["Bang Phli Sensors", "", price()]);
  expect(screen.queryByRole("list")).toBeNull();
  // Saved to them by what they are, and not by what they are called.
  expect([posted("supplierId"), posted("supplierShownAs")]).toEqual(["bang-phli", "Bang Phli Sensors"]);

  // Another name typed is looked for, and whoever gave a price for this item is not one to ask.
  await userEvent.clear(supplier());
  await userEvent.type(supplier(), "tools");
  const row = (await screen.findByRole("button", { name: "Thana Tools" })).closest("li")!;
  expect(within(row).getAllByRole("button")).toHaveLength(1);
  expect(search.mock.lastCall![0]).toBe("/tenders/a-tender/items/sensor/suppliers?typed=tools");
});

it("writes down at once that somebody was asked, and takes it back, under the same key", async () => {
  ask.mockResolvedValueOnce({ error: "closed" }).mockResolvedValue({});
  panel([bangPhli]);
  await userEvent.click(screen.getByRole("button", { name: "I asked them: Bang Phli Sensors" }));
  expect((await screen.findByRole("alert")).textContent).toBe(t.problem.closed);
  expect(screen.queryByText(t.today)).toBeNull();

  await userEvent.keyboard("{Enter}");
  await screen.findByText(t.today);
  expect(screen.queryByRole("alert")).toBeNull();
  await userEvent.keyboard("{Enter}");
  await waitFor(() => expect(screen.queryByText(t.today)).toBeNull());
  expect(ask.mock.calls.map(([asked]) => asked.isTakenBack)).toEqual([false, false, true]);
  expect([supplier().value, price().value]).toEqual(["", ""]);
});

it("draws no box and no line with nobody to name", () => {
  const { container } = panel([]);

  expect(container.textContent).toBe("");
});

it("takes the name for a name once it is typed again, after whoever was picked was deleted", async () => {
  search.mockImplementation(async () => Response.json([]));
  panel([], { id: "thana", name: "Thana Tools" });
  expect([posted("supplierId"), supplier().value]).toEqual(["thana", "Thana Tools"]);

  await userEvent.clear(supplier());
  await userEvent.type(supplier(), "Thana Tools");
  expect([posted("supplierId"), posted("supplierName")]).toEqual(["", "Thana Tools"]);
});
