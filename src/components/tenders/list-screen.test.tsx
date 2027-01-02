import { render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it } from "vitest";

import { shortNames } from "@/lib/org/short-names";
import { requestGroups, requestState, type StepItem } from "@/lib/tenders/next-step";
import type { WorklistRow } from "@/lib/tenders/worklist";
import { everything, landingFilter, type WorklistFilter } from "@/lib/tenders/worklist-filter";
import messages from "@/messages/en.json";
import zhHans from "@/messages/zh-Hans.json";
import { anan, mali, ploy } from "@/test/requests";

import { ListScreen } from "./list-screen";

/**
 * **The work list, drawn**: what each row says to the person reading it, where its button
 * leads, and what the list says when it holds back or has nothing (ADR-0045).
 *
 * Which group and which step a client request gets is `lib/tenders/next-step`'s, and tested
 * there state by state. Here the same function works the rows out, so that no row can be drawn
 * in a state the app never gives it.
 */
const today = "2026-08-15";

function asked(over: Partial<StepItem> = {}): StepItem {
  return { id: "i1", outcome: null, finders: [anan.id], priced: false, noSupplier: false, ...over };
}

function aRequest(
  id: string,
  items: StepItem[],
  over: Partial<WorklistRow> = {},
  readerId: string = mali.id,
): WorklistRow {
  const facts = {
    id,
    reference: `T-${id}`,
    clientName: `Client ${id}`,
    title: `Parts for ${id}`,
    dateReceived: "2026-08-01",
    internalQuoteDeadline: "2026-08-20",
    clientSubmissionDeadline: "2026-08-25",
    expectedDecisionDate: null,
    ownerUserId: mali.id,
    ownerName: mali.name,
    notes: null,
    submittedAt: null,
    finishedAt: null,
    reportingCurrency: "THB",
    progress: "sourcing" as const,
    notYetSourced: 0,
    ...over,
  };
  const isOwner = facts.ownerUserId === readerId;

  return {
    ...facts,
    itemCount: items.length,
    assigneeUserIds: [...new Set(items.flatMap((item) => item.finders))],
    isOwner,
    state: requestState({ ...facts, items }, { id: readerId, isOwner, priceSheet: "yes" }, today),
  };
}

function draw(
  rows: WorklistRow[],
  {
    filter = everything,
    total = rows.length,
    onList = rows.length,
    finished,
    suppressedMissed = 0,
    locale = "en",
  }: {
    filter?: WorklistFilter;
    total?: number;
    onList?: number;
    finished?: number;
    suppressedMissed?: number;
    locale?: "en" | "zh-Hans";
  } = {},
) {
  return render(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === "en" ? messages : zhHans}
      timeZone="Asia/Bangkok"
    >
      <ListScreen
        filter={filter}
        worklist={{
          sections: requestGroups.map((group) => {
            const tenders = rows.filter((row) => row.state.group === group);

            return {
              group,
              tenders,
              total: (group === "finished" ? finished : undefined) ?? tenders.length,
            };
          }),
          total,
          onList,
          matched: rows.filter((row) => row.state.group !== "finished").length,
          suppressedMissed,
        }}
        names={shortNames([mali, anan, ploy])}
        today={today}
        timezone="Asia/Bangkok"
      />
    </NextIntlClientProvider>,
  );
}

/** A row, found by its client. */
const row = (id: string) =>
  within(
    screen.getByRole("link", { name: `Client ${id}, Parts for ${id}, T-${id}` }).closest("li")!,
  );

describe("the groups", () => {
  it("stand in one order, each with its count, and an empty one is not drawn", () => {
    draw([
      aRequest("won", [asked({ outcome: "won" })], { finishedAt: "2026-08-10T03:00:00Z" }),
      aRequest("wait", [asked()]),
      aRequest("ask", [asked({ finders: [] })]),
      aRequest("choose", [asked({ priced: true })]),
      aRequest("missed", [asked({ priced: true })], { clientSubmissionDeadline: "2026-08-14" }),
    ]);

    expect(
      screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent),
    ).toEqual(["Past the client's date1", "Needs you2", "Waiting for others1", "Finished1"]);
    expect(screen.getByText(messages.tenders.group.missed.hint)).toBeDefined();
  });

  it("say how many of the finished are drawn, where that is not all of them", () => {
    const rows = [aRequest("won", [asked({ outcome: "won" })], { finishedAt: "2026-08-10T03:00:00Z" })];
    const { unmount } = draw(rows, { finished: 87 });

    expect(
      screen.getByText("These are the latest 1 of 87. Search to find an earlier one."),
    ).toBeDefined();
    unmount();
    draw(rows);
    expect(screen.queryByText(/These are the latest/)).toBeNull();
  });
});

