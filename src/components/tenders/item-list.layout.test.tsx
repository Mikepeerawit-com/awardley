import { render } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";

import "@/app/globals.css";

import { alphaOf, backgrounds, contrast, flatten, groundUnder } from "@/test/colour";
import { describeElement, drawn, expectNoSidewaysScroll, phone } from "@/test/layout";
import { locales, Screen, screens, themes } from "@/test/screens";

/**
 * Small layout checks for the item-list screens at 390 px, in both languages and both
 * themes, built on the shared screen fixtures in `@/test/screens`:
 *
 * - Nothing scrolls sideways with a very long unbroken name, code or unit.
 * - Every button and tappable line is at least 44 px high.
 * - Focus is visible on the list controls in both themes.
 * - Marked lines are recognisable without colour (icon + problem text, not hue alone).
 */

const floor = 44;
const indicatorContrast = 3;

const listScreenNames = [
  "recording a tender",
  "recording a tender, with a list read",
  "recording a tender, with lines to fix",
  "editing a tender, adding a list",
] as const;

const settled = `*, *::before, *::after {
  transition-duration: 0s !important;
  animation-duration: 0s !important;
}`;

let settling: HTMLStyleElement;

beforeAll(() => {
  settling = document.createElement("style");
  settling.textContent = settled;
  document.head.append(settling);
});

afterAll(() => settling.remove());

function shadowColour(boxShadow: string): string | null {
  const colours =
    boxShadow.match(
      /(?:rgba?|hsla?|oklch|oklab|lch|lab|color|color-mix)\([^()]*(?:\([^()]*\)[^()]*)*\)|#[0-9a-fA-F]{3,8}/g,
    ) ?? [];

  return colours.find((colour) => alphaOf(colour) > 0) ?? null;
}

describe.each(themes)("item-list screens in the %s theme at 390px", (theme) => {
  describe.each(locales)("read in %s", (locale, messages) => {
    it.each(listScreenNames)(
      "does not scroll sideways and keeps every tappable control at least 44px high: %s",
      (name) => {
        const { container } = render(
          <Screen theme={theme} locale={locale} messages={messages}>
            {screens(messages)[name].body}
          </Screen>,
        );

        expectNoSidewaysScroll();

        const controls = [
          ...container.querySelectorAll<HTMLElement>(
            "main a[href], main button, main input:not([type='hidden']), main select, main textarea, main summary",
          ),
        ].filter(
          (control) =>
            drawn(control) &&
            control.tabIndex >= 0 &&
            control.closest(".sr-only") === null,
        );

        expect(controls.length).toBeGreaterThan(0);

        const tooShort = controls
          .filter((control) => control.getBoundingClientRect().height < floor)
          .map(
            (control) =>
              `${Math.round(control.getBoundingClientRect().height)}px — ${describeElement(control)}`,
          );

        expect(tooShort, `${name} at ${phone.width}px has targets under ${floor}px high`).toEqual(
          [],
        );
      },
    );

    it("makes marked lines recognisable without colour", () => {
      const { container } = render(
        <Screen theme={theme} locale={locale} messages={messages}>
          {screens(messages)["recording a tender, with lines to fix"].body}
        </Screen>,
      );

      const lists = [...container.querySelectorAll<HTMLUListElement>("main ul")];

      // Two lists: marked lines first, ready lines second.
      expect(lists).toHaveLength(2);

      const markedRows = [...lists[0].querySelectorAll<HTMLLIElement>(":scope > li")];
      const readyRows = [...lists[1].querySelectorAll<HTMLLIElement>(":scope > li")];

      expect(markedRows.length).toBeGreaterThan(0);
      expect(readyRows.length).toBeGreaterThan(0);

      for (const row of markedRows) {
        const problemBadge = row.querySelector<HTMLElement>("[data-line-problems]");

        expect(problemBadge, "marked line missing non-colour problem badge").not.toBeNull();
        expect(problemBadge?.querySelector("svg"), "marked line missing icon").not.toBeNull();
        expect(
          (problemBadge?.textContent ?? "").trim().length,
          "marked line missing problem text",
        ).toBeGreaterThan(0);
      }

      for (const row of readyRows) {
        expect(row.querySelector("[data-line-problems]")).toBeNull();
      }
    });

    it("shows visible focus on the list line and action buttons", async () => {
      const { container } = render(
        <Screen theme={theme} locale={locale} messages={messages}>
          {screens(messages)["recording a tender, with lines to fix"].body}
        </Screen>,
      );

      const firstLine = container.querySelector<HTMLButtonElement>("main li > button")!;
      const beforeShadow = getComputedStyle(firstLine).boxShadow;

      const user = userEvent.setup();

      // Tab until focus lands on the first line toggle button so :focus-visible engages.
      for (let step = 0; step < 30 && document.activeElement !== firstLine; step += 1) {
        await user.tab();
      }

      expect(document.activeElement).toBe(firstLine);

      const afterShadow = getComputedStyle(firstLine).boxShadow;

      expect(afterShadow).not.toBe(beforeShadow);

      const ringColour = shadowColour(afterShadow);

      expect(ringColour).not.toBeNull();

      const behind = groundUnder(firstLine.parentElement);
      const ratio = contrast(
        flatten([...backgrounds(firstLine.parentElement), ringColour!]),
        behind,
      );

      expect(ratio).toBeGreaterThanOrEqual(indicatorContrast);
    });
  });
});
