import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PanelClose } from "@/components/panel/panel";
import { listLimits } from "@/lib/item-list/lines";
import type { TenderFormState } from "@/lib/tenders/tender-form";
import messages from "@/messages/en.json";
import * as xlsx from "@/lib/item-list/read-xlsx";
import { lockedWorkbook, oldWorkbook, WorkerHere } from "@/test/old-workbook";
import zhHans from "@/messages/zh-Hans.json";
import { row, workbook } from "@/test/workbook";

import { NewTenderForm } from "./new-tender-form";
import { AddTenderItemsForm } from "./tender-item-forms";

/** From a pasted list to a saved Tender: what the button waits for, and what a refusal keeps. */

type Action = (previous: TenderFormState, formData: FormData) => Promise<TenderFormState>;

const create = vi.fn<Action>();
const add = vi.fn<Action>();

vi.mock("@/app/actions/tenders", () => ({
  createTenderAction: (previous: TenderFormState, formData: FormData) =>
    create(previous, formData),
  addTenderItemsAction: (previous: TenderFormState, formData: FormData) =>
    add(previous, formData),
  updateTenderItemAction: async () => ({}),
  removeTenderItemAction: async () => ({}),
  addAssigneeAction: async () => ({}),
  removeAssigneeAction: async () => ({}),
}));

// The real one, watched: a file nobody waits for any more is not to be unpacked.
vi.mock("@/lib/item-list/read-xlsx", { spy: true });

const heading = "Item\tQty\tUnit\tMaterial code";
const clean = [heading, "Shoe cover\t300\tpair\tSH-1", "Surgical cap\t40\tbox\tSC-1"].join("\n");
const marked = [heading, "Shoe cover\t300\tpair\tSH-1", "Surgical cap\t\tbox\tSC-1"].join("\n");

beforeEach(() => {
  create.mockReset().mockResolvedValue({});
  add.mockReset().mockResolvedValue({});
  vi.mocked(xlsx.readXlsx).mockClear();
});

const owners = [
  { id: "user-ari", name: "Ari Example", former: false },
  { id: "user-bo", name: "Bo Example", former: false },
];

/** The page of a new Tender, drawn for one organisation. */
function newTenderPage(orgId = "org-one", locale = "en", words = messages, today = "2026-08-10", members = owners) {
  return (
    <NextIntlClientProvider locale={locale} messages={words}>
      <NewTenderForm
        orgId={orgId}
        company={orgId === "org-one" ? "Heron Trading" : "Kestrel Trading"}
        members={members}
        defaultOwnerId="user-ari"
        today={today}
      />
    </NextIntlClientProvider>
  );
}

function drawNew() {
  return render(newTenderPage());
}

function drawAdd(takenCodes: string[] = [], offset = 0) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <AddTenderItemsForm tenderId="a-tender" takenCodes={takenCodes} offset={offset} defaultOpen />
    </NextIntlClientProvider>,
  );
}

const box = () => screen.getByLabelText<HTMLTextAreaElement>("The client's list");
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
const picker = () => screen.getByLabelText<HTMLInputElement>("Choose a file", { selector: "input" });
const book = () =>
  new File(
    [
      workbook([
        { data: row(["Item", "Qty", "Unit"]) + row(["Shoe cover", 300, "pair"]) },
      ]) as Uint8Array<ArrayBuffer>,
    ],
    "list.xlsx",
  );

/** The same file, whose bytes come when `arrive` says so. */
function slowBook() {
  const file = book();
  const whole = file.arrayBuffer();
  let arrive = () => {};
  const waited = new Promise<void>((resolve) => {
    arrive = resolve;
  });

  Object.defineProperty(file, "arrayBuffer", { value: () => waited.then(() => whole) });

  return { file, arrive: () => arrive() };
}
const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);

async function paste(text: string) {
  const user = userEvent.setup();

  await user.click(box());
  await user.paste(text);

  return user;
}

function pasteNew(text: string) {
  drawNew();

  return paste(text);
}

function fillIn(due = "2026-08-28") {
  fireEvent.change(field("Client"), { target: { value: "Example Clinic" } });
  fireEvent.change(field(messages.tenders.clientSubmissionDeadline), {
    target: { value: due },
  });
}

const posted = (action: typeof create) => {
  const formData = action.mock.calls[0][1];

  return {
    ...Object.fromEntries(formData),
    itemList: JSON.parse(String(formData.get("itemList"))) as Record<string, string>[],
  };
};

