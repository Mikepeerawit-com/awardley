import type { Browser } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import type { Locale } from "@/i18n/config";

import {
  escapeRegex,
  itemRow,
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
 * Journey 22 (English & Simplified Chinese):
 * Somebody adds a supplier, writes down from an item that they asked them, finds that on top of
 * the suppliers, adds the price from there, and is waiting for nobody any more.
 *
 * Breaks in the app that would turn this journey red:
 * - A supplier that is saved and not in the list beneath the panel.
 * - Who sells something like the item not being named while the supplier is empty.
 * - "I asked them" closing the panel, or the item no longer counting as one without a price.
 * - The price panel opening from the suppliers without the name, or with a price filled in.
 * - A mark left standing beside the price that answered it.
 */

const names: Record<Locale, Record<"client" | "item" | "unit" | "supplier" | "sells", string>> = {
  en: {
    client: "Siam Lamp Works",
    item: "Cutting blade, 150 mm",
    unit: "piece",
    supplier: "Thana Tools",
    sells: "Cutting tools, springs",
  },
  "zh-Hans": {
    client: "暹罗灯具厂",
    item: "切割刀片 150 毫米",
    unit: "件",
    supplier: "塔纳工具",
    sells: "切割刀片、弹簧",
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
  "Journey 22: a supplier is added, asked and gives a price (%s)",
  (locale) => {
    it("walks the full flow at 390×844", async () => {
      const t = messagesFor(locale);
      const words = t.suppliers;
      const data = names[locale];
      const said = (text: string) =>
        text.replace("{supplier}", data.supplier).replace("{item}", data.item);
      const { today, daysFromNow } = relativeDates();

      world = new JourneyWorld();
      const orgId = await world.createOrg("Sample Trading");
      const owner = await world.createMember(orgId, {
        name: "Mali Chen",
        emailPrefix: `j22-owner-${locale}`,
        locale,
      });
      const tender = await world.createTender(owner, {
        clientName: data.client,
        title: "Lamp line spare parts",
        dateReceived: today,
        internalQuoteDeadline: daysFromNow(4),
        clientSubmissionDeadline: daysFromNow(10),
        expectedDecisionDate: null,
        notes: null,
        items: [{ productName: data.item, description: null, quantity: 40, unit: data.unit }],
      });

      await world.assign(owner, tender.items[0].id, owner);

      await withPhoneSession(browser, `22-ask-a-supplier-${locale}`, async (page) => {
        const base = journeyBaseUrl();
        const suppliers = () =>
          page.getByRole("link", { name: words.title, exact: true }).filter({ visible: true }).click();
        const asked = page.getByRole("region", { name: new RegExp(escapeRegex(words.asked)) });
        const panel = pricePanel(page, t.quotes.addTitle);
        const supplier = panel.getByLabel(t.quotes.supplier, { exact: true });

        await signInInBrowser(page, base, { email: owner.email, password: owner.password, locale });

        // The supplier, with an ID that only the person can say is LINE's.
        await suppliers();
        await waitVisible(page.getByText(words.empty, { exact: true }));
        await page.getByRole("link", { name: words.add, exact: true }).filter({ visible: true }).click();

        const form = pricePanel(page, t.supplierDetails.addTitle);

        await form.getByLabel(t.supplierDetails.name, { exact: true }).fill(data.supplier);
        await form.getByLabel(t.supplierDetails.sells, { exact: true }).fill(data.sells);
        await form.getByLabel(t.supplierDetails.chat, { exact: true }).fill("@sample-ploy");
        await form.getByText(words.kind.line, { exact: true }).click();
        await form.getByRole("button", { name: t.supplierDetails.save, exact: true }).click();
        await waitHidden(form);
        await waitVisible(page.getByRole("link", { name: data.supplier, exact: true }));
        expect(await asked.count()).toBe(0);

        // Asked, from the item.
        await page.goto(`${base}/tenders/${tender.id}`);
        await itemRow(page, data.item)
          .getByRole("button", { name: t.tenders.request.key.addFor.replace("{number}", "1"), exact: true })
          .click();
        await waitVisible(panel.getByText("LINE @sample-ploy", { exact: true }));
        await panel.getByRole("button", { name: said(words.ask.pressFor), exact: true }).click();
        await waitVisible(panel.getByText(words.ask.today, { exact: true }));
        expect(await supplier.inputValue()).toBe("");
        await page.goBack();
        await waitHidden(panel);
        await waitVisible(itemRow(page, data.item).getByText(said(words.ask.rowToday), { exact: true }));
        // The next step is a price, as it was.
        await waitVisible(
          page
            .getByRole("region", { name: t.tenders.columns.next })
            .getByText(t.tenders.sourcing.source, { exact: true }),
        );

        // On top of the suppliers, and its price from there.
        await suppliers();
        await waitVisible(asked.getByText(data.item, { exact: true }));
        await asked.getByRole("button", { name: said(words.addPriceFor), exact: true }).click();
        await waitVisible(panel);
        expect(await supplier.inputValue()).toBe(data.supplier);

        const price = panel.getByRole("spinbutton").first();

        expect(await price.inputValue()).toBe("");
        await price.fill("185");
        await panel
          .getByRole("button", { name: t.quotes.saveAmount.replace("{amount}", "THB 185.00"), exact: true })
          .click();
        await waitHidden(panel);
        expect(new URL(page.url()).pathname).toBe("/suppliers");
        await waitHidden(asked);
        await waitVisible(page.getByText("THB 185.00", { exact: true }).filter({ visible: true }));

        await page.goto(`${base}/tenders/${tender.id}`);
        await waitVisible(itemRow(page, data.item));
        expect(await page.getByText(said(words.ask.rowToday), { exact: true }).count()).toBe(0);
      });
    });
  },
);
