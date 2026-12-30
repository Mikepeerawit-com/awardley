import type { Browser, Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  captureAppResponses,
  escapeRegex,
  journeyBaseUrl,
  launchJourneyBrowser,
  messagesFor,
  pricePanel,
  signInInBrowser,
  waitVisible,
  withPhoneSession,
} from "./browser";
import { JourneyWorld, relativeDates } from "./fixtures";

/**
 * Journey 5 (English):
 * A person of another company opens the address of that Tender and gets "not found".
 *
 * Breaks in the app that would turn this journey red:
 * - RLS policies on `tenders` or `tender_items` allowing cross-organisation reads, or a
 *   Tender screen reading through the service client instead of the session client.
 * - `TenderPage`, `EditTenderPage`, `ItemSourcingPage`, or `EditQuotePage` failing to
 *   trigger Next.js's `notFound()` boundary (the heading of `(app)/not-found.tsx` and
 *   the `noindex` meta), or leaking any client/item/quote details in the
 *   worklist, My work, DOM, or wire payloads.
 * - Note: because `src/app/(app)/loading.tsx` wraps `(app)` routes in a Suspense
 *   streaming boundary, Next.js flushes HTTP 200 headers before `notFound()` streams the
 *   404 fallback HTML (`NEXT_HTTP_ERROR_FALLBACK;404` + `<meta name="robots" content="noindex">`).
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

describe("Journey 5: person of another company gets 'not found' for another org's Tender", () => {
  it("renders the not-found boundary with no data leaked at 390×844", async () => {
    const { today, daysFromNow } = relativeDates();

    world = new JourneyWorld();
    const orgAName = "Meadowbrook Surgical Supply";
    const orgA = await world.createOrg(orgAName);
    const orgB = await world.createOrg("Cobalt Clinical Imports");

    const ownerA = await world.createMember(orgA, {
      name: "Niran Saelim",
      emailPrefix: "j5-owner-a",
      locale: "en",
    });
    const outsider = await world.createMember(orgB, {
      name: "Tawin Boonmee",
      emailPrefix: "j5-outsider-b",
      locale: "en",
    });

    const clientName = "Alderwood General Hospital";
    const title = "Sterile IV sets batch";
    const productName = "Winged infusion set 23G";
    const pendingProductName = "Sterile chest drainage tube";

    const tender = await world.createTender(ownerA, {
      clientName,
      title,
      dateReceived: today,
      internalQuoteDeadline: daysFromNow(5),
      clientSubmissionDeadline: daysFromNow(12),
      expectedDecisionDate: null,
      notes: "Confidential hospital requirement",
      items: [
        { productName, description: null, quantity: 1000, unit: "piece" },
        { productName: pendingProductName, description: null, quantity: 250, unit: "set" },
      ],
    });
    const quotedItem = tender.items.find((item) => item.productName === productName);
    const pendingItem = tender.items.find(
      (item) => item.productName === pendingProductName,
    );

    if (!quotedItem || !pendingItem) {
      throw new Error("Expected both seeded Org A Tender Items to be returned");
    }

    const itemId = quotedItem.id;
    const pendingItemId = pendingItem.id;
    const supplierName = "Sunburst Diagnostics";

    await world.assign(ownerA, itemId, ownerA);
    // Leave the second assignment unanswered so Org A has a live row on My work and a
    // cross-org My work leak cannot hide behind an empty query.
    await world.assign(ownerA, pendingItemId, ownerA);
    const ownerQuoteId = await world.enterQuote(ownerA, {
      tenderItemId: itemId,
      supplierName,
      unitPrice: 775.25,
      quotedUnit: "piece",
      leadTimeDays: 7,
      matchType: "exact",
      alternativeProductName: null,
      detailNotes: null,
      quotedAt: today,
    });

    const leakedStrings = [
      orgA,
      orgAName,
      ownerA.id,
      ownerA.name,
      ownerA.email,
      tender.reference,
      clientName,
      title,
      productName,
      pendingProductName,
      pendingItemId,
      supplierName,
      "775.25",
      "Confidential hospital requirement",
    ];
    // IDs that appear as URL segments in specific direct-URL tests are still forbidden on
    // every screen and wire response whose own request path did not supply that ID.
    const routeParamSecrets = [tender.id, itemId, ownerQuoteId];

    const baseUrl = journeyBaseUrl();
    const t = messagesFor("en");
    const tenderPath = `/tenders/${tender.id}`;
    const tenderEditPath = `/tenders/${tender.id}/edit`;
    const itemPath = `/tenders/${tender.id}/items/${itemId}/quote`;
    const quoteEditPath = `/tenders/${tender.id}/items/${itemId}/quote/${ownerQuoteId}/edit`;
    const tenderUrl = `${baseUrl}${tenderPath}`;
    const tenderEditUrl = `${baseUrl}${tenderEditPath}`;
    const itemUrl = `${baseUrl}${itemPath}`;
    const quoteEditUrl = `${baseUrl}${quoteEditPath}`;

    // Control check (ADR-0016): Org A's Owner sees their pending assignment on My work
    // and can open all four exact URLs, so a broken My work query or route returning 404
    // for everyone cannot satisfy the outsider checks below.
    await withPhoneSession(browser, "05-owner-opens-own-tender", async (page) => {
      await signInInBrowser(page, baseUrl, {
        email: ownerA.email,
        password: ownerA.password,
        locale: "en",
      });

      await page.getByRole("link", { name: t.myWork.title }).click();
      await waitVisible(page.getByRole("heading", { level: 1, name: t.myWork.title }));
      await waitVisible(
        page.getByRole("link", {
          name: t.myWork.rowName
            .replace("{product}", pendingProductName)
            .replace("{reference}", tender.reference),
          exact: true,
        }),
      );

      await page.goto(tenderUrl);
      await waitVisible(page.getByRole("heading", { level: 1, name: clientName }));
      await waitVisible(page.getByText(productName).first());

      await page.goto(tenderEditUrl);
      await waitVisible(page.getByRole("heading", { level: 1, name: t.tenders.edit }));
      expect(
        await page.getByLabel(t.tenders.client, { exact: true }).inputValue(),
      ).toBe(clientName);

      await page.goto(itemUrl);
      await waitVisible(page.getByText(productName).first());
      await waitVisible(page.getByText(supplierName).first());

      await page.goto(quoteEditUrl);
      const correcting = pricePanel(page, t.quotes.editTitle);

      await waitVisible(correcting);
      expect(await correcting.getByLabel(t.quotes.supplier, { exact: true }).inputValue()).toBe(
        supplierName,
      );
      expect(
        await correcting
          .getByLabel(t.quotes.priceForOne.replace("{unit}", "piece"))
          .inputValue(),
      ).toBe("775.25");
    });

    await withPhoneSession(browser, "05-other-company-not-found", async (page) => {
      const responses = captureAppResponses(page, baseUrl);

      async function assertNoOrgALeak(
        currentPage: Page,
        expectedPath: string,
        expectedPayloadMarker: string,
      ) {
        // Per-navigation capture control (ADR-0016): wait for the completed wire
        // response for this route carrying its expected public content.
        await expect
          .poll(
            async () => {
              const current = await responses.all();

              return current.some(
                (response) =>
                  response.pathname === expectedPath &&
                  response.body.includes(expectedPayloadMarker),
              );
            },
            {
              timeout: 5_000,
              message: `expected captured response for ${expectedPath} containing "${expectedPayloadMarker}"`,
            },
          )
          .toBe(true);

        const body = await currentPage.locator("body").innerText();
        const html = await currentPage.content();
        const wireResponses = await responses.all();

        for (const secret of leakedStrings) {
          expect(body).not.toContain(secret);
          expect(html).not.toContain(secret);

          for (const response of wireResponses) {
            expect(
              response.body,
              `leaked "${secret}" in ${response.url} (${response.contentType})`,
            ).not.toContain(secret);
          }
        }

        for (const id of routeParamSecrets) {
          if (!expectedPath.includes(id)) {
            expect(body).not.toContain(id);
            expect(html).not.toContain(id);
          }

          for (const response of wireResponses) {
            if (!response.pathname.includes(id)) {
              expect(
                response.body,
                `leaked Org A ID "${id}" in ${response.url} (${response.contentType})`,
              ).not.toContain(id);
            }
          }
        }
      }

      async function assertDirectUrlNotFound(url: string, expectedPath: string) {
        // `(app)/loading.tsx` streams HTTP 200 before `notFound()` executes, so we verify
        // the status, streamed `noindex` meta, the not-found heading, and the
        // `NEXT_HTTP_ERROR_FALLBACK;404` marker in the wire payload.
        const response = await page.goto(url);

        expect([200, 404]).toContain(response?.status());
        await waitVisible(
          page.getByRole("heading", { level: 1, name: t.app.notFound.title }),
        );
        expect(
          await page.locator('meta[name="robots"][content="noindex"]').count(),
        ).toBeGreaterThan(0);
        await assertNoOrgALeak(page, expectedPath, "NEXT_HTTP_ERROR_FALLBACK;404");
      }

      await signInInBrowser(page, baseUrl, {
        email: outsider.email,
        password: outsider.password,
        locale: "en",
      });

      // The outsider's own worklist and My work must be empty and never list Org A's Tender.
      await waitVisible(page.getByText(t.tenders.empty));
      expect(
        await page
          .getByRole("link", { name: new RegExp(escapeRegex(clientName)) })
          .count(),
      ).toBe(0);
      await assertNoOrgALeak(page, "/tenders", t.tenders.empty);

      await page.getByRole("link", { name: t.myWork.title }).click();
      await waitVisible(page.getByRole("heading", { level: 1, name: t.myWork.title }));
      await waitVisible(page.getByText(t.myWork.empty));
      await assertNoOrgALeak(page, "/my-work", t.myWork.empty);

      // Opening any of Org A's direct Tender, edit, sourcing, or Quote edit URLs must
      // trigger Next.js's `notFound()` boundary with zero Org A data leaked.
      await assertDirectUrlNotFound(tenderUrl, tenderPath);
      await assertDirectUrlNotFound(tenderEditUrl, tenderEditPath);
      await assertDirectUrlNotFound(itemUrl, itemPath);
      await assertDirectUrlNotFound(quoteEditUrl, quoteEditPath);
    });
  });
});
