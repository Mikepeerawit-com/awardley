import { readFile } from "node:fs/promises";

import type { Browser } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { createSessionClient } from "@/lib/supabase/session-client";
import th from "@/messages/th.json";
import { clearInvoices, sampleClient, sampleCompany } from "@/test/invoice-org";
import { invoiceOver } from "@/test/money-in";
import { oldWorkbook } from "@/test/old-workbook";
import { pdfPages } from "@/test/pdf-text";

import {
  journeyBaseUrl,
  launchJourneyBrowser,
  signInInBrowser,
  waitHidden,
  waitVisible,
  withPhoneSession,
} from "./browser";
import { JourneyWorld } from "./fixtures";

/**
 * Journey 23 (in Thai, as these pages are for everyone):
 * An Administrator brings in a small sales list kept in Excel, takes one payment for two invoices
 * with 3% held back, and downloads the receipt.
 *
 * Breaks in the app that would turn this journey red:
 * - The built app without the reader of the old .xls, or without the letters of the receipt.
 * - A total that is not compared, or a row that goes in with a question open.
 * - An invoice of the list that is paid already and still counts as open.
 * - Tax held back that is worked out on the amount with VAT.
 * - A paid invoice still standing among those that are not.
 *
 *   25,000.00 + 40,000.00 before VAT, 69,550.00 with it, 3% held back 1,950.00, received 67,600.00
 */

const t = th.accounting;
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

describe("Journey 23: an old sales list comes in, and a payment gets its receipt", () => {
  it("walks the full flow at 390×844", async () => {
    world = new JourneyWorld();

    const admin = await world.signUpOrg("Osprey Industrial Trading", {
      name: "Mali Chen",
      emailPrefix: "j23-admin",
    });

    orgId = admin.orgId;
    await sampleCompany(orgId);

    const owner = await world.signedInStore(admin);
    const lampWorks = await sampleClient(orgId, "Siam Lamp Works", 30);

    await sampleClient(orgId, "Laem Chabang Packaging", 30);
    await invoiceOver({ owner }, lampWorks, 25000, { number: "INV-2701001" });
    await invoiceOver({ owner }, lampWorks, 40000, { number: "INV-2701002" });

    await withPhoneSession(browser, "23-old-list-and-a-payment", async (page) => {
      await signInInBrowser(page, journeyBaseUrl(), admin);
      await page.getByRole("link", { name: th.nav.accounting, exact: true }).click();
      await page.getByRole("link", { name: t.open.import, exact: true }).click();

      const [choosing] = await Promise.all([
        page.waitForEvent("filechooser"),
        page.getByRole("button", { name: t.old.choose, exact: true }).last().click(),
      ]);

      await choosing.setFiles({
        name: "Sales 2026.xls",
        mimeType: "application/vnd.ms-excel",
        buffer: Buffer.from(
          oldWorkbook([
            ["วันที่", "เลขที่ใบสั่งซื้อ", "เลขที่บิล", "ลูกค้า", "จำนวนเงิน", "จ่ายแล้ว", "วันที่จ่ายเงิน"],
            ["3/12/2026", "8800001801", "2612009", "Laem Chabang Packaging Co., Ltd.", 12840, 12840, "28/12/2026"],
            ["15/12/2026", "SL-2612-118", "2612041", "", 26750, "", ""],
            ["31/11/2026", "SL-2612-121", "2612049", "Siam Lamp Works Co., Ltd.", 8560, "", ""],
            ["", "", "", "รวม", { t: "n", v: 48150, f: "SUM(E2:E4)" }, "", ""],
          ]),
        ),
      });
      await waitVisible(page.getByText(t.old.rightShort.replace("{sum}", "48,150.00")));

      // Nothing goes in while the numbers are only digits, and then the rows with a question stay.
      await waitVisible(page.getByRole("button", { name: t.old.import.replace("{count}", "0") }));
      expect(await page.getByLabel(/2612009/).inputValue()).toBe("INV-");
      await page.getByRole("button", { name: t.old.usePrefix, exact: true }).click();
      await waitVisible(page.getByRole("button", { name: t.old.import.replace("{count}", "1") }));

      await page.getByRole("button", { name: t.old.press.client, exact: true }).click();
      await page.getByRole("checkbox", { name: /SL-/ }).check();
      await page.locator("#po-client").selectOption(lampWorks);
      await page.getByRole("button", { name: t.old.useClient.replace("{count}", "1") }).click();
      await page.getByRole("button", { name: t.old.import.replace("{count}", "2") }).click();
      await waitVisible(page.getByText(t.old.added.replace("{count}", "2"), { exact: true }));
      await waitVisible(page.getByText(t.old.toLookAt.replace("{count}", "1"), { exact: true }));

      await page.getByRole("link", { name: t.old.toMoneyIn, exact: true }).click();
      await waitVisible(page.getByText(t.open.count.replace("{count}", "3"), { exact: true }));

      const paid = (number: string) =>
        page.getByRole("link", { name: new RegExp(`^${t.open.paid} ${number} `) });

      await waitVisible(paid("INV-2612041"));
      await waitHidden(paid("INV-2612009"));
      await paid("INV-2701001").click();
      await page.getByRole("checkbox", { name: /INV-2701002/ }).check();
      await page.getByText("3%", { exact: true }).click();
      await page.getByLabel(t.receive.paidOn, { exact: true }).fill("2027-01-02");
      await waitVisible(page.getByText(t.receive.rightWithHeld, { exact: true }));
      expect(await page.getByLabel(t.receive.money, { exact: true }).inputValue()).toBe("67,600.00");
      await page.getByRole("button", { name: t.receive.save, exact: true }).click();

      const downloading = page.waitForEvent("download");

      await page.getByRole("link", { name: t.receipt.download, exact: true }).click();

      const file = await downloading;
      const pages = pdfPages(await readFile(await file.path()));

      expect(file.suggestedFilename()).toBe("RC-2700001.pdf");
      expect(pages).toHaveLength(2);
      for (const text of ["RC-2700001", "INV-2701001", "INV-2701002", "65,000.00", "4,550.00", "69,550.00", "1,950.00", "67,600.00"]) {
        for (const paper of pages) expect(paper).toContain(said(text));
      }

      await page.goto(`${journeyBaseUrl()}/accounting`);
      await waitVisible(paid("INV-2612041"));
      await waitHidden(paid("INV-2701001"));
    });

    const { data } = await createSessionClient(owner).rpc("money_in");

    expect(data.open).toMatchObject([{ number: "INV-2612041", left: "26750.00" }]);
  });
});