describe("recording a Tender from a list", () => {
  it("reads a paste at once, says what it found, and saves nothing yet", async () => {
    await pasteNew(clean);

    expect(screen.getByText("2 items found").closest("[role='status']")).not.toBeNull();
    expect(screen.queryByLabelText("The client's list")).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });

  it("lets the reader correct the last of 200 rows without moving the cursor or replacing another row", async () => {
    const rows = Array.from({ length: 200 }, (_, at) => `Gauze ${at + 1}\t${at === 199 ? "" : "1"}\tbox\tG-${at}`);
    const user = await pasteNew([heading, ...rows].join("\n"));
    const lines = screen.getAllByRole("listitem");
    expect(lines).toHaveLength(200);
    const input = within(lines[199]).getByLabelText("Quantity");
    expect(document.activeElement).toBe(input);
    await user.keyboard("12345");
    expect(input).toHaveProperty("value", "12345");
    expect(document.activeElement).toBe(input);
    expect(lines[0].isConnected).toBe(true);
  });

  it("reads typing only when asked", async () => {
    drawNew();
    const user = userEvent.setup();

    await user.type(box(), "Nitrile gloves M, 50 boxes");
    expect(screen.queryByText("1 item found")).toBeNull();

    await user.click(button("Read the list"));
    expect(screen.getByText("1 item found")).toBeDefined();
  });

  it("posts the lines, the client, the date and everything it filled in", async () => {
    const user = await pasteNew(clean);

    expect(button("Save client request").disabled).toBe(true);
    fillIn();
    await user.click(button("Save client request"));

    expect(posted(create)).toMatchObject({
      clientName: "Example Clinic",
      clientSubmissionDeadline: "2026-08-28",
      title: "Shoe cover (2 items)",
      dateReceived: "2026-08-10",
      internalQuoteDeadline: "2026-08-26",
      expectedDecisionDate: "",
      ownerUserId: "user-ari",
      notes: "",
      itemList: [
        { productName: "Shoe cover", quantity: "300", unit: "pair", materialCode: "SH-1" },
        { productName: "Surgical cap", quantity: "40", unit: "box", materialCode: "SC-1" },
      ],
    });
  });

  it("waits, saying why, until a marked line is fixed", async () => {
    const user = await pasteNew(marked);

    fillIn();
    expect(screen.getByText("1 line needs a look")).toBeDefined();
    const rows = screen.getAllByRole("listitem");
    expect(rows[0].textContent).toContain("Shoe cover");
    expect(rows[1].textContent).toContain("Surgical cap");
    expect(document.activeElement).toBe(field("Quantity"));
    // Words at the field, so that the mark does not rest on its colour.
    const mark = screen.getByText("No quantity").closest("[data-line-problems]");

    expect(mark?.id).toBe(field("Quantity").getAttribute("aria-describedby"));
    expect(button("Item 2 needs a quantity.")).toBeDefined();
    expect(button("Save client request").disabled).toBe(true);

    // The line keeps its place and its cursor through the keystroke that fixes it.
    const quantity = field("Quantity");

    await user.type(quantity, "40");
    expect(field("Quantity")).toBe(quantity);
    expect(document.activeElement).toBe(quantity);
    expect(screen.getByText("All lines are ready.")).toBeDefined();

    await user.click(button("Save client request"));
    expect(posted(create).itemList.map((line) => line.quantity)).toEqual(["300", "40"]);
  });

  it("waits until a marked line is removed", async () => {
    const user = await pasteNew(marked);

    fillIn();
    await user.click(button("More for item 2"));
    await user.click(button("Remove item"));
    await user.click(button("Save client request"));

    expect(posted(create).itemList.map((line) => line.productName)).toEqual(["Shoe cover"]);
  });

  it("does not save when Enter is pressed in a line", async () => {
    const user = await pasteNew(clean);

    fillIn();
    await user.click(button(/Shoe cover/));
    await user.type(field("Quantity"), "{Enter}");

    expect(create).not.toHaveBeenCalled();
  });

  it("stops filling in a field once somebody has, and starts again when it is emptied", async () => {
    const user = await pasteNew(clean);
    const internal = messages.tenders.internalQuoteDeadline;

    fillIn("2026-08-28");
    fireEvent.change(field(internal), { target: { value: "2026-08-20" } });
    fillIn("2026-08-30");
    expect(field(internal).value).toBe("2026-08-20");

    await user.clear(field("What for"));
    await user.tab();
    expect(field("What for").value).toBe("Shoe cover (2 items)");
  });

  it.each([
    ["the server refuses it", async () => ({ error: "deadlines_out_of_order" as const })],
    ["the connection drops", async () => Promise.reject(new Error("offline"))],
  ])("keeps everything typed when %s", async (_case, answer) => {
    create.mockImplementation(answer);
    const user = await pasteNew(marked);

    fillIn();
    await user.type(field("Quantity"), "40");
    fireEvent.change(field("Notes"), { target: { value: "By courier" } });
    await user.click(button("Save client request"));
    await screen.findByRole("alert");

    expect(field("Client").value).toBe("Example Clinic");
    expect(field("Notes").value).toBe("By courier");
    expect(field("Quantity").value).toBe("40");
    expect(screen.getByText("2 items found")).toBeDefined();
    expect(button("Save client request").disabled).toBe(false);
  });

  it.each([
    ["no answer came", new TypeError("Failed to fetch"), "connection_lost" as const],
    ["the server answered with a failure", Object.assign(new Error("failed"), { digest: "1" }), "failed" as const],
  ])("says whether the list may have been saved when %s", async (_case, error, said) => {
    create.mockRejectedValue(error);
    const user = await pasteNew(clean);

    fillIn();
    await user.click(button("Save client request"));

    expect((await screen.findByRole("alert")).textContent).toBe(messages.tenders.error[said]);
  });

  it("opens More when the refusal is about something in it", async () => {
    create.mockResolvedValue({ error: "deadlines_out_of_order" });
    const user = await pasteNew(clean);
    expect(field("What for").closest("details")).toBeNull();
    const internal = field(messages.tenders.internalQuoteDeadline);
    const more = internal.closest("details")!;

    fillIn();
    expect(more.open).toBe(false);
    await user.click(button("Save client request"));
    await waitFor(() => expect(more.open).toBe(true));
    expect(document.activeElement).toBe(internal);
    expect(internal.getAttribute("aria-invalid")).toBe("true");
  });

  it("goes back to the list with its corrections when the box is reopened", async () => {
    const user = await pasteNew(marked);

    await user.type(field("Quantity"), "40");
    await user.click(button("Change the list"));
    expect(box().value).toBe(marked);

    await user.click(button("Back to the items"));
    expect(field("Quantity").value).toBe("40");
  });

  it("shows every ready line at once, counts them all and posts them all", async () => {
    const user = await pasteNew(
      [heading, ...Array.from({ length: 40 }, (_unused, n) => `Gauze ${n}\t5\tbox\tG-${n}`)].join("\n"),
    );

    expect(screen.getByText("40 items found")).toBeDefined();
    expect(screen.getAllByRole("listitem")).toHaveLength(40);

    fillIn();
    await user.click(button("Save client request"));
    expect(posted(create).itemList).toHaveLength(40);
  });
});

