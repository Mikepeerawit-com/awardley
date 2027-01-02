import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { expect, it } from "vitest";

import "@/app/globals.css";

import messages from "@/messages/en.json";

import { Reaching } from "./reaching";

/** What a phone shows of a number, in a real browser because the width decides it. */
it.each([
  ["02-000-0001", false],
  ["02-000-0001 ext 12", true],
  ["02-000-0001, 02-000-0002", true],
])("writes %j out on a phone only where Call does not ring all of it", (phone, isSaid) => {
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Bangkok">
      <Reaching reach={{ contactPerson: "", phone, lineId: "", wechatId: "", email: "" }} contact={null}>
        {null}
      </Reaching>
    </NextIntlClientProvider>,
  );

  expect(screen.getByRole("button", { name: `Call: ${phone}` }).getAttribute("href")).toBe("tel:020000001");
  expect(screen.queryAllByText(phone).some((said) => said.checkVisibility())).toBe(isSaid);
});
