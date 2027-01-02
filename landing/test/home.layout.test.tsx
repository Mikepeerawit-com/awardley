import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "@/app/globals.css";

import en from "@/messages/en.json";
import zhHans from "@/messages/zh-Hans.json";
import { HomeContent } from "@/components/home";
import { drawn, expectNoSidewaysScroll, phone } from "@/test/layout";

/**
 * ADR-0009's failure bar, applied to the one page that is not the app: at {@link phone}
 * nothing scrolls sideways, and the form is reachable.
 *
 * **In both locales**, because the two are not the same page. Han has no spaces for a
 * line to break at the way Latin does, and the longest single unbreakable run in the
 * English copy is an email address in the closed-beta band — different failure modes,
 * and a suite that measured only `en` would be measuring the easier one.
 *
 * *Reachable* rather than *visible* is deliberate. #183's promise is that somebody who
 * cannot use the app has somewhere to go, and a form scrolled off the side of a phone is
 * nowhere: this asserts the field and its submit are drawn, are inside the viewport's
 * width, and are not the thing pushing the page sideways.
 */

afterEach(cleanup);

function draw(locale: "en" | "zh-Hans") {
  render(
    <NextIntlClientProvider locale={locale} messages={locale === "en" ? en : zhHans}>
      {/*
        `lang` is on the ground rather than left off, because `globals.css` opens the
        leading and drops the tracking of the display tier for Han through a `:lang()`
        selector — a zh-Hans run without it would be measuring the Latin typography with
        Chinese words in it, which is not a page anybody sees.
      */}
      <div lang={locale} className="min-h-full flex flex-col font-sans">
        <HomeContent />
      </div>
    </NextIntlClientProvider>,
  );
}

describe.each(["en", "zh-Hans"] as const)(`the home page at %s, ${phone.width}px`, (locale) => {
  it("does not scroll sideways", () => {
    draw(locale);

    // The stylesheet first, or this whole suite is vacuous: an unstyled page is a
    // column of block elements that cannot overflow sideways, so it would pass the
    // assertion below while proving nothing. The measure the page is set at is the
    // cheapest thing to look for that only a generated Tailwind utility can be
    // responsible for — and it is about layout, which is what this suite is about.
    const measure = document.querySelector<HTMLElement>("main .mx-auto")!;

    expect(getComputedStyle(measure).maxWidth).not.toBe("none");

    expectNoSidewaysScroll();
  });

  it("puts the waiting-list field and its submit on the page", () => {
    draw(locale);

    // By role rather than by label text, so the assertion reads the same in both locales.
    const email = screen.getByRole("textbox");
    const submit = screen.getByRole("button", {
      name: locale === "en" ? en.beta.submit : zhHans.beta.submit,
    });

    expect(drawn(email)).toBe(true);
    expect(drawn(submit)).toBe(true);

    for (const control of [email, submit]) {
      const box = control.getBoundingClientRect();

      expect(box.width).toBeGreaterThan(0);
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(phone.width);
    }
  });

  it("keeps the honeypot off the page and out of the reading order", () => {
    draw(locale);

    // One textbox only: the honeypot is `aria-hidden`, so a screen reader — and
    // `getByRole` — must not find it, while a form-filler walking the DOM still does.
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    expect(document.querySelector('input[name="website"]')).not.toBeNull();
  });
});

