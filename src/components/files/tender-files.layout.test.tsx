import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import "@/app/globals.css";

import { TenderFiles } from "@/components/files/tender-files";
import type { TenderFile } from "@/lib/files/files";
import {
  alphaOf,
  backgrounds,
  contrast,
  flatten,
  groundUnder,
  luminance,
} from "@/test/colour";
import { describeElement, drawn, expectNoSidewaysScroll, phone } from "@/test/layout";
import { Body, locales, Screen, tender, type Theme, themes } from "@/test/screens";

/**
 * Layout, theme, busy-state, keyboard and screen-reader checks for Tender files at 390px,
 * in both languages and both themes:
 *
 * - Empty state, failed read, a very long unbroken name, a long Chinese name, ten files,
 *   the confirm step open, a refusal showing, the drag-over state, uploading progress and
 *   Remove pending: no sideways scroll, every control >= 44px tall, legible in both themes.
 * - Nothing jumps when uploading starts/finishes or when a row appears or goes.
 * - Keyboard and screen reader: drop area reachable and named, focus rings >= 3:1 in both
 *   themes, sensible focus after Remove and Keep it, progress and refusals announced.
 */

const server = vi.hoisted(() => ({
  sign: vi.fn(),
  record: vi.fn(),
  remove: vi.fn(),
  put: vi.fn(),
}));

vi.mock("@/app/actions/tender-files", () => ({
  signTenderFileUploadsAction: server.sign,
  recordTenderFilesAction: server.record,
  removeTenderFileAction: server.remove,
}));
vi.mock("@/lib/supabase/storage-client", () => ({
  createStorageClient: () => ({ storage: { from: () => ({ uploadToSignedUrl: server.put }) } }),
}));

const floor = 44;
const bodyTextContrast = 4.5;
const indicatorContrast = 3;

const settled = `*, *::before, *::after {
  transition-duration: 0s !important;
  animation-duration: 0s !important;
}`;

let settling: HTMLStyleElement;

beforeAll(() => {
  settling = document.createElement("style");
  settling.textContent = settled;
  document.head.append(settling);
});

afterAll(() => settling.remove());

beforeEach(() => {
  vi.resetAllMocks();
  server.sign.mockImplementation(async ({ files }: { files: unknown[] }) => ({
    ok: true,
    uploads: files.map((_file, index) => ({ storagePath: `path-${index}`, token: "token" })),
  }));
  server.put.mockResolvedValue({ error: null });
  server.record.mockResolvedValue({});
  server.remove.mockResolvedValue({});
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });

  return { promise, resolve };
}

function fileTransfer(...files: File[]): DataTransfer {
  const transfer = new DataTransfer();

  for (const file of files) transfer.items.add(file);

  return transfer;
}

function dropFiles(target: HTMLElement, ...files: File[]): void {
  const event = new Event("drop", { bubbles: true, cancelable: true });

  Object.defineProperty(event, "dataTransfer", {
    value: { files, types: ["Files"] },
  });
  fireEvent(target, event);
}

const longUnbrokenFile: TenderFile = {
  id: "file-unbroken",
  name: "NorthstarHospitalSterileConsumablesSpecification2026FinalApprovedRevisionCopyWithoutAnySpaces.pdf",
  byteSize: 3_460_300,
  uploadedAt: "2026-08-02T20:00:00Z",
  uploadedByName: "Ari Somsak",
  mayRemove: true,
};

const longChineseFile: TenderFile = {
  id: "file-chinese",
  name: "北星医院二零二六年第三季度一次性无菌医用耗材采购技术规格与验收标准正式版.docx",
  byteSize: 412_800,
  uploadedAt: "2026-08-01T14:30:00Z",
  uploadedByName: "Mei Lin",
  mayRemove: true,
};

