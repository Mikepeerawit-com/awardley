import { render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import "@/app/globals.css";

import { PriceSheetFoot, PriceSheetStep } from "@/components/price-sheet/price-sheet-step";
import type { PriceSheetSummary } from "@/lib/price-sheet/price-sheet";
import {
  alphaOf,
  backgrounds,
  contrast,
  flatten,
  groundUnder,
  luminance,
} from "@/test/colour";
import { describeElement, desk, drawn, expectNoSidewaysScroll, phone } from "@/test/layout";
import { Body, locales, Screen, screens, tenderTop, type Theme, themes } from "@/test/screens";

/**
 * Layout, theme and keyboard checks for the price-sheet step at 390 px, in both
 * languages and both themes:
 *
 * - Shut, open, with a long list of alternatives, with very long unbroken product names,
 *   and with a wrong VAT value: no sideways scroll, and every button and box >= 44 px high.
 * - Light and dark theme contrast for text, VAT box border and focus rings.
 * - Exact keyboard Tab order: link, VAT box, Download, Back.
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
    ...root.querySelectorAll<HTMLElement>("a, button, input:not([type='hidden'])"),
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
  function renderStep(summary: PriceSheetSummary | "unreadable", showFoot = false) {
    return render(
      <Screen locale={locale} messages={messages}>
        <Body top={tenderTop(messages)}>
          {showFoot ? <PriceSheetFoot tenderId="a-tender" summary={summary} /> : <PriceSheetStep tenderId="a-tender" />}
        </Body>
      </Screen>,
    );
  }

  it("holds at the link", () => {
    const { container } = renderStep(ordinarySummary, false);

    expectNoSidewaysScroll();
    expectControlsAtLeast44Px(container.querySelector("main")!, `shut (${locale})`);
  });

  it("holds at the foot of the sheet", () => {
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
          <PriceSheetFoot tenderId="a-tender" summary={ordinarySummary} />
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

  it("tabs through link, VAT box, Download, Back in order with visible focus rings", async () => {
    const user = userEvent.setup();
    const [[locale, messages]] = locales;

    render(
      <div
        lang={locale}
        className={`${theme === "dark" ? "dark " : ""}bg-background text-foreground min-h-screen p-4 font-sans`}
      >
        <NextIntlClientProvider locale={locale} messages={messages}>
          <PriceSheetStep tenderId="a-tender" />
          <PriceSheetFoot tenderId="a-tender" summary={ordinarySummary} />
        </NextIntlClientProvider>
      </div>,
    );

    const toggle = screen.getByRole("link", { name: messages.priceSheet.open });

    // Not ringed before anybody presses Tab, so the ring below is focus's own.
    expect(outlineColour(toggle)).toBeNull();
    await user.tab();
    expectRing(toggle);

    await user.tab();

    const vatBox = await screen.findByRole("textbox", { name: messages.priceSheet.vat });
    const downloadButton = screen.getByRole("button", { name: messages.priceSheet.download });
    const backLink = screen.getByRole("link", { name: messages.priceSheet.back });

    expect([downloadButton, backLink].map(outlineColour)).toEqual([null, null]);
    await waitFor(() => expect(document.activeElement).toBe(vatBox));
    expectRing(vatBox);

    for (const expected of [downloadButton, backLink]) {
      await user.tab();
      expectRing(expected);
    }

    expect(backLink.getAttribute("href")).toBe("/tenders/a-tender");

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

it.each(locales)("fits the full price and cost at 360px in %s", async (locale, messages) => {
  await page.viewport(360, 800);
  try {
    const { container } = render(
      <Screen locale={locale} messages={messages} at="requests">
        {screens(messages)["price sheet, large and provisional"].body}
      </Screen>,
    );
    const main = container.querySelector("main")!;
    expectNoSidewaysScroll();
    expectControlsAtLeast44Px(main, "price sheet");
    for (const name of ["sellingPricePerUnit", "landedCostPerUnit"]) {
      const box = main.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
      expect(box.value).toMatch(/^2,075,00[01]\.00$/);
      expect(parseFloat(getComputedStyle(box).fontSize)).toBeGreaterThanOrEqual(16);
      expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth);
    }
    const user = userEvent.setup();
    const vat = screen.getByLabelText(messages.priceSheet.vat);
    await user.clear(vat);
    await user.type(vat, "170");
    await user.click(screen.getByRole("button", { name: messages.priceSheet.download }));
    expect(screen.getByRole("alert").textContent).toBe(messages.priceSheet.wrongVat);
    expectNoSidewaysScroll();
  } finally {
    await page.viewport(phone.width, phone.height);
  }
});

/** The row is tinted under a pointer and around the focus, and a box must still be seen on it. */
describe.each(themes)("the edge of a box in a tinted row, in the %s theme", (theme) => {
  it.each([
    ["under a pointer", phone],
    ["under a pointer", desk],
    ["around the focus", phone],
    ["around the focus", desk],
  ] as const)("is visible %s, at %o", async (tinted, { width, height }) => {
    await page.viewport(width, height);
    try {
      const [[locale, messages]] = locales;
      const { container } = render(
        <Screen theme={theme} locale={locale} messages={messages} at="requests">
          {screens(messages)["price sheet, large and provisional"].body}
        </Screen>,
      );
      const box = container.querySelector<HTMLInputElement>("[role=row] input")!;
      const row = box.closest<HTMLElement>("[role=row]")!;
      const byPointer = tinted === "under a pointer";

      await userEvent.hover(byPointer ? row : container.querySelector("h1")!);
      if (!byPointer) box.focus();
      expect(row.matches(":hover")).toBe(byPointer);

      // The focused box has the focus ring. The one beside it has only its edge.
      const edges = [...row.querySelectorAll("input")].filter((one) => one !== document.activeElement);

      expect(edges).toHaveLength(byPointer ? 2 : 1);
      for (const edge of edges) {
        const colour = inkOver(edge.parentElement, getComputedStyle(edge).borderBottomColor);

        expect(contrast(colour, groundUnder(edge.parentElement))).toBeGreaterThanOrEqual(
          indicatorContrast,
        );
      }
    } finally {
      await page.viewport(phone.width, phone.height);
    }
  });
});
