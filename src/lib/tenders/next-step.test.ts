import { describe, expect, it } from "vitest";

import {
  requestState,
  type StepItem,
  type StepReader,
  type StepRequest,
} from "./next-step";

/** Every state a client request can be in, for the Owner and for anybody else (ADR-0045). */

const today = "2026-08-10";
const owner: StepReader = { id: "mali", isOwner: true, priceSheet: "yes" };
const colleague: StepReader = { id: "anan", isOwner: false, priceSheet: "yes" };

let made = 0;

const item = (over: Partial<StepItem> = {}): StepItem => ({
  id: `item-${++made}`,
  outcome: null,
  finders: ["anan"],
  priced: false,
  noSupplier: false,
  ...over,
});

const priced = (over: Partial<StepItem> = {}) => item({ priced: true, ...over });
const chosen = (over: Partial<StepItem> = {}) => priced({ chosen: true, ...over });

const request = (items: StepItem[], over: Partial<StepRequest> = {}): StepRequest => ({
  submittedAt: null,
  internalQuoteDeadline: "2026-08-20",
  clientSubmissionDeadline: "2026-08-25",
  items,
  ...over,
});

const late = { internalQuoteDeadline: "2026-08-09" };
const missed = { ...late, clientSubmissionDeadline: "2026-08-09" };
const sent = { submittedAt: "2026-08-08T09:00:00Z" };
const read = (asked: StepRequest, reader = owner) => requestState(asked, reader, today);
const ids = (...items: StepItem[]) => items.map((entry) => entry.id);

