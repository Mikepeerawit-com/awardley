import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { RequestView } from "@/lib/tenders/request-items";
import messages from "@/messages/en.json";
import zhHans from "@/messages/zh-Hans.json";
import { anan, anItem, aPrice, colleaguesView, gaveUp, mali, ownersView, ploy } from "@/test/requests";

import { RequestScreen } from "./request-screen";

/**
 * **The people for every item with no price yet, picked once** (ADR-0045): who is listed and
 * how they stand, what one press posts, and what is said of it. What is saved, and for which
 * items, is the server's, and is tested there.
 */
const server = vi.hoisted(() => ({
  posted: [] as { tenderId: unknown; userIds: unknown[] }[],
  answer: {} as { error?: string; added?: { people: number; items: number } },
  isLost: false,
}));

vi.mock("@/app/actions/tenders", () => ({
  addAssigneesToUnpricedAction: async (_previous: unknown, formData: FormData) => {
    server.posted.push({
      tenderId: formData.get("tenderId"),
      userIds: formData.getAll("userId"),
    });
    if (server.isLost) throw new TypeError("Failed to fetch");

    return server.answer;
  },
  addAssigneeAction: async () => ({}),
  removeAssigneeAction: async () => ({}),
  recordSubmissionAction: async () => ({}),
  clearSubmissionAction: async () => ({}),
  setItemOutcomeAction: async () => ({}),
}));
vi.mock("@/app/actions/comparison", () => ({
  selectQuoteAction: async () => ({}),
  setLandedCostAction: async () => ({}),
  setSellingPriceAction: async () => ({}),
}));
vi.mock("@/app/actions/quotes", () => ({
  clearNoSupplierFoundAction: async () => ({}),
  deleteQuoteAction: async () => ({}),
  reopenQuoteAction: async () => ({}),
  ruleOutQuoteAction: async () => ({}),
}));
vi.mock("@/app/actions/reference-images", () => ({
  assignReferenceImageAction: async () => ({}),
  recordReferenceImagesAction: async () => ({}),
  removeReferenceImageAction: async () => ({}),
  signReferenceImageUploadsAction: async () => ({}),
}));
vi.mock("@/app/actions/tender-files", () => ({
  recordTenderFilesAction: async () => ({}),
  removeTenderFileAction: async () => ({}),
  signTenderFileUploadsAction: async () => ({}),
}));

beforeEach(() => {
  server.posted = [];
  server.answer = {};
  server.isLost = false;
  // jsdom has none, and the item's own box brings its row into view.
  Element.prototype.scrollIntoView = () => {};
});

const priced = anItem({
  id: "priced",
  assignees: [ploy],
  quotes: [aPrice({ id: "a", tenderItemId: "priced" })],
});
/** Anan is on both of the items with no price, Ploy on one of them. */
const some = [
  priced,
  anItem({ id: "two", assignees: [anan] }),
  anItem({ id: "three", assignees: [anan, ploy] }),
];
/** Nobody is on any of them. */
const none = [priced, anItem({ id: "two", assignees: [] }), anItem({ id: "three", assignees: [] })];

const page = (
  view: RequestView,
  { people = null, locale = "en" }: { people?: string | null; locale?: "en" | "zh-Hans" },
) => (
  <NextIntlClientProvider
    locale={locale}
    messages={locale === "en" ? messages : zhHans}
    timeZone="Asia/Bangkok"
  >
    <RequestScreen
      view={view}
      readerId={view.screen === "comparison" ? mali.id : anan.id}
      asked={{ item: null, people }}
      today="2026-08-15"
    />
  </NextIntlClientProvider>
);
const draw = (view: RequestView, over: Parameters<typeof page>[1] = {}) => render(page(view, over));

const box = async (name = "Ask for the 2 items with no price yet") =>
  within(await screen.findByRole("group", { name }));
type Box = Awaited<ReturnType<typeof box>>;
const people = (of: Box) =>
  of
    .getAllByRole("checkbox")
    .map((one) => [one.textContent, one.getAttribute("aria-checked"), one.getAttribute("aria-readonly")]);
const tick = (of: Box, name: RegExp) => userEvent.click(of.getByRole("checkbox", { name }));
const save = (of: Box) => of.getByRole("button");

