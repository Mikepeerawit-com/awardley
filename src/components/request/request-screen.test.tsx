import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TenderFile } from "@/lib/files/files";
import { priceSheetSummary, type PriceSheetSource } from "@/lib/price-sheet/price-sheet";
import type { RequestView } from "@/lib/tenders/request-items";
import messages from "@/messages/en.json";
import zhHans from "@/messages/zh-Hans.json";
import {
  anan,
  anItem,
  aPrice,
  colleaguesView,
  gaveUp,
  mali,
  ownersView,
  ploy,
  ruledOut,
  type WholeItem,
} from "@/test/requests";

import { RequestScreen } from "./request-screen";

/**
 * **The page for one client request, whole, as each reader gets it** (ADR-0045): which prices
 * stand in which order, what is said about them, which keys are there and what they post.
 *
 * jsdom, not a browser: everything asked here is what was drawn and what it says, never how
 * wide it came out, which is `screens.layout.test.tsx`'s and `density.layout.test.tsx`'s.
 *
 * The actions are the seam's edge and are stubbed. That a colleague may not do what they are
 * not offered here is the database's to hold, and is tested there (ADR-0044).
 */

type Action = (previous: unknown, formData: FormData) => Promise<{ error?: string }>;

/** What was pressed, by the action it reached, and what each action answers. */
const posted = vi.hoisted(() => ({
  calls: [] as [string, Record<string, unknown>][],
  answer: {} as { error?: string },
  /** The connection drops after a press was sent: no answer comes. */
  isLost: false,
  /** Where a test has to act before the answer comes: what the answer waits for. */
  held: null as Promise<void> | null,
}));

const action = vi.hoisted(
  () =>
    (name: string): Action =>
    async (_previous, formData) => {
      posted.calls.push([name, Object.fromEntries(formData)]);
      const { answer } = posted;
      await posted.held;
      if (posted.isLost) throw new TypeError("Failed to fetch");

      return answer;
    },
);

vi.mock("@/app/actions/comparison", () => ({
  selectQuoteAction: action("select"),
  setLandedCostAction: action("cost"),
  setSellingPriceAction: action("sell"),
}));

vi.mock("@/app/actions/quotes", () => ({
  ruleOutQuoteAction: action("rule out"),
  reopenQuoteAction: action("reopen"),
  deleteQuoteAction: action("delete"),
  clearNoSupplierFoundAction: action("found one"),
}));

vi.mock("@/app/actions/tenders", () => ({
  addAssigneeAction: action("add person"),
  removeAssigneeAction: action("remove person"),
  recordSubmissionAction: action("sent"),
  clearSubmissionAction: action("not sent"),
  setItemOutcomeAction: action("answer"),
}));

vi.mock("@/app/actions/reference-images", () => ({
  assignReferenceImageAction: action("link picture"),
  recordReferenceImagesAction: async () => ({}),
  removeReferenceImageAction: action("remove picture"),
  signReferenceImageUploadsAction: async () => ({}),
}));

vi.mock("@/app/actions/tender-files", () => ({
  removeTenderFileAction: action("remove file"),
  recordTenderFilesAction: async () => ({}),
  signTenderFileUploadsAction: async () => ({}),
}));

const scrolledTo: string[] = [];

beforeEach(() => {
  posted.calls = [];
  posted.answer = {};
  posted.isLost = false;
  posted.held = null;
  scrolledTo.length = 0;
  Element.prototype.scrollIntoView = function () {
    scrolledTo.push(this.id);
  };
  window.location.hash = "";
});

const today = "2026-08-15";
const words = messages.tenders.request;

function draw(
  view: RequestView,
  {
    readerId = view.screen === "comparison" ? mali.id : anan.id,
    item = null,
    people = null,
    locale = "en",
  }: {
    readerId?: string;
    item?: string | null;
    people?: string | null;
    locale?: "en" | "zh-Hans";
  } = {},
) {
  return render(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === "en" ? messages : zhHans}
      timeZone="Asia/Bangkok"
    >
      <RequestScreen view={view} readerId={readerId} asked={{ item, people }} today={today} />
    </NextIntlClientProvider>,
  );
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const noButton = (name: string | RegExp) =>
  expect(screen.queryByRole("button", { name })).toBeNull();

/** The part of the page that is the next step, as one line of text. */
const nextStep = () =>
  screen.getByRole("region", { name: messages.tenders.columns.next }).textContent!;

/** One Item's row and whatever stands open under it. */
const row = (id: string) => within(document.getElementById(`item-${id}`)!);

/** The suppliers under the opened Items, in the order they are drawn. */
const suppliers = () =>
  [...document.querySelectorAll(".item-prices:not([hidden]) .price-row > .c-supplier")].map((cell) => cell.textContent);

/** The whole page as it was drawn, without the ids React numbers anew at every render. */
const drawn = (container: HTMLElement) => container.innerHTML.replace(/_r_\w+_/g, "");

/** The one menu that is open. */
async function menu(name: string | RegExp) {
  await userEvent.click(button(name));

  return within(await screen.findByRole("dialog"));
}

/* =======================================================================
   One Item, eight prices, and one of them for a box.
   ======================================================================= */

/** Far apart on purpose, and each supplier's name carries its price, so an order reads as one. */
const perPiece: [string, number][] = [
  ["Medline 2.30", 2.3],
  ["Sunmed 2.10", 2.1],
  ["Siam 3.10", 3.1],
  ["Kanghua 1.90", 1.9],
  ["Zhende 2.70", 2.7],
  ["Improve 2.50", 2.5],
  ["Ansell 2.90", 2.9],
];

/** `out` names the prices ruled out, so a test reads as the judgement it is making. */
function syringes({
  out = [],
  duplicate = false,
  ...over
}: { out?: string[]; duplicate?: boolean } & Partial<WholeItem> = {}): WholeItem {
  const price = (id: string, supplierName: string, unitPrice: number, quotedUnit = "piece") =>
    aPrice({
      id,
      supplierName,
      unitPrice,
      quotedUnit,
      ruledOut: out.includes("all") || out.includes(id) ? ruledOut : null,
    });

  return anItem({
    id: "syringes",
    productName: "Disposable syringe 5 ml with 23G needle",
    quantity: 20000,
    quotes: [
      price("box", "Kanghua box of 50", 95, "box of 50"),
      ...perPiece.map(([supplierName, amount]) => price(`p${amount}`, supplierName, amount)),
      ...(duplicate ? [price("again", "Sunmed 2.10", 2.05)] : []),
    ],
    ...over,
  });
}

/**
 * **`rankQuotes` never sees a Quote the Owner ruled out**, and this is the boundary that has to
 * hold it.
 *
 * ADR-0032 leaves `@/lib/comparison/ranking` alone on purpose: it is arithmetic over an array,
 * and which array arrives is the caller's decision, so its own suite cannot catch a page that
 * hands it every price ever stored. The case is that ADR's own: one price for a "box of 50"
 * among seven for a piece costs the whole Item its order, and ruling that one out gives it back.
 */
describe("a price ruled out leaves the comparison", () => {
  const unitMismatch =
    "Some prices are for a unit other than piece, so the cheapest cannot be told from the numbers.";

  it("costs the item its order while the odd unit is still in the field", () => {
    draw(ownersView([syringes()]));

    expect(screen.getByText(unitMismatch)).toBeDefined();
    expect(suppliers()).toEqual(["Kanghua box of 50", ...perPiece.map(([name]) => name)]);
  });

  it("gives the order back once the odd unit is ruled out, and puts that one last", () => {
    draw(ownersView([syringes({ out: ["box"] })]));

    expect(screen.queryByText(unitMismatch)).toBeNull();
    expect(suppliers()).toEqual([
      "Kanghua 1.90",
      "Sunmed 2.10",
      "Medline 2.30",
      "Improve 2.50",
      "Zhende 2.70",
      "Ansell 2.90",
      "Siam 3.10",
      "Kanghua box of 50",
    ]);
  });

  it("starts at the cheapest that is left", () => {
    draw(ownersView([syringes({ out: ["box", "p1.9"] })]));

    expect(suppliers()[0]).toBe("Sunmed 2.10");
  });

  it("tells the keys of two prices from one supplier apart", () => {
    draw(ownersView([syringes({ duplicate: true })]));

    for (const price of ["THB 2.10", "THB 2.05"]) {
      expect(button(`Choose: Sunmed 2.10 (${price})`)).toBeDefined();
      expect(button(`More for the price from Sunmed 2.10 (${price})`)).toBeDefined();
    }
  });

  it("names a supplier who gave two prices while both are standing, and no longer after", () => {
    const { unmount } = draw(ownersView([syringes({ duplicate: true })]));

    expect(
      screen.getByText("Sunmed 2.10 gave more than one price: THB 2.10 to Anan Wongchai and THB 2.05 to Anan Wongchai."),
    ).toBeDefined();
    unmount();
    draw(ownersView([syringes({ duplicate: true, out: ["again"] })]));

    expect(screen.queryByText(/gave more than one price/)).toBeNull();
  });
});