describe("what a client request asks of its Owner", () => {
  it("asks for people while nobody has been asked", () => {
    const items = [item({ finders: [] }), item({ finders: [] })];

    expect(read(request(items))).toEqual({
      group: "needs_you",
      step: { kind: "ask", items: ids(...items), several: true },
      count: { priced: 0, total: 2 },
      due: { kind: "prices", late: false },
      ring: "new",
    });
  });

  it("asks for people for one Item alone where no other needs a price", () => {
    const alone = item({ finders: [] });
    const others = [priced(), item({ noSupplier: true }), item({ outcome: "cancelled" })];

    expect(read(request([alone, ...others])).step).toEqual({
      kind: "ask",
      items: ids(alone),
      several: false,
    });
  });

  it("asks for people for the Items without any, and is no longer new", () => {
    const alone = item({ finders: [] });
    const state = read(request([item(), alone]));

    expect(state.step).toEqual({ kind: "ask", items: ids(alone), several: true });
    expect(state.ring).toBe("open");
  });

  it("does not ask for people for an Item that has a price without them", () => {
    const state = read(request([priced({ finders: [] })]));

    expect(state.step.kind).toBe("choose");
    expect(state.ring).toBe("open");
  });

  it("asks for the prices the Owner is finding before anybody else's", () => {
    const own = item({ finders: ["mali", "wei"] });

    expect(read(request([item(), own])).step).toEqual({ kind: "add", items: ids(own) });
  });

  it("waits for the people who have not answered, each named once", () => {
    const items = [item(), item({ finders: ["wei", "anan"] }), priced({ finders: ["ploy"] })];
    const state = read(request(items));

    expect(state.group).toBe("waiting");
    expect(state.step).toEqual({
      kind: "wait",
      items: ids(items[0], items[1]),
      people: ["anan", "wei"],
    });
    expect(state.count).toEqual({ priced: 1, total: 3 });
  });

  it("asks for people for an Item whose only finder has left, before and after the day", () => {
    const members = new Set(["mali", "wei"]);
    const left = item();

    for (const over of [{}, late]) {
      const state = read(request([item({ finders: ["wei"] }), left], over), { ...owner, members });

      expect(state.group).toBe("needs_you");
      expect(state.step).toEqual({ kind: "ask", items: ids(left), several: true });
    }
    // Somebody was asked once, so it is not new.
    expect(read(request([left]), { ...owner, members }).ring).toBe("open");
    // What they answered before they left still counts.
    expect(read(request([priced()]), { ...owner, members }).step.kind).toBe("choose");
  });

  it("waits for the finder who is still here, and names nobody who has left", () => {
    const both = item({ finders: ["anan", "wei"] });
    const members = new Set(["mali", "wei"]);

    expect(read(request([both]), { ...owner, members }).step).toEqual({
      kind: "wait",
      items: ids(both),
      people: ["wei"],
    });
    expect(read(request([both], late), { ...owner, members }).step).toEqual({
      kind: "ask_again",
      items: ids(both),
      people: ["wei"],
    });
  });

  it("takes nobody to have left on a list of members that was not read", () => {
    expect(read(request([item()]), { ...owner, members: new Set() }).step.kind).toBe("wait");
  });

  it("is late the day after prices were needed, not on the day", () => {
    const due = read(request([item()], { internalQuoteDeadline: today }));

    expect(due.due).toEqual({ kind: "prices", late: false });
    expect(due.group).toBe("waiting");

    const gone = read(request([item()], late));

    expect(gone.due).toEqual({ kind: "prices", late: true });
    expect(gone.group).toBe("needs_you");
    expect(gone.step.kind).toBe("ask_again");
  });

  it("is late for nothing once every Item is answered, and counts to the client's date", () => {
    expect(read(request([priced(), item({ noSupplier: true })], late)).due).toEqual({
      kind: "client",
      late: false,
    });
  });

  it("asks for the choice once every price is in, for the Items without one", () => {
    const open = priced();
    const state = read(request([chosen(), open]));

    expect(state.group).toBe("needs_you");
    expect(state.step).toEqual({ kind: "choose", items: ids(open) });
    expect(state.ring).toBe("open");
  });

  it("asks for the choice before what to do about an Item nobody found", () => {
    const unfound = item({ noSupplier: true });

    expect(read(request([unfound, priced()])).step.kind).toBe("choose");
    expect(read(request([unfound, chosen()])).step).toEqual({
      kind: "no_supplier",
      items: ids(unfound),
    });
  });

  it("asks for the quotation when every price is chosen, and for a selling price first when there is none", () => {
    const [one, other] = [chosen(), chosen()];

    expect(read(request([one, other])).step).toEqual({
      kind: "price_sheet",
      unsold: ids(one, other),
    });

    // One is enough: the quotation leaves the other off, and says so.
    const state = read(request([chosen({ sold: true }), other]));

    expect(state.step).toEqual({ kind: "price_sheet", unsold: [] });
    expect(state.ring).toBe("chosen");
    expect(state.count).toEqual({ priced: 2, total: 2 });
    expect(state.due.kind).toBe("client");
  });

  it("sends nobody to a price sheet that is not there, or not known to be", () => {
    expect(read(request([chosen()]), { ...owner, priceSheet: "no" }).step).toEqual({
      kind: "chosen",
    });
    // Not known is not the same as not there: a price may be missing, so nobody is told to send.
    for (const items of [[chosen()], [chosen({ sold: true })]]) {
      expect(read(request(items), { ...owner, priceSheet: "unread" }).step).toEqual({
        kind: "unread",
      });
    }
  });

  it("says that nothing is ready while an Item of it is missing from what was read", () => {
    for (const priceSheet of ["yes", "no", "unread"] as const) {
      const reader = { ...owner, priceSheet };
      const missing = { incomplete: true };

      expect(read(request([chosen({ sold: true })], missing), reader).step.kind).toBe("unread");
      // The one missing may still be open, so the request is not finished either.
      expect(read(request([chosen({ outcome: "won" })], missing), reader)).toMatchObject({
        group: "needs_you",
        step: { kind: "unread" },
      });
      expect(
        read(request([chosen({ outcome: "won" })], { ...missing, ...sent }), reader),
      ).toMatchObject({ group: "with_client", step: { kind: "unread" } });
      expect(read(request([], {}), reader).step.kind).toBe("unread");
    }
  });

  it("wants a selling price for every Item the price sheet has a line for", () => {
    // The file leaves out what was not offered or was cancelled, and nothing else.
    for (const outcome of ["won", "lost"] as const) {
      const answered = chosen({ outcome });

      expect(read(request([answered, chosen()])).step).toMatchObject({
        kind: "price_sheet",
        unsold: expect.arrayContaining(ids(answered)),
      });
    }
    for (const outcome of ["no_bid", "cancelled"] as const) {
      const open = chosen();

      expect(read(request([item({ outcome }), open])).step).toEqual({
        kind: "price_sheet",
        unsold: ids(open),
      });
    }
  });

  it.each(["won", "lost"] as const)("sends nothing while an Item marked %s has no price", (outcome) => {
    for (const noSupplier of [false, true]) {
      const bare = item({ outcome, noSupplier });
      const items = [chosen({ sold: true }), bare];

      for (const priceSheet of ["yes", "no", "unread"] as const) {
        expect(read(request(items), { ...owner, priceSheet })).toMatchObject({
          group: "needs_you",
          step: { kind: "answered_unpriced", items: ids(bare) },
          count: { priced: 1, total: 2 },
          ring: "open",
        });
      }
    }
  });

  it("does not take an Item for chosen because the client has answered for it", () => {
    const won = priced({ outcome: "won" });
    const state = read(request([won, chosen({ sold: true })]));

    expect(state.step).toEqual({ kind: "choose", items: ids(won) });
    expect(state.ring).toBe("open");
    expect(read(request([chosen({ outcome: "won" }), chosen()])).ring).toBe("chosen");
  });

  it("asks for a choice only where there is a price that can be chosen", () => {
    const out = priced({ choosable: false });
    const open = priced({ choosable: true });

    expect(read(request([out, open])).step).toEqual({ kind: "choose", items: ids(open) });
    // With nothing else to choose, what is left is to reopen one or to find another.
    expect(read(request([out, chosen()]))).toMatchObject({
      group: "needs_you",
      step: { kind: "all_ruled_out", items: ids(out) },
      count: { priced: 2, total: 2 },
      ring: "open",
    });
    expect(read(request([out, item({ noSupplier: true })])).step.kind).toBe("all_ruled_out");
  });

  it("does not count an Item marked with an answer before the request is sent", () => {
    const state = read(request([chosen({ sold: true }), item({ outcome: "no_bid", finders: [] })]));

    expect(state.step.kind).toBe("price_sheet");
    expect(state.count).toEqual({ priced: 1, total: 1 });
  });

  it("is with the client once sent, whatever is missing, and is late for nothing", () => {
    const items = [priced({ outcome: "won" }), item(), priced()];

    expect(read(request(items, { ...missed, ...sent }))).toEqual({
      group: "with_client",
      step: { kind: "client", items: ids(items[1], items[2]), total: 3 },
      count: { priced: 2, total: 3 },
      due: { kind: "sent", late: false },
      ring: "sent",
    });
  });

  it("is missed when the client's date went by with nothing sent and nothing answered", () => {
    const state = read(request([chosen({ sold: true })], missed));

    expect(state.group).toBe("missed");
    expect(state.due).toEqual({ kind: "client", late: true });
    // What to do about it does not change, only how loudly.
    expect(state.step.kind).toBe("price_sheet");
    expect(
      read(request([chosen()], { ...missed, clientSubmissionDeadline: today })).group,
    ).toBe("needs_you");
  });

  it("is not missed once one of the client's answers is recorded", () => {
    expect(read(request([item(), item({ outcome: "lost" })], missed)).group).toBe("needs_you");
  });

  it("is finished with the last answer, sent or not, and says what was won", () => {
    const items = [
      priced({ outcome: "won" }),
      priced({ outcome: "lost" }),
      item({ outcome: "no_bid" }),
    ];

    for (const over of [sent, missed]) {
      expect(read(request(items, over))).toEqual({
        group: "finished",
        step: { kind: "result", outcome: "partial", won: 1, offered: 2 },
        count: { priced: 2, total: 2 },
        due: { kind: "finished", late: false },
        ring: "done",
      });
    }
  });

  it("is finished with nothing to count when every Item was cancelled", () => {
    const state = read(request([item({ outcome: "cancelled" }), item({ outcome: "cancelled" })]));

    expect(state.group).toBe("finished");
    expect(state.step).toMatchObject({ kind: "result", outcome: "cancelled", won: 0, offered: 0 });
    expect(state.count).toBeNull();
  });
});