describe("the box for every item with no price yet", () => {
  it("says what each is asked for already, and leaves who is on all of them ticked", async () => {
    draw(ownersView(some), { people: "all" });

    expect(people(await box())).toEqual([
      ["Anan WongchaiAsked for all 2", "true", "true"],
      ["Mali Srisuk youNot asked yet", "false", null],
      ["Ploy SaetangAsked for 1 of 2", "false", null],
    ]);
    await tick(await box(), /Anan/);
    expect(people(await box())[0][1]).toBe("true");
    expect(save(await box()).textContent).toBe("Ask for 2 items");
  });

  it("says the same in Chinese", async () => {
    draw(ownersView(some), { people: "all", locale: "zh-Hans" });

    const of = await box("请同事为 2 个还没有价格的产品项找价格");

    expect(people(of).map(([says]) => says)).toEqual([
      "Anan Wongchai已安排全部 2 项",
      "Mali Srisuk 你尚未安排",
      "Ploy Saetang已安排 1 项，共 2 项",
    ]);
    await tick(of, /Ploy/);
    expect(save(of).textContent).toBe("请 1 位同事为 1 个产品项找价格");
    server.answer = { added: { people: 1, items: 1 } };
    await userEvent.click(save(of));
    expect(of.getByRole("status").textContent).toBe(
      "已保存。刚刚为 1 个产品项安排了 1 位同事。",
    );
  });

  it("only picks with a tick, and counts on the button what the press would change", async () => {
    draw(ownersView(some), { people: "all" });

    const of = await box();

    expect(save(of).textContent).toBe("Ask for 2 items");
    await tick(of, /Ploy/);
    expect(save(of).textContent).toBe("Ask 1 person for 1 item");
    await tick(of, /Mali/);
    expect(save(of).textContent).toBe("Ask 2 people for 2 items");
    await tick(of, /Ploy/);
    expect(save(of).textContent).toBe("Find prices for 2 items yourself");
    expect(server.posted).toEqual([]);
  });

  it("saves everybody ticked with one press, and says how many items it really added them to", async () => {
    draw(ownersView(none), { people: "all" });

    const of = await box();

    await tick(of, /Anan/);
    await tick(of, /Ploy/);
    server.answer = { added: { people: 2, items: 3 } };
    await userEvent.click(save(of));
    expect(server.posted).toEqual([{ tenderId: "a-tender", userIds: ["anan", "ploy"] }]);
    expect(of.getByRole("status").textContent).toBe(
      "Saved. 2 people were added just now, to 3 items.",
    );
  });

  it("stays with what it saved once the page says so too, and has nothing left to press", async () => {
    const { rerender } = draw(ownersView(none), { people: "all" });
    const of = await box();

    for (const name of [/Anan/, /Mali/, /Ploy/]) await tick(of, name);
    server.answer = { added: { people: 3, items: 2 } };
    await userEvent.click(save(of));
    rerender(
      page(
        ownersView([priced, ...some.slice(1).map((item) => ({ ...item, assignees: [anan, mali, ploy] }))]),
        { people: "all" },
      ),
    );

    const after = await box();

    expect(people(after).every(([, ticked, fixed]) => ticked === "true" && fixed === "true")).toBe(true);
    expect(after.queryByRole("button")).toBeNull();
    expect(after.getByText("Everybody here is asked for all 2 items already.")).toBeDefined();
    expect(after.getByRole("status").textContent).toContain("Saved. 3 people were added");
  });

  it.each(["someone_unassignable", "nothing_to_price", "failed"] as const)(
    "keeps the ticks when it is refused: %s",
    async (error) => {
      draw(ownersView(none), { people: "all" });

      const of = await box();

      await tick(of, /Ploy/);
      server.answer = { error };
      await userEvent.click(save(of));
      expect(of.getByRole("alert").textContent).toBe(messages.tenders.error[error]);
      expect(people(of)[2][1]).toBe("true");
      expect(of.getByRole("status").textContent).toBe("");
    },
  );

  it("speaks of the reader alone where nobody else is in the company", async () => {
    draw({ ...ownersView(none), members: [mali] });
    await userEvent.click(screen.getByRole("button", { name: "Find prices" }));

    const of = await box("Find prices for the 2 items with no price yet");

    expect(save(of).textContent).toBe("Find prices for 2 items yourself");
    await tick(of, /Mali/);
    server.answer = { added: { people: 1, items: 2 } };
    await userEvent.click(save(of));
    expect(server.posted).toEqual([{ tenderId: "a-tender", userIds: ["mali"] }]);
    expect(of.getByRole("status").textContent).toBe(
      "Saved. You were added just now, to 2 items.",
    );
  });

  it("asks a reader who is alone to tick, in Chinese, and speaks of no colleague", async () => {
    draw({ ...ownersView(none), members: [mali] }, { people: "all", locale: "zh-Hans" });

    const group = await screen.findByRole("group", { name: "为 2 个还没有价格的产品项找价格" });
    const of = within(group);

    expect(of.getByText(/^这里只会把你加上。/)).toBeDefined();
    server.answer = { error: "nobody_picked" };
    await userEvent.click(save(of));
    expect(of.getByRole("alert").textContent).toBe("请先至少勾选一人。");
    await tick(of, /Mali/);
    server.answer = { added: { people: 0, items: 0 } };
    await userEvent.click(save(of));
    expect(of.getByRole("status").textContent).toContain("你之前已经");
    expect(group.textContent).not.toContain("同事");
  });

  it.each(["the next step", "the menu"])(
    "says that the people could not be read, and not that all are asked, from %s",
    async (from) => {
      draw({ ...ownersView(none), members: [] });
      if (from === "the menu") {
        await userEvent.click(screen.getByRole("button", { name: "More" }));
        await userEvent.click(await screen.findByRole("button", { name: /^Ask colleagues for/ }));
      } else {
        await userEvent.click(screen.getByRole("button", { name: "Find prices" }));
      }

      const of = await box();
      const said = of.getByRole("alert");

      expect(said.textContent).toBe(messages.tenders.request.askAll.unread);
      expect(of.queryByText(/Everybody here/)).toBeNull();
      expect(of.queryByRole("button")).toBeNull();
      if (from === "the menu") expect(document.activeElement).toBe(said);
    },
  );

  it("says that nobody is ticked, until somebody is", async () => {
    draw(ownersView(none), { people: "all" });

    const of = await box();

    expect(save(of).className).toContain("bg-field");
    expect(save(of).getAttribute("aria-disabled")).not.toBe("true");
    server.answer = { error: "nobody_picked" };
    await userEvent.click(save(of));
    expect(of.getByRole("alert").textContent).toBe("Tick at least one person first.");
    await tick(of, /Anan/);
    expect(of.queryByRole("alert")).toBeNull();
    expect(save(of).className).not.toMatch(/(^| )bg-field/);
  });

  it("says one person and one item in the singular", async () => {
    draw(ownersView([priced, anItem({ id: "two", assignees: [anan] })]), { people: "all" });

    const of = await box("Ask for the item with no price yet");

    expect(people(of)[0][0]).toBe("Anan WongchaiAsked already");
    await tick(of, /Ploy/);
    expect(save(of).textContent).toBe("Ask 1 person for 1 item");
    server.answer = { added: { people: 1, items: 1 } };
    await userEvent.click(save(of));
    expect(of.getByRole("status").textContent).toBe(
      "Saved. 1 person was added just now, to 1 item.",
    );
  });

  it("says that it may be saved when no answer came, and sends the same again", async () => {
    draw(ownersView(none), { people: "all" });

    const of = await box();

    await tick(of, /Anan/);
    server.isLost = true;
    await userEvent.click(save(of));
    expect(of.getByRole("alert").textContent).toBe(messages.tenders.request.notSaved.unanswered);
    server.isLost = false;
    server.answer = { added: { people: 0, items: 0 } };
    await userEvent.click(save(of));
    expect(server.posted.map(({ userIds }) => userIds)).toEqual([["anan"], ["anan"]]);
    // The first press had been saved after all.
    expect(of.getByRole("status").textContent).toContain("Nobody new was added");
    expect(of.queryByRole("alert")).toBeNull();
  });

  it("is worked with the keyboard, and Escape closes it", async () => {
    draw(ownersView(none));
    screen.getByRole("button", { name: "Ask colleagues" }).focus();
    await userEvent.keyboard("{Enter}");

    const of = await box();

    await waitFor(() => expect(document.activeElement).toBe(of.getAllByRole("checkbox")[0]));
    await userEvent.keyboard(" ");
    expect(people(of)[0][1]).toBe("true");
    await userEvent.tab();
    await userEvent.tab();
    await userEvent.tab();
    expect(document.activeElement).toBe(save(of));
    await userEvent.keyboard("{Enter}");
    expect(server.posted).toHaveLength(1);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("group", { name: /Ask for/ })).toBeNull());
  });
});