describe("the next step in a row", () => {
  const chosen = { priced: true, chosen: true };

  it.each([
    ["ask", [asked({ finders: [] })], {}, "Ask colleagues", "/tenders/x?people=i1#item-i1"],
    [
      "ask for several",
      [asked({ finders: [] }), asked({ id: "i2" })],
      {},
      "Ask colleagues",
      "/tenders/x?people=all",
    ],
    ["add", [asked({ finders: [mali.id] })], {}, "Add price", "/tenders/x/items/i1/quote"],
    ["choose", [asked({ priced: true })], {}, "Choose price", "/tenders/x?item=i1#item-i1"],
    ["price sheet", [asked({ ...chosen, sold: true })], {}, "Make the price sheet", "/tenders/x"],
    [
      "a selling price first, on the item without one",
      [asked({ ...chosen, sold: true }), asked({ ...chosen, id: "i2" })],
      {},
      "Fill in prices",
      "/tenders/x?item=i2#item-i2",
    ],
    [
      "the item that has a price to choose",
      [asked({ priced: true, choosable: false }), asked({ id: "i2", priced: true, choosable: true })],
      {},
      "Choose price",
      "/tenders/x?item=i2#item-i2",
    ],
    [
      "another price where every one is ruled out",
      [asked({ priced: true, choosable: false })],
      {},
      "Add price",
      "/tenders/x/items/i1/quote",
    ],
  ])("is a button to where it is done: %s", (_case, items, over, says, href) => {
    draw([aRequest("x", items, over)]);

    expect(row("x").getByRole("button", { name: says }).getAttribute("href")).toBe(href);
  });

  it.each([
    ["wait", [asked(), asked({ id: "i2" })], {}, "Waiting for 2 prices"],
    [
      "ask again",
      [asked({ finders: [anan.id, ploy.id] })],
      { internalQuoteDeadline: "2026-08-14" },
      "Ask Anan and Ploy again",
    ],
    ["no supplier", [asked({ noSupplier: true })], {}, "No supplier for 1 item"],
    [
      "with the client",
      [asked(chosen), asked({ id: "i2", outcome: "won" })],
      { submittedAt: "2026-08-12T03:00:00Z" },
      "1 answer to come",
    ],
    [
      "finished",
      [asked({ outcome: "won" }), asked({ id: "i2", outcome: "lost" })],
      { finishedAt: "2026-08-12T03:00:00Z" },
      "Won 1 of 2 items",
    ],
  ])("is words alone where there is nothing to press: %s", (_case, items, over, says) => {
    draw([aRequest("x", items, over)]);

    expect(row("x").getByText(says)).toBeDefined();
    expect(row("x").queryByRole("button")).toBeNull();
  });
});

describe("two client requests from one client", () => {
  it("are told apart by the name of the link and by a number no width leaves out", () => {
    const same = { clientName: "Rayong Refinery", title: "Pump spare parts" };

    draw([aRequest("1012", [asked()], same), aRequest("1013", [asked()], same)]);

    const links = screen.getAllByRole("link", { name: /^Rayong Refinery/ });

    expect(links.map((link) => link.getAttribute("aria-label"))).toEqual([
      "Rayong Refinery, Pump spare parts, T-1012",
      "Rayong Refinery, Pump spare parts, T-1013",
    ]);
    // Once for a phone and once for a computer.
    expect(within(links[0].closest("li")!).getAllByText("T-1012")).toHaveLength(2);
  });
});

