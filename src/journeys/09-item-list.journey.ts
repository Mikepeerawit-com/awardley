import type { Browser, Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import type { Locale } from "@/i18n/config";
import { row, workbook } from "@/test/workbook";

import {
  goBack,
  itemRow,
  journeyBaseUrl,
  launchJourneyBrowser,
  messagesFor,
  openRequestMenu,
  signInInBrowser,
  waitHidden,
  waitVisible,
  withPhoneSession,
} from "./browser";
import { JourneyWorld, relativeDates, type SavedItem } from "./fixtures";

/**
 * Journey 9 (English & Simplified Chinese):
 * A member pastes a client's list to record a Tender, then adds a second list to it from an
 * .xlsx file. Each time they see what Awardley understood, put right the lines it could not
 * read, confirm with one button, and find exactly those Items on the Tender.
 *
 * Breaks in the app that would turn this journey red:
 * - The reader putting a column in the wrong field, reading `10-20` or "about 100" as a
 *   number, giving the totals row to an Item, or dropping a line without saying so.
 * - A row that was not read being only counted, with its words shown nowhere.
 * - A marked line not showing what was written, or not holding the button until it is fixed.
 * - Anything being saved before the button is pressed, or saved twice.
 * - A Material Code already on the Tender going in a second time from the file.
 * - Codes, quantities, units or order changing between the screen and the database.
 *
 * Accessibility / role-locator note (not changed in the app):
 * - On the edit screen every Item's inputs carry the same labels, so the nth Item's are
 *   found by position, as an Item card's were on the old record screen.
 */

type ListFixture = {
  orgName: string;
  memberName: string;
  clientName: string;
  title: string;
  /** Rows as Excel puts them on the clipboard. The third Item's quantity is two numbers. */
  pasted: string[][];
  pastedSays: { found: string; needLook: string; leftOut: string; unused: string };
  /** The third Item's quantity once the client has been asked. */
  correctedQuantity: string;
  pastedItems: SavedItem[];
  file: { name: string; rows: (string | number)[][] };
  fileSays: { found: string; needLook: string; oneLeft: string; add: string; added: string };
  /** As written in the file, where a number should be. */
  unclearQuantity: string;
  fileItems: SavedItem[];
  /** An order written under the client's own row numbers, where no heading names a field. */
  strayOrder: string;
  strayOrderSays: string;
};

const fixturesByLocale: Record<Locale, ListFixture> = {
  en: {
    orgName: "Harrier Clinical Supply",
    memberName: "Malee Srisuk",
    clientName: "Stonebridge Day Hospital",
    title: "January ward list",
    pasted: [
      ["No.", "Item", "Specification", "Quantity", "Unit", "Material code", "PR no", "Remarks"],
      ["1", "Nitrile examination gloves", "Size M, powder-free", "1,200", "box", "MC-40017", "PR-2201", "Urgent"],
      ["2", "Three-ply surgical masks", "Ear loop", "5000", "piece", "MC-40022", "PR-2201", ""],
      ["3", "Sterile gauze swabs", "10 x 10 cm", "10-20", "pack", "MC-40035", "PR-2207", ""],
      ["4", "Nitrile examination gloves", "Size L", "300.5", "box", "MC-40017", "PR-2207", ""],
      ["Total", "", "", "6500.5", "", "", "", ""],
    ],
    pastedSays: {
      found: "4 items found",
      needLook: "1 line needs a look",
      leftOut: "1 row left out: hidden, totals or repeated headings.",
      unused: "Columns not used: No. · Remarks",
    },
    correctedQuantity: "15",
    pastedItems: [
      { productName: "Nitrile examination gloves", description: "Size M, powder-free", quantity: 1200, unit: "box", materialCode: "MC-40017", clientRequestNumber: "PR-2201" },
      { productName: "Three-ply surgical masks", description: "Ear loop", quantity: 5000, unit: "piece", materialCode: "MC-40022", clientRequestNumber: "PR-2201" },
      { productName: "Sterile gauze swabs", description: "10 x 10 cm", quantity: 15, unit: "pack", materialCode: "MC-40035", clientRequestNumber: "PR-2207" },
      { productName: "Nitrile examination gloves", description: "Size L", quantity: 300.5, unit: "box", materialCode: "MC-40017", clientRequestNumber: "PR-2207" },
    ],
    file: {
      name: "extra items.xlsx",
      rows: [
        ["Extra items for January"],
        ["Product name", "Material code", "Qty", "UOM", "PR no"],
        ["Digital thermometers", "MC-50011", 40, "piece", "PR-2301"],
        ["Crepe bandages 10 cm", "MC-50012", "about 100", "roll", "PR-2301"],
        ["Nitrile gloves again", "MC-40017", 50, "box", "PR-2301"],
        ["Wooden tongue depressors", "MC-50013", 2500, "piece", "PR-2302"],
      ],
    },
    fileSays: {
      found: "4 items found",
      needLook: "2 lines need a look",
      oneLeft: "1 line needs a look",
      add: "Add 3 items",
      added: "3 items added.",
    },
    unclearQuantity: "about 100",
    fileItems: [
      { productName: "Digital thermometers", description: null, quantity: 40, unit: "piece", materialCode: "MC-50011", clientRequestNumber: "PR-2301" },
      { productName: "Crepe bandages 10 cm", description: null, quantity: 100, unit: "roll", materialCode: "MC-50012", clientRequestNumber: "PR-2301" },
      { productName: "Wooden tongue depressors", description: null, quantity: 2500, unit: "piece", materialCode: "MC-50013", clientRequestNumber: "PR-2302" },
    ],
    strayOrder: "Also 20 boxes of alcohol wipes",
    strayOrderSays: "1 row was not read. Check for items to add:",
  },
  "zh-Hans": {
    orgName: "鹞鹰临床用品",
    memberName: "苏敏",
    clientName: "石桥日间医院",
    title: "一月病房清单",
    pasted: [
      ["序号", "物料名称", "规格型号", "数量", "单位", "物料编码", "申请单号", "备注"],
      ["1", "丁腈检查手套", "M 码，无粉", "1,200", "盒", "MC-40017", "PR-2201", "加急"],
      ["2", "三层医用外科口罩", "挂耳式", "5000", "个", "MC-40022", "PR-2201", ""],
      ["3", "无菌纱布片", "10 x 10 cm", "10-20", "包", "MC-40035", "PR-2207", ""],
      ["4", "丁腈检查手套", "L 码", "300.5", "盒", "MC-40017", "PR-2207", ""],
      ["合计", "", "", "6500.5", "", "", "", ""],
    ],
    pastedSays: {
      found: "找到 4 个产品项",
      needLook: "1 行需要检查",
      leftOut: "未读取 1 行：隐藏行、合计或重复的表头。",
      unused: "未使用的列：序号 · 备注",
    },
    correctedQuantity: "15",
    pastedItems: [
      { productName: "丁腈检查手套", description: "M 码，无粉", quantity: 1200, unit: "盒", materialCode: "MC-40017", clientRequestNumber: "PR-2201" },
      { productName: "三层医用外科口罩", description: "挂耳式", quantity: 5000, unit: "个", materialCode: "MC-40022", clientRequestNumber: "PR-2201" },
      { productName: "无菌纱布片", description: "10 x 10 cm", quantity: 15, unit: "包", materialCode: "MC-40035", clientRequestNumber: "PR-2207" },
      { productName: "丁腈检查手套", description: "L 码", quantity: 300.5, unit: "盒", materialCode: "MC-40017", clientRequestNumber: "PR-2207" },
    ],
    file: {
      name: "补充清单.xlsx",
      rows: [
        ["一月补充清单"],
        ["产品名称", "物料编码", "数量", "单位", "申请单号"],
        ["电子体温计", "MC-50011", 40, "个", "PR-2301"],
        ["弹性绷带 10 cm", "MC-50012", "约100", "卷", "PR-2301"],
        ["再加丁腈手套", "MC-40017", 50, "盒", "PR-2301"],
        ["木制压舌板", "MC-50013", 2500, "支", "PR-2302"],
      ],
    },
    fileSays: {
      found: "找到 4 个产品项",
      needLook: "2 行需要检查",
      oneLeft: "1 行需要检查",
      add: "添加 3 个产品项",
      added: "已添加 3 个产品项。",
    },
    unclearQuantity: "约100",
    fileItems: [
      { productName: "电子体温计", description: null, quantity: 40, unit: "个", materialCode: "MC-50011", clientRequestNumber: "PR-2301" },
      { productName: "弹性绷带 10 cm", description: null, quantity: 100, unit: "卷", materialCode: "MC-50012", clientRequestNumber: "PR-2301" },
      { productName: "木制压舌板", description: null, quantity: 2500, unit: "支", materialCode: "MC-50013", clientRequestNumber: "PR-2302" },
    ],
    strayOrder: "另加酒精棉片 20 盒",
    strayOrderSays: "有 1 行未能识别。请查看是否有需要添加的产品项：",
  },
};

const asCopied = (rows: string[][]) => rows.map((cells) => cells.join("\t")).join("\n");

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

/** Opens the record screen from the worklist and pastes into the box with the keyboard. */
async function pasteIntoNewTender(page: Page, locale: Locale, text: string): Promise<void> {
  const t = messagesFor(locale);

  await page.getByRole("link", { name: t.tenders.record }).click();
  await waitVisible(page.getByRole("heading", { level: 1, name: t.tenders.record }));

  // The headless browser's own clipboard, never the computer's.
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate((copied) => navigator.clipboard.writeText(copied), text);
  await page.getByLabel(t.tenders.list.label, { exact: true }).focus();
  await page.keyboard.press("ControlOrMeta+V");
}

/** Opens the edit screen and every Item on it, and reads back what its inputs hold. */
async function itemsOnEditScreen(
  page: Page,
  locale: Locale,
  expected: SavedItem[],
): Promise<Record<string, string>[]> {
  const t = messagesFor(locale);
  const items = page.locator("section#items");

  for (const productName of new Set(expected.map((item) => item.productName))) {
    for (const heading of await items
      .getByRole("heading", { level: 3, name: productName, exact: true })
      .all()) {
      await heading.click();
    }
  }

  const labels = {
    productName: t.tenders.item.productName,
    description: t.tenders.item.description,
    quantity: t.tenders.item.quantity,
    unit: t.tenders.item.unit,
    materialCode: t.tenders.item.materialCode,
    clientRequestNumber: t.tenders.item.clientRequestNumber,
  };
  const read: Record<string, string>[] = expected.map(() => ({}));

  for (const [field, label] of Object.entries(labels)) {
    const inputs = items.getByLabel(label, { exact: true });

    expect(await inputs.count()).toBe(expected.length);

    for (const [index] of expected.entries()) {
      await waitVisible(inputs.nth(index));
      read[index][field] = await inputs.nth(index).inputValue();
    }
  }

  return read;
}

const asTyped = (items: SavedItem[]) =>
  items.map((item) => ({
    productName: item.productName,
    description: item.description ?? "",
    quantity: String(item.quantity),
    unit: item.unit,
    materialCode: item.materialCode ?? "",
    clientRequestNumber: item.clientRequestNumber ?? "",
  }));

describe.each<Locale>(["en", "zh-Hans"])(
  "Journey 9: read a client's list, pasted and from a file, into a Tender (%s)",
  (locale) => {
    it("walks the full flow at 390×844", async () => {
      const t = messagesFor(locale);
      const data = fixturesByLocale[locale];
      const { daysFromNow } = relativeDates();

      world = new JourneyWorld();
      const orgId = await world.createOrg(data.orgName);
      const member = await world.createMember(orgId, {
        name: data.memberName,
        emailPrefix: `j9-member-${locale}`,
        locale,
      });

      await withPhoneSession(browser, `09-item-list-${locale}`, async (page) => {
        await signInInBrowser(page, journeyBaseUrl(), {
          email: member.email,
          password: member.password,
          locale,
        });

        // 1. Pasted. A paste is read at once, and what was understood is said in words.
        await pasteIntoNewTender(page, locale, asCopied(data.pasted));

        for (const sentence of Object.values(data.pastedSays)) {
          await waitVisible(page.getByText(sentence, { exact: true }));
        }

        // Each field has its own column now. Check the order against the client's list.
        for (const [index, item] of data.pastedItems.entries()) {
          const line = page.getByRole("listitem", {
            name: t.tenders.request.itemNumber.replace("{number}", String(index + 1)),
            exact: true,
          });
          for (const value of [item.productName, item.description, item.unit, item.materialCode, item.clientRequestNumber]) {
            if (value) await waitVisible(line.getByText(value, { exact: true }));
          }
          if (index !== 2) await waitVisible(line.getByText(item.quantity.toLocaleString("en-US"), { exact: true }));
        }

        // The line it could not read is there, open, with the figure as the client wrote it.
        const unread = page
          .getByRole("listitem")
          .filter({ hasText: data.pastedItems[2].productName });

        await waitVisible(unread.getByText(t.tenders.list.problem.unreadable_quantity));
        const quantity = unread.getByLabel(t.tenders.item.quantity, { exact: true });

        expect(await quantity.inputValue()).toBe(data.pasted[3][3]);

        await page.getByLabel(t.tenders.client, { exact: true }).fill(data.clientName);
        await page
          .getByLabel(t.tenders.clientSubmissionDeadline, { exact: true })
          .fill(daysFromNow(12));
        await page.getByRole("heading", { name: t.tenders.list.more, exact: true }).click();
        await page.getByLabel(t.tenders.tenderTitle, { exact: true }).fill(data.title);

        // Everything else is filled in, so it is that line alone that holds the button.
        const create = page.getByRole("button", { name: t.tenders.form.create });

        await waitVisible(page.getByRole("button", { name: t.tenders.list.problem.unreadable_quantity }));
        expect(await create.isDisabled()).toBe(true);

        await quantity.fill(data.correctedQuantity);
        await waitVisible(page.getByText(t.tenders.list.ready, { exact: true }));
        expect(await world.savedTenderIds(orgId)).toEqual([]);

        await create.click();
        await waitVisible(page.getByRole("heading", { level: 1, name: data.clientName }));
        await waitVisible(page.getByText(data.title, { exact: true }));

        for (const { productName } of data.pastedItems) {
          await waitVisible(page.getByText(productName, { exact: true }).first());
        }

        const tenderIds = await world.savedTenderIds(orgId);

        expect(tenderIds).toHaveLength(1);
        expect(new URL(page.url()).pathname).toBe(`/tenders/${tenderIds[0]}`);
        expect(await world.savedItems(tenderIds[0])).toEqual(data.pastedItems);

        // The codes stand on the edit screen, Item by Item.
        await (await openRequestMenu(page, t)).getByRole("link", { name: t.tenders.edit }).click();
        await waitVisible(page.getByRole("heading", { level: 1, name: t.tenders.edit }));
        expect(await itemsOnEditScreen(page, locale, data.pastedItems)).toEqual(
          asTyped(data.pastedItems),
        );

        // 2. From a file, onto the same Tender.
        await page
          .getByRole("heading", { level: 3, name: t.tenders.item.add, exact: true })
          .click();

        const picking = page.waitForEvent("filechooser");

        await page.getByRole("button", { name: t.tenders.list.chooseFile }).click();
        await (await picking).setFiles({
          name: data.file.name,
          mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          buffer: Buffer.from(
            workbook([{ data: data.file.rows.map((cells) => row(cells)).join("") }]),
          ),
        });

        await waitVisible(page.getByText(data.fileSays.found, { exact: true }));
        await waitVisible(page.getByText(data.fileSays.needLook, { exact: true }));

        // One quantity is not a number, and one code is on this Tender already.
        const unclear = page
          .getByRole("listitem")
          .filter({ hasText: data.fileItems[1].productName });
        const repeated = page
          .getByRole("listitem")
          .filter({ hasText: String(data.file.rows[4][0]) });

        await waitVisible(unclear.getByText(t.tenders.list.problem.unreadable_quantity));
        expect(
          await unclear.getByLabel(t.tenders.item.quantity, { exact: true }).inputValue(),
        ).toBe(data.unclearQuantity);
        await waitVisible(repeated.getByText(t.tenders.list.problem.code_on_tender));
        await waitVisible(page.getByRole("button", { name: t.tenders.list.problem.unreadable_quantity }));

        await repeated.getByRole("button", { name: t.tenders.request.moreItem.replace("{number}", String(data.pastedItems.length + 3)) }).click();
        await page.getByRole("dialog").getByRole("button", { name: t.tenders.item.remove }).click();
        await waitVisible(page.getByText(data.fileSays.oneLeft, { exact: true }));

        const add = page.getByRole("button", { name: data.fileSays.add, exact: true });

        expect(await add.isDisabled()).toBe(true);
        await unclear
          .getByLabel(t.tenders.item.quantity, { exact: true })
          .fill(String(data.fileItems[1].quantity));
        await waitVisible(page.getByText(t.tenders.list.ready, { exact: true }));
        expect(await world.savedItems(tenderIds[0])).toEqual(data.pastedItems);

        await add.click();
        await waitVisible(page.getByText(data.fileSays.added, { exact: true }));

        const everything = [...data.pastedItems, ...data.fileItems];

        expect(await world.savedItems(tenderIds[0])).toEqual(everything);

        await page.reload();
        await waitVisible(page.getByRole("heading", { level: 1, name: t.tenders.edit }));
        expect(await itemsOnEditScreen(page, locale, everything)).toEqual(asTyped(everything));

        // And the quantities on the Tender itself.
        await goBack(page, t);
        await waitVisible(page.getByRole("heading", { level: 1, name: data.clientName }));

        const quantities = page.locator("#items .c-quantity");

        await waitVisible(quantities.first());
        expect(await quantities.allInnerTexts()).toEqual(
          everything.map(({ quantity: count, unit }) => `${count.toLocaleString("en-US")} ${unit}`),
        );

        // The request itself opens the two panels. A saved addition appears in its own
        // row, and a correction changes just that row, in the same place.
        await page.getByRole("link", { name: t.tenders.item.add }).click();
        const adding = page.getByRole("dialog", { name: t.tenders.item.add });
        await adding.getByLabel(t.tenders.list.label).fill("Item\tQty\tUnit\nCable\t3\tbox");
        await adding.getByRole("button", { name: t.tenders.list.read }).click();
        await waitVisible(adding.getByRole("listitem", {
          name: t.tenders.request.itemNumber.replace("{number}", "8"),
        }));
        await adding.getByRole("button", { name: locale === "en" ? "Add 1 item" : "添加 1 个产品项" }).click();
        await waitHidden(adding);

        // On a phone the menu is on the open row.
        const cable = itemRow(page, "Cable");
        await cable.getByRole("button", { name: "Cable", exact: true }).click();
        await cable.getByRole("button", {
          name: t.tenders.request.moreItem.replace("{number}", "8"), exact: true,
        }).click();
        await page.getByRole("link", { name: t.tenders.request.editItem }).click();
        const editing = page.getByRole("dialog", { name: t.tenders.request.editItem });
        const amount = editing.getByLabel(t.tenders.item.quantity, { exact: true });
        expect(await amount.inputValue()).toBe("3");
        await amount.fill("4");
        await editing.getByRole("button", { name: t.tenders.form.save, exact: true }).click();
        await waitHidden(editing);
        expect(await world.savedItems(tenderIds[0])).toEqual([
          ...everything,
          { productName: "Cable", description: null, quantity: 4, unit: "box", materialCode: null, clientRequestNumber: null },
        ]);
      });
    });

    it("shows an order written where no heading names a field", async () => {
      const data = fixturesByLocale[locale];

      world = new JourneyWorld();
      const orgId = await world.createOrg(data.orgName);
      const member = await world.createMember(orgId, {
        name: data.memberName,
        emailPrefix: `j9-stray-${locale}`,
        locale,
      });

      await withPhoneSession(browser, `09-stray-order-${locale}`, async (page) => {
        await signInInBrowser(page, journeyBaseUrl(), {
          email: member.email,
          password: member.password,
          locale,
        });
        await pasteIntoNewTender(
          page,
          locale,
          asCopied([...data.pasted.slice(0, 3), [data.strayOrder]]),
        );
        const ready = page.getByRole("listitem").filter({ hasText: data.pastedItems[1].productName });
        for (const value of ["5,000", data.pastedItems[1].unit, "MC-40022", "PR-2201"]) {
          await waitVisible(ready.getByText(value, { exact: true }));
        }
        await waitVisible(page.getByText(data.strayOrderSays, { exact: true }));
        await waitVisible(
          page
            .getByRole("list", { name: data.strayOrderSays, exact: true })
            .getByText(data.strayOrder, { exact: true }),
        );
      });
    });
  },
);
