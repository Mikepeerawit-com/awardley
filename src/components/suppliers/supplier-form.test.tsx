import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { renderToString } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

import { PanelClose } from "@/components/panel/panel";
import type { Supplier, SupplierAnswer } from "@/lib/suppliers/details";
import messages from "@/messages/en.json";
import chinese from "@/messages/zh-Hans.json";

import { SupplierForm } from "./supplier-form";

const save = vi.hoisted(() => vi.fn<(data: FormData) => Promise<SupplierAnswer>>());
const close = vi.fn();

vi.mock("@/app/actions/suppliers", () => ({ saveSupplierAction: save }));

beforeEach(() => {
  save.mockReset();
  close.mockReset();
});

const t = messages.supplierDetails;

const thana: Supplier = {
  id: "thana", version: 3, name: "Thana Tools", otherName: "", sells: "Blades, springs", country: "Thailand",
  contactPerson: "Ploy", phone: "02-000-0001", lineId: "@sample-ploy", wechatId: "", email: "",
  goodToKnow: "", legalName: "", address: "", taxNumber: "", branch: "",
};

const form = (supplier: Supplier | null, locale = "en") => (
  <NextIntlClientProvider locale={locale} messages={locale === "en" ? messages : chinese} timeZone="Asia/Bangkok">
    <PanelClose value={close}>
      <SupplierForm supplier={supplier} today="2027-01-14" />
    </PanelClose>
  </NextIntlClientProvider>
);

const box = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));
const sent = (name: string) => save.mock.lastCall![0].get(name);

it("keeps what was typed when a colleague saved first, and says what they wrote", async () => {
  const { rerender } = render(form(thana));

  await userEvent.clear(box(t.sells));
  await userEvent.type(box(t.sells), "Blades, tape head parts");
  save.mockResolvedValueOnce({ status: "changed" });
  await press(t.save);
  expect((await screen.findByRole("alert")).textContent).toBe(t.problem.changed);

  // The page is read again with the answer.
  rerender(form({ ...thana, version: 4, sells: "Springs", contactPerson: "Nid", lineId: "", wechatId: "sample-nid" }));
  await screen.findByText(t.theirs.replace("{value}", "Springs"));
  expect([box(t.sells).value, box(t.contactPerson).value, box(t.chat).value]).toEqual([
    "Blades, tape head parts", "Nid", "WeChat sample-nid",
  ]);
  expect(close).not.toHaveBeenCalled();

  // Nor does it go with a second refusal.
  save.mockResolvedValueOnce({ status: "failed" });
  await press(t.save);
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(t.problem.failed));
  expect(box(t.sells).value).toBe("Blades, tape head parts");

  save.mockResolvedValueOnce({ status: "saved", id: "thana" });
  await press(t.save);
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect([sent("knownVersion"), sent("sells"), sent("contactPerson")]).toEqual([
    "4", "Blades, tape head parts", "Nid",
  ]);
  // The IDs as they are kept, beside the one box that says them both.
  expect([sent("chat"), sent("knownLineId"), sent("knownWechatId")]).toEqual(["WeChat sample-nid", "", "sample-nid"]);
});

it("does not keep one supplier's details in the boxes of another", async () => {
  const { rerender } = render(form(thana));

  await userEvent.type(box(t.sells), ", tape");
  save.mockResolvedValueOnce({ status: "changed" });
  await press(t.save);
  await screen.findByRole("alert");
  rerender(form({ ...thana, id: "bangna", version: 1, name: "Bangna Belts", sells: "Belts" }));

  expect([box(t.name).value, box(t.sells).value]).toEqual(["Bangna Belts", "Belts"]);
  expect(screen.queryByRole("alert")).toBeNull();
});

it("asks which of the two an ID is where no word says so, and saves one that looks alike when told to", async () => {
  render(form(null));
  await userEvent.type(box(t.name), "Thana Tool");
  await userEvent.type(box(t.chat), "sample-ploy");
  await userEvent.click(screen.getByRole("radio", { name: messages.suppliers.kind.wechat }));
  save.mockResolvedValueOnce({ status: "alike", suppliers: [{ id: "thana", name: "Thana Tools" }] });
  await press(t.save);

  expect((await screen.findByRole("link", { name: "Thana Tools" })).getAttribute("href")).toBe("/suppliers/thana");
  expect([sent("chat"), sent("chatIs"), sent("sure")]).toEqual(["sample-ploy", "wechat", "false"]);

  save.mockResolvedValueOnce({ status: "saved", id: "new" });
  await press(t.another);
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(sent("sure")).toBe("true");
});

it.each([
  ["en", t, "Already here: Thana Tools"],
  ["zh-Hans", chinese.supplierDetails, "已经有了：Thana Tools"],
])("leads to the one that has the name already, in %s", async (locale, words, says) => {
  render(form(null, locale));
  // Theirs in Chinese, which is not what the link is called.
  await userEvent.type(box(words.name), "塔纳工具");
  save.mockResolvedValueOnce({ status: "already", id: "thana", name: "Thana Tools" });
  await press(words.save);

  expect((await screen.findByRole("link", { name: "Thana Tools" })).getAttribute("href")).toBe("/suppliers/thana");
  expect(screen.getByRole("alert").textContent).toBe(says);
});

it("asks that too about an ID that was typed before the page had its scripts", () => {
  const container = document.body.appendChild(document.createElement("div"));

  container.innerHTML = renderToString(form(null));
  container.querySelector<HTMLInputElement>("[name=chat]")!.value = "sample-ploy";
  render(form(null), { container, hydrate: true });

  expect(screen.getAllByRole("radio")).toHaveLength(2);
});
