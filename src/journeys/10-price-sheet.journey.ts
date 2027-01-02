import { readFile } from "node:fs/promises";

import type { Browser, Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import type { Locale } from "@/i18n/config";

import {
  captureAppResponses,
  escapeRegex,
  fetchFromPage,
  itemRow,
  journeyBaseUrl,
  launchJourneyBrowser,
  messagesFor,
  openRequestMenu,
  pricePanel,
  signInInBrowser,
  waitVisible,
  withPhoneSession,
} from "./browser";
import { JourneyWorld, relativeDates, todayInOrg } from "./fixtures";
import { figuresIn, findSecrets, openWorkbook, type CellValue, type OpenedWorkbook } from "./workbook";

/**
 * Journey 10 (English & Simplified Chinese):
 * The Owner downloads the price sheet at 7% VAT and again at 7.5%, and the file says what
 * the client is offered and nothing about where it comes from. An Assignee who is not the
 * Owner has no button and gets nothing from the address.
 *
 * Breaks in the app that would turn this journey red:
 * - A wrong Item, code, quantity, price, VAT figure or total, or figures written as text.
 * - The rate on screen not being the rate in the file, or `7,5` being taken for a number.
 * - A supplier, Quote price, Landed Cost, Margin, note or colleague anywhere in the file:
 *   a cell, a hidden sheet, row or column, a comment, a property, a name or an embedded file.
 * - The Assignee whose own Quote was selected being sent a selling price, a Landed Cost, a
 *   Margin or the Owner's rival Quote, on screen or only in the HTML or Flight payload.
 * - `PriceSheetStep` drawn for a non-Owner, or `loadPriceSheet` answering one.
 *
 * The figures are worked out by hand here, not by the app's own arithmetic:
 *   gowns  500 × 6,891.75     = 3,445,875.00   VAT 7%  241,211.25   7.5%  258,440.63
 *   tape   33.5 × 12.3456     =       413.58   VAT 7%       28.95   7.5%       31.02
 *   total                       3,446,288.58           241,240.20         258,471.65
 */

type SheetFixture = {
  orgName: string;
  ownerName: string;
  assigneeName: string;
  clientName: string;
  title: string;
  gowns: { product: string; specification: string; unit: string };
  tape: { product: string; offered: string; unit: string };
  caps: { product: string; unit: string };
  suppliers: { selected: string; rival: string; tape: string; caps: string };
  notes: { tender: string; selected: string; rival: string };
  priced: string;
  unpriced: string;
};

const fixturesByLocale: Record<Locale, SheetFixture> = {
  en: {
    orgName: "Osprey Medical Trading",
    ownerName: "Anong Phrommin",
    assigneeName: "Prasert Kaewta",
    clientName: "Fernhill Community Hospital",
    title: "Theatre consumables",
    gowns: { product: "Reinforced surgical gowns", specification: "Level 3, size L", unit: "pack of 10" },
    tape: { product: "Silk surgical tape", offered: "Paper surgical tape", unit: "roll" },
    caps: { product: "Bouffant caps", unit: "box" },
    suppliers: {
      selected: "Marlowe Textiles",
      rival: "Quillfeather Medical",
      tape: "Tidewater Adhesives",
      caps: "Juniper Headwear",
    },
    notes: {
      tender: "Client will accept a higher bid",
      selected: "Ask for a rebate in March",
      rival: "Slow to answer last year",
    },
    priced: "2 of 3 items have a selling price",
    unpriced: "1 item stays on the sheet with no selling price, and out of the totals.",
  },
  "zh-Hans": {
    orgName: "鱼鹰医疗贸易",
    ownerName: "方晴",
    assigneeName: "郑凯",
    clientName: "蕨山社区医院",
    title: "手术室耗材",
    gowns: { product: "加强型手术衣", specification: "三级防护，L 码", unit: "10 件/包" },
    tape: { product: "丝质医用胶带", offered: "纸质医用胶带", unit: "卷" },
    caps: { product: "一次性圆帽", unit: "盒" },
    suppliers: {
      selected: "马洛纺织",
      rival: "羽笔医疗器械",
      tape: "潮汐胶粘制品",
      caps: "杜松帽业",
    },
    notes: {
      tender: "客户可以接受更高的报价",
      selected: "三月份再谈返点",
      rival: "去年回复很慢",
    },
    priced: "共 3 个产品项，2 个有售价",
    unpriced: "1 个产品项没有售价：保留在表中，不计入合计。",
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

async function download(page: Page, locale: Locale) {
  // The file is dated the organisation's day it was asked for, and a run can cross midnight.
  const dayBefore = todayInOrg();
  const coming = page.waitForEvent("download");

  await page
    .getByRole("button", { name: messagesFor(locale).priceSheet.download, exact: true })
    .click();

  const arrived = await coming;
  const bytes = await readFile(await arrived.path());
  const days = [dayBefore, todayInOrg()];

  return {
    name: arrived.suggestedFilename(),
    days,
    workbook: await openWorkbook(browser, bytes),
  };
}

describe.each<Locale>(["en", "zh-Hans"])(
  "Journey 10: the Owner downloads a price sheet that keeps our costs to ourselves (%s)",
  (locale) => {
    it("walks the full flow at 390×844", async () => {
      const t = messagesFor(locale);
      const data = fixturesByLocale[locale];
      const { today, daysFromNow } = relativeDates();

      world = new JourneyWorld();
      const orgId = await world.createOrg(data.orgName);
      const owner = await world.createMember(orgId, {
        name: data.ownerName,
        emailPrefix: `j10-owner-${locale}`,
        locale,
      });
      const assignee = await world.createMember(orgId, {
        name: data.assigneeName,
        emailPrefix: `j10-assignee-${locale}`,
        locale,
      });

      const tender = await world.createTender(owner, {
        clientName: data.clientName,
        title: data.title,
        dateReceived: today,
        internalQuoteDeadline: daysFromNow(4),
        clientSubmissionDeadline: daysFromNow(10),
        expectedDecisionDate: null,
        notes: data.notes.tender,
        items: [
          {
            productName: data.gowns.product,
            description: data.gowns.specification,
            quantity: 500,
            unit: data.gowns.unit,
            materialCode: "MC-71004",
            clientRequestNumber: "PR-8801",
          },
          {
            productName: data.tape.product,
            description: null,
            quantity: 33.5,
            unit: data.tape.unit,
            // A leading zero is part of a code and is lost the moment it is a number.
            materialCode: "00471",
            clientRequestNumber: "PR-8802",
          },
          {
            productName: data.caps.product,
            description: null,
            quantity: 120,
            unit: data.caps.unit,
          },
        ],
      });
      const [gowns, tape, caps] = tender.items;

      for (const item of tender.items) await world.assign(owner, item.id, assignee);
      await world.assign(owner, gowns.id, owner);

      const quote = {
        leadTimeDays: 12,
        matchType: "exact",
        alternativeProductName: null,
        detailNotes: null,
        quotedAt: today,
      } as const;
      const selectedQuoteId = await world.enterQuote(assignee, {
        ...quote,
        tenderItemId: gowns.id,
        supplierName: data.suppliers.selected,
        unitPrice: 4137.25,
        quotedUnit: data.gowns.unit,
        detailNotes: data.notes.selected,
      });
      const rivalQuoteId = await world.enterQuote(owner, {
        ...quote,
        tenderItemId: gowns.id,
        supplierName: data.suppliers.rival,
        unitPrice: 4741.8,
        quotedUnit: data.gowns.unit,
        detailNotes: data.notes.rival,
      });
      const tapeQuoteId = await world.enterQuote(assignee, {
        ...quote,
        tenderItemId: tape.id,
        supplierName: data.suppliers.tape,
        unitPrice: 7.6543,
        quotedUnit: data.tape.unit,
        matchType: "alternative",
        alternativeProductName: data.tape.offered,
      });
      // Quoted, and with no selling price: on the sheet, and not one figure beside it.
      const capsQuoteId = await world.enterQuote(assignee, {
        ...quote,
        tenderItemId: caps.id,
        supplierName: data.suppliers.caps,
        unitPrice: 61.85,
        quotedUnit: data.caps.unit,
      });

      await world.selectAndPrice(owner, {
        tenderItemId: gowns.id,
        quoteId: selectedQuoteId,
        landedCostPerUnit: 4379.5,
        sellingPricePerUnit: 6891.75,
      });
      await world.selectAndPrice(owner, {
        tenderItemId: tape.id,
        quoteId: tapeQuoteId,
        landedCostPerUnit: 8.1122,
        sellingPricePerUnit: 12.3456,
      });

      const secrets = {
        words: [
          ...Object.values(data.suppliers),
          ...Object.values(data.notes),
          data.ownerName,
          data.assigneeName,
          owner.email,
          assignee.email,
          owner.id,
          assignee.id,
          selectedQuoteId,
          rivalQuoteId,
          tapeQuoteId,
          capsQuoteId,
          t.quotes.supplier,
          t.tenders.notes,
          t.comparison.label.landedCost,
          t.comparison.label.marginPerUnit,
          t.comparison.label.marginOnLine,
          t.comparison.totals.landedCost,
          t.comparison.totals.margin,
        ],
        figures: [
          // Quotes, each and by the line.
          4137.25, 4741.8, 7.6543, 61.85, 2068625, 2370900, 256.41905, 7422,
          // Landed Cost, each, by the line and in all.
          4379.5, 8.1122, 2189750, 271.7587, 2190021.7587,
          // Margin, likewise.
          2512.25, 4.2334, 1256125, 141.8189, 1256266.8189,
        ],
      };
      const file = t.priceSheet.file;
      const expectedRows = (
        date: string,
        rate: string,
        [gownsVat, gownsGross]: number[],
        [tapeVat, tapeGross]: number[],
        [totalVat, totalGross]: number[],
      ): CellValue[][] => [
        [file.client, data.clientName],
        [file.reference, tender.reference],
        [file.date, date],
        [file.currency, "THB"],
        [],
        [
          file.number,
          file.name,
          file.specification,
          file.offeredInstead,
          file.materialCode,
          file.clientRequestNumber,
          file.quantity,
          file.unit,
          file.unitPrice,
          file.net,
          file.vat.replace("{rate}", rate),
          file.gross,
        ],
        [1, data.gowns.product, data.gowns.specification, null, "MC-71004", "PR-8801", 500, data.gowns.unit, 6891.75, 3445875, gownsVat, gownsGross],
        [2, data.tape.product, null, data.tape.offered, "00471", "PR-8802", 33.5, data.tape.unit, 12.3456, 413.58, tapeVat, tapeGross],
        [3, data.caps.product, null, null, null, null, 120, data.caps.unit],
        [null, null, null, null, null, null, null, null, file.total, 3446288.58, totalVat, totalGross],
      ];

      function assertOnlyThePriceSheet(
        { workbook: opened, days }: { workbook: OpenedWorkbook; days: string[] },
        rowsDated: (date: string) => CellValue[][],
      ) {
        // The day just before the download or just after it: the same day, except at midnight.
        const date = String(opened.sheets[0]?.rows[2]?.[1]);

        expect(days).toContain(date);

        const rows = rowsDated(date);

        expect(findSecrets(opened, secrets)).toEqual([]);
        // One sheet in plain sight, and no part that a comment, a property or an embedded
        // file could be in.
        expect(opened.sheets).toEqual([
          { name: file.sheet, state: "visible", rows, hiddenRowsOrColumns: 0, formulas: 0 },
        ]);
        expect([...opened.paths].sort()).toEqual([
          "[Content_Types].xml",
          "_rels/.rels",
          "xl/_rels/workbook.xml.rels",
          "xl/sharedStrings.xml",
          "xl/styles.xml",
          "xl/workbook.xml",
          "xl/worksheets/sheet1.xml",
        ]);
        // The search finds what is there (ADR-0016), or an empty answer would mean nothing.
        expect(
          findSecrets(opened, { words: [data.tape.offered], figures: [6891.75] }).length,
        ).toBeGreaterThan(1);
      }

      const baseUrl = journeyBaseUrl();
      const sheetUrl = `${baseUrl}/tenders/${tender.id}/price-sheet?vat=7`;

      await withPhoneSession(browser, `10-price-sheet-owner-${locale}`, async (page) => {
        await signInInBrowser(page, baseUrl, {
          email: owner.email,
          password: owner.password,
          locale,
        });
        await page
          .getByRole("link", { name: new RegExp(escapeRegex(data.clientName)) })
          .click();
        await waitVisible(page.getByRole("heading", { level: 1, name: data.clientName }));
        // What must not be in the file is on this very screen.
        await waitVisible(page.getByText(data.suppliers.caps).first());

        // One Item still has no price chosen, so the sheet is not the next step yet: it is in the
        // menu, where it can be made at any time.
        const sheet = await openRequestMenu(page, t);

        await sheet.getByRole("link", { name: t.priceSheet.open, exact: true }).click();
        // The foot of the page says the same thing in the same words.
        await waitVisible(page.getByRole("paragraph").filter({ hasText: data.priced }));
        await waitVisible(page.getByText(data.unpriced, { exact: true }));
        await waitVisible(
          page.getByText(t.priceSheet.offeredInstead.replace("{name}", data.tape.offered)),
        );

        const vat = page.getByLabel(t.priceSheet.vat, { exact: true });

        expect(await vat.inputValue()).toBe("7");

        const atSeven = await download(page, locale);

        expect(atSeven.name).toBe(`${tender.reference}-price-sheet.xlsx`);
        assertOnlyThePriceSheet(
          atSeven,
          (date) =>
            expectedRows(date, "7", [241211.25, 3687086.25], [28.95, 442.53], [241240.2, 3687528.78]),
        );

        // `7,5` is seventy-five to one reader and seven and a half to another.
        await vat.fill("7,5");
        await page.getByRole("button", { name: t.priceSheet.download, exact: true }).click();
        await waitVisible(page.getByText(t.priceSheet.wrongVat, { exact: true }));

        await vat.fill("7.5");
        assertOnlyThePriceSheet(
          await download(page, locale),
          (date) =>
            expectedRows(date, "7.5", [258440.63, 3704315.63], [31.02, 444.6], [258471.65, 3704760.23]),
        );

        // Control (ADR-0016): the address the Assignee is refused below does answer.
        const direct = await fetchFromPage(page, sheetUrl);

        expect(direct.status).toBe(200);
        expect(direct.body.startsWith("PK")).toBe(true);
      });

      await withPhoneSession(browser, `10-price-sheet-assignee-${locale}`, async (page) => {
        const responses = captureAppResponses(page, baseUrl);
        // Every Quote but the Owner's is this reader's own, so those suppliers and prices may
        // be here. What was made of them, and the Owner's Quote, may not.
        const withheld = [data.suppliers.rival, data.notes.rival, rivalQuoteId];
        const withheldFigures = [
          // The Owner's Quote, each and by the line.
          4741.8, 2370900,
          // Selling prices, each, by the line and in all.
          6891.75, 12.3456, 3445875, 413.5776, 3446288.58,
          // Landed Cost, likewise.
          4379.5, 8.1122, 2189750, 271.7587, 2190021.7587,
          // Margin, likewise.
          2512.25, 4.2334, 1256125, 141.8189, 1256266.8189,
        ];
        const withheldLabels = [
          t.comparison.label.selling,
          t.comparison.label.landedCost,
          t.comparison.label.marginPerUnit,
          t.comparison.label.marginOnLine,
          t.comparison.totals.bidTotal,
          t.comparison.totals.landedCost,
          t.comparison.totals.margin,
        ];

        async function assertNothingWithheld(path: string, marker: string) {
          // Control (ADR-0016): this route's own response was captured, with its content.
          await expect
            .poll(
              async () =>
                (await responses.all()).some(
                  ({ pathname, body }) => pathname === path && body.includes(marker),
                ),
              { timeout: 5_000, message: `expected a captured ${path} containing "${marker}"` },
            )
            .toBe(true);

          const visible = await page.locator("body").innerText();
          const html = await page.content();
          const wire = await responses.all();

          for (const secret of withheld) {
            expect(visible).not.toContain(secret);
            expect(html, `leaked "${secret}" on ${path}`).not.toContain(secret);

            for (const { url, body } of wire) {
              expect(body, `leaked "${secret}" in ${url}`).not.toContain(secret);
            }
          }

          // However they are written, rounded or not, and whether or not anybody can see them.
          expect(figuresIn(visible, withheldFigures), `figures shown on ${path}`).toEqual([]);
          expect(figuresIn(html, withheldFigures), `figures in the HTML of ${path}`).toEqual([]);

          for (const { url, body } of wire) {
            expect(figuresIn(body, withheldFigures), `figures sent in ${url}`).toEqual([]);
          }

          for (const label of withheldLabels) expect(visible).not.toContain(label);
        }

        await signInInBrowser(page, baseUrl, {
          email: assignee.email,
          password: assignee.password,
          locale,
        });
        await page
          .getByRole("link", { name: new RegExp(escapeRegex(data.clientName)) })
          .click();
        await waitVisible(page.getByRole("heading", { level: 1, name: data.clientName }));
        // The whole screen has arrived, down to its last part, and is opened to all it holds.
        for (const { product } of [data.gowns, data.tape, data.caps]) {
          await itemRow(page, product).getByRole("button", { name: product, exact: true }).click();
        }
        await waitVisible(page.getByText(data.suppliers.selected).first());
        await waitVisible(page.getByRole("link", { name: t.tenders.item.add }));
        expect(await page.getByText(t.priceSheet.open, { exact: true }).count()).toBe(0);
        expect(await page.content()).not.toContain("/price-sheet");
        await assertNothingWithheld(`/tenders/${tender.id}`, data.suppliers.selected);

        await page.goto(`${baseUrl}/tenders/${tender.id}/price-sheet/edit`);
        expect(await page.locator("input[name=vat]").count()).toBe(0);
        expect(await page.content()).not.toContain(data.suppliers.selected);
        expect(await page.content()).not.toContain(data.suppliers.rival);

        // Nor one tap further in, on the Item whose Quote of theirs was selected.
        const sourcing = `/tenders/${tender.id}/items/${gowns.id}/quote`;

        await page.goto(`${baseUrl}${sourcing}`);
        await waitVisible(page.getByText(data.suppliers.selected).first());
        await assertNothingWithheld(sourcing, data.suppliers.selected);

        const correcting = `${sourcing}/${selectedQuoteId}/edit`;

        await page.goto(`${baseUrl}${correcting}`);
        await waitVisible(pricePanel(page, t.quotes.editTitle));
        expect(await page.getByLabel(t.quotes.supplier, { exact: true }).inputValue()).toBe(
          data.suppliers.selected,
        );
        await assertNothingWithheld(correcting, data.suppliers.selected);

        const refused = await fetchFromPage(page, sheetUrl);

        // The body comes back one character per byte, and the sentence is UTF-8.
        expect({
          ...refused,
          body: Buffer.from(refused.body, "latin1").toString("utf8"),
        }).toEqual({
          status: 404,
          body: t.priceSheet.cannotDownload,
          disposition: null,
        });
      });
    });
  },
);
