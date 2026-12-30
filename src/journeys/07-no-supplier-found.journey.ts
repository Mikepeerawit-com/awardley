import type { Browser } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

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
 * Journey 7 (English):
 * Record "no supplier found" for an Item; the worklist no longer counts it as unanswered.
 *
 * Breaks in the app that would turn this journey red:
 * - `recordNoSupplierFoundAction` failing to persist the Assignee's refusal or update the
 *   Item sourcing screen to the recorded state.
 * - `isSourcingOverdue` or `notYetSourcedCount` counting only Quotes and ignoring
 *   `no_supplier_found` records, leaving `"1 of 1 items need a price or “No supplier found”"` on the worklist row
 *   or keeping the Tender inside the `"Needs a price or “No supplier found”"` worklist view.
 * - `listMyWork` failing to clear the Item from `"My work"` once No Supplier Found is
 *   recorded.
 */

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

describe("Journey 7: recording 'no supplier found' clears the Item from unanswered counts", () => {
  it("clears the overdue unsourced count, the view of items that need an answer, and My work at 390×844", async () => {
    const t = messagesFor("en");
    const { daysFromNow } = relativeDates();

    world = new JourneyWorld();
    const orgId = await world.createOrg("Fernwood MedSupply");
    const owner = await world.createMember(orgId, {
      name: "Ploy Rattana",
      emailPrefix: "j7-owner",
      locale: "en",
    });

    const clientName = "Silverpine Rehab Center";
    const productName = "Paediatric nasal cannula";
    const refusalNote = "Discontinued by regional distributors";

    // Internal quote deadline in the past, client submission deadline still ahead:
    // the worklist marks this Tender Sourcing Overdue ("1 of 1 items need a price or “No supplier found”").
    const tender = await world.createTender(owner, {
      clientName,
      title: "Respiratory consumables Q4",
      dateReceived: daysFromNow(-7),
      internalQuoteDeadline: daysFromNow(-2),
      clientSubmissionDeadline: daysFromNow(7),
      expectedDecisionDate: null,
      notes: null,
      items: [{ productName, description: null, quantity: 250, unit: "piece" }],
    });

    await world.assign(owner, tender.items[0].id, owner);

    await withPhoneSession(browser, "07-no-supplier-found", async (page) => {
      await signInInBrowser(page, journeyBaseUrl(), {
        email: owner.email,
        password: owner.password,
        locale: "en",
      });

      // Before: worklist row explicitly counts "1 of 1 items need a price or “No supplier found”".
      const rowBefore = page.getByRole("link", {
        name: new RegExp(escapeRegex(clientName)),
      });

      await waitVisible(rowBefore);
      expect((await rowBefore.textContent()) ?? "").toContain("1 of 1 items need a price or “No supplier found”");

      // Before: "Needs a price or “No supplier found”" worklist view includes this Tender.
      await page.getByRole("button", { name: t.tenders.filter.notYetSourced }).click();
      await waitVisible(
        page.getByRole("link", { name: new RegExp(escapeRegex(clientName)) }),
      );

      // Open My work via the bottom navigation bar and follow the Item to its quote page.
      const bottomNav = page.getByRole("navigation", { name: t.nav.destinations });

      await bottomNav.getByRole("link", { name: t.myWork.title }).click();
      await waitVisible(page.getByRole("heading", { level: 1, name: t.myWork.title }));

      const myWorkRow = page.getByRole("link", {
        name: new RegExp(escapeRegex(productName)),
      });

      await waitVisible(myWorkRow);
      await myWorkRow.click();

      // Record "no supplier found" on the Item.
      await waitVisible(
        page.getByRole("heading", { level: 3, name: t.quotes.noSupplier.title }),
      );
      await page.getByLabel(t.quotes.noSupplier.note, { exact: true }).fill(refusalNote);
      await page.getByRole("button", { name: t.quotes.noSupplier.record }).click();

      await waitVisible(
        page.getByText(
          `You found no supplier for this item: ${refusalNote}`,
        ),
      );
      await waitVisible(page.getByRole("button", { name: t.quotes.noSupplier.clear }));

      // After: My work is empty — this Item is answered.
      await bottomNav.getByRole("link", { name: t.myWork.title }).click();
      await waitVisible(page.getByText(t.myWork.empty));

      // After: worklist row no longer counts it as unsourced.
      await bottomNav.getByRole("link", { name: t.tenders.title }).click();
      await waitVisible(page.getByRole("heading", { level: 1, name: t.tenders.title }));

      const rowAfter = page.getByRole("link", {
        name: new RegExp(escapeRegex(clientName)),
      });

      await waitVisible(rowAfter);
      expect((await rowAfter.textContent()) ?? "").not.toContain("need a price or “No supplier found”");

      // After: "Needs a price or “No supplier found”" worklist view drops this Tender altogether.
      await page.getByRole("button", { name: t.tenders.filter.notYetSourced }).click();
      await waitVisible(page.getByText(/Nothing matches/));
      expect(
        await page
          .getByRole("link", { name: new RegExp(escapeRegex(clientName)) })
          .count(),
      ).toBe(0);
    });
  });
});
