import type { Browser } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import type { Locale } from "@/i18n/config";

import {
  escapeRegex,
  goBack,
  journeyBaseUrl,
  launchJourneyBrowser,
  messagesFor,
  signInInBrowser,
  waitVisible,
  withPhoneSession,
} from "./browser";
import { JourneyWorld, relativeDates } from "./fixtures";

/**
 * Journey 3 (English & Simplified Chinese):
 * The Owner compares two people's Quotes, selects one, sets a selling price and sees
 * the margin; then records the Item as won.
 *
 * Breaks in the app that would turn this journey red:
 * - The opened Item failing to show both Assignees' competing Quotes, or failing to put the
 *   cheaper one first.
 * - `selectQuoteAction` failing to persist the selection, move the next step on, or
 *   pre-fill Landed Cost from the Selected Quote.
 * - `ItemPricing` failing to keep Margin `Provisional` before Landed Cost is confirmed,
 *   miscalculating per-unit / line / totals-bar Margin once confirmed, or failing to
 *   persist both prices to the server-rendered totals bar.
 * - `setItemOutcomeAction` failing to record `won`, derive the Tender's won verdict, or
 *   remove the decided Tender from the open worklist.
 */

const fixturesByLocale: Record<
  Locale,
  {
    orgName: string;
    ownerName: string;
    sourcerAName: string;
    sourcerBName: string;
    clientName: string;
    title: string;
    productName: string;
    unit: string;
    supplierA: string;
    supplierB: string;
    landedCostPrefix: string;
    sellingLabel: string;
    outcomeLabel: string;
    coveragePriced: string;
    /** The next step once a price is chosen, and once the client has said yes. */
    sellNext: string;
    won: string;
    orderNext: string;
  }
> = {
  en: {
    orgName: "Linden Health Partners",
    ownerName: "Kanya Wattana",
    sourcerAName: "Ploy Rattana",
    sourcerBName: "Tawin Boonmee",
    clientName: "Cedarbrook Care Hospital",
    title: "Operating theatre gowns",
    productName: "Disposable isolation gowns",
    unit: "pack of 10",
    supplierA: "Pinecrest Disposables",
    supplierB: "Sunridge Healthcare",
    landedCostPrefix: "Cost to us, each, for Disposable isolation gowns, in THB",
    sellingLabel: "Selling price, each, for Disposable isolation gowns, in THB",
    outcomeLabel: "Client's answer for Disposable isolation gowns",
    coveragePriced: "1 of 1 item with a selling price",
    sellNext: "Fill in the selling price for item 1, then make the quotation.",
    won: "Won 1 of 1 item",
    orderNext: "Order 1 won item from 1 supplier.",
  },
  "zh-Hans": {
    orgName: "椴木健康伙伴",
    ownerName: "许岚",
    sourcerAName: "林梅",
    sourcerBName: "陈伟",
    clientName: "雪松溪医院",
    title: "手术室防护服招标",
    productName: "一次性隔离衣",
    unit: "10 件/包",
    supplierA: "松岭医材",
    supplierB: "朝阳医疗",
    landedCostPrefix: "一次性隔离衣 的到岸成本，每单位（THB）",
    sellingLabel: "一次性隔离衣 的售价，每单位（THB）",
    outcomeLabel: "客户对 一次性隔离衣 的答复",
    coveragePriced: "共 1 个产品项，1 个有售价",
    sellNext: "请先填写第 1 项的售价，再制作报价书。",
    won: "1 个产品项里中标 1 个",
    orderNext: "还有 1 个中标产品项要向 1 家供应商采购。",
  },
};

let browser: Browser;
let world: JourneyWorld;

beforeAll(async () => {
  browser = await launchJourneyBrowser();
});

afterEach(async () => {
  await world?.cleanup();
});

afterAll(async () => {
  await browser?.close();
});