const tenFiles: TenderFile[] = [
  longUnbrokenFile,
  longChineseFile,
  {
    id: "file-3",
    name: "Ward_quantities_Q3.xlsx",
    byteSize: 48_200,
    uploadedAt: "2026-08-01T08:00:00Z",
    uploadedByName: "Danai Wattana",
    mayRemove: true,
  },
  {
    id: "file-4",
    name: "Packing_schedule.xls",
    byteSize: 1_258_291,
    uploadedAt: "2026-07-31T10:15:00Z",
    uploadedByName: "Suda Kanya",
    mayRemove: false,
  },
  {
    id: "file-5",
    name: "Labelling_notes.doc",
    byteSize: 18_432,
    uploadedAt: "2026-07-30T06:45:00Z",
    uploadedByName: "Ari Somsak",
    mayRemove: true,
  },
  {
    id: "file-6",
    name: "北星诊所样品检验清单.xlsx",
    byteSize: 82_944,
    uploadedAt: "2026-07-29T09:00:00Z",
    uploadedByName: "Mei Lin",
    mayRemove: false,
  },
  {
    id: "file-7",
    name: "Sterile_gauze_sheet.pdf",
    byteSize: 2_621_440,
    uploadedAt: "2026-07-28T11:20:00Z",
    uploadedByName: "Danai Wattana",
    mayRemove: true,
  },
  {
    id: "file-8",
    name: "Delivery_windows_2026.docx",
    byteSize: 95_232,
    uploadedAt: "2026-07-27T07:05:00Z",
    uploadedByName: "Suda Kanya",
    mayRemove: true,
  },
  {
    id: "file-9",
    name: "Clinic_receiving_hours.pdf",
    byteSize: 512,
    uploadedAt: "2026-07-26T04:00:00Z",
    uploadedByName: "Ari Somsak",
    mayRemove: false,
  },
  {
    id: "file-10",
    name: "采购补充说明与交付要求.pdf",
    byteSize: 5_242_880,
    uploadedAt: "2026-07-25T15:00:00Z",
    uploadedByName: "Mei Lin",
    mayRemove: true,
  },
];

const location = {
  kind: "record" as const,
  backHref: "/tenders",
  reference: tender.reference,
  detail: "Northstar Clinic",
};

function expectControlsAtLeast44Px(root: HTMLElement, label: string): void {
  const controls = [
    ...root.querySelectorAll<HTMLElement>("a[href], button, input:not([type='hidden'])"),
  ].filter(
    (control) =>
      drawn(control) && control.tabIndex >= 0 && control.closest(".sr-only") === null,
  );

  expect(controls.length, `${label} drew no controls`).toBeGreaterThan(0);

  const tooSmall = controls
    .filter((control) => {
      const rect = control.getBoundingClientRect();

      return rect.height < floor || (control.tagName === "BUTTON" && rect.width < floor);
    })
    .map((control) => {
      const rect = control.getBoundingClientRect();

      return `${Math.round(rect.width)}×${Math.round(rect.height)} — ${describeElement(control)}`;
    });

  expect(tooSmall, `${label} at ${phone.width}px has controls under ${floor}px`).toEqual([]);
}

function shadowColour(boxShadow: string): string | null {
  const colours =
    boxShadow.match(
      /(?:rgba?|hsla?|oklch|oklab|lch|lab|color|color-mix)\([^()]*(?:\([^()]*\)[^()]*)*\)|#[0-9a-fA-F]{3,8}/g,
    ) ?? [];

  return colours.find((colour) => alphaOf(colour) > 0) ?? null;
}

function inkOver(element: HTMLElement | null, ink: string): [number, number, number] {
  return flatten([...backgrounds(element), ink]);
}

