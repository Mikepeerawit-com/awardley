import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import "@/app/globals.css";

import { ItemBrief } from "@/components/quotes/item-brief";
import { expectNoSidewaysScroll, phone } from "@/test/layout";
import { Body, itemBar, locales, Screen, themes } from "@/test/screens";

/**
 * Material code and client request number on the Item's quote screen (`ItemBrief`):
 *
 * - Show when filled in.
 * - Take no space at all when empty (neither `null` nor `""` leaves a blank row).
 * - Wrap cleanly across lines without sideways scroll when long at 390 px.
 */

const baseItem = {
  productName: "Sterile examination apron, disposable",
  quantity: 2500,
  unit: "piece",
  description: "Blue polyethylene, individually folded.",
  internalQuoteDeadline: "2026-08-20",
};

const longMaterialCode = "MATCODE-NORTHSTAR-APRON-2026-00000000000000000000009988";
const longRequestNumber = "REQNO-CLINIC-PROCUREMENT-2026-0000000000000000000004411";

describe.each(themes)("ItemBrief codes in the %s theme at 390px", (theme) => {
  describe.each(locales)("read in %s", (locale, messages) => {
    it("shows material code and client request number when filled in", () => {
      render(
        <Screen theme={theme} locale={locale} messages={messages}>
          <Body location={itemBar}>
            <ItemBrief
              {...baseItem}
              materialCode="MAT-7741"
              clientRequestNumber="REQ-2026-09"
            />
          </Body>
        </Screen>,
      );

      const materialLine = screen.getByText(/MAT-7741/);
      const requestLine = screen.getByText(/REQ-2026-09/);

      expect(materialLine.textContent).toContain(messages.tenders.item.materialCode);
      expect(requestLine.textContent).toContain(messages.tenders.item.clientRequestNumber);
      expect(materialLine.getBoundingClientRect().height).toBeGreaterThan(0);
      expect(requestLine.getBoundingClientRect().height).toBeGreaterThan(0);
      expectNoSidewaysScroll();
    });

    it("takes no space when material code and client request number are empty", () => {
      const filled = render(
        <Screen theme={theme} locale={locale} messages={messages}>
          <Body location={itemBar}>
            <ItemBrief
              {...baseItem}
              materialCode="MAT-7741"
              clientRequestNumber="REQ-2026-09"
            />
          </Body>
        </Screen>,
      );
      const filledHeight = filled.container.querySelector("section")!.getBoundingClientRect().height;

      filled.unmount();

      const emptyNull = render(
        <Screen theme={theme} locale={locale} messages={messages}>
          <Body location={itemBar}>
            <ItemBrief {...baseItem} materialCode={null} clientRequestNumber={null} />
          </Body>
        </Screen>,
      );

      expect(screen.queryByText(new RegExp(messages.tenders.item.materialCode))).toBeNull();
      expect(screen.queryByText(new RegExp(messages.tenders.item.clientRequestNumber))).toBeNull();

      const nullHeight = emptyNull.container
        .querySelector("section")!
        .getBoundingClientRect().height;

      expect(nullHeight).toBeLessThan(filledHeight);

      emptyNull.unmount();

      const emptyBlank = render(
        <Screen theme={theme} locale={locale} messages={messages}>
          <Body location={itemBar}>
            <ItemBrief {...baseItem} materialCode="" clientRequestNumber="" />
          </Body>
        </Screen>,
      );
      const blankHeight = emptyBlank.container
        .querySelector("section")!
        .getBoundingClientRect().height;

      expect(blankHeight).toBe(nullHeight);
      expectNoSidewaysScroll();
    });

    it(`wraps long unbroken codes without sideways scroll at ${phone.width}px`, () => {
      render(
        <Screen theme={theme} locale={locale} messages={messages}>
          <Body location={itemBar}>
            <ItemBrief
              {...baseItem}
              materialCode={longMaterialCode}
              clientRequestNumber={longRequestNumber}
            />
          </Body>
        </Screen>,
      );

      expectNoSidewaysScroll();

      for (const value of [longMaterialCode, longRequestNumber]) {
        const line = screen.getByText(new RegExp(value));
        const lineHeight = Number.parseFloat(getComputedStyle(line).lineHeight);

        expect(line.getBoundingClientRect().height).toBeGreaterThan(lineHeight * 1.5);
      }
    });
  });
});
