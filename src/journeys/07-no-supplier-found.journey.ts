import type { Browser } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  escapeRegex,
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
 * Journey 7 (English):
 * Record "no supplier found" for an Item; the worklist no longer counts it as unanswered.
 *
 * Breaks in the app that would turn this journey red:
 * - `recordNoSupplierFoundAction` failing to persist the Assignee's refusal or update the
 *   Item sourcing screen to the recorded state.
 * - `requestState` or `notYetSourcedCount` counting only Quotes and ignoring
 *   `no_supplier_found` records, leaving "Add price" and "Late" on the worklist row or keeping
 *   the Tender inside the "Needs prices" view.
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
    // the worklist asks this reader, who owns it and finds its price, for that price.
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

      const row = page
        .getByRole("listitem")
        .filter({
          has: page.getByRole("link", {
            name: t.tenders.rowName
              .replace("{client}", clientName)
              .replace("{title}", tender.title)
              .replace("{reference}", tender.reference),
            exact: true,
          }),
        });
      const needsPrices = async () =>
        (await openListTools(page, t))
          .getByRole("navigation", { name: t.tenders.filter.viewsLabel })
          .getByRole("link", { name: t.tenders.filter.notYetSourced })
          .click();

      // Before: the row is late, and its next step is to add the price.
      await waitVisible(row.getByRole("button", { name: "Add price" }));
      expect((await row.textContent()) ?? "").toContain(t.tenders.due.late);

      // Before: the "Needs prices" view includes this Tender.
      await needsPrices();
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

      // After: the row says nobody sells it, and is late no longer.
      await bottomNav.getByRole("link", { name: t.tenders.title }).click();
      await waitVisible(page.getByRole("heading", { level: 1, name: t.tenders.title }));

      await waitVisible(row.getByText("No supplier for 1 item"));
      expect((await row.textContent()) ?? "").not.toContain(t.tenders.due.late);

      // After: the "Needs prices" view drops this Tender altogether.
      await needsPrices();
      await waitVisible(page.getByText(t.tenders.filter.noMatch));
      expect(
        await page
          .getByRole("link", { name: new RegExp(escapeRegex(clientName)) })
          .count(),
      ).toBe(0);
    });
  });
});
