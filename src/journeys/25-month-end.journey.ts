import { readFile } from "node:fs/promises";

import { unzipSync } from "fflate";
import type { Browser } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import th from "@/messages/th.json";
import { clearInvoices, sampleCompany } from "@/test/invoice-org";
import { drawnMonth, monthNow } from "@/test/month";

import { journeyBaseUrl, launchJourneyBrowser, signInInBrowser, waitHidden, waitVisible, withPhoneSession } from "./browser";
import { JourneyWorld } from "./fixtures";
import { openWorkbook } from "./workbook";

/**
 * Journey 25 (in Thai, as these pages are for everyone):
 * An Administrator opens the month that is over, says why a number is missing, downloads the pack for
 * the accountant, looks into it, and marks the month as sent.
 *
 * Breaks in the app that would turn this journey red:
 * - Figures on the page that are not those of the Excel file, or a bill without a tax invoice in them.
 * - The built app without what makes a PDF, or a browser that may not fetch a supplier's file.
 * - A pack with a paper too few, or with one under another name than its number.
 * - A month that is marked as sent without the second question, or that does not say so afterwards.
 *
 *   sales 7,722.40, purchases 1,085.00, the difference 6,637.40, and 120.00 held back
 */

const t = th.accounting.month;
const words = (text: string, its: Record<string, string | number>) =>
  Object.entries(its).reduce((said, [name, value]) => said.replace(`{${name}}`, String(value)), text);

let browser: Browser;
let world: JourneyWorld;
let orgId: string | undefined;

beforeAll(async () => {
  browser = await launchJourneyBrowser();
});

afterEach(async () => {
  if (orgId) await clearInvoices(orgId);
  orgId = undefined;
  await world?.cleanup();
});

afterAll(async () => {
  await browser?.close();
});

describe("Journey 25: a month goes to the accountant", () => {
  it("walks the full flow at 390×844", async () => {
    world = new JourneyWorld();

    const admin = await world.signUpOrg("Kestrel Industrial Trading", {
      name: "Mali Chen",
      emailPrefix: "j25-admin",
    });

    orgId = admin.orgId;
    await sampleCompany(orgId);

    const owner = await world.signedInStore(admin);

    await drawnMonth({ orgId, owner });

    await withPhoneSession(browser, "25-month-end", async (page) => {
      await signInInBrowser(page, journeyBaseUrl(), admin);
      await page.getByRole("link", { name: th.nav.accounting, exact: true }).click();
      await page.getByRole("link", { name: th.accounting.tab.monthEnd, exact: true }).click();
      await page.getByLabel(t.choose, { exact: true }).selectOption({ label: "มกราคม 2027" });

      await waitVisible(page.getByText(words(t.left, { count: 2 }), { exact: true }));
      for (const figure of ["7,722.40", "1,085.00", "6,637.40", "120.00"]) {
        await waitVisible(page.getByText(figure, { exact: true }));
      }

      await page.getByRole("button", { name: `${t.gap.say} INV-2701006`, exact: true }).click();
      await page.getByLabel(t.gap.label, { exact: true }).fill("พิมพ์เสีย ไม่ได้ใช้เลขนี้");
      await page.getByRole("button", { name: t.gap.save, exact: true }).click();
      await waitVisible(page.getByText(words(t.left, { count: 1 }), { exact: true }));

      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: t.pack.download, exact: true }).click(),
      ]);

      expect(download.suggestedFilename()).toBe("สิ้นเดือน 2027-01.zip");
      await waitVisible(page.getByText(t.pack.made, { exact: true }));

      const files = unzipSync(new Uint8Array(await readFile(await download.path())));

      expect(Object.keys(files).sort()).toEqual([
        "BB-2701-015.pdf", "INV-2701005.pdf", "INV-2701007.pdf", "INV-2701008.pdf", "RC-0127.pdf", "TT-2701-0142.pdf",
        "รายการ 2027-01.xlsx",
      ]);

      const { sheets } = await openWorkbook(browser, files["รายการ 2027-01.xlsx"]!);
      const [sales, purchases, moneyIn, moneyOut, held] = sheets.map(({ rows }) => rows);

      expect(sheets.map(({ name, state, formulas }) => [name, state, formulas])).toEqual(
        [t.list.sales, t.list.purchases, t.list.moneyIn, t.list.moneyOut, t.list.held].map((name) => [name, "visible", 0]),
      );
      expect(sales!.at(-1)).toEqual([t.excel.sum, null, null, null, null, 110320, 7722.4]);
      expect(sales!.at(-2)!.at(-1)).toMatch(/พิมพ์เสีย ไม่ได้ใช้เลขนี้$/);
      expect(purchases!.at(-1)!.slice(-2)).toEqual([15500, 1085]);
      expect(moneyIn).toHaveLength(2);
      expect(moneyOut!.at(-1)!.slice(-2)).toEqual([4160, 120]);
      expect(held!.at(-1)!.slice(-2)).toEqual([4000, 120]);

      await page.getByRole("button", { name: t.mark.press, exact: true }).click();
      await waitVisible(page.getByText(words(t.mark.ask, { month: "มกราคม 2027" }), { exact: true }));
      await page.getByRole("button", { name: t.mark.yes, exact: true }).click();
      await waitVisible(page.getByText(words(t.mark.askLeft, { count: 1 }), { exact: true }));
      await page.getByRole("button", { name: t.mark.yesLeft, exact: true }).click();
      await waitVisible(page.getByText(t.sent.same, { exact: true }));
      await waitVisible(page.getByText(/โดย Mali Chen$/));
      await waitHidden(page.getByText(words(t.mark.askLeft, { count: 1 }), { exact: true }));
    });

    expect((await monthNow(owner)).sent).toMatchObject([{ by: "Mali Chen" }]);
  });
});