describe("a price ruled out can only be reopened", () => {
  it("says so, and posts the reopening of that price", async () => {
    draw(ownersView([syringes({ out: ["box"] })]));

    const reopen = button("Reopen the price from Kanghua box of 50");

    expect(reopen.closest("li")!.textContent).toContain("Ruled out");
    await userEvent.click(reopen);
    expect(posted.calls).toEqual([["reopen", { tenderId: "a-tender", quoteId: "box" }]]);
  });

  it("has no Choose, and no Rule out in its menu", async () => {
    draw(ownersView([syringes({ out: ["box"] })]));

    expect(screen.getAllByRole("button", { name: /^Choose: / })).toHaveLength(7);
    noButton("Choose: Kanghua box of 50");

    const box = await menu("More for the price from Kanghua box of 50");

    expect(box.queryByRole("button", { name: "Rule out" })).toBeNull();
    expect(box.getByRole("button", { name: "Delete price" })).toBeDefined();
  });
});

describe("every price ruled out", () => {
  const all = "All 8 prices for this item are ruled out. Reopen one, or add another price.";

  it("says so, and not that nobody found one", () => {
    draw(ownersView([syringes({ out: ["all"] })]));

    expect(screen.getByText(all)).toBeDefined();
    expect(row("syringes").getByText(words.words.all_ruled_out)).toBeDefined();
    expect(screen.queryByText(messages.comparison.noQuotes)).toBeNull();
    expect(screen.getAllByRole("button", { name: /^Reopen the price from / })).toHaveLength(8);
  });

  it("is not said while one is standing", () => {
    draw(ownersView([syringes({ out: ["box"] })]));

    expect(screen.queryByText(/are ruled out/)).toBeNull();
  });

  it("leaves the item open among others, because there is still work on it", () => {
    draw(ownersView([anItem({ id: "bare" }), syringes({ out: ["all"] })]));

    expect(button(/^Disposable syringe/).getAttribute("aria-expanded")).toBe("true");
    expect(button("Product bare").getAttribute("aria-expanded")).toBe("false");
  });
});

/**
 * A **Stale Rate** is not always another day's: one lookup stores the day's rate, a second
 * one the same day fails and falls back on it, and then both prices carry the same date.
 */
describe("two close prices, one on a rate fallen back on the same day", () => {
  it.each([
    ["en", messages, /another day|different days|drift/i],
    ["zh-Hans", zhHans, /非当日|日期不同|超过/],
  ] as const)("says which rate was used and claims no other day, in %s", (locale, said, claims) => {
    const priced = (id: string, supplierName: string, unitPrice: number, fxRateIsStale: boolean) =>
      aPrice({
        id,
        supplierName,
        unitPrice,
        currency: "CNY",
        unitPriceReporting: unitPrice * 5,
        fxRateMid: 5,
        fxRateApplied: 5,
        fxRateIsStale,
      });

    draw(
      ownersView([
        anItem({ id: "one", quotes: [priced("a", "Sunmed", 1, true), priced("b", "Improve", 1.01, false)] }),
      ]),
      { locale },
    );

    const [banner] = screen.getAllByRole("note");
    const page = document.getElementById("item-one")!.textContent!;

    expect(banner.textContent).toContain("Sunmed");
    expect(banner.textContent!.toLowerCase()).toMatch(/last known|最近已知/);
    expect(page).toContain(said.quotes.staleRate);
    expect(page).not.toMatch(claims);
  });
});

/** The Owner need not be finding prices for the Item: its silence is the whole team's. */
it.each([
  ["en", messages, /\byour?\b/i],
  ["zh-Hans", zhHans, /你/],
] as const)("speaks of the team on an item nobody has answered for, in %s", (locale, said, personal) => {
  draw(ownersView([anItem({ id: "one" })]), { locale });

  const item = document.getElementById("item-one")!.textContent!;

  expect(item).toContain(said.tenders.request.words.none);
  expect(item).toContain(said.comparison.noQuotes);
  expect(item).not.toMatch(personal);
});

/** The money layer, which the plan either bought or did not (#179, ADR-0040). */
describe("costs, selling prices and totals", () => {
  const money = [
    messages.comparison.label.landedCost,
    messages.comparison.label.selling,
    messages.comparison.totals.bidTotal,
    messages.comparison.totals.landedCost,
    messages.comparison.totals.margin,
  ];

  it("are not drawn on a plan without them, where every price can still be chosen", () => {
    draw(ownersView([syringes({ out: ["box"] })], { moneyLayer: false, priceSheet: null }));

    for (const label of money) expect(screen.queryByText(label)).toBeNull();
    expect(suppliers()[0]).toBe("Kanghua 1.90");
    expect(screen.getAllByRole("button", { name: /^Choose: / })).toHaveLength(7);
  });

  it("are all drawn on a plan that has them", () => {
    draw(ownersView([syringes()]));

    for (const label of money) expect(screen.getByText(label)).toBeDefined();
  });

  it("are not a colleague's on any plan", () => {
    draw(colleaguesView([syringes()], anan.id));

    for (const label of money) expect(screen.queryByText(label)).toBeNull();
  });
});

