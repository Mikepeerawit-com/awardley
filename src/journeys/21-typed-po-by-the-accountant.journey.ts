import { readFile } from "node:fs/promises";

import type { Browser } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { createSessionClient } from "@/lib/supabase/session-client";
import th from "@/messages/th.json";
import { clearInvoices, lamps, sampleCompany } from "@/test/invoice-org";
import { pdfPages } from "@/test/pdf-text";

import {
  journeyBaseUrl,
  launchJourneyBrowser,
  messagesFor,
  signInInBrowser,
  waitVisible,
  withPhoneSession,
} from "./browser";
import { JourneyWorld } from "./fixtures";

/**
 * Journey 21 (the app in Simplified Chinese, these pages in Thai):
 * The accountant signs in, lands on the tax invoices, types a client's PO by hand with a new client,
 * keeps a draft, finds it again, issues it and downloads the tax invoice.
 *
 * Breaks in the app that would turn this journey red:
 * - The accountant landing anywhere else, or the client requests opening for them.
 * - A new client, or a line that is typed, not coming onto the PO.
 * - A draft that uses a number, or that cannot be found at the start.
 * - The signature and stamp offered to the accountant.
 *
 *   40 × 95.00 = 3,800.00, 40 × 22.00 = 880.00, 100 × 18.00 = 1,800.00
 *   6,480.00, VAT 7% 453.60, in all 6,933.60
 */

const t = th.taxInvoices;
const details = th.quotation.details;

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

describe("Journey 21: the accountant types a client's PO and issues its tax invoice", () => {
  it("walks the full flow at 390×844", async () => {
    world = new JourneyWorld();

    const admin = await world.signUpOrg("Osprey Lamp Trading", {
      name: "Mali Chen",
      emailPrefix: "j21-admin",
    });

    orgId = admin.orgId;
    await sampleCompany(orgId);

    const accountant = await world.createMember(orgId, {
      name: "Somsri Dee",
      emailPrefix: "j21-accountant",
      locale: "zh-Hans",
    });
    const given = await createSessionClient(await world.signedInStore(admin)).rpc(
      "set_accountant",
      { person: accountant.id, accountant: true },
    );

    expect(given.data).toMatchObject({ answer: "saved" });

    await withPhoneSession(browser, "21-typed-po-by-the-accountant", async (page) => {
      const start = `${journeyBaseUrl()}/tax-invoices`;

      await signInInBrowser(page, journeyBaseUrl(), { ...accountant, landsOn: t.title });
      await page.goto(`${journeyBaseUrl()}/tenders`);
      await waitVisible(page.getByRole("heading", { level: 1, name: t.title }));
      expect(page.url()).toBe(start);

      const menu = page.getByRole("navigation", {
        name: messagesFor("zh-Hans").nav.destinations,
      });

      expect(await menu.getByRole("link").allInnerTexts()).toEqual([
        th.nav.taxInvoices,
        messagesFor("zh-Hans").nav.settings,
      ]);

      await page.getByRole("link", { name: t.start.type, exact: true }).click();
      await page.getByLabel(t.po.client, { exact: true }).selectOption({ label: t.po.newClient });
      await page.getByLabel(details.name, { exact: true }).fill("Siam Lamp Works Co., Ltd.");
      await page.getByLabel(details.address, { exact: true }).fill("99/1 Sample Road, Bangkok 10000");
      await page.getByLabel(details.taxNumber, { exact: true }).fill("0-0000-00000-00-0");
      await page.getByLabel(details.branch, { exact: true }).fill("สำนักงานใหญ่");
      await page.getByLabel(t.clientForm.days, { exact: true }).fill("15");
      await page.getByRole("button", { name: t.clientForm.save, exact: true }).click();
      await waitVisible(page.getByText("99/1 Sample Road, Bangkok 10000", { exact: false }));

      await page.getByLabel(t.po.number, { exact: true }).fill("SL-2701-003");
      await page.getByLabel(t.po.date, { exact: true }).fill("2027-01-11");
      await page.getByText("7%", { exact: true }).click();
      for (const [index, [, , name, , unit, quantity, price]] of lamps.entries()) {
        const line = String(index + 1);
        const box = (label: string) =>
          page.getByLabel(t.po.ofLine.replace("{field}", label).replace("{line}", line), { exact: true });

        if (index > 0) await page.getByRole("button", { name: t.po.addLine, exact: true }).click();
        await page.getByLabel(t.po.nameOf.replace("{line}", line), { exact: true }).fill(name);
        await box(t.po.quantity).fill(String(quantity));
        await box(t.po.unit).fill(unit);
        await box(t.po.price).fill(String(price));
      }
      await waitVisible(page.getByText("6,933.60 บาท", { exact: true }).first());
      await page.getByRole("button", { name: t.po.save, exact: true }).click();
      await waitVisible(page.getByRole("heading", { level: 1, name: t.delivery.title }));

      await page.getByRole("button", { name: t.delivery.sendAllShort }).click();
      await page.locator("#invoiced-on").fill("2027-01-12");
      await page.getByRole("button", { name: t.delivery.keep, exact: true }).click();
      await waitVisible(page.getByText(t.delivery.kept, { exact: true }));

      // The draft has no number, and waits where the accountant begins.
      await page.goto(start);
      await waitVisible(page.getByText(t.start.draft, { exact: true }));
      await page.getByRole("link", { name: /SL-2701-003/ }).click();
      await waitVisible(page.getByText("6,933.60 บาท", { exact: true }).first());
      expect(await page.getByLabel(t.delivery.due, { exact: true }).inputValue()).toBe("2027-01-27");
      expect(await page.getByLabel(t.delivery.number, { exact: true }).inputValue()).toBe("INV-2701001");
      await page.getByRole("button", { name: t.delivery.issue, exact: true }).click();
      await waitVisible(
        page.getByRole("heading", { level: 1, name: t.issued.title.replace("{number}", "INV-2701001") }),
      );
      expect(await page.getByRole("checkbox").count()).toBe(0);

      const downloading = page.waitForEvent("download");

      await page.getByRole("link", { name: t.issued.download, exact: true }).click();

      const pages = pdfPages(await readFile(await (await downloading).path()));

      expect(pages).toHaveLength(2);
      for (const text of ["INV-2701001", "SL-2701-003", "6,480.00", "453.60", "6,933.60", "หกพันเก้าร้อยสามสิบสามบาทหกสิบสตางค์"]) {
        expect(pages[0]).toContain(text.normalize("NFKC"));
      }
    });
  });
});
