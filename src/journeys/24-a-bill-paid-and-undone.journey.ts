import type { Browser, Locator, Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { createServiceClient } from "@/lib/supabase/service-client";
import { createSessionClient } from "@/lib/supabase/session-client";
import th from "@/messages/th.json";
import { clearInvoices, sampleCompany } from "@/test/invoice-org";
import { etaxPdf, sampleBuyer, sampleSeller } from "@/test/sample-bill";
import { aSupplier } from "@/test/supplier-bills";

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
 * Journey 24 (in Thai, as these pages are for everyone):
 * An Administrator brings in a supplier's e-Tax bill, checks it, holds 3% of a service back, saves
 * it, says that it was paid, and undoes that again.
 *
 * Breaks in the app that would turn this journey red:
 * - The built app without what opens a PDF, or a file that is taken in and never read.
 * - A bill that counts as owed before somebody saved it, or that is still there once it was paid.
 * - Tax held back that is worked out on the amount with VAT, or not taken off what is to be paid.
 * - An undone payment that leaves its bill paid, or that is gone from the list.
 *
 *   6,460.00 + 7% 452.20 = 6,912.20, 3% of 6,460.00 is 193.80 held back, 6,718.40 to pay
 */

const t = th.accounting;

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

describe("Journey 24: a supplier's bill comes in, is paid, and the payment is undone", () => {
  it("walks the full flow at 390×844", async () => {
    world = new JourneyWorld();

    const admin = await world.signUpOrg("Kestrel Industrial Trading", {
      name: "Mali Chen",
      emailPrefix: "j24-admin",
    });

    orgId = admin.orgId;
    await sampleCompany(orgId);

    const { error } = await createServiceClient()
      .from("org_paper_details").update({ tax_number: sampleBuyer.taxNumber }).eq("org_id", orgId);

    expect(error).toBeNull();
    await aSupplier(orgId, "Rayong Bolts", { tax_number: sampleSeller.taxNumber });

    await withPhoneSession(browser, "24-a-bill-paid-and-undone", async (page) => {
      await signInInBrowser(page, journeyBaseUrl(), admin);
      await page.getByRole("link", { name: th.nav.accounting, exact: true }).click();
      await page.getByRole("link", { name: t.tab.moneyOut, exact: true }).click();
      await waitVisible(page.getByText(t.bills.nonePay, { exact: true }));

      const [choosing] = await Promise.all([
        page.waitForEvent("filechooser"),
        page.getByRole("button", { name: t.bills.chooseShort, exact: true }).click(),
      ]);

      await choosing.setFiles({
        name: "bill december.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from(await etaxPdf()),
      });

      // Read, and not owed to anybody yet.
      await waitVisible(page.getByText(t.bills.state.whole, { exact: true }));
      await waitVisible(page.getByText(t.bills.nonePay, { exact: true }));
      await page.getByRole("link", { name: `${t.bills.check} bill december.pdf` }).click();

      await waitVisible(page.getByText(t.bill.checks.sums.right.replace("{rate}", "7"), { exact: true }));
      await waitVisible(page.getByText(t.bill.checks.buyer.right, { exact: true }));
      expect(await chosenIn(page.getByLabel(t.bill.supplier.label, { exact: true }))).toBe("Rayong Bolts");
      expect(await page.getByLabel(t.bill.taxNumber, { exact: true }).inputValue()).toBe("RB-2612/0091");
      expect(await page.getByLabel(t.bill.dueOn, { exact: true }).inputValue()).toBe("2027-01-19");
      expect(await page.getByRole("checkbox", { name: t.bill.claim }).isChecked()).toBe(true);

      await page.getByLabel(t.bill.kind, { exact: true }).selectOption({ label: t.bill.kinds.service });
      expect(await page.getByLabel(t.bill.held, { exact: true }).inputValue()).toBe("193.80");
      await waitVisible(page.getByText("6,718.40 บาท", { exact: true }));
      await page.getByRole("button", { name: t.bill.save, exact: true }).click();

      const paid = page.getByRole("link", { name: new RegExp(`^${t.bills.paid} RB-2612/0091 `) });

      await waitVisible(page.getByRole("heading", { name: t.bills.toPay, exact: true }));
      await waitHidden(page.getByRole("heading", { name: t.bills.waiting }));
      await paid.click();

      await waitVisible(page.getByText(t.pay.right, { exact: true }));
      expect(await page.getByLabel(t.pay.money, { exact: true }).inputValue()).toBe("6,718.40");
      await page.getByRole("button", { name: t.pay.save, exact: true }).click();
      await waitVisible(page.getByText(t.payment.kept, { exact: true }));

      await toBills(page);
      await waitVisible(page.getByText(t.bills.nonePay, { exact: true }));
      await page.getByRole("link", { name: t.bills.paidList, exact: true }).click();
      await page.getByRole("link", { name: "Rayong Bolts", exact: true }).click();
      await page.getByRole("button", { name: t.paid.undo, exact: true }).click();
      await page.getByLabel(t.payment.why, { exact: true }).fill("จ่ายผิดใบ");
      await page.getByRole("button", { name: t.paid.undoYes, exact: true }).click();
      await waitVisible(page.getByText(/จ่ายผิดใบ/));

      await toBills(page);
      await waitVisible(paid);
    });

    const { data } = await createSessionClient(await world.signedInStore(admin)).rpc("money_out");

    expect(data).toMatchObject({
      files: [],
      bills: [{ number: "RB-2612/0091", left: "6912.20", withheld: "193.80" }],
    });
  });
});

/** By the way back of the page, which is to the part that it is of. */
const toBills = (page: Page) => page.getByRole("link", { name: t.title }).first().click();

const chosenIn = (select: Locator) =>
  select.evaluate((list) => (list as HTMLSelectElement).selectedOptions[0].label);