function expectContrast(root: HTMLElement, theme: Theme, label: string): void {
  const ground = luminance(groundUnder(root));

  if (theme === "dark") expect(ground, `${label} is not dark`).toBeLessThan(0.2);
  else expect(ground, `${label} is not light`).toBeGreaterThan(0.5);

  const textElements = [...root.querySelectorAll<HTMLElement>("*")].filter(
    (element) =>
      element.getClientRects().length > 0 &&
      element.matches(":not(:disabled)") &&
      element.closest(".sr-only") === null &&
      [...element.childNodes].some(
        (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim() !== "",
      ),
  );

  expect(textElements.length, `${label} drew no readable text`).toBeGreaterThan(0);

  const failures: string[] = [];

  for (const element of textElements) {
    const style = getComputedStyle(element);
    const ratio = contrast(inkOver(element, style.color), groundUnder(element));

    if (ratio < bodyTextContrast) {
      failures.push(`${ratio.toFixed(2)}:1 (needs ${bodyTextContrast}) — ${describeElement(element)}`);
    }
  }

  expect(failures, label).toEqual([]);
}

function expectFocusRing(element: HTMLElement, restingShadow: string, theme: Theme): void {
  const afterShadow = getComputedStyle(element).boxShadow;

  expect(afterShadow, `no focus ring on ${describeElement(element)}`).not.toBe(restingShadow);

  const ringColour = shadowColour(afterShadow);

  expect(ringColour, `transparent focus ring on ${describeElement(element)}`).not.toBeNull();

  const behind = groundUnder(element.parentElement);
  const ratio = contrast(flatten([...backgrounds(element.parentElement), ringColour!]), behind);

  expect(ratio, `${theme} ring contrast on ${describeElement(element)}`).toBeGreaterThanOrEqual(
    indicatorContrast,
  );
}

describe.each(themes)(`tender files in the %s theme at ${phone.width}×${phone.height}`, (theme) => {
  describe.each(locales)("read in %s", (locale, messages) => {
    function renderFiles(files: TenderFile[] | null, defaultConfirmFileId?: string) {
      return render(
        <Screen theme={theme} locale={locale} messages={messages}>
          <Body location={location}>
            <TenderFiles
              tenderId="a-tender"
              files={files}
              timezone="Asia/Bangkok"
              defaultConfirmFileId={defaultConfirmFileId}
            />
          </Body>
        </Screen>,
      );
    }

    it.each([
      ["no files", [] as TenderFile[]],
      ["failed read", null],
      ["a very long name with no spaces", [longUnbrokenFile]],
      ["a long Chinese name", [longChineseFile]],
      ["ten files", tenFiles],
    ])("holds without sideways scroll, clears 44px and stays legible: %s", (stateName, files) => {
      const { container } = renderFiles(files);
      const main = container.querySelector("main")!;

      expectNoSidewaysScroll();
      expectControlsAtLeast44Px(main, `${stateName} (${theme}, ${locale})`);
      expectContrast(main, theme, `${stateName} (${theme}, ${locale})`);
    });

    it("holds with the confirm step open on long unbroken and Chinese names", () => {
      const { container } = renderFiles([longUnbrokenFile, longChineseFile], longUnbrokenFile.id);
      const main = container.querySelector("main")!;

      expect(screen.getByRole("button", { name: messages.files.removeConfirm })).toBeTruthy();
      expect(screen.getByRole("button", { name: messages.files.removeCancel })).toBeTruthy();
      expectNoSidewaysScroll();
      expectControlsAtLeast44Px(main, `confirm open (${theme}, ${locale})`);
      expectContrast(main, theme, `confirm open (${theme}, ${locale})`);
    });

    it("holds with a refusal showing and with the drag-over state active", async () => {
      const { container } = renderFiles([longUnbrokenFile]);
      const main = container.querySelector("main")!;
      const dropArea = screen.getByTestId("file-drop-area");

      // Drag-over state
      fireEvent.dragOver(dropArea, { dataTransfer: fileTransfer(new File(["x"], "draft.pdf")) });
      expect(dropArea.className).toContain("border-ring");
      expectNoSidewaysScroll();
      expectControlsAtLeast44Px(main, `drag-over (${theme}, ${locale})`);
      expectContrast(main, theme, `drag-over (${theme}, ${locale})`);

      // Drop a wrong-type file -> refusal banner announced and legible
      dropFiles(dropArea, new File(["x"], "scan.jpg"));

      const alert = await screen.findByRole("alert");

      expect(alert.textContent).toBe(messages.files.error.wrong_type);
      expectNoSidewaysScroll();
      expectControlsAtLeast44Px(main, `wrong-type refusal (${theme}, ${locale})`);
      expectContrast(main, theme, `wrong-type refusal (${theme}, ${locale})`);

      // Partial upload failure naming a long unbroken file
      server.put.mockResolvedValueOnce({ error: new Error("drop") });
      dropFiles(dropArea, new File(["x"], longUnbrokenFile.name));

      await waitFor(() =>
        expect(screen.getByRole("alert").textContent).toContain(longUnbrokenFile.name),
      );
      expectNoSidewaysScroll();
      expectControlsAtLeast44Px(main, `not-uploaded refusal (${theme}, ${locale})`);
      expectContrast(main, theme, `not-uploaded refusal (${theme}, ${locale})`);
    });

    it("shows busy progress and Remove pending without layout jumps", async () => {
      const uploadGate = deferred<{ error: null }>();
      const removeGate = deferred<Record<string, never>>();

      server.put.mockReturnValueOnce(uploadGate.promise);
      server.remove.mockReturnValueOnce(removeGate.promise);

      const { container, rerender } = renderFiles([longChineseFile]);
      const main = container.querySelector("main")!;
      const dropArea = screen.getByTestId("file-drop-area");
      const list = main.querySelector("ul")!;
      const listTopBeforeUpload = Math.round(list.getBoundingClientRect().top);

      dropFiles(dropArea, new File(["x"], "draft.pdf"));

      await waitFor(() => expect(dropArea.getAttribute("aria-busy")).toBe("true"));
      expect(screen.getByRole("status").textContent).toBe(
        messages.files.uploading.replace("{done}", "0").replace("{total}", "1"),
      );
      // Uploading status sits beside Adding… on one row, so the list below does not jump.
      expect(Math.round(list.getBoundingClientRect().top)).toBe(listTopBeforeUpload);
      expectNoSidewaysScroll();
      expectControlsAtLeast44Px(main, `uploading (${theme}, ${locale})`);

      uploadGate.resolve({ error: null });
      await waitFor(() => expect(dropArea.getAttribute("aria-busy")).toBeNull());
      expect(Math.round(list.getBoundingClientRect().top)).toBe(listTopBeforeUpload);

      // Adding a row does not shift the drop area above it.
      const dropBoxBeforeRow = dropArea.getBoundingClientRect();

      rerender(
        <Screen theme={theme} locale={locale} messages={messages}>
          <Body location={location}>
            <TenderFiles
              tenderId="a-tender"
              files={[longUnbrokenFile, longChineseFile]}
              timezone="Asia/Bangkok"
            />
          </Body>
        </Screen>,
      );

      const dropBoxAfterAdd = dropArea.getBoundingClientRect();

      expect([
        Math.round(dropBoxAfterAdd.x),
        Math.round(dropBoxAfterAdd.y),
        Math.round(dropBoxAfterAdd.width),
        Math.round(dropBoxAfterAdd.height),
      ]).toEqual([
        Math.round(dropBoxBeforeRow.x),
        Math.round(dropBoxBeforeRow.y),
        Math.round(dropBoxBeforeRow.width),
        Math.round(dropBoxBeforeRow.height),
      ]);

      // Confirm remove -> Removing… pending state holds 44px and no sideways scroll.
      const user = userEvent.setup();

      await user.click(
        screen.getByRole("button", {
          name: messages.files.removeNamed.replace("{name}", longChineseFile.name),
        }),
      );
      await user.click(screen.getByRole("button", { name: messages.files.removeConfirm }));

      const working = await screen.findByRole<HTMLButtonElement>("button", {
        name: messages.files.removing,
      });

      expect(working.disabled).toBe(true);
      expectNoSidewaysScroll();
      expectControlsAtLeast44Px(main, `removing (${theme}, ${locale})`);

      removeGate.resolve({});
    });
  });

  it("reaches the drop area by keyboard, keeps focus rings visible and moves focus sensibly", async () => {
    const user = userEvent.setup();
    const [[locale, messages]] = locales;

    const first: TenderFile = { ...longUnbrokenFile, id: "k-1", name: "First_spec.pdf" };
    const second: TenderFile = { ...longChineseFile, id: "k-2", name: "Second_list.xlsx" };

    const { rerender } = render(
      <div
        lang={locale}
        className={`${theme === "dark" ? "dark " : ""}bg-background text-foreground min-h-screen p-4 font-sans`}
      >
        <NextIntlClientProvider locale={locale} messages={messages} timeZone="Asia/Bangkok">
          <TenderFiles tenderId="a-tender" files={[first, second]} timezone="Asia/Bangkok" />
        </NextIntlClientProvider>
      </div>,
    );

    const dropGroup = screen.getByRole("group", { name: messages.files.dropArea });
    const addButton = screen.getByRole("button", { name: messages.files.add });
    const firstLink = screen.getByRole("link", { name: first.name });
    const firstRemove = screen.getByRole("button", { name: `Remove ${first.name}` });
    const secondLink = screen.getByRole("link", { name: second.name });
    const secondRemove = screen.getByRole("button", { name: `Remove ${second.name}` });

    expect(dropGroup.contains(addButton)).toBe(true);
    expect(dropGroup.getAttribute("aria-describedby")).toBeTruthy();

    const stops = [addButton, firstLink, firstRemove, secondLink, secondRemove];
    const restingShadows = new Map(
      stops.map((control) => [control, getComputedStyle(control).boxShadow]),
    );

    for (const expected of stops) {
      await user.tab();
      expect(document.activeElement).toBe(expected);
      expectFocusRing(expected, restingShadows.get(expected)!, theme);
    }

    // Activate Remove on the second file via Enter -> focus lands on Keep it with a visible ring.
    await user.keyboard("{Enter}");

    const keepButton = screen.getByRole("button", { name: messages.files.removeCancel });
    const confirmButton = screen.getByRole("button", { name: messages.files.removeConfirm });

    expect(document.activeElement).toBe(keepButton);
    expectFocusRing(keepButton, "none", theme);

    // Shift+Tab reaches Remove it with a visible ring, then Tab back to Keep it.
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(confirmButton);
    expectFocusRing(confirmButton, "none", theme);

    await user.tab();
    expect(document.activeElement).toBe(keepButton);

    // Press Enter on Keep it -> focus returns to Remove on that same file.
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: `Remove ${second.name}` }),
    );

    // Re-open Remove, confirm via keyboard, and remove the row -> focus moves to the remaining file.
    await user.keyboard("{Enter}");
    await user.tab({ shift: true });
    await user.keyboard("{Enter}");

    rerender(
      <div
        lang={locale}
        className={`${theme === "dark" ? "dark " : ""}bg-background text-foreground min-h-screen p-4 font-sans`}
      >
        <NextIntlClientProvider locale={locale} messages={messages} timeZone="Asia/Bangkok">
          <TenderFiles tenderId="a-tender" files={[first]} timezone="Asia/Bangkok" />
        </NextIntlClientProvider>
      </div>,
    );

    expect(document.activeElement).toBe(screen.getByRole("link", { name: first.name }));
  });
});