describe("what a client request asks of somebody who does not own it", () => {
  it("asks for the prices they owe, and counts their Items alone", () => {
    const owed = item();
    const state = read(
      request([owed, priced(), item({ finders: ["wei"] }), item({ finders: [] })], late),
      colleague,
    );

    expect(state).toEqual({
      group: "needs_you",
      step: { kind: "add", items: ids(owed) },
      count: { priced: 1, total: 2 },
      due: { kind: "prices", late: true },
      ring: "open",
    });
  });

  it("asks nothing once they have answered, whether with a price or without", () => {
    const state = read(request([priced(), item({ noSupplier: true })], late), colleague);

    expect(state.group).toBe("waiting");
    expect(state.step).toEqual({ kind: "owner" });
    expect(state.due).toEqual({ kind: "client", late: false });
  });

  it("neither counts nor asks anything of somebody finding no price for it", () => {
    const state = read(request([item({ finders: ["wei"] })], late), colleague);

    expect(state).toMatchObject({
      group: "waiting",
      step: { kind: "owner" },
      count: null,
      due: { late: false },
      ring: "none",
    });
  });

  it("never asks them to choose, ask, make the sheet, or record the client's answer", () => {
    const states = [
      request([priced()]),
      request([item({ finders: [] })]),
      request([priced()], sent),
      request([priced({ outcome: "won" })], sent),
    ];

    for (const asked of states) expect(read(asked, colleague).step).toEqual({ kind: "owner" });
  });

  it("is nobody's when the reader is not known", () => {
    expect(read(request([item()]), { id: null, isOwner: false, priceSheet: "yes" })).toMatchObject({
      step: { kind: "owner" },
      count: null,
    });
  });
});

