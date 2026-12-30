import { render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import { desk, drawWideLetters, expectNoSidewaysScroll, phone, undersized } from "@/test/layout";
import { locales, Screen, screens } from "@/test/screens";

afterEach(() => page.viewport(phone.width, phone.height));

/**
 * What tells two products apart is often the end of the name, so My work cuts none of it short
 * (ADR-0045). That nothing gets wider than the screen for it is `screens.layout.test.tsx`'s.
 */
it.each([360, phone.width, 768, 1024, desk.width])("shows every name whole at %ipx", async (width) => {
  await page.viewport(width, desk.height);

  const [locale, messages] = locales[0];

  render(
    <Screen locale={locale} messages={messages}>
      {screens(messages)["adding a price, with unbroken names"].body}
    </Screen>,
  );

  const rows = [...document.querySelectorAll<HTMLElement>("main li")];
  const cut = rows
    .flatMap((row) => [...row.querySelectorAll<HTMLElement>("a, span")])
    .filter((text) => getComputedStyle(text).textOverflow === "ellipsis");

  expect(rows).toHaveLength(2);
  expect(cut.map((text) => text.textContent)).toEqual([]);
  expect(rows[0].textContent).toContain("LEFT");
  expect(rows[1].textContent).toContain("RIGHT");
});

// The face behind Inter is the phone's own, and may be wider than this machine's.
describe.each(locales)("My work in wider letters, in %s", (locale, messages) => {
  it.each([360, phone.width])("keeps every key on one line in its row at %ipx", async (width) => {
    await page.viewport(width, phone.height);
    render(
      <Screen locale={locale} messages={messages}>
        {screens(messages)["my work"].body}
      </Screen>,
    );
    drawWideLetters(document.querySelector("main")!, { of: "li a[aria-label]" });

    const keys = [...document.querySelectorAll<HTMLElement>("main li")].map(
      (row) => [...row.querySelectorAll<HTMLElement>("a")].at(-1)!,
    );

    expect(keys.length).toBeGreaterThan(1);
    for (const key of keys) {
      const words = document.createRange();

      words.selectNodeContents(key);
      expect(words.getClientRects()).toHaveLength(1);
      expect(key.scrollWidth).toBeLessThanOrEqual(key.clientWidth);
      expect(undersized(key)).toBeNull();
    }
    expectNoSidewaysScroll();
  });
});