describe.each<Locale>(["en", "zh-Hans"])(
  "Journey 3: Owner compares two Quotes, selects one, prices and sees Margin, records won (%s)",
  (locale) => {
    it("walks the full flow at 390×844", async () => {
      const t = messagesFor(locale);
      const data = fixturesByLocale[locale];
      const { today, daysFromNow } = relativeDates();

      world = new JourneyWorld();
      const orgId = await world.createOrg(data.orgName);
      const owner = await world.createMember(orgId, {
        name: data.ownerName,
        emailPrefix: `j3-owner-${locale}`,
        locale,
      });
      const sourcerA = await world.createMember(orgId, {
        name: data.sourcerAName,
        emailPrefix: `j3-a-${locale}`,
        locale,
      });
      const sourcerB = await world.createMember(orgId, {
        name: data.sourcerBName,
        emailPrefix: `j3-b-${locale}`,
        locale,
      });

      const tender = await world.createTender(owner, {
        clientName: data.clientName,
        title: data.title,
        dateReceived: today,
        internalQuoteDeadline: daysFromNow(4),
        clientSubmissionDeadline: daysFromNow(10),
        expectedDecisionDate: null,
        notes: null,
        items: [
          {
            productName: data.productName,
            description: null,
            quantity: 500,
            unit: data.unit,
          },
        ],
      });
      const itemId = tender.items[0].id;

      await world.assign(owner, itemId, sourcerA);
      await world.assign(owner, itemId, sourcerB);

      // Two competing Quotes from two different colleagues, in the Tender's THB currency.
      await world.enterQuote(sourcerA, {
        tenderItemId: itemId,
        supplierName: data.supplierA,
        unitPrice: 120,
        quotedUnit: data.unit,
        leadTimeDays: 14,
        matchType: "exact",
        alternativeProductName: null,
        detailNotes: null,
        quotedAt: today,
      });
      await world.enterQuote(sourcerB, {
        tenderItemId: itemId,
        supplierName: data.supplierB,
        unitPrice: 100,
        quotedUnit: data.unit,
        leadTimeDays: 10,
        matchType: "exact",
        alternativeProductName: null,
        detailNotes: null,
        quotedAt: today,
      });

      await withPhoneSession(browser, `03-compare-price-and-win-${locale}`, async (page) => {
        await signInInBrowser(page, journeyBaseUrl(), {
          email: owner.email,
          password: owner.password,
          locale,
        });

        await page
          .getByRole("link", { name: new RegExp(escapeRegex(data.clientName)) })
          .click();
        await waitVisible(page.getByRole("heading", { level: 1, name: data.clientName }));

        // Both colleagues' Quotes stand under the open Item, cheapest first.
        const cheaperSupplier = page.getByText(data.supplierB).first();
        const dearerSupplier = page.getByText(data.supplierA).first();

        await waitVisible(cheaperSupplier);
        await waitVisible(dearerSupplier);
        // Each with who found it, by the short name the page calls them.
        const prices = page.locator(".price-row");

        for (const name of [data.sourcerAName, data.sourcerBName]) {
          await waitVisible(prices.getByText(name.split(" ")[0]));
        }

        const cheaperBox = await cheaperSupplier.boundingBox();
        const dearerBox = await dearerSupplier.boundingBox();

        expect(cheaperBox).not.toBeNull();
        expect(dearerBox).not.toBeNull();
        expect(cheaperBox!.y).toBeLessThan(dearerBox!.y);

        await page
          .getByRole("button", { name: `${t.comparison.select}: ${data.supplierB}` })
          .click();
        await waitVisible(prices.first().getByText(t.comparison.selected, { exact: true }));
        await waitVisible(page.getByText(data.sellNext, { exact: true }));
        await waitVisible(prices.first().getByText(data.supplierB));

        // Landed Cost is pre-filled at 100 (unconfirmed); typing a selling price of 150
        // shows Provisional until the Landed Cost is confirmed by editing/saving it.
        const landedCostInput = page.getByRole("spinbutton", {
          name: new RegExp(escapeRegex(data.landedCostPrefix)),
        });
        const sellingInput = page.getByRole("spinbutton", {
          name: data.sellingLabel,
        });
        const definitionValue = (label: string) =>
          page
            .locator("dt", { hasText: new RegExp(`^${escapeRegex(label)}$`) })
            .locator("+ dd");

        const itemMarginPerUnit = definitionValue(t.comparison.label.marginPerUnit);
        const itemMarginOnLine = definitionValue(t.comparison.label.marginOnLine);
        const totalBid = definitionValue(t.comparison.totals.bidTotal);
        const totalLandedCost = definitionValue(t.comparison.totals.landedCost);
        const totalMargin = definitionValue(t.comparison.totals.margin);

        await expect.poll(() => landedCostInput.inputValue()).toBe("100");

        await sellingInput.fill("150");
        await sellingInput.press("Enter");
        await waitVisible(itemMarginPerUnit.getByText(t.comparison.provisional));
        await waitVisible(itemMarginOnLine.getByText(t.comparison.provisional));
        // Wait for the server-rendered totals bar to reflect the saved selling price
        // (150 × 500 = 75,000) and provisional margin before sending the Landed Cost write.
        await waitVisible(page.getByText(data.coveragePriced));
        await expect.poll(() => totalBid.innerText(), { timeout: 15_000 }).toMatch(/75,000/);
        await waitVisible(totalMargin.getByText(t.comparison.provisional));

        // Confirm Landed Cost at 110 (e.g. adding freight/handling) ->
        // Item pricing: Profit / unit = +40.00, Profit on line = +20,000.00.
        // Totals bar (whole units): Bid total = 75,000, Cost to us = 55,000, Profit = +20,000.
        await landedCostInput.fill("110");
        await landedCostInput.press("Enter");

        await expect
          .poll(() => page.getByText(t.comparison.provisional).count(), {
            timeout: 15_000,
          })
          .toBe(0);

        // Item-level Margin assertions (kept separate from the totals bar).
        await expect
          .poll(() => itemMarginPerUnit.innerText(), { timeout: 15_000 })
          .toMatch(/\+\D*40\.00/);
        await expect
          .poll(() => itemMarginOnLine.innerText(), { timeout: 15_000 })
          .toMatch(/\+\D*20,000\.00/);
        expect((await itemMarginPerUnit.textContent()) ?? "").toContain(
          t.money.direction.gain,
        );
        expect((await itemMarginOnLine.textContent()) ?? "").toContain(
          t.money.direction.gain,
        );

        // Server-rendered totals bar assertions: each localized label's adjacent `<dd>`.
        await expect
          .poll(() => totalBid.innerText(), { timeout: 15_000 })
          .toMatch(/75,000(?!\.00)/);
        await expect
          .poll(() => totalLandedCost.innerText(), { timeout: 15_000 })
          .toMatch(/55,000(?!\.00)/);
        await expect
          .poll(() => totalMargin.innerText(), { timeout: 15_000 })
          .toMatch(/\+\D*20,000(?!\.00)/);
        expect((await totalMargin.textContent()) ?? "").toContain(
          t.money.direction.gain,
        );

        // Record the Item as won (RESEND_API_KEY is blank in the journey server, so
        // outcome news makes no outbound email call, and no Group Robot is configured).
        const outcomePicker = page.getByRole("combobox", { name: data.outcomeLabel });

        await outcomePicker.selectOption({ label: t.tenders.outcome.value.won });
        // Asked first, because the people who gave a price are told at once.
        await page.getByRole("button", { name: t.tenders.outcome.mark.won, exact: true }).click();
        await waitVisible(page.getByText(data.won, { exact: true }));
        // What was won is still to be ordered, and that is the next step.
        await waitVisible(page.getByText(data.orderNext, { exact: true }));

        // Return to the worklist: a fully won Tender leaves the open list.
        await goBack(page, t);
        await waitVisible(
          page.getByRole("heading", { level: 1, name: t.tenders.title }),
        );
        await waitVisible(page.getByText(t.tenders.allClear));
      });
    });
  },
);
