import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { listLimits } from "@/lib/item-list/lines";
import type { TenderFormState } from "@/lib/tenders/tender-form";
import messages from "@/messages/en.json";
import { row, workbook } from "@/test/workbook";

import { NewTenderForm } from "./new-tender-form";
import { AddTenderItemsForm } from "./tender-item-forms";

/**
 * From a pasted list to a saved Tender, and what survives when saving does not work.
 *
 * How a list is read is asserted in `@/lib/item-list` and what the server refuses in
 * `@/lib/tenders`. What only exists here is the screen between them: that nothing is
 * posted before the button, that the button waits, and that a refusal loses nothing.
 */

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

const heading = "Item\tQty\tUnit\tMaterial code";
const clean = [heading, "Shoe cover\t300\tpair\tSH-1", "Surgical cap\t40\tbox\tSC-1"].join("\n");
const marked = [heading, "Shoe cover\t300\tpair\tSH-1", "Surgical cap\t\tbox\tSC-1"].join("\n");

beforeEach(() => {
  create.mockReset().mockResolvedValue({});
  add.mockReset().mockResolvedValue({});
});

function drawNew() {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <NewTenderForm
        members={[
          { id: "user-ari", name: "Ari Example", former: false },
          { id: "user-bo", name: "Bo Example", former: false },
        ]}
        defaultOwnerId="user-ari"
        today="2026-08-10"
      />
    </NextIntlClientProvider>,
  );
}

function drawAdd(takenCodes: string[] = []) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <AddTenderItemsForm tenderId="a-tender" takenCodes={takenCodes} defaultOpen />
    </NextIntlClientProvider>,
  );
}

const box = () => screen.getByLabelText<HTMLTextAreaElement>("The client's list");
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);

async function paste(text: string) {
  const user = userEvent.setup();

  await user.click(box());
  await user.paste(text);

  return user;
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
    drawNew();
    await paste(clean);

    expect(screen.getByText("2 items found")).toBeDefined();
    expect(screen.queryByLabelText("The client's list")).toBeNull();
    expect(create).not.toHaveBeenCalled();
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
    drawNew();
    const user = await paste(clean);

    expect(button("Record tender").disabled).toBe(true);
    fillIn();
    await user.click(button("Record tender"));

    expect(posted(create)).toEqual({
      clientName: "Example Clinic",
      clientSubmissionDeadline: "2026-08-28",
      title: "Shoe cover (2 items)",
      dateReceived: "2026-08-10",
      internalQuoteDeadline: "2026-08-26",
      expectedDecisionDate: "",
      ownerUserId: "user-ari",
      notes: "",
      itemList: [
        {
          productName: "Shoe cover",
          description: "",
          quantity: "300",
          unit: "pair",
          materialCode: "SH-1",
          clientRequestNumber: "",
        },
        {
          productName: "Surgical cap",
          description: "",
          quantity: "40",
          unit: "box",
          materialCode: "SC-1",
          clientRequestNumber: "",
        },
      ],
    });
  });

  it("waits, saying why, until a marked line is fixed", async () => {
    drawNew();
    const user = await paste(marked);

    fillIn();
    expect(screen.getByText("1 line needs a look")).toBeDefined();
    expect(screen.getByText("No quantity")).toBeDefined();
    expect(screen.getByText("Fix or remove the marked lines first.")).toBeDefined();
    expect(button("Record tender").disabled).toBe(true);

    // The line keeps its place and its cursor through the keystroke that fixes it.
    const quantity = field("Quantity");

    await user.type(quantity, "40");
    expect(field("Quantity")).toBe(quantity);
    expect(document.activeElement).toBe(quantity);
    expect(screen.getByText("All lines are ready.")).toBeDefined();

    await user.click(button("Record tender"));
    expect(posted(create).itemList.map((line) => line.quantity)).toEqual(["300", "40"]);
  });

  it("waits until a marked line is removed", async () => {
    drawNew();
    const user = await paste(marked);

    fillIn();
    await user.click(button("Remove"));
    await user.click(button("Record tender"));

    expect(posted(create).itemList.map((line) => line.productName)).toEqual(["Shoe cover"]);
  });

  it("does not save when Enter is pressed in a line", async () => {
    drawNew();
    const user = await paste(clean);

    fillIn();
    await user.click(button(/Shoe cover/));
    await user.type(field("Quantity"), "{Enter}");

    expect(create).not.toHaveBeenCalled();
  });

  it("stops filling in a field once somebody has, and starts again when it is emptied", async () => {
    drawNew();
    const user = await paste(clean);
    const internal = messages.tenders.internalQuoteDeadline;

    fillIn("2026-08-28");
    fireEvent.change(field(internal), { target: { value: "2026-08-20" } });
    fillIn("2026-08-30");
    expect(field(internal).value).toBe("2026-08-20");

    await user.clear(field("Title"));
    await user.tab();
    expect(field("Title").value).toBe("Shoe cover (2 items)");
  });

  it.each([
    ["the server refuses it", async () => ({ error: "deadlines_out_of_order" as const })],
    ["the connection drops", async () => Promise.reject(new Error("offline"))],
  ])("keeps everything typed when %s", async (_case, answer) => {
    create.mockImplementation(answer);
    drawNew();
    const user = await paste(marked);

    fillIn();
    await user.type(field("Quantity"), "40");
    fireEvent.change(field("Notes"), { target: { value: "By courier" } });
    await user.click(button("Record tender"));
    await screen.findByRole("alert");

    expect(field("Client").value).toBe("Example Clinic");
    expect(field("Notes").value).toBe("By courier");
    expect(field("Quantity").value).toBe("40");
    expect(screen.getByText("2 items found")).toBeDefined();
    expect(button("Record tender").disabled).toBe(false);
  });

  it("opens More when the refusal is about something in it", async () => {
    create.mockResolvedValue({ error: "deadlines_out_of_order" });
    drawNew();
    const user = await paste(clean);
    const more = field("Title").closest("details")!;

    fillIn();
    expect(more.open).toBe(false);
    await user.click(button("Record tender"));
    await waitFor(() => expect(more.open).toBe(true));
  });

  it("goes back to the list with its corrections when the box is reopened", async () => {
    drawNew();
    const user = await paste(marked);

    await user.type(field("Quantity"), "40");
    await user.click(button("Change the list"));
    expect(box().value).toBe(marked);

    await user.click(button("Back to the items"));
    expect(field("Quantity").value).toBe("40");
  });

  it("shows ten ready lines of a long list, counts them all and posts them all", async () => {
    drawNew();
    const user = await paste(
      [heading, ...Array.from({ length: 40 }, (_unused, n) => `Gauze ${n}\t5\tbox\tG-${n}`)].join("\n"),
    );

    expect(screen.getByText("40 items found")).toBeDefined();
    expect(screen.getAllByRole("listitem")).toHaveLength(10);

    fillIn();
    await user.click(button("Record tender"));
    expect(posted(create).itemList).toHaveLength(40);

    await user.click(button("Show all 40"));
    expect(screen.getAllByRole("listitem")).toHaveLength(40);
  });
});