describe("which organisation a new Tender is for", () => {
  it("is the one the form was drawn for", async () => {
    const user = await pasteNew(clean);

    fillIn();
    await user.click(button("Save client request"));

    expect(posted(create)).toMatchObject({ shownOrgId: "org-one" });
  });

  it("stays the one it was begun in when the page is drawn for another", async () => {
    const { rerender } = drawNew();
    const user = await paste(clean);

    rerender(newTenderPage("org-two"));
    fillIn();
    rerender(newTenderPage("org-one"));
    await user.click(button("Save client request"));

    expect(posted(create)).toMatchObject({ shownOrgId: "org-one" });
    expect(posted(create).itemList).toHaveLength(2);
  });

  it("stays the one a file was given to, however long that takes to read", async () => {
    const { file, arrive } = slowBook();
    const { rerender } = drawNew();

    fireEvent.change(picker(), { target: { files: [file] } });
    rerender(newTenderPage("org-two"));
    await act(async () => arrive());
    expect(await screen.findByText("1 item found")).toBeDefined();

    fillIn();
    rerender(newTenderPage("org-one"));
    fireEvent.click(button("Save client request"));
    await waitFor(() => expect(create).toHaveBeenCalled());

    expect(posted(create)).toMatchObject({ shownOrgId: "org-one" });
    expect(posted(create).itemList).toHaveLength(1);
  });

  it("follows the page again once a file could not be read", async () => {
    const file = new File(["x"], "list.xlsx");
    const { rerender } = drawNew();

    fireEvent.change(picker(), { target: { files: [file] } });
    expect(await screen.findByRole("alert")).toBeDefined();
    rerender(newTenderPage("org-two"));

    const user = await paste(clean);

    fillIn();
    await user.click(button("Save client request"));

    expect(posted(create)).toMatchObject({ shownOrgId: "org-two" });
  });

  it("keeps the Owners and the day of the one it was begun in", async () => {
    const { rerender } = drawNew();
    const user = await paste(clean);

    fireEvent.change(field(messages.tenders.owner), { target: { value: "user-bo" } });
    rerender(newTenderPage("org-two", "en", messages, "2026-08-11", [
      { id: "user-cy", name: "Cy Example", former: false },
    ]));
    fillIn();
    expect(field(messages.tenders.owner).value).toBe("user-bo");
    expect(field(messages.tenders.dateReceived).value).toBe("2026-08-10");
    rerender(newTenderPage("org-one"));
    await user.click(button("Save client request"));

    expect(posted(create)).toMatchObject({
      shownOrgId: "org-one",
      ownerUserId: "user-bo",
      dateReceived: "2026-08-10",
    });
  });

  it.each([
    ["en", messages],
    ["zh-Hans", zhHans],
  ])("is said, and nothing is sent, while the page is of another, in %s", async (locale, words) => {
    const { rerender } = render(newTenderPage("org-one", locale, words));
    const user = userEvent.setup();
    const save = () => button(words.tenders.form.create);
    const client = () => field(words.tenders.client);

    await user.click(screen.getByLabelText(words.tenders.list.label));
    await user.paste(clean);
    fireEvent.change(client(), { target: { value: "Example Clinic" } });
    fireEvent.change(field(words.tenders.clientSubmissionDeadline), {
      target: { value: "2026-08-28" },
    });
    rerender(newTenderPage("org-two", locale, words));

    const said = screen.getByRole("alert");

    expect(said.textContent).toBe(
      words.tenders.form.elsewhere.replaceAll("{company}", "Heron Trading"),
    );
    expect(save().disabled).toBe(true);
    expect(save().getAttribute("aria-describedby")).toBe(said.id);
    await user.click(save());
    // Sent with Enter, past the button.
    fireEvent.submit(client().form!);
    expect(create).not.toHaveBeenCalled();
    expect(client().value).toBe("Example Clinic");

    rerender(newTenderPage("org-one", locale, words));
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(save());
    expect(posted(create)).toMatchObject({ shownOrgId: "org-one", clientName: "Example Clinic" });
  });

  it("follows the page while nothing has been typed", async () => {
    const { rerender } = drawNew();

    rerender(newTenderPage("org-two"));

    const user = await paste(clean);

    fillIn();
    await user.click(button("Save client request"));

    expect(posted(create)).toMatchObject({ shownOrgId: "org-two" });
  });

  it.each([
    ["en", messages],
    ["zh-Hans", zhHans],
  ])("is said when it was turned down for it, and every field keeps what was typed, in %s", async (locale, words) => {
    create.mockResolvedValue({ error: "other_org" });

    const { rerender } = render(newTenderPage("org-one", locale, words));
    const user = userEvent.setup();
    const typed: Record<string, string> = {
      [words.tenders.client]: "Example Clinic",
      [words.tenders.clientSubmissionDeadline]: "2026-08-28",
      [words.tenders.tenderTitle]: "Shoe covers for August",
      [words.tenders.dateReceived]: "2026-08-09",
      [words.tenders.owner]: "user-bo",
      [words.tenders.internalQuoteDeadline]: "2026-08-20",
      [words.tenders.expectedDecisionDate]: "2026-09-10",
      [words.tenders.notes]: "By courier",
    };

    await user.click(screen.getByLabelText(words.tenders.list.label));
    await user.paste(clean);
    for (const [label, value] of Object.entries(typed)) {
      fireEvent.change(field(label), { target: { value } });
    }

    await user.click(button(words.tenders.form.create));
    expect((await screen.findByRole("alert")).textContent).toBe(words.tenders.error.other_org);

    // Away to the other organisation and back, which draws the page again each time.
    rerender(newTenderPage("org-two", locale, words));
    rerender(newTenderPage("org-one", locale, words));

    for (const [label, value] of Object.entries(typed)) expect(field(label).value).toBe(value);

    await user.click(button(words.tenders.form.create));
    expect(create).toHaveBeenCalledTimes(2);
    expect(Object.fromEntries(create.mock.calls[1][1])).toEqual(
      Object.fromEntries(create.mock.calls[0][1]),
    );
    expect(posted(create)).toMatchObject({ shownOrgId: "org-one", ownerUserId: "user-bo" });
  });
});