it("puts every client request in one group, over every combination there is", () => {
  const dates = ["2026-08-05", today, "2026-08-14"];
  const outcomes = [null, "won", "lost", "no_bid", "cancelled"] as const;
  const seen = new Set<string>();

  for (const internalQuoteDeadline of dates)
    for (const clientSubmissionDeadline of dates)
      for (const submittedAt of [null, sent.submittedAt])
        for (const first of outcomes)
          for (const second of outcomes)
            for (const answer of [{}, { priced: true }, { noSupplier: true }])
              for (const reader of [owner, colleague]) {
                const items = [item({ outcome: first, ...answer }), item({ outcome: second })];
                const dates = { internalQuoteDeadline, clientSubmissionDeadline, submittedAt };
                const { group, step, due } = read(request(items, dates), reader);
                const decided = first !== null && second !== null;
                const where = JSON.stringify({ items, dates, reader });

                seen.add(group);
                // The one way off the open list is the last answer.
                expect(group === "finished", where).toBe(decided);
                expect(group === "with_client", where).toBe(!decided && submittedAt !== null);
                expect(group === "missed", where).toBe(
                  submittedAt === null &&
                    first === null &&
                    second === null &&
                    clientSubmissionDeadline < today,
                );
                // Red is for a day gone by with the reader's part of the work undone.
                if (due.late) expect(["missed", "needs_you"], where).toContain(group);
                if (!reader.isOwner) expect(["add", "owner"], where).toContain(step.kind);
              }

  expect(seen.size).toBe(5);
});

it("tells nobody to send before every Item on offer has a chosen price, over every combination", () => {
  const outcomes = [null, "won", "lost", "no_bid", "cancelled"] as const;
  const answers = [{}, { noSupplier: true }, { priced: true }, { priced: true, choosable: false }, { priced: true, chosen: true }];
  const seen = new Set<string>();

  for (const first of outcomes)
    for (const second of outcomes)
      for (const one of answers)
        for (const two of answers)
          for (const priceSheet of ["yes", "no"] as const) {
            const items = [item({ outcome: first, ...one }), item({ outcome: second, ...two })];
            const { step } = read(request(items), { ...owner, priceSheet });

            if (step.kind !== "price_sheet" && step.kind !== "chosen") continue;
            seen.add(step.kind);
            for (const { outcome, chosen } of items) {
              if (outcome !== "no_bid" && outcome !== "cancelled") {
                expect(chosen, JSON.stringify(items)).toBe(true);
              }
            }
          }

  expect(seen).toEqual(new Set(["price_sheet", "chosen"]));
});
