import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";

import { ShownOrg } from "@/components/shown-org";
import messages from "@/messages/en.json";

import { PapersForm } from "./papers-form";

const server = vi.hoisted(() => ({ save: vi.fn() }));

vi.mock("@/app/actions/papers", () => ({ setCompanyDetailsAction: server.save }));
vi.mock("@/app/actions/paper-pictures", () => ({
  keepPaperPictureAction: vi.fn(),
  signPaperPictureAction: vi.fn(),
}));

const opened = {
  nameTh: "ตัวอย่าง", nameEn: "Sample", addressTh: "99/1", addressEn: "99/1 Sample Road", taxNumber: "",
  branch: "", bankTh: "ธนาคารตัวอย่าง 1", bankEn: "Sample Bank 1",
};
const t = messages.papers;

it("is saved over what its boxes began with, also where the page under them has somebody else's since", async () => {
  const page = (details: typeof opened) => (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Bangkok">
      <ShownOrg orgId="an-org">
        <PapersForm company="Sample" details={details} pictures={{ logo: null, signature: null, stamp: null }} />
      </ShownOrg>
    </NextIntlClientProvider>
  );
  const save = async () => {
    // The save before it may still be finishing, and then the button says so.
    await userEvent.click(await screen.findByRole("button", { name: t.save }));

    const sent: FormData = server.save.mock.lastCall![1];

    return [JSON.parse(String(sent.get("known"))).bankEn, sent.get("bankEn")];
  };
  const { rerender } = render(page(opened));

  server.save.mockResolvedValueOnce({ status: "changed" });
  rerender(page({ ...opened, bankEn: "Sample Bank 2" }));
  expect(await save()).toEqual(["Sample Bank 1", "Sample Bank 1"]);
  expect(screen.getByText(t.status.changed)).toBeTruthy();

  // What it saved itself is what the next save is over.
  await userEvent.type(screen.getByLabelText(t.bankEn), "0");
  server.save.mockResolvedValueOnce({ status: "saved", known: { ...opened, bankEn: "Sample Bank 10" } });
  await save();
  server.save.mockRejectedValueOnce(new Error("no answer"));
  expect(await save()).toEqual(["Sample Bank 10", "Sample Bank 10"]);
  expect(await save()).toEqual(["Sample Bank 10", "Sample Bank 10"]);
});