describe.each(["en", "zh-Hans"] as const)("the example in %s", (locale) => {
  it.each([320, 360, 390])("keeps selling prices inside one line at %i px", async (width) => {
    await page.viewport(width, phone.height);
    try {
      draw(locale);
      document.querySelector<HTMLButtonElement>(".caption button")!.click();
      const prices = document.querySelectorAll(".offer .sale");
      expect(prices).toHaveLength(6);
      for (const price of prices) {
        const text = document.createRange();
        text.selectNodeContents(price);
        expect(getComputedStyle(price).whiteSpace).toBe("nowrap");
        expect(text.getClientRects()).toHaveLength(1);
        const box = price.getBoundingClientRect();
        expect(text.getBoundingClientRect().left).toBeGreaterThan(box.left);
        expect(text.getBoundingClientRect().right).toBeLessThan(box.right);
      }
      expectNoSidewaysScroll();
    } finally {
      await page.viewport(phone.width, phone.height);
    }
  });

  it.each([1024, 1440])("aligns the internal headings at %i px", async (width) => {
    await page.viewport(width, 900);
    try {
      draw(locale);
      const [head, ...rows] = document.querySelectorAll(".internal > div:not(.between)");
      const [title, cost, profit, supplier] = head.children;
      const box = (cell: Element) => cell.getBoundingClientRect();
      expect((cost as HTMLElement).innerText.includes("THB")).toBe(width === 1440);
      expect(box(title).left).toBeCloseTo(box(width === 1440 ? cost : rows[0].children[0]).left);
      expect(drawn(supplier as HTMLElement)).toBe(width === 1440);
      for (const row of rows) {
        const [item, amount, margin, name] = row.children;
        expect(box(cost).right).toBeCloseTo(box(amount).right);
        expect(box(profit).right).toBeCloseTo(box(margin).right);
        expect(box(name).left).toBeCloseTo(box(width === 1440 ? supplier : item).left);
      }
    } finally {
      await page.viewport(phone.width, phone.height);
    }
  });

  it.each([320, 390, 768])("ends the blue band above the form at %i px", async (width) => {
    await page.viewport(width, phone.height);
    try {
      draw(locale);
      const section = document.querySelector("#waiting-list")!;
      const band = getComputedStyle(section, "::before");
      // The absolutely positioned background needs an explicit end line.
      // With an auto end it stretches to the bottom even on a two-row grid.
      expect(band.gridRowStart).toBe("1");
      expect(band.gridRowEnd).toBe("2");
      expect(section.lastElementChild!.getBoundingClientRect().top).toBeCloseTo(
        section.firstElementChild!.getBoundingClientRect().bottom, 0,
      );
      const button = section.querySelector("button")!;
      button.disabled = true;
      for (const animation of button.getAnimations()) animation.finish();
      expect(getComputedStyle(button).opacity).toBe("1");
    } finally {
      await page.viewport(phone.width, phone.height);
    }
  });

  it("shows the same six items and total on both sheets", () => {
    draw(locale);
    const title = screen.getByRole("heading", { level: 1 });
    expect(title.textContent).toContain(locale === "en" ? "Messy list in." : "清单再乱，");
    expect(document.querySelectorAll("[data-item]")).toHaveLength(6);
    const client = document.querySelector("[data-client]")!;
    expect(client.querySelectorAll("[data-line]")).toHaveLength(6);
    expect(client.textContent).not.toMatch(/Supplier|供应商|28,030|7,010/);
    expect(screen.getAllByText("37,492.80")).toHaveLength(2);
    expect(document.querySelector('a[href="#waiting-list"]')).toBeTruthy();
    expect(document.querySelector("#waiting-list input[type=email]")).toBeTruthy();
  });
});

it("leaves the finished example in place when motion is reduced", () => {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const media = vi.spyOn(window, "matchMedia");
  Object.defineProperty(reduced, "matches", { value: true });
  media.mockReturnValue(reduced);
  try {
    draw("en");
    const offer = document.querySelector("[data-example]")!;
    expect(offer.querySelector("button")!.hidden).toBe(true);
    expect(document.querySelector<HTMLElement>("[data-client]")!.style.transform).toBe("");
    expect(offer.getAnimations({ subtree: true })).toHaveLength(0);
    expect(getComputedStyle(screen.getByText(en.home.ready)).opacity).toBe("1");
    expect(getComputedStyle(screen.getAllByText("37,492.80")[0]).visibility).toBe("visible");
  } finally {
    media.mockRestore();
  }
});