describe("the way to the box", () => {
  const more = async () => {
    await userEvent.click(screen.getByRole("button", { name: "More" }));

    return within(await screen.findByRole("dialog", { name: "More" }));
  };
  const line = { name: /^Ask colleagues for/ };

  it("is the next step's button where several items have no price", async () => {
    draw(ownersView([anItem({ id: "one", assignees: [] }), anItem({ id: "two" })]));

    await userEvent.click(screen.getByRole("button", { name: "Ask colleagues" }));
    expect(people(await box())).toHaveLength(3);
  });

  it("is the item's own box where only one has none", async () => {
    draw(ownersView([priced, anItem({ id: "two", assignees: [] })]));

    await userEvent.click(screen.getByRole("button", { name: "Ask colleagues" }));
    expect(
      await screen.findByRole("group", { name: "People finding prices for item 2" }),
    ).toBeDefined();
  });

  it("is in the page's menu whatever the next step is, for one item too", async () => {
    draw(ownersView([priced, anItem({ id: "two" })]));

    const one = (await more()).getByRole("button", line);

    expect(one.textContent).toBe("Ask colleagues for the item with no price yet");
    await userEvent.click(one);
    expect(people(await box("Ask for the item with no price yet"))[0][0]).toBe(
      "Anan WongchaiAsked already",
    );
  });

  it.each([
    ["every item has a price", ownersView([priced])],
    ["nobody could find the rest", ownersView([priced, anItem({ id: "b", noSupplierFound: [gaveUp(anan)] })])],
    ["the rest is cancelled", ownersView([priced, anItem({ id: "b", outcome: "cancelled" })])],
    ["the prices have gone out", ownersView(some, { tender: { submittedAt: "2026-08-14T03:00:00Z" } })],
    ["somebody else owns it", colleaguesView(none, anan.id)],
  ])("is not there where %s, by its address neither", async (_case, view) => {
    draw(view, { people: "all" });

    expect(screen.queryByRole("group", { name: /Ask for/ })).toBeNull();
    expect((await more()).queryByRole("button", line)).toBeNull();
  });
});