/** Two of them save as they are left, and an Item is often folded by the press that leaves one. */
describe("an item folded while something in it is being saved", () => {
  /** An answer that comes when the test says so. */
  function hold(answer: { error?: string }) {
    let release = () => {};

    posted.answer = answer;
    posted.held = new Promise((resolve) => (release = resolve));

    return async () => {
      await act(async () => release());
    };
  }
  const name = "Gloves";
  const opener = () => button(name);
  const isOpen = () => opener().getAttribute("aria-expanded") === "true";
  const two = () =>
    draw(
      ownersView([
        anItem({ id: "one", productName: name, quotes: [aPrice({ id: "a" })], sellingPricePerUnit: 5 }),
        anItem({ id: "two" }),
      ]),
      { item: "one" },
    );
  const selling = () =>
    screen.getByLabelText<HTMLInputElement>(/^Selling price.*Gloves/, { ignore: "[hidden] *" });

  it.each([1, 2])("opens again on a refusal, with what was typed and why it was refused (%i)", async (times) => {
    two();

    for (let time = 1; time <= times; time++) {
      const answer = hold({ error: "invalid_amount" });

      await userEvent.clear(selling());
      await userEvent.type(selling(), String(6 + time));
      await userEvent.click(opener());
      expect(isOpen()).toBe(false);

      await answer();
      expect(isOpen()).toBe(true);
      expect(selling().value).toBe(String(6 + time));
      expect(row("one").getByRole("alert").textContent).toContain("THB");
    }
    // Read, it can be folded like any other.
    await userEvent.click(opener());
    expect(isOpen()).toBe(false);
  });

  it("stays folded when it is saved, and still has what was typed", async () => {
    two();
    const answer = hold({});

    await userEvent.clear(selling());
    await userEvent.type(selling(), "7");
    await userEvent.click(opener());
    await answer();
    expect(isOpen()).toBe(false);
    expect(posted.calls).toEqual([
      ["sell", { tenderId: "a-tender", tenderItemId: "one", sellingPricePerUnit: "7" }],
    ]);
    await userEvent.click(opener());
    expect(selling().value).toBe("7");
  });

  it("says that the client's answer was refused", async () => {
    two();
    const answer = hold({ error: "failed" });

    await userEvent.selectOptions(screen.getByLabelText("Client's answer for Gloves"), "lost");
    await userEvent.click(button("Mark as lost"));
    await userEvent.click(opener());
    await answer();
    expect(isOpen()).toBe(true);
    expect(row("one").getAllByRole("alert").at(-1)?.textContent).toBe(
      messages.tenders.error.failed,
    );
  });

  it.each([
    ["stays with the reason when it is refused", { error: "failed" }, true],
    ["closes when it is saved", {}, false],
  ])("a menu closed meanwhile %s", async (_case, result, stays) => {
    two();
    const answer = hold(result);
    const more = await menu("More for the price from Supplier a");

    await userEvent.click(more.getByRole("button", { name: "Rule out" }));
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeNull();
    await answer();
    if (stays) {
      await new Promise((resolve) => setTimeout(resolve, 60));
      expect(within(screen.getByRole("dialog")).getByRole("alert")).toBeDefined();
      await userEvent.keyboard("{Escape}");
    }
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

/** What is left once every price is chosen: the price sheet only when it can be made. */
describe("the next step when every item has a price chosen", () => {
  const line = (sellingPricePerUnit: number | null, outcome: PriceSheetSource["outcome"] = null) =>
    ({
      productName: "Gauze",
      specification: null,
      materialCode: null,
      clientRequestNumber: null,
      quantity: 10,
      unit: "piece",
      outcome,
      sellingPricePerUnit,
      offeredInstead: null,
    }) as const;
  const makeIt = {
    en: "Make the quotation and send it to the client.",
    "zh-Hans": "制作报价书并发给客户。",
  };
  const sendIt = {
    en: "Every price is chosen. Send the prices to the client.",
    "zh-Hans": "价格都已选定，可以发给客户了。",
  };
  const unread = {
    en: "Awardley could not read everything just now. Reload the page.",
    "zh-Hans": "暂时无法读取全部内容，请刷新页面。",
  };

  it.each([
    ["none missing", [line(5), line(6)], makeIt],
    [
      "one without, which the quotation leaves off",
      [line(5), line(null)],
      makeIt,
    ],
    [
      "the only one missing",
      [line(null)],
      {
        en: "Fill in the selling price for item 1, then make the quotation.",
        "zh-Hans": "请先填写第 1 项的售价，再制作报价书。",
      },
    ],
    [
      "several missing",
      [line(null), line(null)],
      {
        en: "Fill in the selling price for items 1 and 2, then make the quotation.",
        "zh-Hans": "请先填写第 1、2 项的售价，再制作报价书。",
      },
    ],
    [
      "missing only on items not offered or cancelled",
      [line(5), line(null, "no_bid"), line(null, "cancelled")],
      makeIt,
    ],
    [
      "every item not offered or cancelled",
      [line(5, "no_bid"), line(null, "cancelled")],
      {
        en: messages.tenders.outcome.explain.no_bid,
        "zh-Hans": zhHans.tenders.outcome.explain.no_bid,
      },
    ],
    ["prices that could not be read", "unreadable" as const, unread],
    ["a plan that could not be read", "unknown" as const, unread],
    [
      "one missing on an item already won, which the sheet has a line for",
      [line(null), line(null, "won")],
      {
        en: "Fill in the selling price for items 1 and 2, then make the quotation.",
        "zh-Hans": "请先填写第 1、2 项的售价，再制作报价书。",
      },
    ],
    ["a plan without the money layer, which has no price sheet", null, sendIt],
    [
      "prices in, and the item already won",
      [line(5, "won")],
      { en: "Won 1 of 1 item.", "zh-Hans": "1 个产品项里中标 1 个。" },
    ],
  ])("says what is left: %s", (_case, lines, says) => {
    const items = (Array.isArray(lines) ? lines : [line(null)]).map(
      ({ outcome, sellingPricePerUnit }, index) =>
        anItem({
          id: `i${index}`,
          productName: "Gauze",
          quotes: [aPrice({ id: `q${index}`, tenderItemId: `i${index}` })],
          selectedQuoteId: `q${index}`,
          sellingPricePerUnit,
          outcome,
        }),
    );
    const view = ownersView(items, {
      moneyLayer: lines !== null && lines !== "unknown",
      priceSheet: Array.isArray(lines) ? priceSheetSummary("Rayong Refinery", lines) : lines,
    });

    for (const locale of ["en", "zh-Hans"] as const) {
      const { container, unmount } = draw(view, { locale });
      const step = container.querySelector("[aria-labelledby='next-step'] p")!;

      expect(step.textContent).toBe(says[locale]);
      // Where there is no quotation to make, nothing on the page offers one.
      const link = screen.queryByRole("link", {
        name: (locale === "en" ? messages : zhHans).quotation.make,
      });
      if (says === makeIt) {
        expect(link?.getAttribute("href")).toBe("/tenders/a-tender/quotation");
      } else {
        expect(link).toBeNull();
      }
      // And only where the prices are known to be all there is it said to send them.
      if (says === unread) {
        expect(
          screen.queryByRole("button", {
            name: (locale === "en" ? messages : zhHans).tenders.outcome.record,
          }),
        ).toBeNull();
      }
      unmount();
    }
  });

  it("keeps a won item to order when its chosen price is gone, and leads to a price", () => {
    const item = (id: string, quotes: ReturnType<typeof aPrice>[]) =>
      anItem({ id, productName: "Gauze", quotes, selectedQuoteId: null, outcome: "won" });
    const view = (...items: ReturnType<typeof item>[]) =>
      ownersView(items, {
        orders: { toOrder: [], withoutPrice: items.map(({ id }) => id), orders: [], isUnread: false },
      });
    const names = (text: string) => (name: string) => name.startsWith(`${text}: `);
    const { container, unmount } = draw(view(item("one", [aPrice({ id: "a", tenderItemId: "one" })])));
    const step = () => container.querySelector("[aria-labelledby='next-step'] p")!.textContent;

    expect(step()).toBe("Choose a price for item 1.");
    expect(screen.getByRole("region", { name: messages.purchaseOrder.toOrder }).textContent)
      .toContain("Gauze");
    expect(screen.getAllByRole("button", { name: names("Choose price") })).toHaveLength(2);
    unmount();

    draw(view(item("one", [])));
    for (const link of screen.getAllByRole("button", { name: names("Add price") })) {
      expect(link.getAttribute("href")).toBe("/tenders/a-tender/items/one/quote");
    }
  });

  it("can still be marked as sent by hand when something could not be read", async () => {
    const item = anItem({ id: "one", quotes: [aPrice({ id: "a" })], selectedQuoteId: "a" });

    draw(ownersView([item], { priceSheet: "unreadable" }));
    noButton("Mark as sent");

    const more = await menu("More");

    await userEvent.click(more.getByRole("button", { name: "Mark as sent" }));
    expect(posted.calls).toEqual([["sent", { tenderId: "a-tender" }]]);
  });

  it("can still have its first quotation made once it is marked as sent", async () => {
    const item = anItem({
      id: "one",
      quotes: [aPrice({ id: "a" })],
      selectedQuoteId: "a",
      sellingPricePerUnit: 5,
    });
    const view = ownersView([item]);

    draw({ ...view, tender: { ...view.tender, submittedAt: "2027-01-05T03:00:00Z" } });

    const make = { name: messages.quotation.make };

    expect(screen.queryByRole("link", make)).toBeNull();
    expect((await menu("More")).getByRole("link", make).getAttribute("href")).toBe(
      "/tenders/a-tender/quotation",
    );
  });

  it("does not count an item as chosen because it is won", () => {
    const chosen = anItem({
      id: "one",
      quotes: [aPrice({ id: "a" })],
      selectedQuoteId: "a",
      sellingPricePerUnit: 5,
    });
    const won = anItem({ id: "two", quotes: [aPrice({ id: "b" })], outcome: "won" });
    const { unmount } = draw(ownersView([chosen, won]));

    expect(screen.queryByText(/a chosen price/)).toBeNull();
    expect(screen.getByText("2 of 2 have a price")).toBeDefined();
    expect(nextStep()).toContain("Choose a price for item 2.");
    unmount();
    draw(ownersView([chosen, { ...won, selectedQuoteId: "b" }]));
    expect(screen.getByText("2 of 2 have a chosen price")).toBeDefined();
  });
});

describe("a price for another unit than the item is counted in", () => {
  const boxes = anItem({
    id: "one",
    quantity: 40,
    quotes: [
      aPrice({ id: "box", unitPrice: 95, quotedUnit: "box of 50" }),
      aPrice({ id: "piece", unitPrice: 2.5 }),
    ],
  });

  it("says so beside the amount in the row, before the item is opened", () => {
    const amount = () => document.querySelector("#item-one .item-row > .c-price")!.textContent;
    const { unmount } = draw(ownersView([{ ...boxes, selectedQuoteId: "box" }]));

    expect(amount()).toBe("THB 95.00 per box of 50");
    unmount();
    draw(ownersView([{ ...boxes, selectedQuoteId: "piece" }]));
    expect(amount()).toBe("THB 2.50");
  });

  it("has no total for the item, where a price for its own unit has one", () => {
    draw(ownersView([boxes]));

    const about = (supplier: string) =>
      screen.getByText(supplier).closest(".price-row")!.querySelector(".c-means")!.textContent;

    expect(about("Supplier box")).toBe("per box of 50 · No total: another unit");
    expect(about("Supplier piece")).toBe("THB 100 for the item");
  });
});

describe("the next step's button leads to where the step is done", () => {
  const priced = (id: string, over: Partial<WholeItem> = {}) =>
    anItem({ id, quotes: [aPrice({ id: `${id}-price`, tenderItemId: id })], ...over });

  it("opens the box of people where nobody was asked yet", async () => {
    draw(
      ownersView([
        anItem({ id: "one", noSupplierFound: [gaveUp(anan)] }),
        anItem({ id: "two", assignees: [] }),
      ]),
    );

    expect(nextStep()).toContain("Nobody is finding a price for item 2 yet.");
    await userEvent.click(button("Ask colleagues"));

    expect(await screen.findByRole("group", { name: "People finding prices for item 2" })).toBeDefined();
    await waitFor(() => expect(scrolledTo).toContain("item-two"));
  });

  it("opens the first item to choose for, and stops there", async () => {
    draw(ownersView([anItem({ id: "bare", noSupplierFound: [gaveUp(anan)] }), priced("a"), priced("b")]));

    await userEvent.click(button("Product a"));
    expect(suppliers()).toEqual([]);
    expect(nextStep()).toContain("Choose a price for items 2 and 3.");
    await userEvent.click(button("Choose price"));

    expect(suppliers()).toEqual(["Supplier a-price"]);
    await waitFor(() => expect(scrolledTo).toContain("item-a"));
    expect(document.activeElement).toBe(button("Product a"));
  });

  it("names no item whose every price is ruled out, and leads there once it is all that is left", () => {
    const out = anItem({ id: "out", quotes: [aPrice({ id: "x", ruledOut })] });
    const { unmount } = draw(ownersView([out, priced("a")]));

    expect(nextStep()).toContain("Choose a price for item 2.");
    unmount();
    draw(ownersView([out, priced("a", { selectedQuoteId: "a-price" })]));
    expect(nextStep()).toContain(
      "Every price for item 1 is ruled out. Reopen one, or add another.",
    );
    expect(
      within(screen.getByRole("region", { name: "Next step" }))
        .getByRole("button", { name: "Add price" })
        .getAttribute("href"),
    ).toBe("/tenders/a-tender/items/out/quote");
  });

  it.each([
    ["en", "won", "Item 2 has the client's answer but no price. Add a price, or correct the answer."],
    ["zh-Hans", "lost", "第 2 项已有客户的答复，但还没有价格。请填写价格，或更正客户的答复。"],
  ] as const)("asks for the missing price of an answered item before anything is sent (%s, %s)", (locale, outcome, says) => {
    draw(
      ownersView([
        priced("a", { selectedQuoteId: "a-price", sellingPricePerUnit: 5 }),
        anItem({ id: "bare", outcome, sellingPricePerUnit: 5 }),
      ]),
      { locale },
    );

    const step = screen.getByRole("region", { name: (locale === "en" ? messages : zhHans).tenders.columns.next });

    expect(step.textContent).toContain(says);
    expect(within(step).getAllByRole("button").map((key) => key.getAttribute("href"))).toEqual([
      "/tenders/a-tender/items/bare/quote",
    ]);
  });

  it("goes on asking the owner for a price of their own when a colleague has answered", () => {
    draw(
      ownersView([
        anItem({ id: "one", assignees: [mali, anan], noSupplierFound: [gaveUp(anan)] }),
        priced("a", { assignees: [mali, anan] }),
        priced("b"),
      ]),
    );

    const step = within(screen.getByRole("region", { name: "Next step" }));

    expect(nextStep()).toContain("Choose a price for items 2 and 3.");
    expect(nextStep()).toContain("Items 1 and 2 still need your price.");
    expect(step.getByRole("button", { name: "Add price for item 1" }).getAttribute("href")).toBe(
      "/tenders/a-tender/items/one/quote",
    );
  });

  it.each([
    ["en", messages],
    ["zh-Hans", zhHans],
  ] as const)("names and links every item the owner still owes a price, in %s", (locale, said) => {
    const shared = (id: string, over: Partial<WholeItem> = {}) =>
      priced(id, { assignees: [mali, anan], ...over });
    const own = aPrice({ id: "mine", sourcedByUserId: mali.id, sourcedByName: mali.name });

    draw(
      ownersView([
        shared("a"),
        shared("answered", { quotes: [own] }),
        shared("b"),
        shared("gave-up", { noSupplierFound: [gaveUp(mali)] }),
        shared("c"),
        priced("not-theirs"),
        shared("d"),
      ]),
      { locale },
    );

    const step = screen.getByRole("region", { name: said.tenders.columns.next });
    const links = within(step).getByRole("list", { hidden: true });

    expect(within(step).getByText(said.tenders.request.owed)).toBeDefined();
    expect(
      within(links)
        .getAllByRole("link", { hidden: true })
        .map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual(
      [["1", "a"], ["3", "b"], ["5", "c"], ["7", "d"]].map(([number, id]) => [
        `${number}. Product ${id}`,
        `/tenders/a-tender/items/${id}/quote`,
      ]),
    );
  });

  it("has no list to open for the one item the button already leads to", () => {
    draw(ownersView([priced("a", { assignees: [mali, anan] })]));

    expect(nextStep()).toContain("Item 1 still needs your price.");
    expect(screen.queryByText(messages.tenders.request.owed)).toBeNull();
  });

  it("asks for a price of the reader's own once, where that is the next step", () => {
    draw(ownersView([anItem({ id: "one", assignees: [mali, anan] })]));

    expect(nextStep().match(/still needs your price/g)).toHaveLength(1);
  });

  it("goes to the page for typing in a price where the reader owes one", () => {
    draw(colleaguesView([anItem({ id: "one" })], anan.id));

    expect(nextStep()).toContain("Item 1 still needs your price.");
    expect(
      within(screen.getByRole("region", { name: "Next step" }))
        .getByRole("button", { name: "Add price" })
        .getAttribute("href"),
    ).toBe("/tenders/a-tender/items/one/quote");
  });

  it("names whom to ask again once the day has passed, and promises no reminder", () => {
    draw(
      ownersView([anItem({ id: "one", assignees: [anan, ploy] })], {
        tender: { internalQuoteDeadline: "2026-08-14" },
      }),
    );

    expect(nextStep()).toContain("Ask Anan and Ploy again: item 1 still needs a price.");
    expect(nextStep()).toContain("Awardley sends no more reminders for this date.");
  });

  it("marks it as sent where there is no price sheet to make", async () => {
    draw(
      ownersView([priced("a", { selectedQuoteId: "a-price" })], {
        moneyLayer: false,
        priceSheet: null,
      }),
    );

    await userEvent.click(button("Mark as sent"));
    expect(posted.calls).toEqual([["sent", { tenderId: "a-tender" }]]);
  });

  it("writes down the client's answer once it is sent", async () => {
    draw(
      ownersView([priced("a"), priced("b", { outcome: "won" })], {
        tender: { submittedAt: "2026-08-14T03:00:00Z" },
      }),
    );

    expect(nextStep()).toContain("Write down the client's answers: 1 item has no answer yet.");
    expect(screen.getByText("1 won · 1 no answer yet")).toBeDefined();
    if (button("Product a").getAttribute("aria-expanded") === "false") {
      await userEvent.click(button("Fill in answer"));
    }
    await userEvent.selectOptions(screen.getByLabelText("Client's answer for Product a"), "lost");
    expect(posted.calls).toEqual([]);
    await userEvent.click(button("Mark as lost"));
    expect(posted.calls).toEqual([
      ["answer", { tenderId: "a-tender", itemId: "a", outcome: "lost", shown: "", told: expect.any(String) }],
    ]);
  });
});

describe("a supplier that was asked", () => {
  const asked = (itemId: string, supplier: string, askedOn: string) => ({
    itemId, supplier, askedOn, supplierId: supplier, item: "", tenderId: "a-tender", reference: "T-1012",
  });
  const items = [
    anItem({ id: "blade", assignees: [mali] }),
    anItem({ id: "sensor", assignees: [mali] }),
    anItem({ id: "belt", assignees: [mali], quotes: [aPrice({ id: "b1" })] }),
  ];

  it("is named in the row of an item that goes on needing a price", () => {
    const { unmount } = draw(ownersView(items));
    const without = [nextStep(), screen.getByText(/have a price/).textContent];

    unmount();
    draw({
      ...ownersView(items),
      asks: [
        asked("blade", "Thana Tools", "2026-08-11"),
        asked("sensor", "Bang Phli Sensors", "2026-08-11"),
        asked("sensor", "Rung Rueang Parts", today),
        asked("belt", "Bangna Belts", today),
      ],
    });
    expect(row("blade").getByText("Asked Thana Tools, 11 Aug")).toBeDefined();
    expect(row("sensor").getByText("Asked 2 suppliers, the last today")).toBeDefined();
    expect(row("belt").getByText("Not chosen yet")).toBeDefined();
    expect([nextStep(), screen.getByText(/have a price/).textContent]).toEqual(without);
  });
});

describe("what a colleague is shown", () => {
  /** Everything the Owner knows of this Item, and nothing in it is Anan's. */
  const ploys = anItem({
    id: "one",
    assignees: [anan, ploy],
    quotes: [
      aPrice({ id: "p", supplierName: "Laem Chabang Pumps", unitPrice: 777, sourcedByUserId: ploy.id, sourcedByName: ploy.name }),
    ],
    selectedQuoteId: "p",
    landedCostPerUnit: 801,
    sellingPricePerUnit: 912,
    noSupplierFound: [gaveUp(mali, "Rang four suppliers.")],
  });
  const bare = anItem({ id: "one", assignees: [anan, ploy] });

  it("is the same page to the letter whatever others found, chose or said", () => {
    const { container, unmount } = draw(colleaguesView([bare], anan.id));
    const before = drawn(container);

    unmount();
    expect(drawn(draw(colleaguesView([ploys], anan.id)).container)).toBe(before);
  });

  it("is their own price, with no hint that it was ruled out or chosen", async () => {
    const own = (over: Partial<WholeItem>, out = false) =>
      colleaguesView(
        [anItem({ id: "one", quotes: [aPrice({ id: "a", ruledOut: out ? ruledOut : null })], ...over })],
        anan.id,
      );
    const { container, unmount } = draw(own({}));
    const before = drawn(container);

    expect(suppliers()).toEqual(["Supplier a"]);
    unmount();
    expect(drawn(draw(own({ selectedQuoteId: "a" }, true)).container)).toBe(before);

    noButton(/^Choose/);
    noButton(/^Reopen/);
    const more = await menu("More for the price from Supplier a");

    expect(more.getAllByRole("link").map((one) => one.textContent)).toEqual([
      "Correct price",
      "Supplier photos",
    ]);
    expect(more.getAllByRole("button").map((one) => one.textContent)).toEqual(["Delete price"]);
  });

  it("does not say when a finished request was finished, which its owner is told", () => {
    const over = { ...ploys, outcome: "won" as const, outcomeAt: "2026-08-14T03:00:00Z" };
    const finished = messages.tenders.request.finishedOn;
    const { container, unmount } = draw(colleaguesView([over], anan.id), { item: "one" });

    expect(screen.queryByText(finished)).toBeNull();
    expect(container.textContent).not.toContain("14 Aug");
    unmount();
    draw(ownersView([over]));
    expect(screen.getByText(finished).nextElementSibling!.textContent).toBe("14 Aug");
  });

  it("has no answer from the client, no Mark as sent and no price sheet", async () => {
    draw(colleaguesView([anItem({ id: "one" })], anan.id));

    expect(screen.queryByText("Client's answer")).toBeNull();

    const more = await menu("More");

    expect(more.queryAllByRole("button")).toEqual([]);
    expect(more.getByRole("link").textContent).toBe("Edit client request");
  });

  it("lets them put themselves on an item and take themselves off, and nobody else", async () => {
    draw(
      colleaguesView([anItem({ id: "theirs", assignees: [ploy] }), anItem({ id: "mine" })], anan.id),
    );

    await userEvent.click(row("theirs").getByRole("button", { name: "Add me" }));

    const more = await menu("More for item 2");

    expect(more.queryByRole("button", { name: "People finding prices" })).toBeNull();
    await userEvent.click(more.getByRole("button", { name: "Take me off this item" }));

    expect(posted.calls).toEqual([
      ["add person", { tenderId: "a-tender", itemId: "theirs", userId: "anan" }],
      ["remove person", { tenderId: "a-tender", itemId: "mine", userId: "anan" }],
    ]);
  });

  it("lets them take back their own “No supplier found”, once", async () => {
    draw(colleaguesView([anItem({ id: "one", noSupplierFound: [gaveUp(anan, "Not made now.")] })], anan.id));

    expect(screen.getByText("You found no supplier for this item: Not made now.")).toBeDefined();
    await userEvent.click(button("I found one after all"));
    expect(posted.calls).toEqual([["found one", { tenderId: "a-tender", tenderItemId: "one" }]]);
  });
});

describe("the owner's keys", () => {
  const chosen = anItem({
    id: "one",
    quotes: [aPrice({ id: "a" }), aPrice({ id: "b", unitPrice: 120 })],
    selectedQuoteId: "a",
    sellingPricePerUnit: 150,
  });

  it("choose a price", async () => {
    draw(ownersView([chosen]));

    await userEvent.click(button("Choose: Supplier b"));
    expect(posted.calls).toEqual([
      ["select", { tenderId: "a-tender", tenderItemId: "one", quoteId: "b", act: "choose" }],
    ]);
  });

  it("take the choice back, and say that this is what is meant", async () => {
    draw(ownersView([chosen]));
    noButton("Choose: Supplier a");

    const more = await menu("More for the price from Supplier a");

    await userEvent.click(more.getByRole("button", { name: "Take back the choice" }));
    expect(posted.calls).toEqual([
      ["select", { tenderId: "a-tender", tenderItemId: "one", quoteId: "a", act: "take_back" }],
    ]);
  });

  it.each([
    ["Rule out", "Rule it out", "rule out"],
    ["Delete price", "Delete it", "delete"],
  ])("ask before %s costs the choice, and only then", async (does, confirms, action) => {
    draw(ownersView([chosen]));

    let more = await menu("More for the price from Supplier b");

    await userEvent.click(more.getByRole("button", { name: does }));
    expect(posted.calls).toEqual([[action, { tenderId: "a-tender", quoteId: "b" }]]);

    posted.calls = [];
    more = await menu("More for the price from Supplier a");
    await userEvent.click(more.getByRole("button", { name: does }));
    expect(more.getByRole("alert").textContent).toContain("from Supplier a?");
    expect(posted.calls).toEqual([]);

    await userEvent.click(more.getByRole("button", { name: confirms }));
    expect(posted.calls).toEqual([
      [action, { tenderId: "a-tender", quoteId: "a", clearingSelection: "true" }],
    ]);
  });

  it.each([
    ["Rule out", "Rule it out", "Keep it"],
    ["Delete price", "Delete it", "Keep it"],
  ])("say why %s was refused after the question, and go on asking it", async (does, confirms, keep) => {
    draw(ownersView([chosen]));

    const more = await menu("More for the price from Supplier a");

    await userEvent.click(more.getByRole("button", { name: does }));
    expect(more.queryByText(messages.quotes.error.failed)).toBeNull();

    posted.answer = { error: "failed" };
    await userEvent.click(more.getByRole("button", { name: confirms }));
    expect(await more.findByText(messages.quotes.error.failed)).toBeDefined();
    expect(more.getByText(/from Supplier a\?/)).toBeDefined();
    expect(more.getByRole("button", { name: keep })).toBeDefined();

    // Pressed again it is meant as before, and the menu goes once it is saved.
    posted.answer = {};
    await userEvent.click(more.getByRole("button", { name: confirms }));
    expect(posted.calls.map(([, fields]) => fields.clearingSelection)).toEqual(["true", "true"]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("go on asking after a refusal where the choice was made meanwhile", async () => {
    draw(ownersView([chosen]));
    posted.answer = { error: "clears_selection" };

    const more = await menu("More for the price from Supplier b");

    await userEvent.click(more.getByRole("button", { name: "Rule out" }));
    posted.answer = { error: "failed" };
    await userEvent.click(await more.findByRole("button", { name: "Rule it out" }));
    expect(await more.findByText(messages.quotes.error.failed)).toBeDefined();
    expect(more.getByRole("button", { name: "Rule it out" })).toBeDefined();
  });

  it("say why a press was refused, on the item it was made on", async () => {
    posted.answer = { error: "not_owner" };
    draw(ownersView([chosen]));

    await userEvent.click(button("Choose: Supplier b"));
    expect(await row("one").findByText(messages.comparison.error.not_owner)).toBeDefined();
  });

  it("pick who finds prices, one press to a person, and say whom Awardley does not tell", async () => {
    draw(ownersView([anItem({ id: "one" })]), { people: "one" });

    const box = within(await screen.findByRole("group", { name: "People finding prices for item 1" }));

    expect(
      box.getAllByRole("checkbox").map((one) => [one.textContent, one.getAttribute("aria-checked")]),
    ).toEqual([
      ["Anan Wongchai", "true"],
      ["Mali Srisukyou", "false"],
      ["Ploy Saetang", "false"],
    ]);
    await userEvent.click(box.getByRole("checkbox", { name: "Ploy Saetang" }));
    expect(box.getByRole("status").textContent).toBe("Saved. Awardley does not tell Ploy Saetang.");
    await userEvent.click(box.getByRole("checkbox", { name: "Anan Wongchai" }));
    expect(box.getByRole("status").textContent).toBe("Saved.");
    expect(posted.calls).toEqual([
      ["add person", { tenderId: "a-tender", itemId: "one", userId: "ploy" }],
      ["remove person", { tenderId: "a-tender", itemId: "one", userId: "anan" }],
    ]);
  });

  it("keep a refused choice of a person ticked, and send it with the next save", async () => {
    draw(ownersView([anItem({ id: "one" })]), { people: "one" });

    const box = within(await screen.findByRole("group", { name: "People finding prices for item 1" }));
    const ticked = (name: string) =>
      box.getByRole("checkbox", { name }).getAttribute("aria-checked");
    const press = (name: string) => userEvent.click(box.getByRole("checkbox", { name }));

    posted.answer = { error: "failed" };
    await press("Ploy Saetang");
    expect(box.getByRole("alert").textContent).toBe(messages.tenders.error.failed);
    await press("Anan Wongchai");
    expect(box.getAllByRole("alert")).toHaveLength(2);
    expect([ticked("Ploy Saetang"), ticked("Anan Wongchai")]).toEqual(["true", "false"]);

    // Taken back, it is what is saved already: nothing to send, and nothing left to say.
    posted.calls = [];
    await press("Ploy Saetang");
    expect(ticked("Ploy Saetang")).toBe("false");
    expect(box.getAllByRole("alert")).toHaveLength(1);
    expect(posted.calls).toEqual([]);

    posted.answer = {};
    await press("Ploy Saetang");
    expect(posted.calls).toEqual([
      ["add person", { tenderId: "a-tender", itemId: "one", userId: "ploy" }],
    ]);
  });

  it("send a choice of a person that is taken back after no answer came, for it may be saved", async () => {
    draw(ownersView([anItem({ id: "one" })]), { people: "one" });

    const ploy = () => screen.getByRole("checkbox", { name: "Ploy Saetang" });

    await screen.findByRole("group", { name: "People finding prices for item 1" });
    posted.isLost = true;
    await userEvent.click(ploy());
    expect(await screen.findByText(messages.tenders.request.notSaved.unanswered)).toBeDefined();
    expect(ploy().getAttribute("aria-checked")).toBe("true");

    // A refusal says nothing about how the press before it ended, so the next one goes too.
    posted.isLost = false;
    posted.answer = { error: "failed" };
    await userEvent.click(ploy());
    await userEvent.click(ploy());
    posted.answer = {};
    await userEvent.click(ploy());
    expect(ploy().getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(posted.calls.map(([name]) => name)).toEqual([
      "add person",
      "remove person",
      "add person",
      "remove person",
    ]);
  });

  it("list somebody who has left the company while they are still on the item", async () => {
    const left = { id: "somchai", name: "Somchai Dee" };

    draw(ownersView([anItem({ id: "one", assignees: [left] })]), { people: "one" });

    expect(
      (await screen.findByRole("checkbox", { name: "Somchai Dee" })).getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("ask for somebody new where only somebody who has left is on the item, and take them off", async () => {
    const left = { id: "somchai", name: "Somchai Dee" };

    draw(
      ownersView([anItem({ id: "one", assignees: [left] }), anItem({ id: "two", assignees: [left, anan] })], {
        tender: { internalQuoteDeadline: "2026-08-14" },
      }),
    );

    expect(nextStep()).toContain("Nobody is finding a price for item 1 yet.");
    // The box for both Items only adds people. Taking off is in the Item's own.
    const more = await menu("More for item 1");
    await userEvent.click(more.getByRole("button", { name: "People finding prices" }));
    await userEvent.click(await screen.findByRole("checkbox", { name: "Somchai Dee" }));
    expect(posted.calls).toEqual([
      ["remove person", { tenderId: "a-tender", itemId: "one", userId: "somchai" }],
    ]);
  });

  it("take back a request marked as sent by mistake", async () => {
    draw(ownersView([chosen], { tender: { submittedAt: "2026-08-14T03:00:00Z" } }));

    const more = await menu("More");

    expect(more.queryByRole("button", { name: "Mark as sent" })).toBeNull();
    await userEvent.click(more.getByRole("button", { name: "Not sent after all" }));
    expect(posted.calls).toEqual([["not sent", { tenderId: "a-tender" }]]);
  });

  it("reach the client's answer before it is sent too", async () => {
    draw(ownersView([chosen]));
    if (button("Product one").getAttribute("aria-expanded") === "false") {
      await userEvent.click(button("Product one"));
    }

    await userEvent.selectOptions(screen.getByLabelText("Client's answer for Product one"), "no_bid");
    expect(posted.calls).toEqual([
      ["answer", { tenderId: "a-tender", itemId: "one", outcome: "no_bid", shown: "" }],
    ]);
  });
});

it("offers “Add price” once on an open item, whatever it holds", async () => {
  const items = [
    anItem({ id: "none" }),
    anItem({ id: "gave-up", noSupplierFound: [gaveUp(ploy)] }),
    anItem({ id: "priced", quotes: [aPrice({ id: "a" })] }),
  ];

  for (const view of [ownersView(items), colleaguesView(items, anan.id)]) {
    const { unmount } = draw(view);

    for (const { id } of items) {
      const press = row(id).getByRole("button", { name: `Product ${id}` });

      if (press.getAttribute("aria-expanded") === "false") await userEvent.click(press);
      expect(
        document.querySelectorAll(`#item-${id} a[href="/tenders/a-tender/items/${id}/quote"]`),
        `${view.screen}, ${id}`,
      ).toHaveLength(1);
    }
    unmount();
  }
});

it("opens Details again where a picture linked in it is refused after it was closed", async () => {
  const view = ownersView([anItem({ id: "one" })]);
  let release = () => {};

  view.referenceImages = [
    { id: "p", tenderItemId: null, url: "", uploadedAt: "2026-08-12T03:00:00Z", uploadedByName: "Mali" },
  ];
  draw(view);

  const details = document.querySelector("details")!;

  details.open = true;
  posted.answer = { error: "failed" };
  posted.held = new Promise((resolve) => (release = resolve));
  await userEvent.selectOptions(screen.getByLabelText("Picture 1: for which item"), "one");
  details.open = false;
  await act(async () => release());
  expect(details.open).toBe(true);
  expect(within(details).getByRole("alert")).toBeDefined();

  // What was picked is still there, in the control and in the words on it, and is what is saved next.
  const picker = screen.getByLabelText("Picture 1: for which item");

  expect(picker).toHaveProperty("value", "one");
  expect(picker.parentElement!.firstElementChild!.textContent).toBe("Item 1");
  posted.calls = [];
  posted.answer = {};
  await userEvent.click(within(details).getByRole("button", { name: "Save" }));
  expect(posted.calls).toEqual([
    ["link picture", { tenderId: "a-tender", imageId: "p", tenderItemId: "one" }],
  ]);
  expect(within(details).queryByRole("alert")).toBeNull();
});

describe("the line that says what is under Details", () => {
  const file = (id: string): TenderFile => ({
    id,
    name: `${id}.pdf`,
    byteSize: 1000,
    uploadedAt: "2026-08-04T03:00:00Z",
    uploadedByName: anan.name,
    mayRemove: true,
  });
  const picture = (id: string, tenderItemId: string | null) =>
    ({ id, tenderItemId, signedUrl: "https://example.test/picture", expiresAt: "" }) as unknown as RequestView["referenceImages"][number];
  const line = () => document.querySelector("details summary")!.textContent!;

  it.each([
    ["en", "Received 3 Aug · 1 file · 1 client picture", "Received 3 Aug · 2 files · 3 client pictures, 2 not linked to an item"],
    ["zh-Hans", "8月3日收到 · 1 个文件 · 1 张客户参考图", "8月3日收到 · 2 个文件 · 3 张客户参考图，2 张尚未指定产品项"],
  ] as const)("counts the files and the pictures: %s", (locale, one, several) => {
    const view = ownersView([anItem({ id: "one" })]);
    const { unmount } = draw(
      { ...view, files: [file("a")], referenceImages: [picture("p", "one")] },
      { locale },
    );

    expect(line()).toContain(one);
    unmount();
    draw(
      {
        ...view,
        files: [file("a"), file("b")],
        referenceImages: [picture("p", "one"), picture("q", null), picture("r", null)],
      },
      { locale },
    );
    expect(line()).toContain(several);
  });

  it("does not count files that could not be read", () => {
    draw({ ...ownersView([anItem({ id: "one" })]), files: null });

    expect(line()).not.toMatch(/file/);
  });
});

it("brings the item the address names into view, and leaves the page alone without one", () => {
  const view = ownersView([anItem({ id: "one" }), anItem({ id: "two" })]);
  const { unmount } = draw(view, { item: "two" });

  expect(button("Product two").getAttribute("aria-expanded")).toBe("true");
  expect(scrolledTo).toEqual([]);
  unmount();

  window.location.hash = "#item-two";
  draw(view, { item: "two" });
  expect(scrolledTo).toEqual(["item-two"]);
});

/**
 * **A press on this page that lost its connection is answered on the page**, and leaves the rest
 * of it as it was. It may have worked, and most of these undo themselves when they are pressed
 * twice, so what is said first is to look.
 */
describe.each([
  ["en", messages],
  ["zh-Hans", zhHans],
] as const)("a press without a connection, in %s", (locale, words) => {
  const said = words.tenders.request.notSaved;
  const priced = anItem({
    id: "one",
    quotes: [aPrice({ id: "a" }), aPrice({ id: "b", unitPrice: 120 }), aPrice({ id: "c", ruledOut })],
    selectedQuoteId: "a",
  });
  const owners = ownersView([priced]);
  const priceMenu = (supplier: string) =>
    words.tenders.request.morePrice.replace("{supplier}", supplier);
  const named = (within_: { getByRole: typeof screen.getByRole }, name: string) =>
    within_.getByRole("button", { name });

  function open(view: RequestView, readerId: string, people: string | null = null) {
    render(
      <NextIntlClientProvider locale={locale} messages={words} timeZone="Asia/Bangkok">
        <RequestScreen
          view={view}
          readerId={readerId}
          asked={{ item: "one", people }}
          today="2026-08-12"
        />
      </NextIntlClientProvider>,
    );
  }

  /** Opens a menu and gives what is in it. */
  async function menuOf(name: string) {
    await userEvent.click(named(screen, name));

    return within(await screen.findByRole("dialog"));
  }

  const presses: [string, () => Promise<HTMLElement>][] = [
    [
      "choosing a price",
      async () => {
        open(owners, mali.id);

        return named(screen, `${words.comparison.select}: Supplier b`);
      },
    ],
    [
      "reopening a price",
      async () => {
        open(owners, mali.id);

        return named(screen, words.comparison.quote.reopen.replace("{supplier}", "Supplier c"));
      },
    ],
    [
      "taking the choice back",
      async () => {
        open(owners, mali.id);

        return named(await menuOf(priceMenu("Supplier a")), words.tenders.request.price.clear);
      },
    ],
    [
      "ruling a price out",
      async () => {
        open(owners, mali.id);

        return named(await menuOf(priceMenu("Supplier b")), words.comparison.quote.ruleOut);
      },
    ],
    [
      "deleting the price that was chosen",
      async () => {
        open(owners, mali.id);

        const menu = await menuOf(priceMenu("Supplier a"));

        await userEvent.click(named(menu, words.quotes.delete));

        return named(menu, words.quotes.deleteConfirm);
      },
    ],
    [
      "marking it as sent from the menu",
      async () => {
        open(owners, mali.id);

        return named(await menuOf(words.tenders.request.more), words.tenders.outcome.record);
      },
    ],
    [
      "marking it as sent from the next step",
      async () => {
        open(ownersView([priced], { moneyLayer: false, priceSheet: null }), mali.id);

        return named(screen, words.tenders.outcome.record);
      },
    ],
    [
      "picking who finds prices",
      async () => {
        open(owners, mali.id, "one");

        return screen.findByRole("checkbox", { name: ploy.name });
      },
    ],
    [
      "putting oneself on an item",
      async () => {
        open(colleaguesView([anItem({ id: "one", assignees: [ploy] })], anan.id), anan.id);

        return named(screen, words.tenders.assignees.addMe);
      },
    ],
    [
      "taking oneself off an item",
      async () => {
        open(colleaguesView([anItem({ id: "one" })], anan.id), anan.id);

        const menu = await menuOf(words.tenders.request.moreItem.replace("{number}", "1"));

        return named(menu, words.tenders.assignees.removeMe);
      },
    ],
    [
      "taking “No supplier found” back",
      async () => {
        open(colleaguesView([anItem({ id: "one", noSupplierFound: [gaveUp(anan)] })], anan.id), anan.id);

        return named(screen, words.quotes.noSupplier.clear);
      },
    ],
  ];

  afterEach(() => {
    posted.isLost = false;
    vi.restoreAllMocks();
  });

  it.each(presses)("says so on %s, and goes on saying it offline", async (_act, find) => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const key = await find();

    posted.isLost = true;
    await userEvent.click(key);
    expect(await screen.findByText(said.unanswered)).toBeDefined();
    expect(posted.calls).toHaveLength(1);

    // "Nothing was sent, try again" would be true of the second press and not of the first.
    online.mockReturnValue(false);
    await userEvent.click(key);
    await waitFor(() => expect(key.ariaDisabled).not.toBe("true"));
    expect(screen.getByText(said.unanswered)).toBeDefined();
    expect(posted.calls).toHaveLength(1);
  });

  it.each(presses)("sends nothing offline on %s, and says that", async (_act, find) => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await userEvent.click(await find());

    expect(await screen.findByText(said.offline)).toBeDefined();
    expect(posted.calls).toEqual([]);
  });
});

/** The figures under the Items: of what the client is offered, and final only when they are. */
describe.each([
  ["en", messages],
  ["zh-Hans", zhHans],
] as const)("the totals under the items (%s)", (locale, words) => {
  const { totals, provisional } = words.comparison;
  const sold = (id: string, sellingPricePerUnit: number, over: Partial<WholeItem> = {}) =>
    anItem({
      id,
      quantity: 1,
      quotes: [aPrice({ id: `q-${id}` })],
      selectedQuoteId: `q-${id}`,
      landedCostPerUnit: sellingPricePerUnit - 20,
      landedCostConfirmedAt: "2026-08-14T02:00:00Z",
      sellingPricePerUnit,
      ...over,
    });
  const total = (label: string) =>
    screen.getByText(label, { selector: "dt" }).nextElementSibling!.textContent;

  it.each(["no_bid", "cancelled"] as const)("leave out an item that is %s", (outcome) => {
    draw(ownersView([sold("one", 100), sold("two", 900, { outcome })]), { locale, item: "two" });

    expect(total(totals.bidTotal)).toBe("THB 100");
    expect(total(totals.landedCost)).toBe("THB 80");
    expect(total(totals.margin)).toMatch(/20$/);
    expect(
      screen.getByText(
        locale === "en" ? "1 of 1 item with a selling price" : "共 1 个产品项，1 个有售价",
      ),
    ).toBeDefined();
    // Its own row keeps its own figures.
    expect(row("two").getByDisplayValue("900")).toBeDefined();
  });

  it("are not drawn where every item is left out", () => {
    draw(ownersView([sold("one", 100, { outcome: "no_bid" })]), { locale });

    expect(screen.queryByText(totals.bidTotal)).toBeNull();
  });

  it("say that the cost and the profit are provisional while a price has no cost", () => {
    const uncosted = { landedCostPerUnit: null, landedCostConfirmedAt: null };
    const { unmount } = draw(ownersView([sold("one", 100, uncosted)]), { locale });

    expect(total(totals.bidTotal)).toBe("THB 100");
    expect(total(totals.landedCost)).toBe(provisional);
    expect(total(totals.margin)).toBe(provisional);
    unmount();
    draw(ownersView([sold("one", 100), sold("two", 100, uncosted)]), { locale });
    expect(total(totals.landedCost)).toBe(provisional);
    expect(total(totals.margin)).toBe(provisional);
  });

  it("say a confirmed cost of nothing as nothing", () => {
    draw(ownersView([sold("one", 100, { landedCostPerUnit: 0 })]), { locale });

    expect(total(totals.landedCost)).toBe("THB 0");
    expect(total(totals.margin)).toMatch(/100$/);
  });
});

/** Four decimals are stored, and a price of less than a coin is a price. */
describe.each(["en", "zh-Hans"] as const)("the price of one unit (%s)", (locale) => {
  const { select } = (locale === "en" ? messages : zhHans).comparison;
  const small = anItem({
    id: "one",
    quantity: 1000,
    quotes: [
      aPrice({ id: "a", supplierName: "Sunmed", unitPrice: 0.004 }),
      aPrice({ id: "b", supplierName: "Sunmed", unitPrice: 0.0041 }),
      aPrice({
        id: "c",
        supplierName: "Kanghua",
        unitPrice: 0.5,
        currency: "CNY",
        unitPriceReporting: 2.345678,
      }),
      aPrice({ id: "d", supplierName: "Osaka", unitPrice: 12, currency: "JPY", unitPriceReporting: 2.5 }),
    ],
    selectedQuoteId: "a",
  });

  it("is shown and named with its own decimals where they are more than its currency has", () => {
    const { container } = draw(ownersView([small]), { locale });
    const shown = [...container.querySelectorAll(".c-price .money")].map((one) => one.textContent);

    // The chosen one on the item's row, then every price under it, cheapest first.
    expect(shown).toEqual(["0.004", "0.004", "0.0041", "0.50", "12"]);
    expect(button(`${select}: Sunmed (THB 0.0041)`)).toBeDefined();
    expect(screen.getByRole("note").textContent).toMatch(/THB 0\.004\D.*THB 0\.0041\D/);
    // Converted with six decimals, and said with the four that would be a cost.
    expect(screen.getByText(/THB 2\.3457/)).toBeDefined();
    expect(screen.getByText(/THB 2\.50/)).toBeDefined();
    // The line stays in whole units.
    expect(screen.getAllByText(/THB 4 |THB 4$/).length).toBeGreaterThan(0);
  });
});

describe("a choice that was changed on another device", () => {
  const priced = (ids: string[], selectedQuoteId: string | null) =>
    ownersView([
      anItem({ id: "one", quotes: ids.map((id) => aPrice({ id })), selectedQuoteId }),
    ]);
  const page = (view: RequestView, locale: "en" | "zh-Hans") => (
    <NextIntlClientProvider
      locale={locale}
      messages={locale === "en" ? messages : zhHans}
      timeZone="Asia/Bangkok"
    >
      <RequestScreen
        view={view}
        readerId={mali.id}
        asked={{ item: null, people: null }}
        today={today}
      />
    </NextIntlClientProvider>
  );

  describe.each(["en", "zh-Hans"] as const)("in %s", (locale) => {
    const said = locale === "en" ? messages : zhHans;
    const more = (supplier: string) =>
      button(said.tenders.request.morePrice.replace("{supplier}", supplier));

    /** Takes back "a", which is no longer the one. `left` is what the page then has. */
    async function takeBackA(left: RequestView) {
      const { rerender } = render(page(priced(["a", "b"], "a"), locale));

      posted.answer = { error: "changed" };
      await userEvent.click(more("Supplier a"));
      await userEvent.click(
        within(await screen.findByRole("dialog")).getByRole("button", {
          name: said.tenders.request.price.clear,
        }),
      );
      // The page the answer comes with.
      rerender(page(left, locale));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

      const alert = screen.getByRole("alert");

      expect(alert.textContent).toBe(said.comparison.error.changed);
      expect(alert.closest(".item")).not.toBeNull();
      expect(alert.closest(".price-row")).toBeNull();
    }

    it("is shown, and said on the item where it was to be taken back", async () => {
      await takeBackA(priced(["a", "b"], "b"));

      expect(button(`${said.comparison.select}: Supplier a`)).toBeDefined();
      await waitFor(() => expect(document.activeElement).toBe(more("Supplier a")));

      // Gone with the next press.
      posted.answer = {};
      await userEvent.click(button(`${said.comparison.select}: Supplier a`));
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it.each([
      ["another is chosen", ["b"], "b"],
      ["none is left", [], null],
    ] as const)("is said when the price is gone too, and %s", async (_what, ids, chosen) => {
      await takeBackA(priced([...ids], chosen));

      expect(screen.queryByText("Supplier a")).toBeNull();
      // The row that was pressed is gone, and the keyboard goes on from its Item.
      await waitFor(() =>
        expect(document.activeElement?.closest("h3")?.closest(".item")).not.toBeNull(),
      );
    });
  });
});