describe("rows that were not read", () => {
  const numbered = ["No.\tItem\tQty\tUnit", "1\tShoe cover\t300\tpair"];

  it("are shown in the client's words, and hold nothing up", async () => {
    const user = await pasteNew([...numbered, "Also 20 boxes of alcohol wipes"].join("\n"));

    expect(screen.getByText("1 row was not read. Check for items to add:")).toBeDefined();
    expect(screen.getByText("Also 20 boxes of alcohol wipes")).toBeDefined();
    expect(screen.queryByText(/left out/)).toBeNull();

    fillIn();
    await user.click(button("Save client request"));
    expect(posted(create).itemList).toHaveLength(1);
  });

  it("are still shown once every line is removed", async () => {
    const user = await pasteNew([...numbered, "Also 20 boxes of alcohol wipes"].join("\n"));

    await user.click(button(/Shoe cover/));
    await user.click(button("Remove item"));

    expect(screen.getByText(messages.tenders.list.empty)).toBeDefined();
    expect(screen.getByText("Also 20 boxes of alcohol wipes")).toBeDefined();
  });

  it("are shown when no line was read at all, and can be gone back to", async () => {
    const user = await pasteNew("Item\tQty\tRemark\n\t\tAlso 8 masks");

    expect(screen.getByText(messages.tenders.list.empty)).toBeDefined();
    expect(screen.getByText("Also 8 masks")).toBeDefined();
    expect(button("Save client request").disabled).toBe(true);

    await user.click(button("Change the list"));
    await user.click(button("Back to the items"));
    expect(screen.getByText("Also 8 masks")).toBeDefined();
  });

  it("come fifty at a time, and a long one opens on its own", async () => {
    const long = `Note 0 ${"word ".repeat(100)}end`;
    const notes = [long, ...Array.from({ length: 99_999 }, (_unused, n) => `Note ${n + 1}`)];
    const user = await pasteNew([...numbered, ...notes].join("\n"));
    const shown = () =>
      within(screen.getByRole("list", { name: /100,000 rows/ })).getAllByRole("listitem");

    expect(shown()).toHaveLength(5);
    expect(shown()[0].textContent).toContain(`${long.slice(0, 200)}…`);
    expect(shown()[0].textContent).not.toContain("end");

    await user.click(button("Show 50 more rows"));
    expect(shown()).toHaveLength(55);

    await user.click(button("Show the full row"));
    expect(shown().map((entry) => entry.textContent)).toEqual(notes.slice(0, 55));
  });

  it("can all be reached", async () => {
    const notes = Array.from({ length: 56 }, (_unused, n) => `Note ${n}`);
    const user = await pasteNew([...numbered, ...notes].join("\n"));

    await user.click(button("Show 50 more rows"));
    await user.click(button("Show 1 more row"));

    expect(screen.getByText("Note 55")).toBeDefined();
    expect(screen.queryByRole("button", { name: /more row/ })).toBeNull();
  });

  it("are only counted when they are a plain total", async () => {
    await pasteNew([...numbered, "Total\t\t300"].join("\n"));

    expect(screen.getByText("1 row left out: hidden, totals or repeated headings.")).toBeDefined();
    expect(screen.queryByText(/not read/)).toBeNull();
  });
});

