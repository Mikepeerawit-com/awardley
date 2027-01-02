import { readFile } from "node:fs/promises";

import type { Browser } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import type { Locale } from "@/i18n/config";
import { selectQuote } from "@/lib/comparison/sheet";
import { pdfPages } from "@/test/pdf-text";
import { clearPapers } from "@/test/quotation-org";

import {
  escapeRegex,
  journeyBaseUrl,
  launchJourneyBrowser,
  messagesFor,
  signInInBrowser,
  waitVisible,
  withPhoneSession,
} from "./browser";
import { JourneyWorld, relativeDates } from "./fixtures";

/**
 * Journey 18 (English & Simplified Chinese):
 * The Owner makes a quotation from the request, gives a discount, looks at the page the client
 * gets, marks it as sent and finds it again on the request.
 *
 * Breaks in the app that would turn this journey red:
 * - The next step not leading to the quotation, or the request not leading back to it.
 * - An Item without a selling price on the quotation, or left off without a word.
 * - A wrong amount, or an amount on the page that is not the one beside the form.
 * - A supplier on the page the client gets, or in the PDF, or a PDF without its fonts.
 * - "Mark as sent" leaving the quotation open to change, or the request not yet sent.
 *
 *   gloves  10 × 250.00 = 2,500.00
 *   masks    4 × 125.50 =   502.00
 *   less 2.00 = 3,000.00, VAT 7% 210.00, in all 3,210.00
 */

const names: Record<
  Locale,
  {
    client: string;
    gloves: string;
    masks: string;
    caps: string;
    unit: string;
    supplier: string;
  }
> = {
  en: {
    client: "Fernhill Community Hospital",
    gloves: "Nitrile gloves",
    masks: "Face masks",
    caps: "Bouffant caps",
    unit: "box",
    supplier: "Marlowe Textiles",
  },
  "zh-Hans": {
    client: "蕨山社区医院",
    gloves: "丁腈手套",
    masks: "医用口罩",
    caps: "一次性圆帽",
    unit: "盒",
    supplier: "马洛纺织",
  },
};

let browser: Browser;
let world: JourneyWorld;
let orgId: string | undefined;

beforeAll(async () => {
  browser = await launchJourneyBrowser();
});

afterEach(async () => {
  if (orgId) await clearPapers([orgId]);
  orgId = undefined;
  await world?.cleanup();
});

afterAll(async () => {
  await browser?.close();
});

describe.each<Locale>(["en", "zh-Hans"])(
  "Journey 18: the Owner makes a quotation and marks it as sent (%s)",
  (locale) => {
    it("walks the full flow at 390×844", async () => {
      const t = messagesFor(locale);
      const words = t.quotation;
      const data = names[locale];
      const { today, daysFromNow } = relativeDates();

      world = new JourneyWorld();
      orgId = await world.createOrg("Osprey Medical Trading");

      const owner = await world.createMember(orgId, {
        name: "Anong Phrommin",
        emailPrefix: `j18-owner-${locale}`,
        locale,
      });
      const tender = await world.createTender(owner, {
        clientName: data.client,
        title: "Consumables",
        dateReceived: today,
        internalQuoteDeadline: daysFromNow(4),
        clientSubmissionDeadline: daysFromNow(10),
        expectedDecisionDate: null,
        notes: null,
        items: [
          [data.gloves, 10],
          [data.masks, 4],
          [data.caps, 3],
        ].map(([productName, quantity]) => ({
          productName: String(productName),
          description: null,
          quantity: Number(quantity),
          unit: data.unit,
        })),
      });

      for (const [index, sellingPricePerUnit] of [250, 125.5, null].entries()) {
        const tenderItemId = tender.items[index].id;

        await world.assign(owner, tenderItemId, owner);

        const quoteId = await world.enterQuote(owner, {
          tenderItemId,
          supplierName: data.supplier,
          unitPrice: 77.7,
          quotedUnit: data.unit,
          leadTimeDays: 12,
          matchType: "exact",
          alternativeProductName: null,
          detailNotes: null,
          quotedAt: today,
        });

        if (sellingPricePerUnit === null) {
          await selectQuote({ tenderItemId, quoteId }, await world.signedInStore(owner));
        } else {
          await world.selectAndPrice(owner, {
            tenderItemId,
            quoteId,
            landedCostPerUnit: 88.8,
            sellingPricePerUnit,
          });
        }
      }

      await withPhoneSession(browser, `18-make-a-quotation-${locale}`, async (page) => {
        await signInInBrowser(page, journeyBaseUrl(), {
          email: owner.email,
          password: owner.password,
          locale,
        });
        await page.getByRole("link", { name: new RegExp(escapeRegex(data.client)) }).click();
        await waitVisible(page.getByText(t.tenders.request.step.priceSheet, { exact: true }));
        await page.getByRole("link", { name: words.make, exact: true }).click();

        await waitVisible(page.getByRole("heading", { level: 1, name: words.title }));
        await waitVisible(page.getByText(words.numberLater, { exact: true }));
        // The one without a selling price is named, and is no line of the quotation.
        await waitVisible(page.getByRole("paragraph").filter({ hasText: data.caps }));
        expect(await page.getByRole("listitem").filter({ hasText: data.caps }).count()).toBe(0);

        await page.getByLabel(words.discount.replace("{currency}", "THB")).fill("2");
        await page.getByLabel(words.note, { exact: true }).focus();
        await waitVisible(page.getByText("THB 3,210.00", { exact: true }));

        await page.getByRole("button", { name: words.see, exact: true }).click();

        const paper = page.getByRole("region", { name: words.page }).first();

        await waitVisible(paper.getByText("3,210.00").first());
        await waitVisible(paper.getByText("สามพันสองร้อยสิบบาทถ้วน").first());
        expect(await paper.innerText()).not.toContain(data.supplier);
        await page.getByRole("button", { name: words.hide, exact: true }).click();

        const coming = page.waitForEvent("download");

        await page.getByRole("button", { name: words.download, exact: true }).click();

        const file = await coming;
        const [said] = pdfPages(await readFile(await file.path()));

        expect(file.suggestedFilename()).toMatch(/^QT\d{12}\.pdf$/);
        for (const word of [data.client, data.gloves, data.masks, "3,210.00 บาท"]) {
          expect(said).toContain(word);
        }
        for (const word of [data.supplier, data.caps]) expect(said).not.toContain(word);

        await page.getByRole("button", { name: words.send, exact: true }).click();
        await waitVisible(page.getByText(words.kept, { exact: true }));
        expect(await page.getByLabel(words.note, { exact: true }).count()).toBe(0);

        const number = await page
          .getByText(/^QT\d{12}$/)
          .first()
          .innerText();

        // The request says it was sent, and leads back to it.
        await page.goto(`${journeyBaseUrl()}/tenders/${tender.id}`);
        await page.getByRole("link", { name: `${words.title} ${number}`, exact: true }).click();
        await waitVisible(page.getByText(words.kept, { exact: true }));
        await waitVisible(page.getByText("THB 3,210.00", { exact: true }));
      });
    });
  },
);
