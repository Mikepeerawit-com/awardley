import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PanelClose } from "@/components/panel/panel";
import messages from "@/messages/en.json";
import zhHans from "@/messages/zh-Hans.json";
import { refused, submittedItems } from "@/lib/tenders/tender-form";
import type { TenderItem } from "@/lib/tenders/tenders";

import type { PricesFrom } from "@/lib/tenders/goes-with-item";

import { EditTenderItemForm } from "./tender-item-forms";

/**
 * **Which Item is open, and why it is not remembered** — the half of the edit screen's
 * Item folds that only exists once the forms are interactive.
 *
 * Openness here is derived on every render and never stored, which is a claim about what
 * happens *after* a submit comes back rather than about what is drawn first: a refused
 * save has to bring its own Item back open with the typing still in it, and a successful
 * one has to leave a fold the reader opened by hand exactly as they left it. Neither is
 * visible from the server, and neither is visible from the markup either — both are
 * consequences of React writing `open` only when its own value for it changes.
 *
 * The action is the seam's edge and is stubbed; what a refusal *means* is asserted over
 * fixtures in `@/lib/tenders`. Openness is read off the `<details>` element rather than
 * off what is visible, because jsdom has no layout and draws a shut disclosure's contents
 * as plainly as an open one — the property is the thing the browser acts on, and the
 * thing the guards in the `layout` project stop at.
 */

type ItemAction = (previous: unknown, formData: FormData) => Promise<object>;

const posted = {
  update: vi.fn<ItemAction>(async () => ({})),
  remove: vi.fn<ItemAction>(async () => ({})),
};

vi.mock("@/app/actions/tenders", () => ({
  addTenderItemsAction: (previous: unknown, formData: FormData) =>
    posted.update(previous, formData),
  updateTenderItemAction: (previous: unknown, formData: FormData) =>
    posted.update(previous, formData),
  removeTenderItemAction: (previous: unknown, formData: FormData) =>
    posted.remove(previous, formData),
  addAssigneeAction: async () => ({ error: "not_owner" }),
  removeAssigneeAction: async () => ({}),
}));

const somchai = { id: "user-somchai", name: "Somchai Prasertkul" };

const gloves: TenderItem = {
  id: "item-gloves",
  productName: "Nitrile examination gloves, powder-free",
  description: "Non-sterile",
  quantity: 40000,
  unit: "piece",
  materialCode: null,
  clientRequestNumber: null,
  outcome: null,
  outcomeAt: null,
  assignees: [somchai],
};

const masks: TenderItem = {
  id: "item-masks",
  productName: "Surgical face mask, three-ply",
  description: null,
  quantity: 2000,
  unit: "box of 50",
  materialCode: null,
  clientRequestNumber: null,
  outcome: null,
  outcomeAt: null,
  assignees: [],
};

/** The Items as the edit screen draws them: one form each, all of them removable. */
function drawn(
  items: TenderItem[],
  { only = false, members = [somchai] } = {},
) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      {items.map((item) => (
        <EditTenderItemForm
          key={item.id}
          tenderId="a-tender"
          item={item}
          members={members}
          callerId={somchai.id}
          isOwner
          removable={!only}
          // What the page derives: the one Item on a one-Item Tender opens, because a
          // fold over a list of one is a tap in front of the only thing there is to edit.
          defaultOpen={only}
        />
      ))}
    </NextIntlClientProvider>,
  );
}

/** The disclosure an Item's form is behind, found by the summary that names it. */
function foldFor(item: TenderItem): HTMLDetailsElement {
  const heading = screen.getByRole("heading", { name: item.productName, level: 3 });
  const fold = heading.closest("details");

  if (fold === null) throw new Error(`${item.productName} is not behind a disclosure.`);

  return fold;
}

/** Both buttons sit inside the disclosure's panel, beneath the form they post to. */
const buttonIn = (fold: HTMLDetailsElement, name: "Save" | "Remove item") =>
  within(fold).getByRole("button", { name });

function productNameIn(fold: HTMLDetailsElement): HTMLInputElement {
  return within(fold).getByLabelText("Item");
}