describe("a file", () => {
  const pick = (file: File) => fireEvent.change(picker(), { target: { files: [file] } });

  it.each([
    ["picked", () => pick(book())],
    [
      "dropped on the box",
      () => fireEvent.drop(box(), { dataTransfer: { files: [book()], types: ["Files"] } }),
    ],
  ])("is read in the browser when %s, and posted nowhere", async (_how, give) => {
    drawNew();
    give();

    expect(await screen.findByText("1 item found")).toBeDefined();
    expect(create).not.toHaveBeenCalled();
  });

  it("does not take the page away when it is dropped beside the box", () => {
    drawNew();

    // `fireEvent` answers false when something prevented the browser's own response.
    expect(fireEvent.drop(document.body, { dataTransfer: { files: [], types: ["Files"] } })).toBe(
      false,
    );
  });

  it("still being read is let go by going back to the items", async () => {
    const user = await pasteNew("Item\tQty\tUnit\nSurgical cap\t40\tbox");
    const file = book();
    const bytes = await file.arrayBuffer();
    let finish = () => {};

    Object.defineProperty(file, "arrayBuffer", {
      value: () =>
        new Promise((resolve) => {
          finish = () => resolve(bytes);
        }),
    });

    await user.click(button("Change the list"));
    pick(file);
    expect(screen.getByText(messages.tenders.list.reading)).toBeDefined();
    await user.click(button("Back to the items"));
    // Long enough for a reading that nobody stopped to have put its list on the screen.
    await act(async () => {
      finish();
      await new Promise((resolve) => setTimeout(resolve, 100));
    });

    expect(button(/Surgical cap/)).toBeDefined();
    expect(screen.queryByText(/Shoe cover/)).toBeNull();
    expect(xlsx.readXlsx).not.toHaveBeenCalled();

    await user.click(button("Change the list"));
    expect(screen.queryByText(messages.tenders.list.reading)).toBeNull();
    expect(button("Choose a file").disabled).toBe(false);

    // And the box reads the next file as it always did.
    pick(book());
    expect(await screen.findByRole("button", { name: /Shoe cover/ })).toBeDefined();
  });

  it("over 5 MB is refused in words, before it is read", async () => {
    const file = new File(["x"], "list.xlsx");
    const read = vi.fn();

    Object.defineProperty(file, "size", { value: listLimits.fileBytes + 1 });
    Object.defineProperty(file, "arrayBuffer", { value: read });
    drawNew();
    pick(file);

    expect((await screen.findByRole("alert")).textContent).toContain("5 MB");
    expect(read).not.toHaveBeenCalled();
  });

  it("in the old format is read like an .xlsx, whatever it is called", async () => {
    vi.stubGlobal("Worker", WorkerHere);
    drawNew();
    pick(new File([oldWorkbook([["Item", "Qty", "Unit"], ["Cable ties", 5, "box"]])], "list.xlsx"));

    expect((await screen.findByRole("listitem", { name: "Item 1" })).textContent).toContain("Cable ties");
    expect(xlsx.readXlsx).not.toHaveBeenCalled();
  });

  it("that is locked is asked for without its password, and the typing stays", async () => {
    vi.stubGlobal("Worker", WorkerHere);
    drawNew();
    fireEvent.change(box(), { target: { value: "Caps, 5 boxes" } });
    pick(new File([lockedWorkbook()], "list.xlsx"));

    expect((await screen.findByRole("alert")).textContent).toContain("password");
    expect(box().value).toBe("Caps, 5 boxes");
  });
});

