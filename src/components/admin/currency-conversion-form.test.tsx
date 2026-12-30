import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";

import en from "@/messages/en.json";
import zhHans from "@/messages/zh-Hans.json";

import { CurrencyConversionForm } from "./currency-conversion-form";

vi.mock("@/app/actions/admin", () => ({ setFxBufferAction: async () => ({}) }));

/** What is read aloud on the box has to hold what the sign beside it and the line above say. */
it.each([
  ["en", en, /percent/],
  ["zh-Hans", zhHans, /百分比/],
])("names the unit and the range of the box itself, in %s", (locale, messages, unit) => {
  render(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="Asia/Bangkok">
      <CurrencyConversionForm percent={2} />
    </NextIntlClientProvider>,
  );

  const box = screen.getByRole("textbox", { name: unit });

  const described = document.getElementById(box.getAttribute("aria-describedby") ?? "");

  expect(described?.textContent).toBe(messages.currencyConversion.help);
});