describe("an existing Item's form", () => {
  // **`mockReset`, not `mockClear`.** Clearing keeps the implementation, so the refusal
  // one test installs would still be installed for the next — and the test that asserts a
  // *successful* save leaves a hand-opened fold alone would be asserting down the refusal
  // path instead, green for the wrong reason.
  beforeEach(() => {
    posted.update.mockReset();
    posted.update.mockImplementation(async () => ({}));
    posted.remove.mockReset();
    posted.remove.mockImplementation(async () => ({}));
  });

  it("is behind a disclosure summarised by the product name", () => {
    drawn([gloves, masks]);

    // Each form is *inside* the disclosure that names its Item, rather than beside a bar
    // that names it — the difference between a fold and a label — and the bars are not
    // crossed over: the form behind each one is holding that Item's own product name.
    for (const item of [gloves, masks]) {
      const fold = foldFor(item);

      expect(productNameIn(fold).closest("details")).toBe(fold);
      expect(productNameIn(fold).value).toBe(item.productName);
    }
  });

  it("is shut on arrival when the Tender has more than one Item", () => {
    drawn([gloves, masks]);

    expect(foldFor(gloves).open).toBe(false);
    expect(foldFor(masks).open).toBe(false);
  });

  it("is open when it is the Tender's only Item", () => {
    drawn([gloves], { only: true });

    expect(foldFor(gloves).open).toBe(true);
  });

  it("opens the Item a save was refused on, with the typing still in it", async () => {
    const user = userEvent.setup();

    posted.update.mockImplementation(async (_previous, formData) =>
      refused("invalid_quantity", { items: submittedItems(formData) }),
    );

    drawn([gloves, masks]);

    await user.clear(productNameIn(foldFor(masks)));
    await user.type(productNameIn(foldFor(masks)), "Surgical face mask, four-ply");
    await user.click(buttonIn(foldFor(masks), "Save"));

    await waitFor(() => expect(foldFor(masks).open).toBe(true));

    // The refusal came back with what was typed, and the form is holding it rather than
    // the Item as it is still saved.
    expect(productNameIn(foldFor(masks)).value).toBe("Surgical face mask, four-ply");

    // And nothing else opened: the refusal is about one Item.
    expect(foldFor(gloves).open).toBe(false);
  });

  it("keeps the panel and its draft until a correction is answered with success", async () => {
    const close = vi.fn();
    const user = userEvent.setup();
    posted.update.mockImplementationOnce(async (_, data) =>
      refused("invalid_quantity", { items: submittedItems(data) }),
    ).mockRejectedValueOnce(new TypeError("No reply"));
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <PanelClose value={close}>
          <EditTenderItemForm
            tenderId="request"
            item={masks}
            members={[]}
            callerId={somchai.id}
            isOwner
            removable={false}
            panel={{ reference: "T-20", client: "Greenfield", number: 1 }}
          />
        </PanelClose>
      </NextIntlClientProvider>,
    );
    const panel = within(screen.getByRole("dialog", { name: "Edit item" }));
    expect(panel.queryByRole("button", { name: "Remove item" })).toBeNull();
    const details = panel.getByLabelText("Details");
    const quantity = panel.getByLabelText("Quantity");
    const save = panel.getByRole("button", { name: "Save" });
    await user.type(details, "Four layers");
    await user.clear(quantity);
    await user.click(save);
    await waitFor(() => expect(document.activeElement).toBe(quantity));
    await user.type(quantity, "14");
    await user.click(save);
    await panel.findByText(messages.tenders.request.notSaved.unanswered);
    expect(close).not.toHaveBeenCalled();
    expect(details).toHaveProperty("value", "Four layers");
    expect(quantity).toHaveProperty("value", "14");
    await user.click(save);
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(submittedItems(posted.update.mock.calls[2][1])[0]).toMatchObject({
      quantity: "14", description: "Four layers",
    });
  });

  it("leaves a fold the reader opened by hand open across a save that succeeds", async () => {
    const user = userEvent.setup();

    drawn([gloves, masks]);

    // What the browser does to a `<details>` when its summary is pressed, and the whole
    // of what the reader's opening it amounts to — no state of ours records it.
    foldFor(masks).open = true;

    await user.click(buttonIn(foldFor(masks), "Save"));

    await waitFor(() => expect(posted.update).toHaveBeenCalled());

    // Asked for again rather than held from before the submit: a disclosure that was
    // remounted across the save is a *different* element, and the one captured earlier
    // would still be reporting the openness it was detached with.
    expect(foldFor(masks).open).toBe(true);
    expect(foldFor(gloves).open).toBe(false);
  });

  it("opens the Item a remove was refused on, so the refusal is not behind a bar", async () => {
    const user = userEvent.setup();

    posted.remove.mockImplementation(async () => refused("last_item", {}));

    drawn([gloves, masks]);

    await user.click(buttonIn(foldFor(masks), "Remove item"));
    await user.click(within(foldFor(masks)).getByRole("button", { name: "Remove it" }));

    await waitFor(() => expect(foldFor(masks).open).toBe(true));
  });
});

