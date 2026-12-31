import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { RequestScreen } from "@/components/request/request-screen";
import type { RequestView } from "@/lib/tenders/request-items";
import { desk, phone, undersized } from "@/test/layout";
import {
  aPrice,
  anan,
  anItem,
  colleaguesView,
  gaveUp,
  mali,
  ownersView,
  ruledOut,
  type WholeItem,
} from "@/test/requests";
import { locales, Screen } from "@/test/screens";

/**
 * **What is done with the keyboard on a client request leaves the keyboard there** (ADR-0045).
 *
 * In a real browser, because the fault is the browser's: Chromium takes the focus off a button
 * that becomes disabled or leaves the page, and jsdom does neither. Each save is held open
 * until the test lets it go, and the page then changes the way the server's answer changes it.
 */
const { saves, save } = vi.hoisted(() => {
  const saves: ((answer?: object) => void)[] = [];

  return {
    saves,
    save: () => new Promise<object>((finish) => saves.push((answer = {}) => finish(answer))),
  };
});

vi.mock("@/app/actions/comparison", () => ({ selectQuoteAction: save, setLandedCostAction: save, setSellingPriceAction: save }));
vi.mock("@/app/actions/quotes", () => ({
  clearNoSupplierFoundAction: save,
  createQuoteAction: save,
  deleteQuoteAction: save,
  recordNoSupplierFoundAction: save,
  reopenQuoteAction: save,
  ruleOutQuoteAction: save,
  updateQuoteAction: save,
}));
vi.mock("@/app/actions/tenders", () => ({
  addAssigneeAction: save,
  addAssigneesToUnpricedAction: save,
  addTenderItemsAction: save,
  clearSubmissionAction: save,
  createTenderAction: save,
  recordSubmissionAction: save,
  removeAssigneeAction: save,
  removeTenderItemAction: save,
  setItemOutcomeAction: save,
  updateTenderAction: save,
  updateTenderItemAction: save,
}));
vi.mock("@/app/actions/reference-images", () => ({
  assignReferenceImageAction: save,
  recordReferenceImagesAction: save,
  removeReferenceImageAction: save,
  signReferenceImageUploadsAction: save,
}));

const [[locale, words]] = locales;
const focused = () => document.activeElement as HTMLElement;
const label = () => focused().getAttribute("aria-label") ?? focused().textContent;

function drawn(view: RequestView, readerId: string, item = "one") {
  return (
    <Screen locale={locale} messages={words} at="requests">
      <RequestScreen
        view={view}
        readerId={readerId}
        asked={{ item, people: null }}
        today="2026-08-12"
      />
    </Screen>
  );
}

const cheap = aPrice({ id: "cheap", supplierName: "Cheap", tenderItemId: "one", unitPrice: 5 });
const dear = aPrice({ id: "dear", supplierName: "Dear", tenderItemId: "one", unitPrice: 9 });
const one = (over: Partial<WholeItem> = {}) =>
  anItem({ id: "one", productName: "Gloves", quotes: [cheap, dear], ...over });
const owners = (over?: Partial<WholeItem>) => ownersView([one(over)]);
const anans = (over?: Partial<WholeItem>) => colleaguesView([one(over)], anan.id);

const press = async (button: HTMLElement) => {
  button.focus();
  await userEvent.keyboard("{Enter}");
};
const key = (name: string) => screen.getByRole("button", { name });

beforeEach(async () => {
  saves.length = 0;
  await page.viewport(desk.width, desk.height);
});

afterEach(async () => {
  // A save that never ends would hold up the next test's.
  for (const finish of saves) finish();
  await page.viewport(phone.width, phone.height);
});

const more = "More for the price from Cheap";

