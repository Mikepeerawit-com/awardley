import type { Browser, Locator, Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  journeyBaseUrl,
  launchJourneyBrowser,
  messagesFor,
  pricePanel,
  signInInBrowser,
  waitHidden,
  waitVisible,
  withPhoneSession,
} from "./browser";
import { JourneyWorld, relativeDates } from "./fixtures";

/**
 * Journey 13 (English, on a phone with a slow line):
 * Follow a reminder to a price, fill it in before the page's scripts have arrived, and find
 * stored what was on the screen.
 *
 * In the built app, because only there is the form drawn by the server, usable, and not yet
 * followed by anything.
 *
 * Breaks in the app that would turn this journey red:
 * - The currency picked by then being posted as the one the form began with.
 * - The button or the unit in the label going on saying what the form began with.
 * - A field going back to what was stored when the page takes the form over.
 * - A press or Enter before then sending anything, at once or once the page is ready.
 * - The keyboard being taken to another field, or to none, as the page becomes ready.
 * - Save or the photos staying switched off when it is.
 */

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

/** Opens a page whose scripts wait until they are let through. */
async function openSlowly(page: Page, path: string): Promise<() => Promise<void>> {
  const arrived = Promise.withResolvers<void>();
  const scripts = /\/_next\/static\/.*\.js/;
  let held = 0;

  await page.route(scripts, async (route) => {
    held++;
    await arrived.promise;
    await route.fallback();
  });
  await page.goto(new URL(path, journeyBaseUrl()).href, { waitUntil: "commit" });

  return async () => {
    expect(held).toBeGreaterThan(0);
    arrived.resolve();
  };
}

/** Save, and Enter in a field, while Save is still switched off. */
async function pressTooEarly(page: Page, panel: Locator): Promise<void> {
  const address = page.url();

  expect(await panel.locator("[type=submit]").isDisabled()).toBe(true);
  await panel.locator("[type=submit]").click({ force: true });
  await panel.locator("[name=unitPrice]").press("Enter");
  expect(page.url()).toBe(address);
}

describe("Journey 13: a price filled in before the page is ready", () => {
  it("stores what was on the screen, for a new price and for a corrected one", async () => {
    const t = messagesFor("en");
    const { today, daysFromNow } = relativeDates();

    world = new JourneyWorld();
    await world.knowRates();

    const owner = await world.createMember(await world.createOrg("Larkfield Medical"), {
      name: "Mali Suksan",
      emailPrefix: "j13-owner",
      locale: "en",
    });
    const tender = await world.createTender(owner, {
      clientName: "Riverstone Clinic",
      title: "Dressings",
      dateReceived: today,
      internalQuoteDeadline: daysFromNow(3),
      clientSubmissionDeadline: daysFromNow(9),
      expectedDecisionDate: null,
      notes: null,
      items: [{ productName: "Gauze", description: null, quantity: 10, unit: "box" }],
    });
    const [item] = tender.items;
    const address = `/tenders/${tender.id}/items/${item.id}/quote`;

    await world.assign(owner, item.id, owner);

    await withPhoneSession(browser, "13-price-on-a-slow-line", async (page) => {
      await signInInBrowser(page, journeyBaseUrl(), {
        email: owner.email,
        password: owner.password,
      });

      // A new price, in yuan, all of it filled in early.
      const letAddingThrough = await openSlowly(page, address);
      const adding = pricePanel(page, t.quotes.addTitle);

      await waitVisible(adding.locator("[name=unitPrice]"));
      await adding.locator("[name=supplierName]").fill("Harborline MedTech");
      await adding.locator("[name=unitPrice]").fill("123");
      await adding.getByRole("radio", { name: /CNY/ }).check();
      await adding.locator("summary").click();
      await adding.locator("[name=detailNotes]").fill("Ring before noon");
      expect(await adding.locator("[type=submit]").textContent()).toBe("Save price");
      await pressTooEarly(page, adding);
      expect(await adding.locator("[type=file]").first().isDisabled()).toBe(true);

      await letAddingThrough();
      await adding.getByRole("button", { name: "Save CNY 123.00", exact: true }).click();
      await waitHidden(adding);

      const [added, ...others] = await world.savedPrices(item.id);

      expect(others).toEqual([]);
      expect(added).toMatchObject({
        unitPrice: 123,
        currency: "CNY",
        quotedUnit: "box",
        note: "Ring before noon",
      });
      // Converted, and not taken for baht.
      expect(added.converted).toBeGreaterThan(123);

      // Correcting it, with the page becoming ready between two digits of the price.
      const correcting = pricePanel(page, t.quotes.editTitle);
      const letCorrectingThrough = await openSlowly(page, `${address}/${added.id}/edit`);

      await waitVisible(correcting.locator("[name=unitPrice]"));
      await correcting.locator("summary").click();
      await correcting.locator("[name=quotedUnit]").fill("carton");
      await correcting.locator("[name=detailNotes]").fill("Ring after four");
      await correcting.locator("[name=unitPrice]").fill("");
      await page.keyboard.type("13");
      await letCorrectingThrough();
      await waitVisible(correcting.getByRole("button", { name: "Save CNY 13.00", exact: true }));
      await waitVisible(correcting.getByLabel("Price for one carton", { exact: true }));
      // Whatever the page does as it becomes ready, it has done by then.
      await page.waitForTimeout(500);
      await page.keyboard.type("0");
      expect(await correcting.locator("[name=supplierName]").inputValue()).toBe(
        "Harborline MedTech",
      );
      await correcting.getByRole("button", { name: "Save CNY 130.00", exact: true }).click();
      await waitHidden(correcting);
      expect(await world.savedPrices(item.id)).toMatchObject([
        {
          id: added.id,
          unitPrice: 130,
          currency: "CNY",
          quotedUnit: "carton",
          note: "Ring after four",
        },
      ]);

      // And once more, pressing it before that too.
      const letPressThrough = await openSlowly(page, `${address}/${added.id}/edit`);

      await waitVisible(correcting.locator("[name=unitPrice]"));
      await correcting.locator("[name=unitPrice]").fill("140");
      await pressTooEarly(page, correcting);
      await letPressThrough();
      await waitVisible(correcting.getByRole("button", { name: "Save CNY 140.00", exact: true }));
      // Nothing was kept from it: the price is saved when Save is pressed, and not before.
      await page.waitForTimeout(500);
      expect(await world.savedPrices(item.id)).toMatchObject([{ unitPrice: 130 }]);
      await correcting.getByRole("button", { name: "Save CNY 140.00", exact: true }).click();
      await waitHidden(correcting);
      expect(await world.savedPrices(item.id)).toMatchObject([
        { id: added.id, unitPrice: 140, currency: "CNY", quotedUnit: "carton" },
      ]);
    });
  });
});