describe("what a row tells a colleague who does not own it", () => {
  it("is the same to the letter whatever somebody else found", () => {
    const both = [anan.id, ploy.id];
    const drawnFor = (items: StepItem[]) => {
      const { container, unmount } = draw([aRequest("x", items, {}, anan.id)]);
      const html = container.innerHTML.replace(/_r_\w+_/g, "");

      unmount();

      return html;
    };

    // What the loader hands Anan of an Item is Anan's own answer, and never says "chosen".
    expect(drawnFor([asked({ finders: both })])).toBe(
      drawnFor([asked({ finders: both, chosen: undefined, sold: undefined })]),
    );
    draw([aRequest("x", [asked({ finders: both }), asked({ id: "i2", finders: [ploy.id] })], {}, anan.id)]);
    expect(row("x").getByText(/of your 1/)).toBeDefined();
    expect(row("x").getByRole("img", { name: "0 of your 1 item has a price" })).toBeDefined();
  });

  it("is whose it is, once they owe nothing", () => {
    draw([aRequest("x", [asked({ priced: true })], {}, anan.id)]);

    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Waiting for others1");
    expect(row("x").getByText("Owner: Mali")).toBeDefined();
  });
});

describe("the date in a row", () => {
  it("is the one for prices until they are in, and says late in words", () => {
    draw([
      aRequest("late", [asked()], { internalQuoteDeadline: "2026-08-14" }),
      aRequest("in", [asked({ priced: true })], { internalQuoteDeadline: "2026-08-14" }),
    ]);

    expect(row("late").getAllByText("Late").length).toBeGreaterThan(0);
    expect(row("late").getByText(/^Prices by/)).toBeDefined();
    // Every price is in: that day is past and nobody is late for it.
    expect(row("in").queryByText("Late")).toBeNull();
    expect(row("in").getByText(/^To client by/)).toBeDefined();
  });

  it("is the org's day for what is over, not the day in UTC", () => {
    // 18:30 on the 9th in UTC is already the 10th in Bangkok.
    draw([
      aRequest("won", [asked({ outcome: "won" })], { finishedAt: "2026-08-09T18:30:00Z" }),
    ]);

    expect(document.querySelector("time")!.getAttribute("datetime")).toBe("2026-08-10");
  });
});

describe("client requests past the client's date, hidden by a filter", () => {
  const missed = aRequest("missed", [asked()], { clientSubmissionDeadline: "2026-08-14" });

  it("are said to be, with the way to show them that keeps the filter", () => {
    draw([aRequest("x", [asked()])], { filter: landingFilter, suppressedMissed: 2 });

    expect(
      screen.getByText("2 client requests past the client's date are hidden by this filter."),
    ).toBeDefined();
    expect(screen.getByRole("link", { name: "Show" }).getAttribute("href")).toBe("/tenders?missed=1");
  });

  it("can be hidden again once shown", () => {
    draw([missed], { filter: { ...landingFilter, revealMissed: true }, suppressedMissed: 1 });

    expect(
      screen.getByText("1 client request past the client's date is shown despite this filter."),
    ).toBeDefined();
    expect(screen.getByRole("link", { name: "Hide" }).getAttribute("href")).toBe("/tenders");
  });

  it("are said to be even where nothing else is left to draw", () => {
    draw([], { filter: landingFilter, total: 3, onList: 3, suppressedMissed: 1 });

    expect(screen.getByText(/is hidden by this filter/)).toBeDefined();
    expect(screen.getByText("No open client request is yours.")).toBeDefined();
  });
});

