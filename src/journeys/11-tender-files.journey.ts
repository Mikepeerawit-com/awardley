import { readFile } from "node:fs/promises";

import { strToU8, zipSync } from "fflate";
import type { Browser } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import type { Locale } from "@/i18n/config";
import { filesBucket } from "@/lib/files/files";
import { createSessionClient } from "@/lib/supabase/session-client";
import { row, workbook } from "@/test/workbook";

import {
  captureAppResponses,
  dropFiles,
  escapeRegex,
  fetchFromPage,
  journeyBaseUrl,
  launchJourneyBrowser,
  messagesFor,
  signInInBrowser,
  waitHidden,
  waitVisible,
  withPhoneSession,
  type JourneyFile,
} from "./browser";
import { JourneyWorld, relativeDates } from "./fixtures";

/**
 * Journey 11 (English & Simplified Chinese):
 * A member drops a PDF, an Excel and a Word file on a Tender, opens one and takes one off.
 * A wrong type and a too large file are refused in words. Somebody in another company sees
 * no file's name and gets nothing from a file's address.
 *
 * Breaks in the app that would turn this journey red:
 * - The drop area losing a file of several, or a name in Chinese, on the way to Storage.
 * - A file opening as other bytes than were put in, or under another name.
 * - *Remove* taking the wrong file, or leaving its row or its bytes behind.
 * - A refused file being stored, or taking the ones already there with it.
 * - `listTenderFiles` answering with files of another Tender or company, or the policies on
 *   `tender_files` and the `files` bucket letting another company read either.
 */

const fixturesByLocale: Record<
  Locale,
  {
    orgName: string;
    memberName: string;
    clientName: string;
    title: string;
    product: string;
    unit: string;
    files: { pdf: string; excel: string; word: string };
    threeFiles: string;
    twoFiles: string;
    wrongType: string;
    disguised: string;
    tooLarge: string;
    otherOrgName: string;
    outsiderName: string;
    otherClientName: string;
  }
> = {
  en: {
    orgName: "Goshawk Hospital Supply",
    memberName: "Siriporn Chaiyo",
    clientName: "Willowmere Eye Clinic",
    title: "Lens cleaning kits",
    product: "Lens cleaning wipes",
    unit: "box",
    files: {
      pdf: "Terms of reference.pdf",
      excel: "Price comparison.xlsx",
      word: "Cover letter.docx",
    },
    threeFiles: "3 files",
    twoFiles: "2 files",
    wrongType: "shelf photo.png",
    disguised: "setup program.pdf",
    tooLarge: "Whole catalogue.pdf",
    otherOrgName: "Lapwing Diagnostics",
    outsiderName: "Decha Wongsa",
    otherClientName: "Riverbend Dental Practice",
  },
  "zh-Hans": {
    orgName: "苍鹰医院用品",
    memberName: "何静",
    clientName: "柳湖眼科诊所",
    title: "镜片清洁套装",
    product: "镜片清洁湿巾",
    unit: "盒",
    files: { pdf: "招标要求.pdf", excel: "价格对比.xlsx", word: "投标说明函.docx" },
    threeFiles: "3 个文件",
    twoFiles: "2 个文件",
    wrongType: "货架照片.png",
    disguised: "安装程序.pdf",
    tooLarge: "完整目录.pdf",
    otherOrgName: "凤头麦鸡诊断",
    outsiderName: "高远",
    otherClientName: "河湾牙科诊所",
  },
};

const megabyte = 1024 * 1024;

const pdfBytes = strToU8(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n" +
    "2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n" +
    "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\n" +
    "trailer<</Root 1 0 R>>\n%%EOF\n",
);
const excelBytes = workbook([{ data: row(["Made-up price", 12]) }]);
const wordBytes = zipSync({
  "[Content_Types].xml": strToU8(
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  ),
  "_rels/.rels": strToU8(
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  ),
  "word/document.xml": strToU8(
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>A made-up letter</w:t></w:r></w:p></w:body></w:document>',
  ),
});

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

