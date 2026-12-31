import type { Browser, Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { createServiceClient } from "@/lib/supabase/service-client";

import {
  journeyBaseUrl,
  launchJourneyBrowser,
  messagesFor,
  signInInBrowser,
  waitVisible,
  withPhoneSession,
} from "./browser";
import { JourneyWorld, relativeDates } from "./fixtures";

/**
 * Journey 16 (English and Chinese, on a phone with a slow line, and without JavaScript):
 * The Owner fills in the client's answer on an Item somebody gave a price for.
 *
 * In the built app, because only there is the picker drawn by the server and not yet followed by
 * anything, and only there does a form post itself.
 *
 * Breaks in the app that would turn this journey red:
 * - An answer saved before the page could ask who is told, at once or once its scripts are there.
 * - The picker staying switched off when they are.
 * - No way to save an answer in a browser that runs none.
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

async function anItemWithAPrice(locale: "en" | "zh-Hans") {
  const { today, daysFromNow } = relativeDates();

  world = new JourneyWorld();

  const owner = await world.createMember(await world.createOrg("Larkfield Medical"), {
    name: "Mali Suksan",
    emailPrefix: "j16-owner",
    locale,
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

  await world.assign(owner, item.id, owner);
  await world.enterQuote(owner, {
    tenderItemId: item.id,
    supplierName: "Harborline MedTech",
    unitPrice: 12,
    quotedUnit: "box",
    leadTimeDays: null,
    matchType: "exact",
    alternativeProductName: null,
    detailNotes: null,
    quotedAt: today,
  });

  return { owner, itemId: item.id, address: `/tenders/${tender.id}?item=${item.id}` };
}

async function savedAnswer(itemId: string): Promise<string | null> {
  const { data, error } = await createServiceClient()
    .from("tender_items")
    .select("outcome")
    .eq("id", itemId)
    .single();

  if (error) throw error;

  return data.outcome;
}

/** Everything a hand could do to the picker before it is ready. */
async function answerTooEarly(page: Page): Promise<void> {
  await page.evaluate(() => {
    const select = document.querySelector<HTMLSelectElement>("select[name=outcome]")!;

    // As a choice made by hand, where the picker can be used.
    if (!select.disabled) select.value = "lost";
    select.form!.querySelector<HTMLElement>("[type=submit]")!.focus();
  });
  await page.keyboard.press("Enter");
  await page.evaluate(() =>
    document
      .querySelector<HTMLSelectElement>("select[name=outcome]")!
      .form!.querySelector<HTMLElement>("[type=submit]")!
      .click(),
  );
}

describe.each(["en", "zh-Hans"] as const)("Journey 16: the client's answer, in %s", (locale) => {
  const t = messagesFor(locale);

  it("is asked about and not saved when it is given before the page is ready", async () => {
    const { owner, itemId, address } = await anItemWithAPrice(locale);

    await withPhoneSession(browser, `16-answer-on-a-slow-line-${locale}`, async (page) => {
      await signInInBrowser(page, journeyBaseUrl(), owner);

      const arrived = Promise.withResolvers<void>();
      let held = 0;

      await page.route(/\/_next\/static\/.*\.js/, async (route) => {
        held++;
        await arrived.promise;
        await route.fallback();
      });
      await page.goto(new URL(address, journeyBaseUrl()).href, { waitUntil: "commit" });

      const picker = page.locator("select[name=outcome]");

      await picker.waitFor({ state: "attached" });
      expect(held).toBeGreaterThan(0);
      expect(await picker.isDisabled()).toBe(true);
      await answerTooEarly(page);
      expect(page.url()).toBe(new URL(address, journeyBaseUrl()).href);

      arrived.resolve();
      await expect.poll(() => picker.isEnabled(), { timeout: 15_000 }).toBe(true);
      expect(await savedAnswer(itemId)).toBeNull();

      await picker.selectOption("lost");

      const confirm = page.getByRole("button", { name: t.tenders.outcome.mark.lost, exact: true });

      await waitVisible(confirm);
      expect(await savedAnswer(itemId)).toBeNull();
      await confirm.click();
      await expect.poll(() => savedAnswer(itemId), { timeout: 15_000 }).toBe("lost");
    });
  });

  it("can be saved in a browser that runs no JavaScript", async () => {
    const { owner, itemId, address } = await anItemWithAPrice(locale);

    await withPhoneSession(browser, `16-answer-without-scripts-${locale}`, async (page, context) => {
      await signInInBrowser(page, journeyBaseUrl(), owner);

      const plain = await browser.newContext({
        javaScriptEnabled: false,
        storageState: await context.storageState(),
        viewport: { width: 390, height: 844 },
      });

      try {
        const still = await plain.newPage();

        await still.goto(new URL(address, journeyBaseUrl()).href);

        // The page is sent in parts, and it takes a script to show them: without one they stay in
        // a hidden box, all over the app. Shown here by hand, for the form that is in it.
        await still.evaluate(() => {
          for (const part of document.querySelectorAll<HTMLElement>("[hidden][id^='S:']")) {
            part.hidden = false;
          }
        });

        // One picker and not two: the one that needs scripts is out of the way.
        const picker = still.locator("select[name=outcome]").filter({ visible: true });

        await expect.poll(() => picker.count()).toBe(1);
        await picker.selectOption("won");
        await picker
          .locator("xpath=ancestor::form")
          .getByRole("button", { name: t.tenders.outcome.save, exact: true })
          .click();
        await expect.poll(() => savedAnswer(itemId), { timeout: 15_000 }).toBe("won");
      } finally {
        await plain.close();
      }
    });
  });
});