describe("a file", () => {
  const picker = () => screen.getByLabelText<HTMLInputElement>("Choose a file", { selector: "input" });
  const pick = (file: File) => fireEvent.change(picker(), { target: { files: [file] } });
  const book = () =>
    new File(
      [
        workbook([
          { data: row(["Item", "Qty", "Unit"]) + row(["Shoe cover", 300, "pair"]) },
        ]) as Uint8Array<ArrayBuffer>,
      ],
      "list.xlsx",
    );

  it("is read in the browser and posted nowhere", async () => {
    drawNew();
    pick(book());

    expect(await screen.findByText("1 item found")).toBeDefined();
    expect(create).not.toHaveBeenCalled();
  });

  it("can be dropped on the box", async () => {
    drawNew();
    fireEvent.drop(box(), { dataTransfer: { files: [book()], types: ["Files"] } });

    expect(await screen.findByText("1 item found")).toBeDefined();
  });

  it("does not take the page away when it is dropped beside the box", () => {
    drawNew();

    // `fireEvent` answers false when something prevented the browser's own response.
    expect(fireEvent.drop(document.body, { dataTransfer: { files: [], types: ["Files"] } })).toBe(
      false,
    );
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

  it("in the old format is asked for as .xlsx, and the typing stays", async () => {
    drawNew();
    fireEvent.change(box(), { target: { value: "Caps, 5 boxes" } });
    pick(new File([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])], "list.xls"));

    expect((await screen.findByRole("alert")).textContent).toContain(".xlsx");
    expect(box().value).toBe("Caps, 5 boxes");
  });
});