describe("adding a list to a Tender that exists", () => {
  it("counts even the items without material codes before the edit page’s new rows", async () => {
    drawAdd(["A"], 3);
    await paste("Item\tQty\tUnit\nCable\t\tbox");
    expect(screen.getByRole("listitem", { name: "Item 4" }).textContent).toContain("Cable");
    expect(button("Item 4 needs a quantity.")).toBeDefined();
    expect(button("Change the list")).toBeDefined();
  });

  it("numbers the file after the existing items and keeps it through a refusal", async () => {
    const close = vi.fn();
    add.mockResolvedValueOnce({ error: "failed" }).mockResolvedValueOnce({ added: 1 });
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <PanelClose value={close}>
          <AddTenderItemsForm tenderId="request" takenCodes={[]} panel={{ reference: "T-20", client: "Greenfield", number: 6 }} />
        </PanelClose>
      </NextIntlClientProvider>,
    );
    fireEvent.change(picker(), { target: { files: [book()] } });
    const line = await screen.findByRole("listitem", { name: "Item 7" });
    await userEvent.click(within(line).getByRole("button", { name: /Shoe cover/ }));
    await userEvent.type(field("Details"), "Blue");
    await userEvent.click(button("Add 1 item"));
    await screen.findByText(messages.tenders.error.failed);
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByText("list.xlsx")).toBeDefined();
    expect(field("Details").value).toBe("Blue");
    await userEvent.click(button("Add 1 item"));
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(posted(add).itemList[0].description).toBe("Blue");
  });

  it("marks a line whose Material Code is already on it", async () => {
    drawAdd(["sh-1"]);
    await paste(clean);

    expect(screen.getByText("Code already in this client request")).toBeDefined();
    expect(button("Add 2 items").disabled).toBe(true);
  });

  it("marks a line whose code a colleague added meanwhile, and keeps the list", async () => {
    add.mockResolvedValue({ error: "code_on_tender", takenCodes: ["SC-1"] });
    drawAdd();
    const user = await paste(clean);

    await user.click(button("Add 2 items"));

    const line = await screen.findByRole("button", { name: /Surgical cap/ });

    const row = within(line.closest("li")!);
    expect(row.getByText("Code already in this client request")).toBeDefined();
    // The line can be marked one render before the save ends, and the focus moves when it ends.
    await waitFor(() => expect(document.activeElement).toBe(row.getByLabelText("Material code")));
    expect(screen.getByText("2 items found")).toBeDefined();
    expect(button("Add 2 items").disabled).toBe(true);
  });

  it.each([
    ["en", messages, "Connection lost. Reload the page and check the items of this client request before adding them again."],
    ["zh-Hans", zhHans, "连接中断。请先刷新页面，查看该客户询价的产品项，再重新添加。"],
  ])("sends the reader to this Tender's items when no answer came, in %s", async (locale, words, said) => {
    add.mockRejectedValue(new TypeError("Failed to fetch"));
    render(
      <NextIntlClientProvider locale={locale} messages={words}>
        <AddTenderItemsForm tenderId="a-tender" takenCodes={[]} defaultOpen initialText={clean} />
      </NextIntlClientProvider>,
    );

    await userEvent.setup().click(button(locale === "en" ? "Add 2 items" : "添加 2 个产品项"));

    expect((await screen.findByRole("alert")).textContent).toBe(said);
  });

  it("empties the box once they are saved, and says how many went in", async () => {
    add.mockResolvedValue({ added: 2 });
    drawAdd();
    const user = await paste(clean);

    await user.click(button("Add 2 items"));

    expect(await screen.findByText("2 items added.")).toBeDefined();
    expect(posted(add)).toMatchObject({ tenderId: "a-tender" });
    expect(box().value).toBe("");
  });
});

