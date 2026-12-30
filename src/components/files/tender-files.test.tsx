import { createEvent, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { maxFileBytes, type TenderFile } from "@/lib/files/files";
import en from "@/messages/en.json";
import zhHans from "@/messages/zh-Hans.json";

import { TenderFiles } from "./tender-files";

/** The box, the list and the one confirmation, with the server and Storage stood in for. */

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

const m = en.files;

function draw(
  files: TenderFile[] | null = [],
  locale: "en" | "zh-Hans" = "en",
  timezone = "Asia/Bangkok",
) {
  return render(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === "en" ? en : (zhHans as unknown as typeof en)}
    >
      <TenderFiles tenderId="a-tender" files={files} timezone={timezone} today="2026-08-12" />
    </NextIntlClientProvider>,
  );
}

const listed = (overrides: Partial<TenderFile> = {}): TenderFile => ({
  id: "a-file",
  name: "Ward list.pdf",
  byteSize: 1_572_864,
  // The 2nd in London and already the 3rd in Bangkok.
  uploadedAt: "2026-08-02T20:00:00Z",
  uploadedByName: "Nok",
  mayRemove: true,
  ...overrides,
});

const area = () => screen.getByTestId("file-drop-area");
const drop = (...files: File[]) =>
  fireEvent.drop(area(), { dataTransfer: { files, types: ["Files"] } });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });

  return { promise, resolve };
}

beforeEach(() => {
  vi.resetAllMocks();
  server.sign.mockImplementation(async ({ files }: { files: unknown[] }) => ({
    ok: true,
    uploads: files.map((_file, index) => ({ storagePath: `path-${index}`, token: "token" })),
  }));
  server.put.mockResolvedValue({ error: null });
  server.record.mockResolvedValue({});
});

describe("adding files", () => {
  it("uploads what is dropped, typed by its ending and without its name", async () => {
    draw();
    // The empty type is what many phones say of an old Word file.
    drop(new File(["x"], "报价说明.doc", { type: "" }));

    await waitFor(() =>
      expect(server.record).toHaveBeenCalledWith({
        tenderId: "a-tender",
        files: [{ storagePath: "path-0", name: "报价说明.doc" }],
      }),
    );

    const body: File = server.put.mock.calls[0][2];

    expect([body.name, body.type]).toEqual(["file.doc", "application/msword"]);
  });

  it("takes picked files the same way", async () => {
    const { container } = draw();

    await userEvent.upload(
      container.querySelector<HTMLInputElement>("input[type=file]")!,
      new File(["x"], "list.xlsx"),
    );
    await waitFor(() => expect(server.record).toHaveBeenCalled());
  });

  it("refuses a wrong type or a file too large in a plain sentence, and sends nothing", async () => {
    draw();
    drop(new File(["x"], "photo.jpg"));
    expect((await screen.findByRole("alert")).textContent).toBe(m.error.wrong_type);

    const large = new File(["x"], "big.pdf");

    Object.defineProperty(large, "size", { value: maxFileBytes + 1 });
    drop(large);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(m.error.too_large));
    expect(server.sign).not.toHaveBeenCalled();
  });

  it.each([
    ["a picture", "photo.pdf", "image/jpeg"],
    ["a Word file", "list.xlsx", "application/msword"],
  ])("refuses %s under another file's name, and sends nothing", async (_what, name, type) => {
    draw();
    drop(new File(["x"], name, { type }));

    expect((await screen.findByRole("alert")).textContent).toBe(m.error.wrong_type);
    expect(server.sign).not.toHaveBeenCalled();
    expect(server.put).not.toHaveBeenCalled();
  });

  it.each([
    ["plan.pdf", "application/pdf"],
    ["plan.pdf", ""],
    ["old.xls", "application/octet-stream"],
    ["list.xlsx", "application/zip"],
    ["terms.docx", "application/wps-office.docx"],
  ])("takes %s when the browser calls it '%s'", async (name, type) => {
    draw();
    drop(new File(["x"], name, { type }));

    await waitFor(() => expect(server.record).toHaveBeenCalled());
    expect(server.sign.mock.calls[0][0].files).toEqual([
      { name, byteSize: 1, reportedType: type },
    ]);
  });

  it("keeps what landed and names what did not, in singular and plural", async () => {
    server.put.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: new Error() });
    draw();
    drop(new File(["x"], "first.pdf"), new File(["x"], "second.pdf"));

    const singleAlert = await screen.findByRole("alert");

    expect(singleAlert.textContent).toBe(
      "1 file did not finish uploading — try again.second.pdf",
    );
    expect(server.record).toHaveBeenCalledWith({
      tenderId: "a-tender",
      files: [{ storagePath: "path-0", name: "first.pdf" }],
    });

    server.put
      .mockResolvedValueOnce({ error: new Error() })
      .mockResolvedValueOnce({ error: new Error() });
    drop(new File(["x"], "third.pdf"), new File(["x"], "fourth.pdf"));

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe(
        "2 files did not finish uploading — try again.third.pdffourth.pdf",
      ),
    );
  });

  it("says so when the signal drops, and can be tried again", async () => {
    server.sign.mockRejectedValueOnce(new Error("offline"));
    draw();
    drop(new File(["x"], "first.pdf"));

    expect((await screen.findByRole("alert")).textContent).toBe(m.error.failed);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: m.add }).disabled).toBe(false);
  });

  it("never lets a file dropped beside the box replace the app", () => {
    draw();

    const beside = createEvent.drop(document.body, { dataTransfer: { types: ["Files"] } });

    fireEvent(document.body, beside);
    expect(beside.defaultPrevented).toBe(true);
  });

  it.each([
    ["en", en],
    ["zh-Hans", zhHans],
  ] as const)("says who can open them: in %s", (locale, messages) => {
    draw([], locale);
    expect(screen.getByText(messages.files.everyone)).toBeTruthy();
  });

  it.each([
    ["en", en, ["Uploading 0 of 2…", "Uploading 1 of 2…", "Uploading 2 of 2…"]],
    ["zh-Hans", zhHans, ["正在上传 0 / 2…", "正在上传 1 / 2…", "正在上传 2 / 2…"]],
  ] as const)(
    "shows progress how many of how many and marks the drop area busy: in %s",
    async (locale, messages, steps) => {
      const first = deferred<{ error: null }>();
      const second = deferred<{ error: null }>();
      const finishRecord = deferred<Record<string, never>>();

      server.put.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
      server.record.mockReturnValueOnce(finishRecord.promise);

      draw([], locale);
      drop(new File(["x"], "alpha.pdf"), new File(["x"], "beta.docx"));

      const status = screen.getByRole("status");

      await waitFor(() => expect(status.textContent).toBe(steps[0]));
      expect(area().getAttribute("aria-busy")).toBe("true");

      // Said to be unavailable and refusing, but never `disabled`, which drops the keyboard.
      const adding = screen.getByRole<HTMLButtonElement>("button", { name: messages.files.adding });
      const choosing = vi.spyOn(HTMLInputElement.prototype, "click");

      expect([adding.getAttribute("aria-disabled"), adding.disabled]).toEqual(["true", false]);
      await userEvent.click(adding);
      expect(choosing).not.toHaveBeenCalled();
      choosing.mockRestore();

      first.resolve({ error: null });
      await waitFor(() => expect(status.textContent).toBe(steps[1]));

      second.resolve({ error: null });
      await waitFor(() => expect(status.textContent).toBe(steps[2]));

      finishRecord.resolve({});
      await waitFor(() => expect(status.textContent).toBe(""));
      expect(area().getAttribute("aria-busy")).toBeNull();
      expect(
        screen.getByRole("button", { name: messages.files.add }).getAttribute("aria-disabled"),
      ).toBeNull();
    },
  );
});