describe("adding a list to a Tender that exists", () => {
  it("marks a line whose Material Code is already on it", async () => {
    drawAdd(["sh-1"]);
    await paste(clean);

    expect(screen.getByText("Code already on this tender")).toBeDefined();
    expect(button("Add 2 items").disabled).toBe(true);
  });

  it("marks a line whose code a colleague added meanwhile, and keeps the list", async () => {
    add.mockResolvedValue({ error: "code_on_tender", takenCodes: ["SC-1"] });
    drawAdd();
    const user = await paste(clean);

    await user.click(button("Add 2 items"));

    const line = await screen.findByRole("button", { name: /Surgical cap/ });

    expect(within(line).getByText("Code already on this tender")).toBeDefined();
    expect(screen.getByText("2 items found")).toBeDefined();
    expect(button("Add 2 items").disabled).toBe(true);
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

describe("empty states", () => {
  it("shows one short example line in an empty box", () => {
    drawNew();

    expect(box().value).toBe("");
    expect(box().placeholder).toBe(messages.tenders.list.placeholder);
    expect(box().placeholder).not.toContain("\n");
    expect(button("Read the list").disabled).toBe(true);
  });

  it("says when nothing could be read and keeps what was pasted", async () => {
    drawNew();
    const pasted = "Product\tQty\tUnit";

    await paste(pasted);

    const alert = screen.getByRole("alert");

    expect(alert.textContent).toBe(messages.tenders.list.unread.nothing_found);
    expect(box().value).toBe(pasted);
  });

  it("says the list is empty when all lines are removed and offers the way back to the box", async () => {
    drawNew();
    const user = await paste("Item\tQty\tUnit\nGauze pad\t20\tbox");

    await user.click(button(/Gauze pad/));
    await user.click(button("Remove"));

    expect(screen.getByText(messages.tenders.list.empty)).toBeDefined();
    expect(screen.getByText(messages.tenders.list.waiting.empty)).toBeDefined();
    expect(button("Record tender").disabled).toBe(true);

    const back = button(messages.tenders.list.change);

    await user.click(back);
    expect(box()).toBeDefined();
    expect(screen.queryByRole("button", { name: messages.tenders.list.back })).toBeNull();
  });

  it("uses the plain add label when all lines are removed on an existing Tender", async () => {
    drawAdd();
    const user = await paste("Item\tQty\tUnit\nGauze pad\t20\tbox");

    await user.click(button(/Gauze pad/));
    await user.click(button("Remove"));

    expect(screen.getByText(messages.tenders.list.empty)).toBeDefined();
    expect(button(messages.tenders.item.add).disabled).toBe(true);
  });
});

describe("accessibility", () => {
  it("gives every input in every opened line its own label", async () => {
    drawNew();
    await paste(
      [
        "Item\tQty\tUnit\tMaterial code",
        "Apron blue\t\tbox\tAP-1",
        "Cotton swab\t\tpack\tCS-1",
      ].join("\n"),
    );

    const inputs = screen
      .getAllByRole("listitem")
      .flatMap((item) => [...item.querySelectorAll<HTMLInputElement>("input")]);

    expect(inputs).toHaveLength(12);

    const ids = inputs.map((input) => input.id);

    expect(new Set(ids).size).toBe(inputs.length);

    for (const input of inputs) {
      expect(input.labels).toHaveLength(1);
      expect(input.labels?.[0].textContent?.trim().length).toBeGreaterThan(0);
    }
  });

  it("announces the number of items found and any refusal", async () => {
    drawNew();
    await paste("Product\tQty\tUnit");

    expect(screen.getByRole("alert").textContent).toBe(
      messages.tenders.list.unread.nothing_found,
    );

    const user = userEvent.setup();

    await user.clear(box());
    await user.click(box());
    await user.paste(clean);

    const statuses = screen.getAllByRole("status");

    expect(statuses.some((node) => node.textContent?.includes("2 items found"))).toBe(true);

    create.mockResolvedValue({ error: "code_on_tender" });
    fillIn();
    await user.click(button("Record tender"));

    expect((await screen.findByRole("alert")).textContent).toBe(
      messages.tenders.error.code_on_tender,
    );
  });

  it("moves keyboard focus to the next line, previous line, or empty summary after removal", async () => {
    drawNew();
    const user = await paste(
      [
        "Item\tQty\tUnit",
        "Apron blue\t\tbox",
        "Cotton swab\t\tpack",
        "Bandage roll\t\troll",
      ].join("\n"),
    );

    // Removing the first line moves focus to the next remaining line's button.
    const firstItem = screen.getAllByRole("listitem")[0];

    await user.click(within(firstItem).getByRole("button", { name: "Remove" }));
    expect(document.activeElement).toBe(button(/Cotton swab/));

    // Removing the last line moves focus to the previous remaining line's button.
    const lastItem = screen.getAllByRole("listitem")[1];

    await user.click(within(lastItem).getByRole("button", { name: "Remove" }));
    expect(document.activeElement).toBe(button(/Cotton swab/));

    // Removing the final line moves focus to the empty-list summary, never to document.body.
    const onlyItem = screen.getAllByRole("listitem")[0];

    await user.click(within(onlyItem).getByRole("button", { name: "Remove" }));
    expect(document.activeElement).toBe(screen.getByText(messages.tenders.list.empty));
  });
});