/** An answer that comes when the test says so. */
function slowly(action: typeof create) {
  let answer: (state: TenderFormState) => void = () => {};

  action.mockImplementation(
    () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
  );

  return (state: TenderFormState) => act(async () => answer(state));
}

describe("while a list is being saved", () => {
  const { tenders } = messages;

  it("changes nothing on a new Tender, and everything again once it is refused", async () => {
    const answer = slowly(create);
    const user = await pasteNew(clean);
    const owner = () => screen.getByLabelText<HTMLSelectElement>(tenders.owner);
    const typedIn = {
      Quantity: "300",
      Client: "Example Clinic",
      [tenders.tenderTitle]: "Shoe cover (2 items)",
      Notes: "By courier",
    };
    const dates = {
      [tenders.clientSubmissionDeadline]: "2026-08-28",
      [tenders.dateReceived]: "2026-08-10",
      [tenders.internalQuoteDeadline]: "2026-08-26",
      [tenders.expectedDecisionDate]: "",
    };

    fillIn();
    await user.type(field("Notes"), "By courier");
    await user.click(button(/Shoe cover/));
    // Enter, so that the focus is in a field and not on the button.
    await user.type(field("Client"), "{Enter}");
    expect(create).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(field("Client"));

    for (const name of Object.keys(typedIn)) await user.type(field(name), "9");
    for (const [name, value] of Object.entries({ ...typedIn, ...dates })) {
      expect(field(name).value, name).toBe(value);
      // Not disabled, which would take the focus out of it.
      expect(field(name).readOnly, name).toBe(true);
      expect(field(name).disabled, name).toBe(false);
    }

    await user.selectOptions(owner(), "user-bo");
    expect(owner().value).toBe("user-ari");

    await user.click(button("Remove item"));
    await user.click(button(tenders.list.change));
    expect(screen.getByText("2 items found")).toBeDefined();
    expect(screen.queryByLabelText("The client's list")).toBeNull();
    expect(screen.queryByLabelText(tenders.list.chooseFile, { selector: "input" })).toBeNull();

    // What was sent is what is on the screen, the Owner and the dates included.
    expect(posted(create)).toMatchObject({
      clientName: "Example Clinic",
      ownerUserId: "user-ari",
      clientSubmissionDeadline: "2026-08-28",
      notes: "By courier",
    });

    await answer({ error: "failed" });

    for (const [name, value] of Object.entries(typedIn)) {
      await user.type(field(name), "9");
      expect(field(name).value, name).toBe(`${value}9`);
    }
    for (const name of Object.keys(dates)) expect(field(name).readOnly, name).toBe(false);

    await user.selectOptions(owner(), "user-bo");
    expect(owner().value).toBe("user-bo");
    await user.click(button("Remove item"));
    expect(screen.getByText("1 item found")).toBeDefined();
    await user.click(button(tenders.list.change));
    expect(box().value).toBe(clean);
  });

  it("changes nothing in Items being added, and everything again once it is refused", async () => {
    const answer = slowly(add);

    drawAdd();
    const user = await paste(clean);

    await user.click(button(/Shoe cover/));
    await user.click(button("Add 2 items"));

    await user.type(field("Quantity"), "9");
    await user.click(button("Remove item"));
    await user.click(button(tenders.list.change));
    expect(field("Quantity").value).toBe("300");
    expect(screen.getByText("2 items found")).toBeDefined();

    await answer({ error: "failed" });

    await user.type(field("Quantity"), "9");
    expect(field("Quantity").value).toBe("3009");
    await user.click(button("Remove item"));
    expect(screen.getByText("1 item found")).toBeDefined();
  });
});

