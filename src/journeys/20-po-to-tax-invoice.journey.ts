import { readFile } from "node:fs/promises";

import type { Browser, Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import th from "@/messages/th.json";
import { clearInvoices, cutting, sampleClient, sampleCompany } from "@/test/invoice-org";
import { pdfPages } from "@/test/pdf-text";
import { namedFontPdf, poOne } from "@/test/sample-po";

import {
  journeyBaseUrl,
  launchJourneyBrowser,
  signInInBrowser,
  waitVisible,
  withPhoneSession,
} from "./browser";
import { JourneyWorld } from "./fixtures";

/**
 * Journey 20 (in Thai, as these pages are for everyone):
 * An Administrator uploads a client's PO, names its items, invoices what was delivered of it and
 * downloads the tax invoice. The same PO uploaded again is the one that is there.
 *
 * Breaks in the app that would turn this journey red:
 * - The built app without PDF.js, its character maps or the letters of the paper.
 * - A PO that comes to the total that is typed off it and is not said to, or whose client is not found.
 * - Another sum on the page than in the file, or a number that was changed and is not used.
 * - What is invoiced not taken off what is left, or a name that is not remembered.
 * - A second PO with the number of the first.
 *
 *   60 × 260.00 = 15,600.00, 8 × 1,050.00 = 8,400.00, 20 × 680.00 = 13,600.00
 *   37,600.00, VAT 7% 2,632.00, in all 40,232.00, and 60,320.00 of 97,920.00 is left
 */

const t = th.taxInvoices;
const said = (text: string) => text.normalize("NFKC");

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

describe("Journey 20: a client's PO, uploaded, becomes a tax invoice", () => {
  it("walks the full flow at 390×844", async () => {
    world = new JourneyWorld();

    const admin = await world.signUpOrg("Osprey Industrial Trading", {
      name: "Mali Chen",
      emailPrefix: "j20-admin",
    });

    orgId = admin.orgId;
    await sampleCompany(orgId);
    await sampleClient(orgId, "Siam Lamp Works", 15);
    await sampleClient(orgId, "Laem Chabang Packaging", 30);

    await withPhoneSession(browser, "20-po-to-tax-invoice", async (page) => {
      await signInInBrowser(page, journeyBaseUrl(), admin);
      await page.getByRole("link", { name: th.nav.accounting, exact: true }).click();
      await page.getByRole("link", { name: th.accounting.tab.taxInvoices, exact: true }).click();
      await waitVisible(page.getByText(t.start.noneOpen, { exact: true }));

      await upload(page);
      await waitVisible(page.getByText(t.po.foundClient, { exact: true }));
      await waitVisible(page.getByText("Laem Chabang Packaging Co., Ltd.", { exact: false }).first());

      for (const [line, poName, name] of cutting) {
        const box = page.getByLabel(`${line}. ${poName}`, { exact: true });

        // Nobody has named it, so nothing stands there.
        expect(await box.inputValue()).toBe("");
        await box.fill(name);
      }
      await typeTotal(page);
      await page.getByRole("button", { name: t.po.save, exact: true }).click();
      await waitVisible(page.getByRole("heading", { level: 1, name: t.delivery.title }));

      const now = page.locator("input[id^=now-]");

      for (const [index, quantity] of [60, 0, 8, 20, 0].entries()) {
        await now.nth(index).fill(String(quantity));
      }
      await page.locator("#invoiced-on").fill("2027-01-12");
      expect(await page.getByLabel(t.delivery.due, { exact: true }).inputValue()).toBe("2027-02-11");

      const number = page.getByLabel(t.delivery.number, { exact: true });

      expect(await number.inputValue()).toBe("INV-2701001");
      await number.fill("INV-2701008");
      await waitVisible(page.getByText("40,232.00 บาท", { exact: true }).first());
      await page.getByRole("button", { name: t.delivery.issue, exact: true }).click();
      await waitVisible(
        page.getByRole("heading", { level: 1, name: t.issued.title.replace("{number}", "INV-2701008") }),
      );

      const downloading = page.waitForEvent("download");

      await page.getByRole("link", { name: t.issued.download, exact: true }).click();

      const file = await downloading;
      const pages = pdfPages(await readFile(await file.path()));

      expect(file.suggestedFilename()).toBe("INV-2701008.pdf");
      expect(pages).toHaveLength(2);
      for (const [index, title] of ["ต้นฉบับ / Original", "สำเนา / Copy"].entries()) {
        for (const text of [title, "INV-2701008", "8800001234", "切割片", "40,232.00", "สี่หมื่นสองร้อยสามสิบสองบาทถ้วน"]) {
          expect(pages[index]).toContain(said(text));
        }
      }

      // What is left of it waits at the start, and the next one follows the number that was typed.
      await page.goto(`${journeyBaseUrl()}/tax-invoices`);
      await waitVisible(page.getByText("60,320.00", { exact: true }));

      await upload(page);
      await waitVisible(page.getByText(t.po.known, { exact: true }).first());
      expect(await page.getByText(t.po.known, { exact: true }).count()).toBe(cutting.length);
      await typeTotal(page);
      await page.getByRole("button", { name: t.po.save, exact: true }).click();
      await waitVisible(page.getByText(t.delivery.already, { exact: true }));
      await page.locator("#invoiced-on").fill("2027-01-13");
      expect(await number.inputValue()).toBe("INV-2701009");
    });
  });
});

/** The last total on the sample, which stands nowhere on the page until it is typed. */
async function typeTotal(page: Page) {
  const total = "104,774.40";

  expect(await page.getByText(total, { exact: false }).count()).toBe(0);
  await page.getByLabel(t.po.poTotal, { exact: true }).fill(total);
  await waitVisible(page.getByText(t.po.poTotalRight, { exact: true }));
}

async function upload(page: Page) {
  const [choosing] = await Promise.all([
    page.waitForEvent("filechooser"),
    // The box for the file itself goes by the same name, after it.
    page.getByRole("button", { name: t.start.choose, exact: true }).first().click(),
  ]);

  await choosing.setFiles({
    name: "sample-po.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(namedFontPdf(poOne)),
  });
  await waitVisible(page.getByRole("heading", { level: 1, name: t.po.checking }));
}
