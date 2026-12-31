import { NextIntlClientProvider } from "next-intl";
import { renderToString } from "react-dom/server";
import { expect, it } from "vitest";

import { HomeContent } from "@/components/home";
import en from "@/messages/en.json";
import zh from "@/messages/zh-Hans.json";

// No effects or hydration. A reader who never gets the script still gets the
// whole example, the route to the form and a way to change language.
it.each(["en", "zh-Hans"] as const)("renders the completed page without scripts in %s", (locale) => {
  const messages = locale === "en" ? en : zh;
  const html = renderToString(
    <NextIntlClientProvider locale={locale} messages={messages}>
      <HomeContent />
    </NextIntlClientProvider>,
  );
  const doc = new DOMParser().parseFromString(html, "text/html");
  expect(doc.querySelector("h1")!.textContent).toContain(messages.home.out);
  expect(doc.querySelector("[data-example]")!.textContent).toContain(messages.home.ready);
  expect(doc.querySelector("[data-example] button")!.hasAttribute("hidden")).toBe(true);
  expect(doc.querySelector("[data-client]")!.textContent).toContain("37,492.80");
  expect(doc.querySelector(".internal")!.textContent).toContain("7,010.00");
  if (locale === "zh-Hans") {
    const sheet = doc.querySelector(".internal")!;
    expect(sheet.firstElementChild!.textContent).toContain("到岸成本，每单位（THB）毛利，每单位");
    expect(sheet.lastElementChild!.textContent).toMatch(/到岸成本合计.*毛利合计/);
    expect(doc.body.textContent).toContain("其他一概不外露。");
    expect(doc.body.textContent).toContain("供应商、到岸成本和毛利");
    expect(doc.body.textContent).toContain("供应商名称、到岸成本和毛利");
  }
  expect(doc.querySelector('a[href="/privacy"]')).toBeTruthy();
  expect(doc.querySelector('a[href="https://app.awardley.com/login"]')).toBeTruthy();
  expect(doc.querySelector('input[name="locale"]')!.getAttribute("value")).toBe(
    locale === "en" ? "zh-Hans" : "en",
  );
  expect(doc.querySelector('#waiting-list input[type="email"]')).toBeTruthy();
});