describe("a client request, from the keyboard", () => {
  it.each<{
    act: string;
    before: RequestView;
    after: RequestView;
    reader: string;
    name: string;
    menu?: string;
    on: string;
  }>([
    {
      act: "choosing a price",
      before: owners(),
      after: owners({ selectedQuoteId: "cheap" }),
      reader: mali.id,
      name: "Choose: Cheap",
      on: more,
    },
    {
      act: "taking the choice back",
      before: owners({ selectedQuoteId: "cheap" }),
      after: owners(),
      reader: mali.id,
      menu: more,
      name: "Take back the choice",
      on: more,
    },
    {
      act: "ruling a price out",
      before: owners(),
      after: owners({ quotes: [{ ...cheap, ruledOut }, dear] }),
      reader: mali.id,
      menu: more,
      name: "Rule out",
      on: more,
    },
    {
      act: "reopening one",
      before: owners({ quotes: [{ ...cheap, ruledOut }, dear] }),
      after: owners(),
      reader: mali.id,
      name: "Reopen the price from Cheap",
      on: more,
    },
    {
      act: "deleting one",
      before: owners(),
      after: owners({ quotes: [dear] }),
      reader: mali.id,
      menu: more,
      name: words.quotes.delete,
      on: "Gloves",
    },
    {
      act: "taking on an item",
      before: anans({ quotes: [], assignees: [] }),
      after: anans({ quotes: [], assignees: [anan] }),
      reader: anan.id,
      name: words.tenders.assignees.addMe,
      on: "Gloves",
    },
    {
      act: "finding a supplier after all",
      before: anans({ quotes: [], noSupplierFound: [gaveUp(anan)] }),
      after: anans({ quotes: [] }),
      reader: anan.id,
      name: words.quotes.noSupplier.clear,
      on: "Gloves",
    },
  ])("keeps its place after $act", async ({ before, after, reader, name, menu, on }) => {
    const { rerender } = render(drawn(before, reader));

    if (menu !== undefined) {
      await press(key(menu));
      await screen.findByRole("dialog");
    }

    const pressed = key(name);

    await press(pressed);
    await expect.poll(() => pressed.getAttribute("aria-disabled")).toBe("true");

    // While it is saved: still there, and pressing again asks for nothing again.
    expect(focused()).toBe(pressed);
    await userEvent.keyboard("{Enter}");
    expect(saves).toHaveLength(1);

    rerender(drawn(after, reader));
    saves[0]();

    await expect.poll(() => screen.queryByRole("dialog")).toBeNull();
    await expect.poll(label).toBe(on);
  });

  it.each([
    ["on a plan with a price sheet", {}],
    ["on a plan without one", { moneyLayer: false, priceSheet: null }],
  ])("goes on to the client's answers once it is marked as sent, %s", async (_plan, plan) => {
    const ready = [one({ selectedQuoteId: "cheap", sellingPricePerUnit: 9 })];
    const sent = { tender: { submittedAt: "2026-08-12T03:00:00Z" } };
    const { rerender } = render(drawn(ownersView(ready, plan), mali.id));
    const pressed = key(words.tenders.outcome.record);

    await press(pressed);
    await expect.poll(() => pressed.getAttribute("aria-disabled")).toBe("true");
    expect(focused()).toBe(pressed);
    rerender(drawn(ownersView(ready, { ...plan, ...sent }), mali.id));
    saves[0]();
    await expect.poll(() => pressed.isConnected).toBe(false);
    await expect.poll(label).toBe("Fill in answer");
    expect(focused().closest("section")?.getAttribute("aria-labelledby")).toBe("next-step");
  });

  it("leaves the keyboard alone where somebody has moved on before it was sent", async () => {
    const ready = [one({ selectedQuoteId: "cheap", sellingPricePerUnit: 9 })];
    const { rerender } = render(drawn(ownersView(ready), mali.id));

    await press(key(words.tenders.outcome.record));
    key("Gloves").focus();
    rerender(
      drawn(ownersView(ready, { tender: { submittedAt: "2026-08-12T03:00:00Z" } }), mali.id),
    );
    saves[0]();
    await expect.poll(() => screen.queryByRole("button", { name: "Fill in answer" })).not.toBeNull();
    expect(label()).toBe("Gloves");
  });

  it("keeps its place on the client's answer, and on the people of an item", async () => {
    const { rerender } = render(drawn(owners(), mali.id));
    const answer = () =>
      screen.getByRole("combobox", { name: /Gloves/ }) as HTMLSelectElement;

    answer().focus();
    await userEvent.selectOptions(answer(), "no_bid");
    const [first] = saves;

    rerender(drawn(owners({ outcome: "no_bid", outcomeAt: "2026-08-12T03:00:00Z" }), mali.id));
    first();
    await expect.poll(() => answer().value).toBe("no_bid");
    await expect.poll(focused).toBe(answer());

    await press(key("More for item 1"));
    await press(await screen.findByRole("button", { name: words.tenders.assignees.title }));

    const box = await screen.findByRole("group", { name: "People finding prices for item 1" });

    await expect.poll(() => box.contains(focused())).toBe(true);

    const [person] = within(box).getAllByRole("checkbox");

    await press(person);
    await expect.poll(() => person.getAttribute("aria-disabled")).toBe("true");
    expect(focused()).toBe(person);
  });

  it.each([360, desk.width])("keeps a refused choice and the keyboard on it, and saves it with one press, at %ipx", async (width) => {
    await page.viewport(width, phone.height);
    const view = owners({ outcome: "lost", outcomeAt: "2026-08-12T03:00:00Z" });

    view.referenceImages = [
      { id: "p", tenderItemId: null, url: "", uploadedAt: "2026-08-12T03:00:00Z", uploadedByName: "Mali" },
    ];
    render(drawn(view, mali.id));
    document.querySelector("details")!.open = true;

    for (const [name, choice] of [
      // One that nobody is told of: a win and a loss ask first, and are refused beside the question.
      ["Client's answer for Gloves", "no_bid"],
      ["Picture 1: for which item", "one"],
    ]) {
      const picker = () => screen.getByRole("combobox", { name }) as HTMLSelectElement;

      saves.length = 0;
      picker().focus();
      await userEvent.selectOptions(picker(), choice);
      await expect.poll(() => saves.length).toBe(1);
      saves[0]({ error: "failed" });

      const form = () => within(picker().form!);

      await expect.poll(() => form().queryByRole("alert")).not.toBeNull();
      expect(picker().value).toBe(choice);
      expect(focused()).toBe(picker());

      const again = form().getByRole("button", { name: "Save" });

      if (width === 360) expect(undersized(again)).toBeNull();
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      await press(again);
      await expect.poll(() => saves.length).toBe(2);
      expect(focused()).toBe(again);
      saves[1]();
      await expect.poll(() => form().queryByRole("alert")).toBeNull();
      await expect.poll(() => picker().form!.contains(focused())).toBe(true);
    }
  });

  it.each([360, phone.width])("reaches the people of a folded item in two presses at %ipx", async (width) => {
    await page.viewport(width, phone.height);
    render(drawn(ownersView([one(), one({ id: "two", productName: "Masks" })]), mali.id));

    const row = document.getElementById("item-two")!;
    const names = () => within(row).queryByRole("button", { name: /^People finding prices for item 2/ });

    expect(names()).toBeNull();
    await userEvent.click(key("Masks"));
    expect(undersized(names()!)).toBeNull();
    await userEvent.click(names()!);

    const box = await screen.findByRole("group", { name: "People finding prices for item 2" });

    expect(within(box).getAllByRole("checkbox")).toHaveLength(3);
    // Closed, it gives the keyboard back to the names it was opened from.
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(focused()).toBe(names()));
  });

  it.each([360, desk.width])("stays in the box for every item while people are asked, at %ipx", async (width) => {
    await page.viewport(width, 740);
    const crowd = Array.from({ length: 14 }, (_, index) => ({
      id: `p${index}`,
      name: `Colleague number ${index + 10}`,
    }));
    const view = (assignees: typeof crowd): RequestView => ({
      ...ownersView([
        one({ quotes: [], assignees }),
        one({ id: "two", quotes: [], assignees }),
      ]),
      members: [mali, ...crowd],
    });
    const { rerender } = render(drawn(view([]), mali.id));

    await press(key(words.tenders.step.ask));

    const box = within(await screen.findByRole("group", { name: "Ask for the 2 items with no price yet" }));
    const inSight = (element: HTMLElement) => {
      const { top, bottom } = element.getBoundingClientRect();

      return top >= 0 && bottom <= 740 && element.contains(document.elementFromPoint(
        element.getBoundingClientRect().left + 4,
        (top + bottom) / 2,
      ));
    };

    await expect.poll(() => focused().getAttribute("role")).toBe("checkbox");
    // The list scrolls under the button, and the page above it is there to press and close it.
    const quiet = box.getByRole("button", { name: "Ask for 2 items" });
    const popup = quiet.closest<HTMLElement>("[role=dialog]")!;

    expect(inSight(quiet)).toBe(true);
    expect(popup.getBoundingClientRect().top).toBeGreaterThan(44);
    if (width === 360) expect(popup.scrollHeight).toBeGreaterThan(popup.clientHeight);
    for (const name of box.getAllByRole("checkbox")) await userEvent.click(name);

    const save = box.getByRole("button", { name: "Ask 15 people for 2 items" });

    if (width === 360) expect(undersized(save)).toBeNull();
    await press(save);
    await expect.poll(() => saves.length).toBe(1);
    expect(focused()).toBe(save);
    saves[0]({ error: "someone_unassignable" });
    await expect.poll(() => box.queryByRole("alert") !== null && inSight(box.getByRole("alert"))).toBe(true);
    expect(focused()).toBe(save);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);

    // Saved, and everybody is on both: the button goes, and the keyboard is on what was saved.
    await press(save);
    await expect.poll(() => saves.length).toBe(2);
    saves[1]({ added: { people: 15, items: 2 } });
    rerender(drawn(view([mali, ...crowd]), mali.id));
    await expect.poll(() => box.getByRole("status").textContent).toContain("Saved. 15 people were added");
    await expect.poll(() => focused() === box.getByRole("status")).toBe(true);
    expect(inSight(focused())).toBe(true);
    // Nobody in it can be changed any more, and it closes all the same.
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => screen.queryByRole("group", { name: /^Ask for/ })).toBeNull();
  });

  it("asks before the chosen price is ruled out, on the answer that costs nothing", async () => {
    render(drawn(owners({ selectedQuoteId: "cheap" }), mali.id));

    await press(key(more));
    await press(await screen.findByRole("button", { name: "Rule out" }));
    await expect.poll(label).toBe(words.comparison.quote.ruleOutCancel);
    expect(saves).toHaveLength(0);
  });
});