it("keeps the chosen Assignee when adding them is refused", async () => {
  drawn([masks], { only: true, members: [somchai, { id: "nok", name: "Nok" }] });
  await userEvent.selectOptions(screen.getByRole("combobox"), "nok");
  await userEvent.click(screen.getByRole("button", { name: messages.tenders.assignees.add }));
  await screen.findByText(messages.tenders.error.not_owner);

  expect(screen.getByRole("combobox")).toHaveProperty("value", "nok");
});

describe.each([
  ["en", messages, 0],
  ["zh-Hans", zhHans, 1],
] as const)("removing an Item, read in %s", (locale, language, at) => {
  const w = language.tenders.item;
  const key = (name: string) => screen.getByRole("button", { name });
  const from = (userId: string, count: number): PricesFrom => ({
    userId,
    name: userId,
    count,
    hasPhotos: count > 1,
  });
  const drawForm = (over: Partial<Parameters<typeof EditTenderItemForm>[0]> = {}) => (
    <NextIntlClientProvider locale={locale} messages={language}>
      <EditTenderItemForm
        tenderId="a-tender"
        item={{ ...gloves, productName: "Cutting blade, 120 mm", assignees: [] }}
        members={[]}
        callerId="me"
        isOwner
        removable
        defaultOpen
        {...over}
      />
    </NextIntlClientProvider>
  );

  beforeEach(() => {
    posted.remove.mockReset();
    posted.remove.mockImplementation(async () => ({}));
  });

  const asks = ["Remove “Cutting blade, 120 mm”?", "确定移除“Cutting blade, 120 mm”吗？"][at];
  const photos = ["Supplier photos go too.", "供应商照片也会一并移除。"][at];
  const undone = ["This cannot be undone.", "此操作无法撤销。"][at];

  it.each<[string, Partial<Parameters<typeof EditTenderItemForm>[0]>, string[]]>([
    ["is short without prices", {}, ["", ""]],
    [
      "says whose the prices are",
      { prices: [from("Ploy", 2), from("me", 1)] },
      [
        `3 prices go with it: 2 from Ploy and 1 from you.${photos}`,
        `3 个价格会一并移除：Ploy 2 个和你 1 个。${photos}`,
      ],
    ],
    [
      "names the one colleague, and no photos where there are none",
      { prices: [from("Ploy", 1)] },
      ["1 price from Ploy goes with it.", "Ploy 填写的价格会一并移除。"],
    ],
    [
      "calls the reader's own theirs",
      { prices: [from("me", 2)] },
      [`Your 2 prices go with it.${photos}`, `你填写的 2 个价格会一并移除。${photos}`],
    ],
    [
      "gives no number to the reader's only one",
      { prices: [from("me", 1)] },
      ["Your price goes with it.", "你填写的价格会一并移除。"],
    ],
    [
      "gives no number that could not be read",
      { prices: null },
      [
        "If it has prices, they go with it, with any supplier photos.",
        "如果它有价格，价格和供应商照片也会一并移除。",
      ],
    ],
    ["gives a colleague no hint of that", { prices: null, isOwner: false }, ["", ""]],
    [
      "says that the client's pictures stay",
      { pictureCount: 2 },
      [
        "Its 2 client pictures stay on the client request, not linked to an item.",
        "这个产品项的 2 张客户参考图会留在客户询价中，但不再对应任何产品项。",
      ],
    ],
    [
      "says it of one picture",
      { pictureCount: 1 },
      [
        "Its client picture stays on the client request, not linked to an item.",
        "这个产品项的客户参考图会留在客户询价中，但不再对应任何产品项。",
      ],
    ],
  ])("%s", async (_name, over, says) => {
    render(drawForm(over));
    await userEvent.click(key(w.remove));
    expect(screen.getByRole("alert").textContent).toBe(asks + says[at] + undone);
    expect(document.activeElement).toBe(key(language.ask.keep));
    expect(posted.remove).not.toHaveBeenCalled();
  });

  it("sends nothing for a double-click, Escape or Keep it, and gives the keyboard back", async () => {
    const user = userEvent.setup();

    render(drawForm());
    await user.dblClick(key(w.remove));
    fireEvent.click(key(language.ask.remove), { detail: 2 });
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("alert")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(key(w.remove)));
    await user.keyboard("{Enter}");
    await user.click(key(language.ask.keep));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(posted.remove).not.toHaveBeenCalled();
  });

  it("is shut when a price has come in meanwhile", async () => {
    const { rerender } = render(drawForm());

    await userEvent.click(key(w.remove));
    rerender(drawForm({ prices: [from("Ploy", 1)] }));
    expect(screen.queryByRole("alert")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(key(w.remove)));
  });

  it("removes it once, and says when no answer came", async () => {
    render(drawForm());
    posted.remove.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await userEvent.click(key(w.remove));
    await userEvent.click(key(language.ask.remove));
    expect(await screen.findByText(language.tenders.request.notSaved.unanswered)).toBeDefined();
    expect(posted.remove).toHaveBeenCalledTimes(1);
    expect(Object.fromEntries(posted.remove.mock.calls[0][1])).toEqual({
      tenderId: "a-tender",
      itemId: "item-gloves",
      named: '["Cutting blade, 120 mm",[],0]',
    });
  });

  it("asks anew with what goes now, when that changed after the page was read", async () => {
    const user = userEvent.setup();
    const { rerender } = render(drawForm());
    const reply = Promise.withResolvers<object>();

    posted.remove.mockReturnValueOnce(reply.promise);
    await user.click(key(w.remove));
    await user.click(key(language.ask.remove));
    await act(async () => reply.resolve({ error: "losses_changed" }));
    rerender(drawForm({ prices: [from("Ploy", 2)], pictureCount: 1 }));

    const [question] = screen.getAllByRole("alert");

    expect(question.textContent).toContain("Ploy");
    expect(question.textContent).toContain(photos);
    expect(screen.getByText(language.tenders.error.losses_changed)).toBeDefined();
    expect(document.activeElement).toBe(key(language.ask.keep));
    expect(posted.remove).toHaveBeenCalledTimes(1);

    await user.click(key(language.ask.remove));
    await waitFor(() => expect(posted.remove).toHaveBeenCalledTimes(2));
    expect(posted.remove.mock.calls[1][1].get("named")).toBe(
      '["Cutting blade, 120 mm",[["Ploy",2,true]],1]',
    );
  });

  it("stays shut once it was left, and shuts when more changes", async () => {
    const user = userEvent.setup();
    const { rerender } = render(drawForm());

    posted.remove.mockResolvedValueOnce({ error: "losses_changed" });
    await user.click(key(w.remove));
    await user.click(key(language.ask.remove));
    await screen.findByText(language.tenders.error.losses_changed);
    rerender(drawForm({ prices: [from("Ploy", 1)] }));
    expect(key(language.ask.keep)).toBeDefined();
    rerender(drawForm({ prices: [from("Ploy", 2)] }));
    expect(screen.queryByRole("button", { name: language.ask.keep })).toBeNull();

    await user.click(key(w.remove));
    await user.click(key(language.ask.keep));
    rerender(drawForm({ prices: [from("Ploy", 3)] }));
    expect(screen.queryByRole("button", { name: language.ask.keep })).toBeNull();
  });
});