describe.each<Locale>(["en", "zh-Hans"])(
  "Journey 11: put files on a Tender, open one, take one off, and keep them in the company (%s)",
  (locale) => {
    it("walks the full flow at 390×844", async () => {
      const t = messagesFor(locale);
      const data = fixturesByLocale[locale];
      const { today, daysFromNow } = relativeDates();
      const dates = {
        dateReceived: today,
        internalQuoteDeadline: daysFromNow(5),
        clientSubmissionDeadline: daysFromNow(12),
        expectedDecisionDate: null,
        notes: null,
      };
      const items = [
        { productName: data.product, description: null, quantity: 80, unit: data.unit },
      ];

      world = new JourneyWorld();
      const orgId = await world.createOrg(data.orgName);
      const member = await world.createMember(orgId, {
        name: data.memberName,
        emailPrefix: `j11-member-${locale}`,
        locale,
      });
      const otherOrgId = await world.createOrg(data.otherOrgName);
      const outsider = await world.createMember(otherOrgId, {
        name: data.outsiderName,
        emailPrefix: `j11-outsider-${locale}`,
        locale,
      });
      const tender = await world.createTender(member, {
        ...dates,
        clientName: data.clientName,
        title: data.title,
        items,
      });
      // A Tender of the outsider's own, so that there is a list of files for a leak to be in.
      const outsidersTender = await world.createTender(outsider, {
        ...dates,
        clientName: data.otherClientName,
        title: data.title,
        items,
      });

      const files: Record<"pdf" | "excel" | "word", JourneyFile> = {
        pdf: { name: data.files.pdf, type: "application/pdf", content: pdfBytes },
        excel: {
          name: data.files.excel,
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          content: excelBytes,
        },
        word: {
          name: data.files.word,
          type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          content: wordBytes,
        },
      };
      const baseUrl = journeyBaseUrl();
      const savedNames = async () =>
        (await world.savedFiles(tender.id)).map(({ name }) => name).sort();

      await withPhoneSession(browser, `11-tender-files-${locale}`, async (page) => {
        await signInInBrowser(page, baseUrl, {
          email: member.email,
          password: member.password,
          locale,
        });
        await page
          .getByRole("link", { name: new RegExp(escapeRegex(data.clientName)) })
          .click();
        await waitVisible(page.getByRole("heading", { level: 1, name: data.clientName }));

        // Under Details, whose closed line says how many there are.
        const details = page.locator("summary").filter({ hasText: t.tenders.sections.facts });
        const section = page.getByRole("region", { name: t.files.title });
        const dropArea = section.getByRole("group", { name: t.files.dropArea });
        const alert = section.getByRole("alert");
        const link = (name: string) => section.getByRole("link", { name, exact: true });

        await details.click();
        await waitVisible(section.getByText(t.files.none, { exact: true }));

        // Three kinds at once, as they are dragged out of one email.
        await dropFiles(page, dropArea, [files.pdf, files.excel, files.word]);

        for (const name of Object.values(data.files)) await waitVisible(link(name));
        expect(await savedNames()).toEqual(Object.values(data.files).sort());

        // Refused, each in words, with nothing sent and nothing lost.
        await dropFiles(page, dropArea, [
          { name: data.wrongType, type: "image/png", content: strToU8("not a document") },
        ]);
        await waitVisible(alert.getByText(t.files.error.wrong_type, { exact: true }));

        await dropFiles(page, dropArea, [
          { name: data.tooLarge, type: "application/pdf", content: { zeros: 20 * megabyte + 1 } },
        ]);
        await waitVisible(alert.getByText(t.files.error.too_large, { exact: true }));
        expect(await alert.getByText(t.files.error.wrong_type).count()).toBe(0);

        // One that is called a PDF, and that the browser says is a program.
        await dropFiles(page, dropArea, [
          { name: data.disguised, type: "application/x-msdownload", content: strToU8("MZ") },
        ]);
        await waitVisible(alert.getByText(t.files.error.wrong_type, { exact: true }));

        await details.click();
        await waitVisible(details.getByText(data.threeFiles));
        await details.click();
        expect(await savedNames()).toEqual(Object.values(data.files).sort());
        expect(await world.storedFilePaths(orgId, tender.id)).toHaveLength(3);

        // Opened: the same bytes, under the name it was put in with.
        const coming = page.waitForEvent("download");

        await link(data.files.word).click();

        const opened = await coming;

        expect(opened.suggestedFilename()).toBe(data.files.word);
        expect(
          Buffer.from(wordBytes).equals(await readFile(await opened.path())),
        ).toBe(true);

        // Taken off, once asked whether that is meant.
        const excel = (await world.savedFiles(tender.id)).find(
          ({ name }) => name === data.files.excel,
        );

        await section
          .getByRole("button", { name: t.files.removeNamed.replace("{name}", data.files.excel) })
          .click();
        await waitVisible(
          section.getByText(t.files.removePrompt.replace("{name}", data.files.excel)),
        );
        await section.getByRole("button", { name: t.files.removeConfirm, exact: true }).click();
        await waitHidden(link(data.files.excel));

        const kept = [data.files.pdf, data.files.word];

        await page.reload();
        await waitVisible(details.getByText(data.twoFiles));
        await details.click();
        for (const name of kept) await waitVisible(link(name));
        expect(await link(data.files.excel).count()).toBe(0);
        expect(await savedNames()).toEqual([...kept].sort());

        const paths = await world.storedFilePaths(orgId, tender.id);

        expect(paths).toHaveLength(2);
        expect(paths).not.toContain(excel?.storagePath);

        const gone = await fetchFromPage(
          page,
          `${baseUrl}/tenders/${tender.id}/files/${String(excel?.id)}`,
        );

        expect(gone.status).toBe(404);
      });

      // ── Somebody in another company ─────────────────────────────────────────────────

      const saved = await world.savedFiles(tender.id);

      expect(saved).toHaveLength(2);

      await withPhoneSession(browser, `11-files-outsider-${locale}`, async (page) => {
        const responses = captureAppResponses(page, baseUrl);

        await signInInBrowser(page, baseUrl, {
          email: outsider.email,
          password: outsider.password,
          locale,
        });

        // Their own Tender has the same part, and it is empty.
        await page
          .getByRole("link", { name: new RegExp(escapeRegex(data.otherClientName)) })
          .click();
        await waitVisible(
          page.getByRole("heading", { level: 1, name: data.otherClientName }),
        );
        await page.locator("summary").filter({ hasText: t.tenders.sections.facts }).click();
        await waitVisible(page.getByRole("group", { name: t.files.dropArea }));
        expect(new URL(page.url()).pathname).toBe(`/tenders/${outsidersTender.id}`);
        const ownScreen = await page.content();

        for (const { id, name, storagePath } of saved) {
          for (const secret of [id, name, storagePath]) {
            expect(ownScreen).not.toContain(secret);
          }
        }
        await waitVisible(page.getByText(t.files.none, { exact: true }));

        // The other company's Tender is not there for them at all.
        await page.goto(`${baseUrl}/tenders/${tender.id}`);
        await waitVisible(page.getByRole("heading", { name: t.app.notFound.title }));
        const notFound = await page.content();

        // Nor is a file, by its exact address, under its own Tender or under theirs.
        for (const { id } of saved) {
          for (const tenderId of [tender.id, outsidersTender.id]) {
            const answer = await page.goto(`${baseUrl}/tenders/${tenderId}/files/${id}`);

            expect(new URL(page.url()).origin).toBe(baseUrl);
            expect(answer?.status()).toBe(404);
            expect(await page.locator("body").innerText()).toBe(t.files.cannotOpen);
          }
        }

        const wire = await responses.all();

        // Control (ADR-0016): the responses for the two Tenders themselves were captured.
        expect(
          wire.some(
            ({ pathname, body }) =>
              pathname === `/tenders/${outsidersTender.id}` &&
              body.includes(data.otherClientName),
          ),
        ).toBe(true);
        expect(wire.some(({ pathname }) => pathname === `/tenders/${tender.id}`)).toBe(true);

        for (const { id, name, storagePath } of saved) {
          expect(notFound).not.toContain(id);

          // Its id may only come back from the address the test itself put it in.
          for (const { url, pathname, body } of wire) {
            if (!pathname.includes(id)) {
              expect(body, `leaked file id "${id}" in ${url}`).not.toContain(id);
            }
          }

          for (const secret of [name, encodeURIComponent(name), storagePath]) {
            expect(notFound).not.toContain(secret);

            for (const { url, body } of wire) {
              expect(body, `leaked "${secret}" in ${url}`).not.toContain(secret);
            }
          }
        }
      });

      // The database and Storage, each on its own. The member gets every file from both, so
      // what the outsider is told is a refusal and not a path with nothing at it (ADR-0016).
      const listed = async (who: typeof member) => {
        const client = createSessionClient(await world.signedInStore(who));
        const { data: rows, error } = await client
          .from("tender_files")
          .select("storage_path")
          .eq("tender_id", tender.id)
          .order("storage_path");

        expect(error).toBeNull();

        return rows?.map((file) => file.storage_path as string);
      };
      const askStorage = async (who: typeof member, path: string) => {
        const bucket = createSessionClient(await world.signedInStore(who)).storage.from(filesBucket);
        const bytes = await bucket.download(path);
        const link = await bucket.createSignedUrl(path, 60);

        return { bytes, link };
      };
      const savedPaths = saved.map(({ storagePath }) => storagePath).sort();
      const contents: Record<string, Uint8Array> = {
        [data.files.pdf]: pdfBytes,
        [data.files.word]: wordBytes,
      };

      expect(new Set(savedPaths).size).toBe(2);
      expect(await listed(member)).toEqual(savedPaths);
      expect(await listed(outsider)).toEqual([]);

      for (const { name, storagePath } of saved) {
        const allowed = await askStorage(member, storagePath);

        expect(allowed.bytes.error, name).toBeNull();
        expect(
          Buffer.from(contents[name]).equals(
            Buffer.from(await allowed.bytes.data!.arrayBuffer()),
          ),
          name,
        ).toBe(true);
        expect(allowed.link.error, name).toBeNull();
        expect(allowed.link.data?.signedUrl, name).toBeTruthy();

        // Storage answered, and its answer was no: not an empty body, and not a request that
        // never arrived. It words a refusal as an object that is not there.
        const refused = await askStorage(outsider, storagePath);

        for (const answer of [refused.bytes, refused.link]) {
          expect(answer.data, name).toBeNull();
          expect(answer.error, name).toMatchObject({
            name: "StorageApiError",
            status: 400,
            statusCode: "404",
            message: "Object not found",
          });
        }
      }
    });
  },
);
