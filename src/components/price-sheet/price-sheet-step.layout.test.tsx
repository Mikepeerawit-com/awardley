import { render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";

import "@/app/globals.css";

import { PriceSheetStep } from "@/components/price-sheet/price-sheet-step";
import type { PriceSheetSummary } from "@/lib/price-sheet/price-sheet";
import {
  alphaOf,
  backgrounds,
  contrast,
  flatten,
  groundUnder,
  luminance,
} from "@/test/colour";
import { describeElement, drawn, expectNoSidewaysScroll, phone } from "@/test/layout";
import { Body, locales, Screen, tenderTop, type Theme, themes } from "@/test/screens";

/**
 * Layout, theme and keyboard checks for the price-sheet step at 390 px, in both
 * languages and both themes:
 *
 * - Shut, open, with a long list of alternatives, with very long unbroken product names,
 *   and with a wrong VAT value: no sideways scroll, and every button and box >= 44 px high.
 * - Light and dark theme contrast for text, VAT box border and focus rings.
 * - Exact keyboard Tab order: button, VAT box, Download, Close.
 */

const floor = 44;
const bodyTextContrast = 4.5;
const indicatorContrast = 3;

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

const ordinarySummary: PriceSheetSummary = {
  priced: 15,
  total: 18,
  leftOut: 2,
  mark: "a-mark",
  alternatives: [
    { productName: "Surgical gown, sterile, size L", offeredInstead: "MediShield sterile gown L" },
  ],
};

const longAlternativesSummary: PriceSheetSummary = {
  priced: 16,
  total: 18,
  leftOut: 1,
  mark: "a-mark",
  alternatives: Array.from({ length: 15 }, (_unused, index) => ({
    productName: `Examination glove lot ${index + 1}`,
    offeredInstead: `CarePlus alternative glove ${index + 1}`,
  })),
};

const unbrokenNamesSummary: PriceSheetSummary = {
  priced: 3,
  total: 4,
  leftOut: 1,
  mark: "a-mark",
  alternatives: [
    {
      productName:
        "NitrileExaminationGlovesPowderFreeSizeMediumNonSterileHospitalGradeBoxOfOneHundred",
      offeredInstead:
        "MediShieldAlternativeNitrileExaminationGlovesPowderFreeExtraLongUnbrokenProductName2026",
    },
  ],
};

function expectControlsAtLeast44Px(root: HTMLElement, label: string): void {
  const controls = [
    ...root.querySelectorAll<HTMLElement>("button, input:not([type='hidden'])"),
  ].filter((control) => drawn(control) && control.closest(".sr-only") === null);

  expect(controls.length, `${label} drew no controls`).toBeGreaterThan(0);

  const tooSmall = controls
    .filter((control) => {
      const rect = control.getBoundingClientRect();

      return rect.height < floor || (control.tagName === "BUTTON" && rect.width < floor);
    })
    .map((control) => {
      const rect = control.getBoundingClientRect();

      return `${Math.round(rect.width)}×${Math.round(rect.height)} — ${describeElement(control)}`;
    });

  expect(tooSmall, `${label} at ${phone.width}px has controls under ${floor}px`).toEqual([]);
}

/**
 * The colour of the outline this control is drawn with, or `null` where it has none: the one
 * mark focus makes in this app (`:focus-visible` in `globals.css`).
 */
function outlineColour(element: HTMLElement): string | null {
  const { outlineStyle, outlineWidth, outlineColor } = getComputedStyle(element);

  return outlineStyle !== "none" &&
    Number.parseFloat(outlineWidth) >= 2 &&
    alphaOf(outlineColor) > 0
    ? outlineColor
    : null;
}

function inkOver(element: HTMLElement | null, ink: string): [number, number, number] {
  return flatten([...backgrounds(element), ink]);
}

function expectStepContrast(stepRoot: HTMLElement, theme: Theme, label: string): void {
  const ground = luminance(groundUnder(stepRoot));

  if (theme === "dark") expect(ground, `${label} is not dark`).toBeLessThan(0.2);
  else expect(ground, `${label} is not light`).toBeGreaterThan(0.5);

  const textElements = [...stepRoot.querySelectorAll<HTMLElement>("*")].filter(
    (element) =>
      element.getClientRects().length > 0 &&
      element.matches(":not(:disabled)") &&
      [...element.childNodes].some(
        (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim() !== "",
      ),
  );

  expect(textElements.length, `${label} drew no readable text`).toBeGreaterThan(0);

  const failures: string[] = [];

  for (const element of textElements) {
    const style = getComputedStyle(element);
    const ratio = contrast(inkOver(element, style.color), groundUnder(element));

    if (ratio < bodyTextContrast) {
      failures.push(`${ratio.toFixed(2)}:1 (needs ${bodyTextContrast}) — ${describeElement(element)}`);
    }
  }

  for (const input of stepRoot.querySelectorAll<HTMLElement>("input:not([type='hidden'])")) {
    const style = getComputedStyle(input);
    const width = Number.parseFloat(style.borderTopWidth);

    if (width === 0 || alphaOf(style.borderTopColor) === 0) continue;

    const behind = groundUnder(input.parentElement);
    const ratio = contrast(inkOver(input.parentElement, style.borderTopColor), behind);

    if (ratio < indicatorContrast) {
      failures.push(
        `${ratio.toFixed(2)}:1 (needs ${indicatorContrast}) — border of ${describeElement(input)}`,
      );
    }
  }

  expect(failures, label).toEqual([]);
}

describe.each(locales)(`price-sheet step at ${phone.width}×${phone.height} in %s`, (locale, messages) => {
  function renderStep(summary: PriceSheetSummary | "unreadable", defaultOpen = false) {
    return render(
      <Screen locale={locale} messages={messages}>
        <Body top={tenderTop(messages)}>
          <PriceSheetStep tenderId="a-tender" summary={summary} defaultOpen={defaultOpen} />
        </Body>
      </Screen>,
    );
  }

  it("holds when shut", () => {
    const { container } = renderStep(ordinarySummary, false);

    expectNoSidewaysScroll();
    expectControlsAtLeast44Px(container.querySelector("main")!, `shut (${locale})`);
  });

  it("holds when open", () => {
    const { container } = renderStep(ordinarySummary, true);

    expectNoSidewaysScroll();
    expectControlsAtLeast44Px(container.querySelector("main")!, `open (${locale})`);
  });

  it("holds with a long list of alternatives, collapsed and expanded", async () => {
    const user = userEvent.setup();
    const { container } = renderStep(longAlternativesSummary, true);
    const main = container.querySelector("main")!;

    expectNoSidewaysScroll();
    expectControlsAtLeast44Px(main, `long alternatives collapsed (${locale})`);

    const showAll = screen.getByRole("button", {
      name: messages.priceSheet.showAll.replace("{count, number}", "15"),
    });

    await user.click(showAll);

    expect(screen.getByText("Examination glove lot 15")).toBeTruthy();
    expectNoSidewaysScroll();
    expectControlsAtLeast44Px(main, `long alternatives expanded (${locale})`);
  });

  it("holds with very long unbroken product names", () => {
    const { container } = renderStep(unbrokenNamesSummary, true);

    expectNoSidewaysScroll();
    expectControlsAtLeast44Px(container.querySelector("main")!, `unbroken names (${locale})`);
  });

  it("holds with a wrong VAT value", async () => {
    const user = userEvent.setup();
    const { container } = renderStep(ordinarySummary, true);
    const main = container.querySelector("main")!;
    const vatBox = screen.getByRole("textbox", { name: messages.priceSheet.vat });
    const downloadButton = screen.getByRole("button", { name: messages.priceSheet.download });

    await user.clear(vatBox);
    await user.type(vatBox, "7,5");
    await user.click(downloadButton);

    expect(screen.getByRole("alert").textContent).toBe(messages.priceSheet.wrongVat);
    expect(vatBox.getAttribute("aria-invalid")).toBe("true");
    expectNoSidewaysScroll();
    expectControlsAtLeast44Px(main, `wrong VAT (${locale})`);
  });

  const emptyStates: [string, PriceSheetSummary | "unreadable"][] = [
    ["unreadable", "unreadable"],
    ["no priced items", { priced: 0, total: 18, leftOut: 0, alternatives: [], mark: "a-mark" }],
    ["every item no bid or cancelled", { priced: 0, total: 0, leftOut: 4, alternatives: [], mark: "a-mark" }],
    ["one item", { priced: 1, total: 1, leftOut: 0, alternatives: [], mark: "a-mark" }],
  ];

  it.each(emptyStates)("holds in the %s state", (stateName, summary) => {
    const { container } = renderStep(summary, true);

    expectNoSidewaysScroll();
    expectControlsAtLeast44Px(container.querySelector("main")!, `${stateName} (${locale})`);
  });
});

describe.each(themes)("open price-sheet step in the %s theme", (theme) => {
  it.each(locales)("is legible with normal state, wrong VAT, and starting status in %s", async (locale, messages) => {
    const user = userEvent.setup();
    const { container } = render(
      <Screen theme={theme} locale={locale} messages={messages}>
        <Body top={tenderTop(messages)}>
          <PriceSheetStep tenderId="a-tender" summary={ordinarySummary} defaultOpen />
        </Body>
      </Screen>,
    );
    const main = container.querySelector("main")!;

    expectNoSidewaysScroll();
    expectStepContrast(main, theme, `open step (${theme}, ${locale})`);

    // Wrong VAT alert contrast in both themes.
    const vatBox = screen.getByRole("textbox", { name: messages.priceSheet.vat });
    const downloadButton = screen.getByRole("button", { name: messages.priceSheet.download });

    await user.clear(vatBox);
    await user.type(vatBox, "999");
    await user.click(downloadButton);

    expect(screen.getByRole("alert").textContent).toBe(messages.priceSheet.wrongVat);
    expectNoSidewaysScroll();
    expectStepContrast(main, theme, `wrong VAT (${theme}, ${locale})`);

    // Valid submit status contrast without navigating the browser test iframe.
    const form = vatBox.closest("form")!;

    form.addEventListener("submit", (event) => event.preventDefault());
    await user.clear(vatBox);
    await user.type(vatBox, "7");
    await user.click(downloadButton);
    await user.unhover(downloadButton);

    expect(screen.getByRole("status").textContent).toBe(messages.priceSheet.starting);
    expectNoSidewaysScroll();
    expectStepContrast(main, theme, `starting status (${theme}, ${locale})`);
  });

  it("tabs through button, VAT box, Download, Close in order with visible focus rings", async () => {
    const user = userEvent.setup();
    const [[locale, messages]] = locales;

    render(
      <div
        lang={locale}
        className={`${theme === "dark" ? "dark " : ""}bg-background text-foreground min-h-screen p-4 font-sans`}
      >
        <NextIntlClientProvider locale={locale} messages={messages}>
          <PriceSheetStep tenderId="a-tender" summary={ordinarySummary} />
        </NextIntlClientProvider>
      </div>,
    );

    const toggle = screen.getByRole("button", { name: messages.priceSheet.open });

    // Not ringed before anybody presses Tab, so the ring below is focus's own.
    expect(outlineColour(toggle)).toBeNull();
    await user.tab();
    expectRing(toggle);

    // Opened from the keyboard, the panel takes the focus to its first field.
    await user.keyboard("{Enter}");

    const vatBox = await screen.findByRole("textbox", { name: messages.priceSheet.vat });
    const downloadButton = screen.getByRole("button", { name: messages.priceSheet.download });
    const closeButton = screen.getByRole("button", { name: messages.priceSheet.close });

    expect([downloadButton, closeButton].map(outlineColour)).toEqual([null, null]);
    await waitFor(() => expect(document.activeElement).toBe(vatBox));
    expectRing(vatBox);

    for (const expected of [downloadButton, closeButton]) {
      await user.tab();
      expectRing(expected);
    }

    // Pressing Enter on Close shuts the step and hands focus back to the toggle button.
    await user.keyboard("{Enter}");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await waitFor(() => expect(document.activeElement).toBe(toggle));

    function expectRing(expected: HTMLElement) {
      expect(document.activeElement).toBe(expected);

      const ringColour = outlineColour(expected);

      expect(ringColour, `no focus ring on ${describeElement(expected)}`).not.toBeNull();

      const behind = groundUnder(expected.parentElement);
      const ratio = contrast(flatten([...backgrounds(expected.parentElement), ringColour!]), behind);

      expect(ratio, `${theme} ring contrast on ${describeElement(expected)}`).toBeGreaterThanOrEqual(
        indicatorContrast,
      );
    }
  });
});