describe("a list that grows too long by editing", () => {
  const { list } = messages.tenders;
  const lineCount = 101;
  /** Characters the server counts in every line but the first. */
  const others = (lineCount - 1) * ("Gauze".length + 1980 + "1000".length + "box".length);
  const first = listLimits.characters - others - "Gauze".length - "5".length - "box".length;
  const long = (description: number) =>
    [
      "Item\tDescription\tQty\tUnit",
      `Gauze\t${"b".repeat(description)}\t5\tbox`,
      // One has a comma, which the server never counts: it is sent the text and keeps the number.
      ...Array.from(
        { length: lineCount - 1 },
        (_unused, n) => `Gauze\t${"a".repeat(1980)}\t${n === 0 ? "1,000" : "1000"}\tbox`,
      ),
    ].join("\n");

  it.each([
    ["a new Tender", drawNew, "Save client request"],
    ["Items being added", drawAdd, `Add ${lineCount} items`],
  ])("says so before it is sent, and not one character early: %s", async (_what, draw, save) => {
    draw();
    const user = await paste(long(first - 1));

    if (screen.queryByLabelText("Client")) fillIn();
    await user.click(screen.getAllByRole("button", { name: /Gauze/ })[0]);

    const write = (value: string) =>
      fireEvent.change(field(messages.tenders.item.description), { target: { value } });

    // Exactly the limit, and spaces round it that are not sent on to the database.
    write(`  ${"b".repeat(first)}  `);
    expect(screen.getByText(list.ready)).toBeDefined();
    expect(button(save).disabled).toBe(false);

    write("b".repeat(first + 1));
    expect(screen.queryByText(list.ready)).toBeNull();
    expect(screen.getAllByText(list.unread.list_too_long)[0].closest("[role='status']")).not.toBeNull();
    expect(button(save).disabled).toBe(true);
    expect(document.getElementById(button(save).getAttribute("aria-describedby")!)?.textContent).toBe(
      list.unread.list_too_long,
    );

    write("b".repeat(first));
    expect(screen.getByText(list.ready)).toBeDefined();
    expect(screen.queryByText(list.unread.list_too_long)).toBeNull();
    expect(button(save).disabled).toBe(false);
    // Every line is drawn, and finding a button by name reads all of them: slow on a small machine.
  }, 30_000);
});

describe("a list that comes to nothing", () => {
  it("says when nothing could be read and keeps what was pasted", async () => {
    await pasteNew("Product\tQty\tUnit");

    expect(screen.getByRole("alert").textContent).toBe(messages.tenders.list.unread.nothing_found);
    expect(box().value).toBe("Product\tQty\tUnit");
  });

  it("says the list is empty when all lines are removed and offers the way back to the box", async () => {
    const user = await pasteNew("Item\tQty\tUnit\nGauze pad\t20\tbox");

    await user.click(button(/Gauze pad/));
    await user.click(button("Remove item"));

    expect(screen.getByText(messages.tenders.list.empty)).toBeDefined();
    expect(screen.getByText(messages.tenders.list.waiting.empty)).toBeDefined();
    expect(button("Save client request").disabled).toBe(true);

    await user.click(button(messages.tenders.list.change));
    expect(box()).toBeDefined();
    expect(screen.queryByRole("button", { name: messages.tenders.list.back })).toBeNull();
  });

  it("hands focus to the next line, the one before, or what is said of an empty list", async () => {
    const user = await pasteNew("Item\tQty\tUnit\nApron\t\tbox\nSwab\t\tpack\nBandage\t\troll");
    const removeLine = async (at: number) => {
      await user.click(within(screen.getAllByRole("listitem")[at]).getByRole("button", { name: /More for item/ }));
      await user.click(button("Remove item"));
    };

    await removeLine(0);
    expect(document.activeElement).toBe(button(/Swab/));
    await removeLine(1);
    expect(document.activeElement).toBe(button(/Swab/));
    await removeLine(0);
    expect(document.activeElement).toBe(screen.getByText(messages.tenders.list.empty));
  });
});