describe("the search and the views", () => {
  it("carry the rest of the filter along, so a search does not drop the view it is typed in", () => {
    const filter = { ...everything, notYetSourced: true, progress: ["new" as const], text: "pump" };

    draw([aRequest("x", [asked()])], { filter });

    for (const form of screen.getAllByRole("search")) {
      expect(Object.fromEntries(new FormData(form as HTMLFormElement))).toEqual({
        mine: "0",
        not_yet_sourced: "1",
        progress: "new",
        q: "pump",
      });
    }
  });

  it("leave the filters where they are while a search is in use, and the search in them", () => {
    draw([aRequest("x", [asked()])], { filter: { ...everything, text: "pump" } });

    const top = within(screen.getByRole("link", { name: "Close search" }).parentElement!);
    const only = within(top.getByRole("group", { name: "Show only" }));
    const progress = within(top.getByRole("group", { name: "Progress" }));

    for (const link of [only.getByRole("link", { name: "Mine" }), ...progress.getAllByRole("link")]) {
      expect(new URL(link.getAttribute("href")!, "https://x.test").searchParams.get("q")).toBe("pump");
    }
  });

  it("mark the view that is on, and say what “Needs prices” means", () => {
    draw([aRequest("x", [asked()])], { filter: { ...everything, notYetSourced: true } });

    const [views] = screen.getAllByRole("navigation", { name: "Show" });

    expect(within(views).getAllByRole("link").map((view) => view.textContent)).toEqual([
      "Mine",
      "Needs prices",
      "Sent",
      "Everything",
    ]);
    expect(within(views).getByRole("link", { current: true }).textContent).toBe("Needs prices");
    expect(screen.getByText(messages.tenders.filter.notYetSourcedHint)).toBeDefined();
  });

  it.each([
    ["alone", {}],
    ["with a search", { text: "zzz" }],
    ["within Mine", { mine: true }],
    ["with a Progress", { progress: ["new" as const] }],
  ])("say what “Needs prices” means in both languages, with rows and without: %s", (_case, over) => {
    const filter = { ...everything, notYetSourced: true, ...over };

    for (const [locale, said] of [["en", messages], ["zh-Hans", zhHans]] as const) {
      for (const rows of [[aRequest("x", [asked()])], []]) {
        for (const suppressedMissed of [0, 1]) {
          const { unmount } = draw(rows, { filter, locale, total: 5, onList: 3, suppressedMissed });

          expect(screen.getAllByText(said.tenders.filter.notYetSourcedHint)).toHaveLength(1);
          if ("progress" in over) {
            expect(screen.getByText(said.tenders.progressHint.new)).toBeDefined();
          }
          unmount();
        }
      }
    }
  });

  it("count the finished too where they are drawn, or a search would find 0 and show 1", () => {
    const won = aRequest("won", [asked({ outcome: "won" })], { finishedAt: "2026-08-10T03:00:00Z" });

    draw([won], { filter: { ...landingFilter, text: "won" }, total: 9, onList: 4 });
    expect(screen.getByText("Mine · “won” · 1 of 9")).toBeDefined();
  });
});

describe("a list with nothing in it says which nothing it is", () => {
  const ways = () =>
    within(document.querySelector("main") ?? document.body)
      .getAllByRole("button")
      .map((way) => [way.textContent, way.getAttribute("href")]);

  it.each([
    ["nothing recorded yet", everything, 0, 0, "No client requests yet.", [["New client request", "/tenders/new"]]],
    [
      "all of it finished",
      landingFilter,
      5,
      0,
      "Nothing to do. Every client request here is finished.",
      [["Show everything", "/tenders?mine=0"]],
    ],
    ["none of it yours", landingFilter, 5, 3, "No open client request is yours.", [["Show everything", "/tenders?mine=0"]]],
    [
      "a filter that matches nothing",
      { ...everything, progress: ["quoted" as const] },
      5,
      3,
      "No client request matches these filters.",
      [["Show everything", "/tenders?mine=0"]],
    ],
    [
      "a search in everything",
      { ...everything, text: "zzz" },
      5,
      3,
      "No client request matches “zzz”. The search looks at the number, the client and what a client request is for.",
      [["Clear search", "/tenders?mine=0"]],
    ],
    [
      "a search inside a view",
      { ...landingFilter, text: "zzz" },
      5,
      3,
      "Nothing in this view matches “zzz”. The search looks at the number, the client and what a client request is for.",
      [
        ["Search everything", "/tenders?mine=0&q=zzz"],
        ["Clear search", "/tenders"],
      ],
    ],
  ] as [string, WorklistFilter, number, number, string, string[][]][])(
    "%s",
    (_case, filter, total, onList, says, leads) => {
      draw([], { filter, total, onList });

      expect(screen.getByText(says)).toBeDefined();
      expect(ways()).toEqual(leads);
    },
  );
});
