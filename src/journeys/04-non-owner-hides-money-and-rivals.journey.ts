import type { Browser, Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  captureAppResponses,
  escapeRegex,
  itemRow,
  journeyBaseUrl,
  launchJourneyBrowser,
  messagesFor,
  openRequestMenu,
  pricePanel,
  signInInBrowser,
  waitHidden,
  waitVisible,
  withPhoneSession,
} from "./browser";
import { JourneyWorld, relativeDates } from "./fixtures";

/**
 * Journey 4 (English):
 * A colleague who is not the Owner opens the same Tender: no selling price, margin or
 * other people's Quotes anywhere on any screen they can reach.
 *
 * Breaks in the app that would turn this journey red:
 * - `loadTenderScreen` or `ownsTender` handing the comparison sheet, the Outcomes, or
 *   money figures to a non-Owner (or serialising them into the RSC payload, violating
 *   ADR-0020).
 * - `loadItemSourcingScreen` returning another Assignee's Quote to a non-Owner on the
 *   panel for a price, or on the client request behind it.
 * - `/tenders/[id]/edit` leaking selling price, Landed Cost, Margin, or Quotes.
 * - `/tenders/[id]/items/[itemId]/quote/[quoteId]/edit` leaking commercial figures or a
 *   rival Quote in a colleague's own Quote editor, or answering a non-Owner who opens the
 *   direct address of a colleague's Quote with anything but "not found" (ADR-0044).
 * - `/my-work` leaking commercial figures or rival Quotes.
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

describe("Journey 4: non-Owner colleague sees no selling price, margin or other people's Quotes", () => {
  it("withholds commercial figures and rival Quotes across every reachable screen at 390×844", async () => {
    const t = messagesFor("en");
    const { today, daysFromNow } = relativeDates();

    world = new JourneyWorld();
    const orgId = await world.createOrg("Alder Health Trading");
    const owner = await world.createMember(orgId, {
      name: "Niran Saelim",
      emailPrefix: "j4-owner",
      locale: "en",
    });
    const colleague = await world.createMember(orgId, {
      name: "Kanya Wattana",
      emailPrefix: "j4-colleague",
      locale: "en",
    });
    const thirdAssignee = await world.createMember(orgId, {
      name: "Suda Chai",
      emailPrefix: "j4-third",
      locale: "en",
    });

    const clientName = "Oakridge General Clinic";
    const productName = "Non-woven surgical drapes";
    const pendingProductName = "Sterile fenestrated sheets";
    const unit = "pack of 20";
    const pendingUnit = "box of 10";

    const tender = await world.createTender(owner, {
      clientName,
      title: "Theatre packs Q4",
      dateReceived: today,
      internalQuoteDeadline: daysFromNow(4),
      clientSubmissionDeadline: daysFromNow(10),
      expectedDecisionDate: null,
      notes: null,
      items: [
        { productName, description: null, quantity: 500, unit },
        { productName: pendingProductName, description: null, quantity: 300, unit: pendingUnit },
      ],
    });
    const quotedItem = tender.items.find((item) => item.productName === productName);
    const pendingItem = tender.items.find(
      (item) => item.productName === pendingProductName,
    );

    if (!quotedItem || !pendingItem) {
      throw new Error("Expected both seeded Tender Items to be returned");
    }

    const itemId = quotedItem.id;
    const pendingItemId = pendingItem.id;

    await world.assign(owner, itemId, owner);
    await world.assign(owner, itemId, colleague);
    await world.assign(owner, itemId, thirdAssignee);
    await world.assign(owner, pendingItemId, owner);
    await world.assign(owner, pendingItemId, colleague);

    // Distinctive values that cannot collide with asset hashes or UUIDs in page HTML.
    const rivalSupplier = "Velvetridge Pharma";
    const thirdRivalSupplier = "Hawthorn MedSupply";
    const pendingRivalSupplier = "Briarwood MedTech";
    const ownSupplier = "Cloverfield Supplies";

    const ownerQuoteId = await world.enterQuote(owner, {
      tenderItemId: itemId,
      supplierName: rivalSupplier,
      unitPrice: 4137.25,
      quotedUnit: unit,
      leadTimeDays: 12,
      matchType: "exact",
      alternativeProductName: null,
      detailNotes: "Rival private note",
      quotedAt: today,
    });

    // Unselected rival Quote from a third Assignee on the same contested Item, so a
    // regression exposing all unselected Quotes to non-Owners fails loudly.
    const thirdQuoteId = await world.enterQuote(thirdAssignee, {
      tenderItemId: itemId,
      supplierName: thirdRivalSupplier,
      unitPrice: 3741.8,
      quotedUnit: unit,
      leadTimeDays: 11,
      matchType: "exact",
      alternativeProductName: null,
      detailNotes: "Third assignee unselected note",
      quotedAt: today,
    });

    const colleagueQuoteId = await world.enterQuote(colleague, {
      tenderItemId: itemId,
      supplierName: ownSupplier,
      unitPrice: 289.5,
      quotedUnit: unit,
      leadTimeDays: 9,
      matchType: "exact",
      alternativeProductName: null,
      detailNotes: null,
      quotedAt: today,
    });

    // Item 2 stays unanswered by the colleague so it renders as a live row on `/my-work`,
    // while already carrying a priced rival Quote from the Owner.
    const pendingOwnerQuoteId = await world.enterQuote(owner, {
      tenderItemId: pendingItemId,
      supplierName: pendingRivalSupplier,
      unitPrice: 3119.75,
      quotedUnit: pendingUnit,
      leadTimeDays: 14,
      matchType: "exact",
      alternativeProductName: null,
      detailNotes: "Pending rival secret note",
      quotedAt: today,
    });

    // Owner selects their own Quotes and enters Landed Cost + selling price on both Items:
    // Item 1 (500): rival line = 2,068,625; landed total = 2,189,750;
    //   bid total = 3,445,875; margin / unit = 2,512.25; margin on line = 1,256,125.
    // Item 2 (300): rival line = 935,925; landed total = 1,002,375;
    //   bid total = 1,565,550; margin / unit = 1,877.25; margin on line = 563,175.
    // Combined totals: landed = 3,192,125; bid = 5,011,425; margin = 1,819,300.
    await world.selectAndPrice(owner, {
      tenderItemId: itemId,
      quoteId: ownerQuoteId,
      landedCostPerUnit: 4379.5,
      sellingPricePerUnit: 6891.75,
    });

    await world.selectAndPrice(owner, {
      tenderItemId: pendingItemId,
      quoteId: pendingOwnerQuoteId,
      landedCostPerUnit: 3341.25,
      sellingPricePerUnit: 5218.5,
    });

    const forbiddenSecrets = [
      rivalSupplier,
      thirdRivalSupplier,
      pendingRivalSupplier,
      "Rival private note",
      "Third assignee unselected note",
      "Pending rival secret note",
      thirdQuoteId,
      pendingOwnerQuoteId,
      "3741.8",
      "3,741.80",
      "1870900",
      "1,870,900",
      "4137.25",
      "4,137.25",
      "2068625",
      "2,068,625",
      "4379.5",
      "4,379.50",
      "2189750",
      "2,189,750",
      "6891.75",
      "6,891.75",
      "2512.25",
      "2,512.25",
      "1,256,125",
      "1256125",
      "3,445,875",
      "3445875",
      "3119.75",
      "3,119.75",
      "935925",
      "935,925",
      "3341.25",
      "3,341.25",
      "1002375",
      "1,002,375",
      "5218.5",
      "5,218.50",
      "1565550",
      "1,565,550",
      "1877.25",
      "1,877.25",
      "563175",
      "563,175",
      "3192125",
      "3,192,125",
      "5011425",
      "5,011,425",
      "1819300",
      "1,819,300",
    ];

    const forbiddenMoneyLabels = [
      t.comparison.label.selling,
      t.comparison.label.landedCost,
      t.comparison.label.marginPerUnit,
      t.comparison.label.marginOnLine,
      t.comparison.totals.bidTotal,
      t.comparison.totals.landedCost,
      t.comparison.totals.margin,
      t.comparison.selected,
      t.comparison.quote.ruledOut,
      t.tenders.request.columns.supplierPrice,
      t.tenders.request.key.choose,
      t.tenders.outcome.title,
    ];

    await withPhoneSession(browser, "04-non-owner-hides-money-and-rivals", async (page) => {
      const baseUrl = journeyBaseUrl();
      // Attach before the first navigation so every HTML document, prefetch, redirect,
      // and client-side Next.js RSC Flight payload is inspected alongside the DOM.
      const responses = captureAppResponses(page, baseUrl);

      async function assertNoSecretsOrMoney(
        currentPage: Page,
        expectedPath: string,
        expectedPayloadMarker: string,
        { checkRivalId = true }: { checkRivalId?: boolean } = {},
      ) {
        // Per-navigation capture control (ADR-0016): wait for the completed wire
        // response for this route carrying its expected public marker.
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

        const visibleText = await currentPage.locator("body").innerText();
        const rawHtml = await currentPage.content();
        const wireResponses = await responses.all();
        const secretsToCheck = checkRivalId
          ? [...forbiddenSecrets, ownerQuoteId]
          : forbiddenSecrets;

        for (const secret of secretsToCheck) {
          expect(visibleText).not.toContain(secret);
          expect(rawHtml).not.toContain(secret);

          for (const response of wireResponses) {
            expect(
              response.body,
              `leaked "${secret}" in ${response.url} (${response.contentType})`,
            ).not.toContain(secret);
          }
        }

        for (const label of forbiddenMoneyLabels) {
          expect(visibleText).not.toContain(label);
        }
      }

      const tenderPath = `/tenders/${tender.id}`;
      const sourcingPath = `/tenders/${tender.id}/items/${itemId}/quote`;
      const pendingSourcingPath = `/tenders/${tender.id}/items/${pendingItemId}/quote`;
      const ownQuoteEditPath = `/tenders/${tender.id}/items/${itemId}/quote/${colleagueQuoteId}/edit`;
      const editPath = `/tenders/${tender.id}/edit`;

      await signInInBrowser(page, baseUrl, {
        email: colleague.email,
        password: colleague.password,
        locale: "en",
      });

      // Worklist must also carry no commercial figures or rival Quotes in HTML or Flight.
      await assertNoSecretsOrMoney(page, "/tenders", clientName);

      // 1. Tender detail screen: colleague sees their own Quote, never money or rival Quotes.
      await page
        .getByRole("link", { name: new RegExp(escapeRegex(clientName)) })
        .click();
      await waitVisible(page.getByRole("heading", { level: 1, name: clientName }));
      await waitVisible(
        page.getByRole("heading", { level: 2, name: t.tenders.item.plural }),
      );
      // Two Items, so none stands open until it is pressed.
      await itemRow(page, productName).getByRole("button", { name: productName }).click();
      await waitVisible(page.getByText(ownSupplier));
      await waitVisible(page.getByText(/289\.50/));
      expect(await page.getByText(t.tenders.outcome.title).count()).toBe(0);
      expect(
        await itemRow(page, pendingProductName).getByText(t.tenders.request.words.none).count(),
      ).toBe(1);
      await assertNoSecretsOrMoney(page, tenderPath, ownSupplier);

      // 2. The panel for another price of the quoted Item: the Item, and nothing of anybody's
      //    prices. Over the request that lists this colleague's own.
      const adding = pricePanel(page, t.quotes.addTitle);

      await itemRow(page, productName)
        .getByRole("link", { name: t.tenders.request.price.addAnother })
        .click();
      await waitVisible(adding.getByLabel(t.quotes.supplier, { exact: true }));
      await assertNoSecretsOrMoney(page, sourcingPath, productName);
      await adding.getByRole("button", { name: t.app.panel.close }).click();
      await waitHidden(adding);

      // 3. Colleague's own Quote in the panel that corrects it: shows only their own prefilled
      //    values, with no commercial figures or rival Quote in form defaults or Flight payload.
      const correcting = pricePanel(page, t.quotes.editTitle);

      await page
        .getByRole("button", {
          name: t.tenders.request.morePrice.replace("{supplier}", ownSupplier),
        })
        .click();
      await page.getByRole("link", { name: t.quotes.edit }).click();
      await waitVisible(correcting);
      await correcting.locator("summary").click();
      expect(await correcting.getByLabel(t.quotes.supplier, { exact: true }).inputValue()).toBe(
        ownSupplier,
      );
      expect(
        await correcting.getByLabel(t.quotes.priceForOne.replace("{unit}", unit)).inputValue(),
      ).toBe("289.5");
      expect(
        await correcting.getByLabel(t.quotes.quotedUnit, { exact: true }).inputValue(),
      ).toBe(unit);
      expect(await correcting.getByLabel(t.quotes.leadTimeDays).inputValue()).toBe("9");
      await assertNoSecretsOrMoney(page, ownQuoteEditPath, ownSupplier);

      // Closed, then Tender detail -> Edit Tender screen (reachable by any org member).
      await correcting.getByRole("button", { name: t.app.panel.close }).click();
      await waitHidden(correcting);
      await waitVisible(page.getByRole("heading", { level: 1, name: clientName }));
      await (await openRequestMenu(page, t)).getByRole("link", { name: t.tenders.edit }).click();
      await waitVisible(page.getByRole("heading", { level: 1, name: t.tenders.edit }));
      await assertNoSecretsOrMoney(page, editPath, clientName);

      // 4. My work screen (reachable via bottom navigation): the pending Item with a
      //    priced rival Quote appears as a live row, with no money or rival Quote leaked.
      await page.getByRole("link", { name: t.myWork.title }).click();
      await waitVisible(page.getByRole("heading", { level: 1, name: t.myWork.title }));
      const pendingWorkRow = page.getByRole("button", {
        name: `${t.tenders.sourcing.source}: ${pendingProductName}`,
      });

      await waitVisible(pendingWorkRow);
      await assertNoSecretsOrMoney(page, "/my-work", pendingProductName);

      // Adding a price to the pending Item from My work says whose request it is for, and
      // withholds the Owner's priced rival Quote on that Item.
      await pendingWorkRow.click();
      await waitVisible(adding.getByText(new RegExp(`^${escapeRegex(clientName)} · `)));
      await assertNoSecretsOrMoney(page, pendingSourcingPath, pendingProductName);

      // 5. Direct URL to the Owner's Quote edit screen is a Quote that is not there (ADR-0044),
      //    with no leak in the answer, nor on the sourcing screen afterwards.
      const beforeDirectCount = (await responses.all()).length;
      const directEditPath = `/tenders/${tender.id}/items/${itemId}/quote/${ownerQuoteId}/edit`;
      const direct = await page.goto(`${baseUrl}${directEditPath}`);

      // `(app)/loading.tsx` can stream a 200 before `notFound()` runs, as in Journey 5.
      expect([200, 404]).toContain(direct?.status());
      await waitVisible(page.getByRole("heading", { level: 1, name: t.app.notFound.title }));
      expect(new URL(page.url()).pathname).toBe(directEditPath);
      expect(await page.locator("#unitPrice").count()).toBe(0);
      // Next.js echoes the route parameter the test itself supplied, so not the id here.
      await assertNoSecretsOrMoney(page, directEditPath, "NEXT_HTTP_ERROR_FALLBACK;404", {
        checkRivalId: false,
      });

      await page.goto(`${baseUrl}${sourcingPath}`);
      await waitVisible(adding);
      await waitVisible(page.getByText(ownSupplier));

      await expect
        .poll(
          async () => {
            const recent = (await responses.all()).slice(beforeDirectCount);

            return (
              recent.some((response) => response.pathname === directEditPath) &&
              recent.some(
                (response) =>
                  response.pathname === sourcingPath &&
                  response.body.includes(ownSupplier),
              )
            );
          },
          {
            timeout: 5_000,
            message: `expected captured responses for both ${directEditPath} and ${sourcingPath}`,
          },
        )
        .toBe(true);
      const afterDirectResponses = (await responses.all()).slice(beforeDirectCount);
      // On the sourcing screen itself, the rival UUID must still not appear in the rendered
      // DOM or in any response but the one to the address the test put it in.
      expect(await page.content()).not.toContain(ownerQuoteId);
      for (const response of afterDirectResponses) {
        if (response.pathname !== directEditPath) {
          expect(
            response.body,
            `leaked rival quoteId in ${response.url} (${response.contentType})`,
          ).not.toContain(ownerQuoteId);
        }
      }
      await assertNoSecretsOrMoney(page, sourcingPath, ownSupplier, {
        checkRivalId: false,
      });
    });
  });
});
