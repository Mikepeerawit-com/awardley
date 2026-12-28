import type { Browser } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import type { Locale } from "@/i18n/config";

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
 * Journey 1 (English & Simplified Chinese):
 * Sign in, record a Tender with two Items, and find it on the worklist.
 *
 * Breaks in the app that would turn this journey red:
 * - Sign-in failing to set the session cookie or redirect to `/tenders`.
 * - `/tenders/new` misreading or dropping either typed line, letting the Tender be recorded
 *   while a line still has no unit, or refusing valid dates/quantities.
 * - The Tender detail screen failing to display both saved Items after redirect.
 * - `listWorklist` or the default `Mine` view failing to include a newly created Tender
 *   under the `Not started` group with the two-Item count.
 *
 * Accessibility / role-locator note (not changed in the app):
 * - Navigation controls wrapped in `<Button nativeButton={false} render={<Link />} />`
 *   (such as `Record a tender` and `Back`) receive `role="button"` from Base UI rather
 *   than `role="link"`.
 */

const fixturesByLocale: Record<
  Locale,
  {
    orgName: string;
    ownerName: string;
    clientName: string;
    title: string;
    item1: { product: string; quantity: string; unit: string };
    item2: { product: string; quantity: string; unit: string };
    /** What is typed: the first line leaves out its unit, which has to be asked for. */
    typedList: string;
    twoItemsFound: string;
    oneLineNeedsALook: string;
    quantified: [string, string];
    twoItemsText: string;
  }
> = {
  en: {
    orgName: "Kestrel Medical Supply",
    ownerName: "Niran Saelim",
    clientName: "Northbay Medical Clinic",
    title: "Ward consumables Q4",
    item1: { product: "Nitrile examination gloves", quantity: "500", unit: "box of 50" },
    item2: { product: "Three-ply surgical masks", quantity: "2000", unit: "piece" },
    typedList: "Nitrile examination gloves, 500\nThree-ply surgical masks, 2000 piece",
    twoItemsFound: "2 items found",
    oneLineNeedsALook: "1 line needs a look",
    quantified: ["500 × box of 50", "2,000 × piece"],
    twoItemsText: "2 items",
  },
  "zh-Hans": {
    orgName: "隼翼医疗贸易",
    ownerName: "林梅",
    clientName: "北湾医疗诊所",
    title: "第四季度病房耗材",
    item1: { product: "丁腈检查手套", quantity: "500", unit: "50 支/盒" },
    item2: { product: "三层医用外科口罩", quantity: "2000", unit: "个" },
    typedList: "丁腈检查手套，500\n三层医用外科口罩，2000 个",
    twoItemsFound: "找到 2 个产品项",
    oneLineNeedsALook: "1 行需要检查",
    quantified: ["500 × 50 支/盒", "2,000 × 个"],
    twoItemsText: "2 个产品项",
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
  "Journey 1: sign in, record a Tender with two Items, find it on the worklist (%s)",
  (locale) => {
    it("walks the full flow at 390×844", async () => {
      const t = messagesFor(locale);
      const data = fixturesByLocale[locale];
      const { today, daysFromNow } = relativeDates();

      world = new JourneyWorld();
      const orgId = await world.createOrg(data.orgName);
      const owner = await world.createMember(orgId, {
        name: data.ownerName,
        emailPrefix: `j1-owner-${locale}`,
        locale,
      });

      await withPhoneSession(browser, `01-record-tender-${locale}`, async (page) => {
        await signInInBrowser(page, journeyBaseUrl(), {
          email: owner.email,
          password: owner.password,
          locale,
        });

        await page.getByRole("button", { name: t.tenders.record }).click();
        await waitVisible(
          page.getByRole("heading", { level: 1, name: t.tenders.record }),
        );

        // Both Items typed into the one box, then read.
        await page.getByLabel(t.tenders.list.label, { exact: true }).fill(data.typedList);
        await page.getByRole("button", { name: t.tenders.list.read }).click();
        await waitVisible(page.getByText(data.twoItemsFound, { exact: true }));
        await waitVisible(page.getByText(data.oneLineNeedsALook, { exact: true }));
        await waitVisible(page.getByText(t.tenders.list.problem.no_unit));

        await page.getByLabel(t.tenders.client, { exact: true }).fill(data.clientName);
        await page
          .getByLabel(t.tenders.clientSubmissionDeadline, { exact: true })
          .fill(daysFromNow(12));

        // The rest is filled in already and kept behind More; every field is still the
        // member's to say.
        await page.getByRole("heading", { name: t.tenders.list.more, exact: true }).click();
        await page.getByLabel(t.tenders.tenderTitle, { exact: true }).fill(data.title);
        await page.getByLabel(t.tenders.dateReceived, { exact: true }).fill(today);
        await page
          .getByLabel(t.tenders.internalQuoteDeadline, { exact: true })
          .fill(daysFromNow(5));

        // The line with no unit is open with what was read of it, and holds the button.
        const create = page.getByRole("button", { name: t.tenders.form.create });

        expect(
          await page.getByLabel(t.tenders.item.productName, { exact: true }).inputValue(),
        ).toBe(data.item1.product);
        expect(
          await page.getByLabel(t.tenders.item.quantity, { exact: true }).inputValue(),
        ).toBe(data.item1.quantity);
        expect(await create.isDisabled()).toBe(true);

        await page.getByLabel(t.tenders.item.unit, { exact: true }).fill(data.item1.unit);
        await waitVisible(page.getByText(t.tenders.list.ready, { exact: true }));
        await create.click();

        // Redirected to the new Tender's detail screen showing both recorded Items.
        await waitVisible(page.getByRole("heading", { level: 1, name: data.clientName }));
        await waitVisible(page.getByText(data.item1.product).first());
        await waitVisible(page.getByText(data.item2.product).first());
        await waitVisible(page.getByText(data.quantified[0], { exact: true }));
        await waitVisible(page.getByText(data.quantified[1], { exact: true }));

        // Return to the worklist and find the recorded Tender under Not started.
        await page.getByRole("button", { name: t.nav.back }).click();
        await waitVisible(
          page.getByRole("heading", { level: 1, name: t.tenders.title }),
        );
        await waitVisible(
          page.getByRole("heading", { level: 2, name: t.tenders.group.new.title }),
        );

        const row = page.getByRole("link", {
          name: new RegExp(escapeRegex(data.clientName)),
        });

        await waitVisible(row);

        const rowText = (await row.textContent()) ?? "";

        expect(rowText).toContain(data.title);
        expect(rowText).toContain(data.twoItemsText);
      });
    });
  },
);