describe("the list and display", () => {
  it("shows the name, the size, who added it and the day it was where they are", () => {
    draw([listed()]);

    const link = screen.getByRole("link", { name: "Ward list.pdf" });

    expect(link.getAttribute("href")).toBe("/tenders/a-tender/files/a-file");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(screen.getByText("1.5 MB · Nok, 3 Aug")).toBeTruthy();
  });

  it("leaves the page alone for a file that downloads", () => {
    draw([listed({ name: "list.xlsx" })]);
    expect(screen.getByRole("link").getAttribute("target")).toBeNull();
  });

  it.each([
    ["en", en],
    ["zh-Hans", zhHans],
  ] as const)("shows one quiet empty line that does not repeat the hint: in %s", (locale, messages) => {
    draw([], locale);

    const empty = screen.getByText(messages.files.none);

    expect(empty.className).toContain("type-quiet");
    expect(empty.textContent).not.toBe(messages.files.hint);
    expect(screen.queryByRole("list")).toBeNull();
  });

  it.each([
    ["en", en],
    ["zh-Hans", zhHans],
  ] as const)("shows its own alert when the list could not be read, not the empty line: in %s", (locale, messages) => {
    draw(null, locale);
    expect(screen.getByRole("alert").textContent).toBe(messages.files.unreadable);
    expect(screen.queryByText(messages.files.none)).toBeNull();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("formats sizes in KB and MB without ever showing 0 KB", () => {
    draw([
      listed({ id: "tiny", name: "tiny.doc", byteSize: 1 }),
      listed({ id: "small", name: "small.xlsx", byteSize: 48_200 }),
      listed({ id: "under-mb", name: "almost.pdf", byteSize: 1024 * 1024 - 1 }),
      listed({ id: "exact-mb", name: "one.pdf", byteSize: 1024 * 1024 }),
      listed({ id: "max-mb", name: "twenty.pdf", byteSize: maxFileBytes }),
    ]);

    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    expect(screen.getByText(/^1 kB · Nok, /)).toBeTruthy();
    expect(screen.getByText(/^47 kB · Nok, /)).toBeTruthy();
    expect(screen.getByText(/^1,024 kB · Nok, /)).toBeTruthy();
    expect(screen.getByText(/^1 MB · Nok, /)).toBeTruthy();
    expect(screen.getByText(/^20 MB · Nok, /)).toBeTruthy();
  });

  it.each([
    ["en", "Asia/Bangkok", "3 Aug"],
    ["en", "America/New_York", "2 Aug"],
    ["zh-Hans", "Asia/Bangkok", "8月3日"],
    ["zh-Hans", "America/New_York", "8月2日"],
  ] as const)(
    "formats the date in the organisation's timezone (%s, %s -> %s)",
    (locale, timezone, expectedDate) => {
      draw([listed({ uploadedAt: "2026-08-02T20:00:00Z" })], locale, timezone);
      expect(screen.getByText((text) => text.includes(expectedDate))).toBeTruthy();
    },
  );
});

describe("removing and keyboard focus", () => {
  it("names the drop area and describes the Add files button with the hints", () => {
    draw([]);

    const group = screen.getByRole("group", { name: m.dropArea });
    const button = screen.getByRole("button", { name: m.add });

    expect(group).toBe(area());
    expect(group.getAttribute("aria-describedby")).toBeTruthy();
    expect(button.getAttribute("aria-describedby")).toBe(group.getAttribute("aria-describedby"));
    // Status live region is mounted at rest so screen readers announce updates reliably.
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("is offered only to who may", () => {
    draw([listed({ mayRemove: false })]);
    expect(screen.queryByRole("button", { name: "Remove Ward list.pdf" })).toBeNull();
  });

  it("asks once, manages focus on Remove and Keep it, and shows its working word", async () => {
    const pendingRemove = deferred<{ error?: "not_yours" }>();

    server.remove.mockReturnValueOnce(pendingRemove.promise);
    draw([listed()]);

    const removeButton = screen.getByRole("button", { name: "Remove Ward list.pdf" });

    await userEvent.click(removeButton);

    expect(screen.getByText("Remove Ward list.pdf?")).toBeTruthy();
    expect(server.remove).not.toHaveBeenCalled();

    const keepButton = screen.getByRole("button", { name: m.removeCancel });

    expect(document.activeElement).toBe(keepButton);

    await userEvent.click(keepButton);
    expect(server.remove).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Remove Ward list.pdf" }),
    );

    await userEvent.click(screen.getByRole("button", { name: "Remove Ward list.pdf" }));
    await userEvent.click(screen.getByRole("button", { name: m.removeConfirm }));

    // Pending state: Remove shows its working word and Keep it hides.
    const working = await screen.findByRole<HTMLButtonElement>("button", { name: m.removing });

    expect(working.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(working);
    await userEvent.click(working);
    expect(screen.queryByRole("button", { name: m.removeCancel })).toBeNull();

    pendingRemove.resolve({ error: "not_yours" });

    expect(server.remove).toHaveBeenCalledTimes(1);

    const sent: FormData = server.remove.mock.calls[0][1];

    expect([sent.get("tenderId"), sent.get("fileId")]).toEqual(["a-tender", "a-file"]);
    expect(await screen.findByText(m.error.not_yours)).toBeTruthy();
  });

  it("moves focus to the next file, previous file, or Add files button after removal", async () => {
    server.remove.mockResolvedValue({});
    const first = listed({ id: "f-1", name: "First spec.pdf" });
    const second = listed({ id: "f-2", name: "Second list.xlsx" });
    const third = listed({ id: "f-3", name: "Third notes.docx" });

    const { rerender } = draw([first, second, third]);

    // Remove the first file -> focus lands on the new first file ("Second list.xlsx").
    await userEvent.click(screen.getByRole("button", { name: "Remove First spec.pdf" }));
    await userEvent.click(screen.getByRole("button", { name: m.removeConfirm }));
    rerender(
      <NextIntlClientProvider locale="en" messages={en}>
        <TenderFiles tenderId="a-tender" files={[second, third]} timezone="Asia/Bangkok" today="2026-08-12" />
      </NextIntlClientProvider>,
    );
    expect(document.activeElement).toBe(screen.getByRole("link", { name: "Second list.xlsx" }));

    // Remove the last file ("Third notes.docx") -> focus lands on the previous file.
    await userEvent.click(screen.getByRole("button", { name: "Remove Third notes.docx" }));
    await userEvent.click(screen.getByRole("button", { name: m.removeConfirm }));
    rerender(
      <NextIntlClientProvider locale="en" messages={en}>
        <TenderFiles tenderId="a-tender" files={[second]} timezone="Asia/Bangkok" today="2026-08-12" />
      </NextIntlClientProvider>,
    );
    expect(document.activeElement).toBe(screen.getByRole("link", { name: "Second list.xlsx" }));

    // Remove the last remaining file -> focus lands on Add files.
    await userEvent.click(screen.getByRole("button", { name: "Remove Second list.xlsx" }));
    await userEvent.click(screen.getByRole("button", { name: m.removeConfirm }));
    rerender(
      <NextIntlClientProvider locale="en" messages={en}>
        <TenderFiles tenderId="a-tender" files={[]} timezone="Asia/Bangkok" today="2026-08-12" />
      </NextIntlClientProvider>,
    );
    expect(document.activeElement).toBe(screen.getByRole("button", { name: m.add }));
  });
});
