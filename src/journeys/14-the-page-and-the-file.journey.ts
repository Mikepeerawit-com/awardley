import { readFile } from "node:fs/promises";

import type { Browser, Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import type { Locale } from "@/i18n/config";
import { selectQuote, setSellingPrice } from "@/lib/comparison/sheet";
import { desk } from "@/test/layout";
import { phone } from "@/test/phone.mts";

import {
  itemRow,
  journeyBaseUrl,
  launchJourneyBrowser,
  messagesFor,
  openRequestMenu,
  signInInBrowser,
  waitHidden,
  waitVisible,
  withPhoneSession,
  type Messages,
} from "./browser";
import { type JourneyMember, JourneyWorld, relativeDates } from "./fixtures";
import { openWorkbook } from "./workbook";

/**
 * Journey 14 (English & Simplified Chinese, on a phone and on a computer):
 * The Owner has one client request open on two devices. What the page adds up is what the
 * client's file adds up, a price of less than a coin is told apart from the next one, and what
 * is pressed on one device does what it says, whatever was changed on the other.
 *
 * Breaks in the app that would turn this journey red:
 * - An Item not offered counted in the totals of the page and not in the file, or the reverse.
 * - THB 0.004 written as THB 0.00 on the page or in the file.
 * - A file made of a selling price that the page did not show.
 * - "Take back the choice" of one price taking back or choosing another, or "Choose" pressed
 *   twice taking the choice back.
 * - A cost that is no longer there added up as nothing.
 *
 *   gown    1 × 100     = 100.00, or 150.00 once changed
 *   cap     1 × 900     = 900.00, unless not offered
 *   swabs   1,000 × 0.0062 = 6.20
 */

const names: Record<Locale, { gown: string; cap: string; swabs: string; supplier: string }> = {
  en: { gown: "Surgical gown", cap: "Bouffant cap", swabs: "Cotton swabs", supplier: "Marlowe" },
  "zh-Hans": { gown: "手术衣", cap: "一次性圆帽", swabs: "棉签", supplier: "马洛纺织" },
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

async function requestOf(owner: JourneyMember, locale: Locale) {
  const { today, daysFromNow } = relativeDates();
  const { gown, cap, swabs, supplier } = names[locale];
  const item = (productName: string, quantity: number) => ({
    productName,
    description: null,
    quantity,
    unit: "piece",
  });
  const tender = await world.createTender(owner, {
    clientName: "Fernhill Community Hospital",
    title: "Theatre consumables",
    dateReceived: today,
    internalQuoteDeadline: daysFromNow(4),
    clientSubmissionDeadline: daysFromNow(10),
    expectedDecisionDate: null,
    notes: null,
    items: [item(gown, 1), item(cap, 1), item(swabs, 1000)],
  });
  const store = await world.signedInStore(owner);
  const price = async (tenderItemId: string, unitPrice: number) =>
    world.enterQuote(owner, {
      tenderItemId,
      supplierName: supplier,
      unitPrice,
      quotedUnit: "piece",
      leadTimeDays: null,
      matchType: "exact",
      alternativeProductName: null,
      detailNotes: null,
      quotedAt: today,
    });
  const chosen = [];

  for (const [index, [cost, selling]] of [
    [80, 100],
    [700, 900],
    [0.004, 0.0062],
  ].entries()) {
    const tenderItemId = tender.items[index].id;

    await world.assign(owner, tenderItemId, owner);

    const quoteId = await price(tenderItemId, cost);

    // The cost is left as the price filled it in: Unconfirmed.
    expect(await selectQuote({ tenderItemId, quoteId, act: "choose" }, store)).toEqual({
      ok: true,
    });
    expect(await setSellingPrice({ tenderItemId, sellingPricePerUnit: selling }, store)).toEqual({
      ok: true,
    });
    chosen.push(quoteId);
  }

  await price(tender.items[2].id, 0.0041);

  return { tender, cheap: chosen[0], dear: await price(tender.items[0].id, 85) };
}

/** A figure under the Items, by its label. */
const total = (page: Page, label: string) =>
  page
    .locator("#items dl > div")
    .filter({ has: page.getByText(label, { exact: true }) })
    .locator("dd");

/** Opens an Item, unless it stands open. */
async function open(page: Page, name: string) {
  const row = itemRow(page, name);
  const button = row.getByRole("button", { name, exact: true });

  await waitVisible(button);
  if ((await button.getAttribute("aria-expanded")) !== "true") await button.click();

  return row;
}

/** Presses Download and reads the file: its name column, its unit prices and its net total. */
async function fileFrom(page: Page, t: Messages) {
  const coming = page.waitForEvent("download");

  await page.getByRole("button", { name: t.priceSheet.download, exact: true }).click();

  const { sheets } = await openWorkbook(browser, await readFile(await (await coming).path()));
  const rows = sheets[0].rows.slice(6);
  // From the right: unit price, net, VAT, gross. What is on the left differs from file to file.
  const at = (row: (typeof rows)[number], fromRight: number) => row[rows[0].length - fromRight];

  return {
    lines: rows.slice(0, -1).map((row) => [row[1], at(row, 4)]),
    net: Number(at(rows[rows.length - 1], 3)),
  };
}

describe.each<Locale>(["en", "zh-Hans"])(
  "Journey 14: one request on two devices (%s)",
  (locale) => {
    describe.each([
      ["phone", phone],
      ["computer", desk],
    ] as const)("on a %s", (size, viewport) => {
      const t = messagesFor(locale);
      const { gown, cap, swabs, supplier } = names[locale];
      const { bidTotal, landedCost, margin } = t.comparison.totals;
      const { changed } = t.comparison.error;
      const choose = (price: string) => `${t.comparison.select}: ${supplier} (THB ${price})`;
      const more = (name: string) => t.tenders.request.morePrice.replace("{supplier}", name);
      const sellingPrice = "input[name=sellingPricePerUnit]";

      /** The Owner's request, with a way to have it open on as many devices as they like. */
      async function started(name: string) {
        world = new JourneyWorld();
        const owner = await world.createMember(await world.createOrg("Osprey Medical"), {
          name: "Anong Phrommin",
          emailPrefix: `j14-${name}-${size}-${locale}`,
          locale,
        });
        const { tender, cheap, dear } = await requestOf(owner, locale);
        const address = `${journeyBaseUrl()}/tenders/${tender.id}`;
        const gownId = tender.items[0].id;

        return {
          address,
          cheap,
          dear,
          decidedOnGown: () => world.decidedOn(owner, tender.id, gownId),
          on: (device: string, run: (page: Page) => Promise<void>) =>
            withPhoneSession(browser, `14-${name}-${device}-${size}-${locale}`, async (page) => {
              await page.setViewportSize(viewport);
              await signInInBrowser(page, journeyBaseUrl(), {
                email: owner.email,
                password: owner.password,
                locale,
              });
              await page.goto(address);
              await waitVisible(total(page, bidTotal));
              await run(page);
            }),
        };
      }

      async function openSheet(page: Page) {
        const menu = await openRequestMenu(page, t);

        await menu.getByRole("link", { name: t.priceSheet.open, exact: true }).click();
        await waitVisible(page.getByLabel(t.priceSheet.vat, { exact: true }));
      }

      async function notOffered(page: Page, name: string) {
        const row = await open(page, name);

        await row
          .getByLabel(t.tenders.outcome.pick.replace("{item}", name), { exact: true })
          .selectOption("no_bid");

        return row;
      }

      it("keeps the next field focused as the price reaches the file", async () => {
        const { on } = await started("sheet-edit");
        await on("first", async (page) => {
          await openSheet(page);
          const sale = page.locator("input[name=sellingPricePerUnit]").first();
          const cost = page.locator("input[name=landedCostPerUnit]").first();
          await sale.fill("2075000.00");
          await sale.press("Tab");
          await expect.poll(() => page.getByRole("button", { name: t.priceSheet.download }).isEnabled()).toBe(true);
          expect(await cost.evaluate((box) => box === document.activeElement)).toBe(true);
          expect((await fileFrom(page, t)).lines[0]).toEqual([gown, 2075000]);
        });
      });

      it("adds up what the client's file adds up", async () => {
        const { on } = await started("totals");

        await on("first", async (page) => {
          await expect.poll(() => total(page, bidTotal).innerText()).toBe("THB 1,006");

          // Not offered, the cap is in none of the figures and keeps its own.
          const row = await notOffered(page, cap);

          await expect.poll(() => total(page, bidTotal).innerText()).toBe("THB 106");
          expect(await total(page, landedCost).innerText()).toBe("THB 84");
          expect(await row.locator(sellingPrice).inputValue()).toBe("900");

          await openSheet(page);
          expect(await fileFrom(page, t)).toEqual({
            lines: [
              [gown, 100],
              [swabs, 0.0062],
            ],
            net: 106.2,
          });
        });
      });

      it("writes a price of less than a coin in full, as the file does", async () => {
        const { on } = await started("prices");

        await on("first", async (page) => {
          const row = await open(page, swabs);

          await waitVisible(row.getByRole("button", { name: choose("0.0041"), exact: true }));
          expect(await row.locator(".c-price .money").allInnerTexts()).toEqual([
            "0.004",
            "0.004",
            "0.0041",
          ]);

          const shown = await row.locator(sellingPrice).inputValue();

          await openSheet(page);
          expect((await fileFrom(page, t)).lines[2]).toEqual([swabs, Number(shown)]);
        });
      });

      it("shows the other tab's price before accepting the retained draft", async () => {
        const { on } = await started("retry");
        await on("first", async (page) => {
          await openSheet(page);
          await on("second", async (other) => {
            const selling = (await open(other, gown)).locator(sellingPrice);
            await selling.fill("150");
            await selling.press("Enter");
            await expect.poll(() => total(other, bidTotal).innerText()).toBe("THB 1,056");
          });

          const box = page.locator(sellingPrice).first();
          await box.fill("175");
          await box.press("Enter");
          await waitVisible(page.getByText(t.priceSheet.nowSaved.replace("{currency}", "THB").replace("{amount}", "150")));
          expect(await box.inputValue()).toBe("175");
          await box.press("Enter");
          expect((await fileFrom(page, t)).lines[0]).toEqual([gown, 175]);
        });
      });

      it("makes no file of a selling price that the page did not show", async () => {
        const { address, on } = await started("changed");

        await on("first", async (page) => {
          await openSheet(page);

          await on("second", async (other) => {
            const selling = (await open(other, gown)).locator(sellingPrice);

            await selling.fill("150");
            await selling.press("Enter");
            await expect.poll(() => total(other, bidTotal).innerText()).toBe("THB 1,056");
          });

          let files = 0;

          page.on("download", () => (files += 1));
          await page.getByRole("button", { name: t.priceSheet.download, exact: true }).click();
          await waitVisible(page.getByText(t.priceSheet.changed, { exact: true }));
          expect(files).toBe(0);
          // The address says nothing of what anything costs.
          expect(new URL(page.url()).search).toMatch(/^\?shown=[0-9a-f]{16}&vat=7$/);

          await page.goto(address);
          await expect.poll(() => total(page, bidTotal).innerText()).toBe("THB 1,056");
          await openSheet(page);
          expect((await fileFrom(page, t)).net).toBe(1056.2);
        });
      });

      it("takes back the choice it names, and chooses what is chosen", async () => {
        const { cheap, dear, decidedOnGown, on } = await started("choice");
        const chosen = async () => (await decidedOnGown()).selectedQuoteId;

        await on("first", async (page) => {
          await open(page, gown);
          await on("second", async (other) => {
            await open(other, gown);
            await other.getByRole("button", { name: choose("85.00"), exact: true }).click();
            await expect.poll(chosen).toBe(dear);

            // Taken back here, where the first is still shown as chosen.
            await page
              .getByRole("button", { name: more(`${supplier} (THB 80.00)`), exact: true })
              .click();

            const menu = page.getByRole("dialog");
            const takeBack = menu.getByRole("button", {
              name: t.tenders.request.price.clear,
              exact: true,
            });

            await takeBack.click();
            await waitVisible(itemRow(page, gown).getByText(changed, { exact: true }));
            expect(await decidedOnGown()).toMatchObject({
              selectedQuoteId: dear,
              landedCostPerUnit: 85,
            });
            // The newest choice is on the page: this one is no longer it.
            await waitHidden(menu);
            await waitVisible(page.getByRole("button", { name: choose("80.00"), exact: true }));

            // Chosen here and then there, where it is not shown as chosen yet: it stays chosen.
            await page.getByRole("button", { name: choose("80.00"), exact: true }).click();
            await expect.poll(chosen).toBe(cheap);
            await other.getByRole("button", { name: choose("80.00"), exact: true }).click();
            await waitVisible(other.getByRole("button", { name: choose("85.00"), exact: true }));
            expect(await chosen()).toBe(cheap);
          });
        });
      });

      it("says that the choice was changed when the price is gone too", async () => {
        const { dear, decidedOnGown, on } = await started("gone");

        await on("first", async (page) => {
          await open(page, gown);
          await on("second", async (other) => {
            await open(other, gown);
            await other.getByRole("button", { name: choose("85.00"), exact: true }).click();
            await expect.poll(async () => (await decidedOnGown()).selectedQuoteId).toBe(dear);
            // While the page still has it as the chosen one, deleting it asks first.
            await waitVisible(other.getByRole("button", { name: choose("80.00"), exact: true }));
            await other
              .getByRole("button", { name: more(`${supplier} (THB 80.00)`), exact: true })
              .click();
            await other
              .getByRole("dialog")
              .getByRole("button", { name: t.quotes.delete, exact: true })
              .click();
            await expect.poll(async () => (await decidedOnGown()).quotes.length).toBe(1);
          });

          const item = itemRow(page, gown);
          const said = item.getByRole("alert").filter({ hasText: changed });

          await page
            .getByRole("button", { name: more(`${supplier} (THB 80.00)`), exact: true })
            .click();
          await page
            .getByRole("dialog")
            .getByRole("button", { name: t.tenders.request.price.clear, exact: true })
            .click();
          await waitVisible(said);
          await waitHidden(page.getByRole("dialog"));
          // One price is left, so its supplier's name is enough to tell it by.
          await waitVisible(item.getByRole("button", { name: more(supplier), exact: true }));
          await waitVisible(said);

          const place = (await said.boundingBox())!;

          expect(place.y).toBeGreaterThanOrEqual(0);
          expect(place.y + place.height).toBeLessThanOrEqual(viewport.height);
          expect(place.x).toBeGreaterThanOrEqual(0);
          expect(place.x + place.width).toBeLessThanOrEqual(viewport.width);
          // The keyboard goes on from the Item.
          await expect
            .poll(() => page.evaluate(() => document.activeElement?.textContent))
            .toBe(gown);
          expect((await decidedOnGown()).selectedQuoteId).toBe(dear);
        });
      });

      it("has no final cost or profit once a cost is gone", async () => {
        const { decidedOnGown, on } = await started("cost");

        await on("first", async (page) => {
          const row = await open(page, gown);

          await row
            .getByRole("button", { name: more(`${supplier} (THB 80.00)`), exact: true })
            .click();

          const menu = page.getByRole("dialog");
          const { ruleOut, ruleOutConfirm } = t.comparison.quote;

          await menu.getByRole("button", { name: ruleOut, exact: true }).click();
          await menu.getByRole("button", { name: ruleOutConfirm, exact: true }).click();
          await expect
            .poll(() => total(page, landedCost).innerText())
            .toBe(t.comparison.provisional);
          expect(await total(page, margin).innerText()).toBe(t.comparison.provisional);
          expect(await total(page, bidTotal).innerText()).toBe("THB 1,006");
          expect(await row.getByText(t.comparison.provisional, { exact: true }).count()).toBe(2);
          expect(await decidedOnGown()).toMatchObject({
            landedCostPerUnit: null,
            sellingPricePerUnit: 100,
          });
        });
      });
    });
  },
);
