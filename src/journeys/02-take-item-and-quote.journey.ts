import type { Browser } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import type { Locale } from "@/i18n/config";

import {
  escapeRegex,
  goBack,
  itemRow,
  journeyBaseUrl,
  launchJourneyBrowser,
  messagesFor,
  openListTools,
  signInInBrowser,
  waitVisible,
  withPhoneSession,
} from "./browser";
import { JourneyWorld, relativeDates } from "./fixtures";

/**
 * Journey 2 (English & Simplified Chinese):
 * Take an Item, enter a Quote with a supplier and price, correct it, and see it on the Item.
 *
 * Breaks in the app that would turn this journey red:
 * - Self-assignment (`addAssigneeAction` / "Add me") failing to enrol the colleague or
 *   reveal the Quote form on the Item sourcing screen.
 * - `createQuoteAction` failing to persist or revalidate the entered supplier and price.
 * - The "Edit" link or `updateQuoteAction` failing to save the corrected price, failing
 *   to redirect back to the Item sourcing screen, or leaving the old price visible.
 * - The page of the client request failing to show the corrected Quote on the Item.
 */

const fixturesByLocale: Record<
  Locale,
  {
    orgName: string;
    ownerName: string;
    assigneeName: string;
    clientName: string;
    title: string;
    productName: string;
    unit: string;
    supplierName: string;
    oneOwnQuoteHeading: string;
  }
> = {
  en: {
    orgName: "Bramble Trade Co",
    ownerName: "Suda Chai",
    assigneeName: "Ploy Rattana",
    clientName: "Riverstone Medical Center",
    title: "Emergency room dressings",
    productName: "Sterile gauze swabs",
    unit: "pack of 100",
    supplierName: "Harborline MedTech",
    oneOwnQuoteHeading: "1 price from you",
  },
  "zh-Hans": {
    orgName: "荆棘商贸有限公司",
    ownerName: "周晴",
    assigneeName: "陈伟",
    clientName: "河石医疗中心",
    title: "急诊敷料采购",
    productName: "无菌纱布片",
    unit: "100 片/包",
    supplierName: "港湾医疗器械",
    oneOwnQuoteHeading: "你填写的 1 个价格",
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
  "Journey 2: take an Item, enter a Quote, correct it, and see it on the Item (%s)",
  (locale) => {
    it("walks the full flow at 390×844", async () => {
      const t = messagesFor(locale);
      const data = fixturesByLocale[locale];
      const { today, daysFromNow } = relativeDates();

      world = new JourneyWorld();
      const orgId = await world.createOrg(data.orgName);
      const owner = await world.createMember(orgId, {
        name: data.ownerName,
        emailPrefix: `j2-owner-${locale}`,
        locale,
      });
      const assignee = await world.createMember(orgId, {
        name: data.assigneeName,
        emailPrefix: `j2-assignee-${locale}`,
        locale,
      });

      await world.createTender(owner, {
        clientName: data.clientName,
        title: data.title,
        dateReceived: today,
        internalQuoteDeadline: daysFromNow(5),
        clientSubmissionDeadline: daysFromNow(12),
        expectedDecisionDate: null,
        notes: null,
        items: [
          {
            productName: data.productName,
            description: null,
            quantity: 300,
            unit: data.unit,
          },
        ],
      });

      await withPhoneSession(browser, `02-take-item-and-quote-${locale}`, async (page) => {
        await signInInBrowser(page, journeyBaseUrl(), {
          email: assignee.email,
          password: assignee.password,
          locale,
        });

        // Not yet assigned, so the Tender is under Everything rather than Mine.
        await (await openListTools(page, t))
          .getByRole("link", { name: t.tenders.filter.everything })
          .click();
        const tenderRow = page.getByRole("link", {
          name: new RegExp(escapeRegex(data.clientName)),
        });

        await waitVisible(tenderRow);
        await tenderRow.click();

        await waitVisible(page.getByRole("heading", { level: 1, name: data.clientName }));
        // Not one of the people finding its price: the row says "Add me", and opened it says "Add price".
        await waitVisible(
          itemRow(page, data.productName).getByRole("button", { name: t.tenders.assignees.addMe }),
        );
        await page.getByRole("link", { name: t.tenders.sourcing.source }).click();

        // Take the Item by enrolling as an Assignee; only then does the Quote form appear.
        await waitVisible(page.getByText(t.quotes.notAssignee));
        await page.getByRole("button", { name: t.tenders.assignees.addMe }).click();
        await waitVisible(page.getByRole("heading", { level: 2, name: t.quotes.add }));

        // Enter a Quote in the Tender's Reporting Currency (THB — no FX call).
        // Verify the currency defaults to THB before submitting so a default-currency
        // regression is caught here rather than hitting Frankfurter.
        await expect
          .poll(() => page.getByLabel(t.quotes.currency).inputValue())
          .toBe("THB");
        await page.getByLabel(t.quotes.supplier).fill(data.supplierName);
        await page.getByLabel(t.quotes.unitPrice).fill("145");
        await page.getByRole("button", { name: t.quotes.save }).click();

        await waitVisible(page.getByRole("status").filter({ hasText: t.quotes.saved }));
        await waitVisible(
          page.getByRole("heading", { level: 2, name: data.oneOwnQuoteHeading }),
        );
        await waitVisible(page.getByText(data.supplierName).first());
        await waitVisible(page.getByText(/145\.00/).first());

        // Correct the Quote from 145 to 132.
        await page.getByRole("button", { name: t.quotes.edit }).click();
        await waitVisible(
          page.getByRole("navigation", { name: t.nav.here }).getByText(t.quotes.editTitle),
        );

        await page.getByLabel(t.quotes.unitPrice).fill("132");
        await page.getByRole("button", { name: t.quotes.saveCorrection }).click();

        // Back on the Item sourcing screen: corrected price is shown, old price is gone.
        await waitVisible(page.getByRole("heading", { level: 2, name: t.quotes.add }));
        await waitVisible(page.getByText(data.supplierName).first());
        await waitVisible(page.getByText(/132\.00/).first());
        expect(await page.getByText(/145\.00/).count()).toBe(0);

        // Return to the Tender detail and confirm the Item shows the corrected Quote.
        await goBack(page, t);
        await waitVisible(page.getByRole("heading", { level: 1, name: data.clientName }));
        await waitVisible(page.getByText(data.supplierName).first());
        await waitVisible(page.getByText(/132\.00/).first());
        expect(await page.getByText(/145\.00/).count()).toBe(0);
      });
    });
  },
);
