import { readFile } from "node:fs/promises";

import type { Browser } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import type { Locale } from "@/i18n/config";
import { setItemOutcome } from "@/lib/tenders/tenders";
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
 * Journey 19 (English & Simplified Chinese):
 * The Owner orders the won items from their suppliers: changes a price, looks at the page the
 * supplier gets, marks it as sent and finds it again on the request.
 *
 * Breaks in the app that would turn this journey red:
 * - The next step not leading to the order, or a supplier that is ordered from still offered.
 * - A changed price that is not on the page, or not said beside what was offered.
 * - The client, the request or a selling price in what the supplier gets.
 * - No word of the client's name in a note to the supplier.
 * - "Mark as sent" leaving the order open to change.
 * - A draft that can't be deleted, or that takes its items with it.
 *
 *   gloves  20 × 185.00 = 3,700.00
 *   masks   30 ×  92.00 = 2,760.00, offered at 95.00
 *   6,460.00, VAT 7% 452.20, in all 6,912.20
 */

const names: Record<
  Locale,
  Record<"client" | "gloves" | "masks" | "caps" | "unit" | "supplier" | "other" | "legal", string>
> = {
  en: {
    client: "Fernhill Community Hospital",
    gloves: "Nitrile gloves",
    masks: "Face masks",
    caps: "Bouffant caps",
    unit: "box",
    supplier: "Marlowe Textiles",
    other: "Harrow Supplies",
    legal: "Marlowe Textiles Co., Ltd.",
  },
  "zh-Hans": {
    client: "蕨山社区医院",
    gloves: "丁腈手套",
    masks: "医用口罩",
    caps: "一次性圆帽",
    unit: "盒",
    supplier: "马洛纺织",
    other: "哈罗用品",
    legal: "马洛纺织有限公司",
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
  "Journey 19: the Owner orders the won items and marks the order as sent (%s)",
  (locale) => {
    it("walks the full flow at 390×844", async () => {
      const t = messagesFor(locale);
      const words = t.purchaseOrder;
      const shared = t.quotation;
      const data = names[locale];
      const { today, daysFromNow } = relativeDates();

      world = new JourneyWorld();
      orgId = await world.createOrg("Osprey Medical Trading");

      const owner = await world.createMember(orgId, {
        name: "Anong Phrommin",
        emailPrefix: `j19-owner-${locale}`,
        locale,
      });
      const wanted = [
        [data.gloves, 20, data.supplier, 185],
        [data.masks, 30, data.supplier, 95],
        [data.caps, 3, data.other, 40],
      ] as const;
      const tender = await world.createTender(owner, {
        clientName: data.client,
        title: "Consumables",
        dateReceived: today,
        internalQuoteDeadline: daysFromNow(4),
        clientSubmissionDeadline: daysFromNow(10),
        expectedDecisionDate: null,
        notes: null,
        items: wanted.map(([productName, quantity]) => ({
          productName,
          description: null,
          quantity,
          unit: data.unit,
        })),
      });
      const store = await world.signedInStore(owner);

      for (const [index, [, , supplierName, unitPrice]] of wanted.entries()) {
        const tenderItemId = tender.items[index].id;

        await world.assign(owner, tenderItemId, owner);

        const quoteId = await world.enterQuote(owner, {
          tenderItemId,
          supplierName,
          unitPrice,
          quotedUnit: data.unit,
          leadTimeDays: 12,
          matchType: "exact",
          alternativeProductName: null,
          detailNotes: null,
          quotedAt: today,
        });

        await world.selectAndPrice(owner, {
          tenderItemId,
          quoteId,
          landedCostPerUnit: 333.3,
          sellingPricePerUnit: 777.7,
        });
        await setItemOutcome(
          { itemId: tenderItemId, outcome: "won", decidedAt: new Date(`${today}T05:00:00Z`) },
          store,
        );
      }

      const orderFrom = (supplier: string) => words.orderFrom.replace("{supplier}", supplier);

      await withPhoneSession(browser, `19-order-the-won-items-${locale}`, async (page) => {
        await signInInBrowser(page, journeyBaseUrl(), {
          email: owner.email,
          password: owner.password,
          locale,
        });
        await page.goto(`${journeyBaseUrl()}/tenders/${tender.id}`);

        const toOrder = page.getByRole("region", { name: words.toOrder });

        await waitVisible(toOrder.getByText(/THB 6,550\.00/));
        await waitVisible(toOrder.getByText(data.other, { exact: true }));
        await page.getByRole("link", { name: orderFrom(data.supplier), exact: true }).first().click();

        await waitVisible(page.getByRole("heading", { level: 1, name: words.title }));
        await waitVisible(page.getByText(shared.numberLater, { exact: true }));

        // Typed once, and then on the page.
        await page.getByRole("button", { name: shared.change, exact: true }).click();
        await page.getByLabel(t.supplierDetails.legalName, { exact: true }).fill(data.legal);
        await page.getByRole("button", { name: t.supplierDetails.save, exact: true }).click();
        // Under the panel the page is out of reach: it is back once its buttons are.
        await waitVisible(page.getByRole("button", { name: shared.change, exact: true }));
        await waitVisible(page.getByText(data.legal, { exact: true }).first());

        await page.getByLabel(shared.priceEach, { exact: true }).nth(1).fill("92");
        await waitVisible(page.getByText(words.theyOffered.replace("{price}", "95.00")));
        await page.getByLabel(words.note, { exact: true }).fill(`For ${data.client}`);
        await waitVisible(page.getByText(words.namesTheClient, { exact: true }));
        await page.getByLabel(words.note, { exact: true }).fill("ชำระเงินภายใน 30 วัน");
        expect(await page.getByText(words.namesTheClient, { exact: true }).count()).toBe(0);
        await waitVisible(page.getByText("THB 6,912.20", { exact: true }));

        await page.getByRole("button", { name: shared.see, exact: true }).click();

        const paper = page.getByRole("region", { name: words.page }).first();

        await waitVisible(paper.getByText("หกพันเก้าร้อยสิบสองบาทยี่สิบสตางค์").first());
        await page.getByRole("button", { name: shared.hide, exact: true }).click();

        const coming = page.waitForEvent("download");

        await page.getByRole("button", { name: shared.download, exact: true }).click();

        const file = await coming;
        const [said] = pdfPages(await readFile(await file.path()));

        expect(file.suggestedFilename()).toMatch(/^PO\d{12}\.pdf$/);
        for (const word of [data.legal, data.gloves, data.masks, "92.00", "6,912.20 บาท"]) {
          expect(said).toContain(word);
        }
        for (const word of [data.client, tender.reference, "Consumables", "777.7", "333.3", "95.00"]) {
          expect(said).not.toContain(word);
        }

        await page.getByRole("button", { name: words.send, exact: true }).click();
        await waitVisible(page.getByText(words.kept, { exact: true }));
        expect(await page.getByLabel(words.note, { exact: true }).count()).toBe(0);

        const number = await page
          .getByText(/^PO\d{12}$/)
          .first()
          .innerText();

        // The request offers the other supplier alone, and leads back to this one.
        await page.goto(`${journeyBaseUrl()}/tenders/${tender.id}`);
        await waitVisible(toOrder.getByText(data.other, { exact: true }));
        expect(await toOrder.getByText(data.supplier, { exact: true }).count()).toBe(0);
        await waitVisible(
          page.getByRole("link", { name: new RegExp(escapeRegex(orderFrom(data.other))) }).first(),
        );

        // A draft for them is deleted as it was just typed, and they are still to be ordered from.
        await page
          .getByRole("link", { name: new RegExp(escapeRegex(orderFrom(data.other))) })
          .first()
          .click();
        await page.getByLabel(shared.priceEach, { exact: true }).fill("41");
        await page.getByLabel(words.note, { exact: true }).fill("ส่งช่วงเช้า");
        await page.getByText(shared.more, { exact: true }).click();
        await page.getByRole("button", { name: shared.delete, exact: true }).click();
        await page.waitForURL(`${journeyBaseUrl()}/tenders/${tender.id}`);
        await waitVisible(toOrder.getByText(data.other, { exact: true }));
        await waitVisible(toOrder.getByText(/THB 120\.00/));
        await page.getByRole("link", { name: number, exact: true }).click();
        await waitVisible(page.getByText(words.kept, { exact: true }));
        await waitVisible(page.getByText("THB 6,912.20", { exact: true }));
      });
    });
  },
);
