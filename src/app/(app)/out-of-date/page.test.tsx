import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it } from "vitest";

import en from "@/messages/en.json";
import zhHans from "@/messages/zh-Hans.json";

import OutOfDatePage from "./page";

describe("the page a save from an earlier version ends on", () => {
  it.each([
    [
      "en",
      en,
      "The page you came from was out of date, so nothing was saved or sent: go back, reload it and try again.",
    ],
    [
      "zh-Hans",
      zhHans,
      "您刚才所在的页面已过期，因此没有保存或发送任何内容：请返回并刷新该页面，然后重试。",
    ],
  ] as const)("says in one sentence what happened and how to go on, in %s", (locale, messages, said) => {
    render(
      <NextIntlClientProvider locale={locale} messages={messages}>
        <OutOfDatePage />
      </NextIntlClientProvider>,
    );

    expect(screen.getByText(said)).toBeTruthy();
    expect(screen.getByText(messages.tenders.title).closest("a")?.getAttribute("href")).toBe("/tenders");
    expect(screen.queryByText(messages.app.notFound.explain)).toBeNull();
  });
});
