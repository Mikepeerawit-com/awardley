import { afterEach, afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { signIn } from "@/lib/auth/session";
import { selectQuote, setSellingPrice } from "@/lib/comparison/sheet";
import { respondingRates } from "@/lib/fx/rate-stub";
import { listMembers } from "@/lib/org/members";
import { createQuote, recordNoSupplierFound, ruleOutQuote } from "@/lib/quotes/quotes";
import { createServiceClient } from "@/lib/supabase/service-client";
import {
  memoryCookieStore,
  type SessionCookieStore,
} from "@/lib/supabase/session-client";

import {
  addAssignee,
  createTender,
  getTender,
  recordSubmission,
  removeAssignee,
  setItemOutcome,
  type TenderFields,
  type TenderItemFields,
} from "./tenders";
import { requestGroups, type RequestGroup } from "./next-step";
import { finishedShown, listWorklist } from "./worklist";
import { everything, landingFilter } from "./worklist-filter";

/**
 * The worklist, read the way the screen reads it: through the session client, against
 * the real local Postgres.
 *
 * `progress.test.ts` holds the rules as arithmetic. What is left here is the half that
 * does not survive being lifted out of the database — that a Quote *row*, a No Supplier
 * Found *row* and an Outcome *column* are what the groups are actually derived from, and
 * that deleting the row takes the derivation back with it. Derive-on-read is the whole
 * design (ADR-0001), so the thing worth asserting is that the read really does derive.
 *
 * Every date here is placed around one fixed `today`, which is passed in rather than
 * read: the clock belongs to the request boundary (ADR-0010), and a suite that asked the
 * wall clock what day it was would rot on a particular Tuesday.
 */

const password = "correct-horse-battery-staple";
const run = crypto.randomUUID().slice(0, 8);

/** The day every Tender below is placed around. Never `new Date()`. */
const today = "2026-08-10";

const service = createServiceClient();

const owner = { id: "", email: `worklist-owner-${run}@example.test` };
const colleague = { id: "", email: `worklist-colleague-${run}@example.test` };
const outsider = { id: "", email: `worklist-outsider-${run}@example.test` };

let orgId = "";
let otherOrgId = "";

async function signedInAs(email: string): Promise<SessionCookieStore> {
  const store = memoryCookieStore();
  const result = await signIn({ email, password }, store);

  if (!result.ok) throw new Error(`could not sign in as ${email}`);

  return store;
}

async function createOrg(name: string): Promise<string> {
  // On the uncapped tier, because nothing in this file is about the plan and every
  // fixture below holds several open Tenders at once: a new org defaults to `free`, which
  // allows one (ADR-0040). The seeded row is *referenced* and never written — `paid` is
  // read by every suite running beside this one.
  const { data, error } = await service
    .from("orgs")
    .insert({ name, plan_id: "paid" })
    .select("id")
    .single();

  if (error) throw error;

  return data.id;
}

async function createMember(org: string, who: { id: string; email: string }) {
  const { data, error } = await service.auth.admin.createUser({
    email: who.email,
    password,
    email_confirm: true,
  });

  if (error) throw error;

  who.id = data.user.id;

  const { error: profileError } = await service
    .from("users")
    .insert({ id: who.id, active_org_id: org, name: who.email, email: who.email });

  if (profileError) throw profileError;

  const { error: membershipError } = await service
    .from("memberships")
    .insert({ user_id: who.id, org_id: org });

  if (membershipError) throw membershipError;
}

type TenderShape = Partial<TenderFields> & { items?: TenderItemFields[] };

const anItem = (productName = "Nitrile gloves"): TenderItemFields => ({
  productName,
  description: null,
  quantity: 500,
  unit: "box of 50",
});

/**
 * A Tender, with the Owner enrolled as an Assignee so that Quotes can be entered on it.
 * Returns its Items in order, because everything interesting here is done to one of them.
 */
async function aTender(
  shape: TenderShape = {},
): Promise<{ id: string; itemIds: string[] }> {
  const store = await signedInAs(owner.email);
  const result = await createTender(
    {
      clientName: "Bangkok General Hospital",
      title: "Surgical consumables Q3",
      dateReceived: "2026-08-01",
      internalQuoteDeadline: "2026-08-25",
      clientSubmissionDeadline: "2026-09-01",
      expectedDecisionDate: null,
      ownerUserId: owner.id,
      notes: null,
      items: [anItem()],
      ...shape,
    },
    store,
  );

  if (!result.ok) throw new Error(`could not create a Tender: ${result.reason}`);

  const tender = await getTender(result.tenderId, orgId, store);

  // On every Item, the competing shape: a Tender-level enrolment stopped existing with
  // ADR-0033, and what these tests need is only that the Owner is working the Tender.
  for (const item of tender!.items) {
    const assigned = await addAssignee(
      { tenderItemId: item.id, userId: owner.id },
      store,
    );

    if (!assigned.ok) throw new Error(`could not enrol the Owner: ${assigned.reason}`);
  }

  return { id: result.tenderId, itemIds: tender!.items.map((item) => item.id) };
}

/** One supplier's price on an Item, through the real write path with a stubbed rate. */
async function aQuote(
  tenderItemId: string,
  supplierName = "Ace Medical",
  by = owner,
): Promise<string> {
  const result = await createQuote(
    {
      tenderItemId,
      supplierName,
      unitPrice: 125.5,
      currency: "THB",
      quotedUnit: "box of 50",
      leadTimeDays: 14,
      matchType: "exact",
      alternativeProductName: null,
      detailNotes: null,
      quotedAt: "2026-08-05",
    },
    await signedInAs(by.email),
    respondingRates(1),
  );

  if (!result.ok) throw new Error(`could not enter a Quote: ${result.reason}`);

  return result.quoteId;
}

/** The worklist's groups as somebody sees them, the Owner unless said otherwise. */
async function worklist(as = owner) {
  const list = await listWorklist(today, orgId, await signedInAs(as.email), {
    viewerId: as.id,
    priceSheet: "yes",
  });

  return list.sections;
}

/** Which group a Tender landed in, or null when the list does not carry it at all. */
async function groupOf(tenderId: string, as = owner): Promise<RequestGroup | null> {
  const sections = await worklist(as);
  const found = sections
    .filter((section) => section.tenders.some((tender) => tender.id === tenderId))
    .map((section) => section.group);

  // Not a convenience: appearing twice is the failure the group order exists to prevent,
  // and a helper that returned the first match would hide it from every test below.
  expect(found.length).toBeLessThanOrEqual(1);

  return found[0] ?? null;
}

beforeAll(async () => {
  orgId = await createOrg(`Worklist ${run}`);
  otherOrgId = await createOrg(`Worklist other ${run}`);

  await createMember(orgId, owner);
  await createMember(orgId, colleague);
  await createMember(otherOrgId, outsider);
});

afterEach(async () => {
  await service.from("tenders").delete().in("org_id", [orgId, otherOrgId]);
  await service.from("suppliers").delete().in("org_id", [orgId, otherOrgId]);
});

afterAll(async () => {
  const memberIds = [owner.id, colleague.id, outsider.id].filter(Boolean);

  await service.from("users").delete().in("id", memberIds);

  for (const id of memberIds) {
    await service.auth.admin.deleteUser(id);
  }

  await service.from("orgs").delete().in("id", [orgId, otherOrgId]);
});

describe("listWorklist", () => {
  it("returns all five groups in order, empty ones included", async () => {
    // Empty ones too: the order is this function's decision, and a screen that had to
    // reassemble it from whatever came back could get it wrong. Drawing or skipping an
    // empty group is the screen's business, not the assembly's.
    const sections = await worklist();

    expect(sections.map((section) => section.group)).toEqual([...requestGroups]);
    expect(sections.every((section) => section.tenders.length === 0)).toBe(true);
  });

  it("puts every Tender in exactly one group, and sorts each by the date it states", async () => {
    // Staged at once: every group below is decided by dates and rows, never by the order
    // they arrived in, and one after another this was the slowest test in the repo (#105).
    const [missed, late, later, soon, sent, sentLater] = await Promise.all([
      aTender({
        internalQuoteDeadline: "2026-08-01",
        clientSubmissionDeadline: "2026-08-05",
      }),
      aTender({ internalQuoteDeadline: "2026-08-05", clientSubmissionDeadline: "2026-09-20" }),
      aTender({ internalQuoteDeadline: "2026-08-28", clientSubmissionDeadline: "2026-08-29" }),
      aTender({ internalQuoteDeadline: "2026-08-20", clientSubmissionDeadline: "2026-09-05" }),
      aTender(),
      aTender(),
    ]);
    const store = await signedInAs(owner.email);

    await recordSubmission(
      { tenderId: sent.id, submittedAt: new Date("2026-08-08T09:00:00Z") },
      store,
    );
    await recordSubmission(
      { tenderId: sentLater.id, submittedAt: new Date("2026-08-09T09:00:00Z") },
      store,
    );

    const sections = await worklist();

    expect(sections.map((section) => section.tenders.map((row) => row.id))).toEqual([
      [missed.id],
      // By the day the prices are needed, which is the day the row states. The client's
      // days run the other way, so the order the rows are read in would be the wrong one.
      [late.id, soon.id, later.id],
      [],
      // The last one sent is the first one read.
      [sentLater.id, sent.id],
      [],
    ]);
  });

  it("breaks a tie on the date it states with the other one", async () => {
    // Two Tenders whose prices are needed on the same day, which the date the list sorts on
    // cannot order. Created in the *opposite* order to the one asserted, so that insert
    // order — what an untiebroken read of a fresh heap hands back — is the wrong answer
    // rather than accidentally the right one. Take the tiebreaker back out of
    // `listTenders` and this was watched go red, every run — which is the point of
    // asserting a tie rather than inheriting one (ADR-0016). The `id` key behind this
    // one is the next test's question.
    const later = await aTender({
      internalQuoteDeadline: "2026-08-20",
      clientSubmissionDeadline: "2026-09-12",
    });
    const sooner = await aTender({
      internalQuoteDeadline: "2026-08-20",
      clientSubmissionDeadline: "2026-09-10",
    });

    const grouped = (await worklist()).filter((section) => section.tenders.length > 0);

    // Both ask the Owner for a price, so they share a group and what is read below is the order *within*
    // a list — not the order of the groups around it, which would answer by accident.
    expect(grouped).toHaveLength(1);
    expect(grouped[0].tenders.map((row) => row.id)).toEqual([sooner.id, later.id]);
  });

  it("falls back to `id` when both deadlines match, so a list of twins holds still", async () => {
    // Five Tenders alike in both dates, where neither key can say anything and `id` is
    // all that is left. Five rather than two because a uuid is random: with two, insert
    // order agrees with `id` order half the time and pulling the key out would be a coin
    // toss rather than a red — the very fault this issue is about, rebuilt inside its own
    // check. With five the heap has one arrangement in 120 that would let it pass, and
    // pulling the key out was watched go red (ADR-0016).
    //
    // Built all at once: five sequential `aTender` calls are five sign-ins and five
    // writes end to end, which measured 4577 ms of vitest's 5000 ms in a full parallel
    // run — a test one slow round trip from failing on the clock rather than on the
    // ordering it is about (#105). Nothing here wants a known insert order, unlike the
    // tie test above: what is asserted is ascending `id`, which the ids answer for
    // themselves however they arrived.
    const twins = await Promise.all(
      Array.from({ length: 5 }, () =>
        aTender({
          internalQuoteDeadline: "2026-08-22",
          clientSubmissionDeadline: "2026-09-12",
        }),
      ),
    );

    const grouped = (await worklist()).filter((section) => section.tenders.length > 0);

    expect(grouped).toHaveLength(1);
    // Postgres orders `uuid` bytewise, which for the lowercase hex it hands back is the
    // same order a plain string sort gives — so this is the spec's ascending `id`, not a
    // second copy of the query's reasoning.
    expect(grouped[0].tenders.map((row) => row.id)).toEqual(
      twins.map((twin) => twin.id).sort(),
    );
  });

  it("says when a price is late, and takes the red back once somebody has answered", async () => {
    const { id, itemIds } = await aTender({ internalQuoteDeadline: "2026-08-05" });

    expect((await groupRow(id)).state.due).toEqual({ kind: "prices", late: true });
    expect((await groupRow(id)).notYetSourced).toBe(1);

    const recorded = await recordNoSupplierFound(
      { tenderItemId: itemIds[0], note: "Nobody stocks this size." },
      await signedInAs(owner.email),
    );

    expect(recorded.ok).toBe(true);
    // They answered, so the nag stops, where counting "Items with no Quote" would go on.
    expect((await groupRow(id)).state).toMatchObject({
      step: { kind: "no_supplier", items: itemIds },
      due: { kind: "client", late: false },
    });
    expect((await groupRow(id)).notYetSourced).toBe(0);
  });

  it("walks the Owner's next step from asking to making the price sheet", async () => {
    const { id, itemIds } = await aTender();
    const store = await signedInAs(owner.email);
    const step = async () => (await groupRow(id)).state.step;
    const [tenderItemId] = itemIds;

    await removeAssignee({ tenderItemId, userId: owner.id }, store);
    expect(await step()).toEqual({ kind: "ask", items: itemIds, several: itemIds.length > 1 });

    await addAssignee({ tenderItemId, userId: colleague.id }, store);
    expect(await step()).toEqual({ kind: "wait", items: itemIds, people: [colleague.id] });

    const quoteId = await aQuote(tenderItemId, "Ace Medical", colleague);
    expect(await step()).toEqual({ kind: "choose", items: itemIds });

    await selectQuote({ tenderItemId, quoteId }, store);
    expect(await step()).toEqual({ kind: "price_sheet", unsold: itemIds });

    await setSellingPrice({ tenderItemId, sellingPricePerUnit: 200 }, store);
    expect(await step()).toEqual({ kind: "price_sheet", unsold: [] });

    // On a plan without a sheet nobody is told to make one, and where the plan is not known
    // nobody is told that the prices can go out either.
    for (const [priceSheet, kind] of [["no", "chosen"], [undefined, "unread"]] as const) {
      const plain = await listWorklist(today, orgId, store, { viewerId: owner.id, priceSheet });

      expect(plain.sections.flatMap((section) => section.tenders)[0].state.step).toEqual({ kind });
    }
  }, 30_000);

  it("asks for somebody new once the only person asked has left the company", async () => {
    const leaver = { id: "", email: `worklist-leaver-${run}@example.test` };
    const store = await signedInAs(owner.email);

    await createMember(orgId, leaver);

    const tender = await aTender({
      items: [anItem(), anItem("Gauze")],
      internalQuoteDeadline: "2026-08-09",
    });
    const [alone, shared] = tender.itemIds;

    for (const [tenderItemId, userId] of [
      [alone, leaver.id],
      [shared, leaver.id],
      [shared, colleague.id],
    ]) {
      expect((await addAssignee({ tenderItemId, userId }, store)).ok).toBe(true);
    }
    for (const tenderItemId of tender.itemIds) {
      expect((await removeAssignee({ tenderItemId, userId: owner.id }, store)).ok).toBe(true);
    }

    const state = async () => {
      const { sections } = await listWorklist(today, orgId, store, {
        viewerId: owner.id,
        members: await listMembers(orgId),
      });

      return sections.flatMap(({ tenders }) => tenders).find(({ id }) => id === tender.id)!.state;
    };

    expect((await state()).step).toMatchObject({ kind: "ask_again", items: tender.itemIds });

    const { error } = await service
      .from("memberships")
      .update({ disabled_at: "2026-08-08T00:00:00Z" })
      .eq("user_id", leaver.id);

    expect(error).toBeNull();
    expect(await state()).toMatchObject({
      group: "needs_you",
      step: { kind: "ask", items: [alone] },
    });

    // With somebody new on the first, both wait for who is still here.
    await addAssignee({ tenderItemId: alone, userId: colleague.id }, store);
    expect((await state()).step).toEqual({
      kind: "ask_again",
      items: tender.itemIds,
      people: [colleague.id],
    });
  });

  it("tells somebody who is not the Owner nothing a colleague's price would change", async () => {
    // The Owner and the colleague each hold one Item; the colleague watches the Owner's.
    const { id, itemIds } = await aTender({
      internalQuoteDeadline: "2026-08-05",
      items: [anItem(), anItem("Surgical masks")],
    });
    const store = await signedInAs(owner.email);

    await addAssignee({ tenderItemId: itemIds[1], userId: colleague.id }, store);
    const drawn = async () => {
      const { state, finishedAt } = await groupRow(id, colleague);

      return { state, finishedAt };
    };
    const before = await drawn();

    expect(before).toMatchObject({
      state: {
        step: { kind: "add", items: [itemIds[1]] },
        count: { priced: 0, total: 1 },
        due: { kind: "prices", late: true },
        group: "needs_you",
      },
    });

    // A price on the Item they do not hold, a price of somebody else's on the one they do,
    // and the Owner's choice. The row holds still through all three.
    await aQuote(itemIds[0]);
    const quoteId = await aQuote(itemIds[1]);
    await selectQuote({ tenderItemId: itemIds[1], quoteId }, store);

    expect(await drawn()).toEqual(before);

    await aQuote(itemIds[1], "Bangkok Medical", colleague);

    expect((await drawn()).state).toMatchObject({
      group: "waiting",
      step: { kind: "owner" },
      count: { priced: 1, total: 1 },
    });
  });

  it("lets no filter tell somebody who is not the Owner of a colleague's price", async () => {
    const { id, itemIds } = await aTender({ items: [anItem(), anItem("Surgical masks")] });
    const store = await signedInAs(owner.email);
    const theirs = await signedInAs(colleague.email);

    await addAssignee({ tenderItemId: itemIds[1], userId: colleague.id }, store);

    /** Whether each filter keeps it, and what the screen counts beside it. */
    const kept = async (as: { id: string }, with_: SessionCookieStore) =>
      Object.fromEntries(
        await Promise.all(
          Object.entries({
            new: { progress: ["new"] },
            sourcing: { progress: ["sourcing"] },
            quoted: { progress: ["quoted"] },
            needsPrices: { notYetSourced: true },
          } satisfies Record<string, Partial<typeof everything>>).map(async ([name, over]) => {
            const list = await listWorklist(today, orgId, with_, {
              filter: { ...everything, ...over } as typeof everything,
              viewerId: as.id,
            });
            const drawn = list.sections.flatMap((section) => section.tenders);

            expect([list.matched, list.onList]).toEqual([drawn.length, 1]);

            return [name, drawn.some((row) => row.id === id)];
          }),
        ),
      );
    const owes = { new: true, sourcing: false, quoted: false, needsPrices: true };

    expect(await kept(colleague, theirs)).toEqual(owes);

    await aQuote(itemIds[0]);
    await aQuote(itemIds[1]);

    // The Owner's list moves with the two prices, and the colleague's does not.
    expect(await kept(owner, store)).toEqual({ ...owes, new: false, quoted: true, needsPrices: false });
    expect(await kept(colleague, theirs)).toEqual(owes);

    // Their own does move it.
    await aQuote(itemIds[1], "Bangkok Medical", colleague);
    expect(await kept(colleague, theirs)).toEqual({
      ...owes,
      new: false,
      quoted: true,
      needsPrices: false,
    });
  });

  it("asks for no choice where every price is Ruled Out", async () => {
    const { id, itemIds } = await aTender({ items: [anItem(), anItem("Surgical masks")] });
    const store = await signedInAs(owner.email);
    const step = async () => (await groupRow(id)).state.step;
    const out = await aQuote(itemIds[0]);
    const standing = await aQuote(itemIds[1]);

    expect(await step()).toEqual({ kind: "choose", items: itemIds });

    expect((await ruleOutQuote({ quoteId: out, ruledOutAt: new Date("2026-08-09T09:00:00Z") }, store)).ok).toBe(true);
    expect(await step()).toEqual({ kind: "choose", items: [itemIds[1]] });

    await selectQuote({ tenderItemId: itemIds[1], quoteId: standing }, store);
    expect(await step()).toEqual({ kind: "all_ruled_out", items: [itemIds[0]] });

    // A second price beside the one ruled out is one to choose.
    await aQuote(itemIds[0], "Bangkok Medical");
    expect(await step()).toEqual({ kind: "choose", items: [itemIds[0]] });
  });

  it("derives Progress from the Quote rows, and takes it back when they go", async () => {
    // The regression ADR-0001 promises: nothing transitions, so nothing has to be
    // untransitioned. Deleting the row is the whole of it.
    const { id, itemIds } = await aTender({ items: [anItem(), anItem("Surgical masks")] });

    expect((await groupRow(id)).progress).toBe("new");

    const first = await aQuote(itemIds[0]);

    expect((await groupRow(id)).progress).toBe("sourcing");

    await aQuote(itemIds[1]);

    expect((await groupRow(id)).progress).toBe("quoted");

    await service.from("quotes").delete().eq("id", first);

    expect((await groupRow(id)).progress).toBe("sourcing");
  });

  it("does not let an Item marked no_bid hold Progress at sourcing", async () => {
    const { id, itemIds } = await aTender({ items: [anItem(), anItem("Surgical masks")] });
    const store = await signedInAs(owner.email);

    await aQuote(itemIds[0]);
    await setItemOutcome(
      { itemId: itemIds[1], outcome: "no_bid", decidedAt: new Date("2026-08-09T09:00:00Z") },
      store,
    );

    expect((await groupRow(id)).progress).toBe("quoted");
  });

  it("reads Progress as submitted the moment the Bid is recorded as sent", async () => {
    const { id } = await aTender();

    await recordSubmission(
      { tenderId: id, submittedAt: new Date("2026-08-09T09:00:00Z") },
      await signedInAs(owner.email),
    );

    expect((await groupRow(id)).progress).toBe("submitted");
  });

  it("pins a Submission Missed Tender above the rest until an Outcome is recorded", async () => {
    // No column implies Submission Missed — it is the *absence* of `submitted_at` — so
    // "everything else" has to exclude it explicitly or the fatal case hides in the pile.
    const { id, itemIds } = await aTender({
      internalQuoteDeadline: "2026-08-01",
      clientSubmissionDeadline: "2026-08-05",
    });

    expect(await groupOf(id)).toBe("missed");

    await setItemOutcome(
      { itemId: itemIds[0], outcome: "lost", decidedAt: new Date("2026-08-11T09:00:00Z") },
      await signedInAs(owner.email),
    );

    // It leaves when an Outcome is recorded, and not before.
    expect(await groupOf(id)).toBe("finished");
  });

  it("puts a written-off Tender with the finished, and draws those in Everything alone", async () => {
    const { id, itemIds } = await aTender();
    const store = await signedInAs(owner.email);
    const drawn = async (filter: Partial<typeof everything>) => {
      const list = await listWorklist(today, orgId, store, {
        filter: { ...everything, ...filter },
        viewerId: owner.id,
      });

      // Finished is not work, whichever way it is looked at.
      expect([list.onList, list.matched]).toEqual([0, 0]);

      return list.sections.flatMap((section) => section.tenders).map((row) => row.id);
    };

    await setItemOutcome(
      { itemId: itemIds[0], outcome: "no_bid", decidedAt: new Date("2026-08-09T09:00:00Z") },
      store,
    );

    expect(await groupOf(id)).toBe("finished");
    expect((await groupRow(id)).finishedAt).toMatch(/^2026-08-09T09:00/);
    expect(await drawn({})).toEqual([id]);
    expect(await drawn(landingFilter)).toEqual([]);
    expect(await drawn({ ...landingFilter, text: "bangkok" })).toEqual([id]);
    expect(await drawn({ progress: ["new"] })).toEqual([]);
    expect(await drawn({ notYetSourced: true })).toEqual([]);
  });

  it("asks nothing about the prices of a finished Tender it does not draw", async () => {
    const [open, finished] = [await aTender(), await aTender()];
    const store = await signedInAs(owner.email);

    await aQuote(open.itemIds[0]);
    await setItemOutcome(
      { itemId: finished.itemIds[0], outcome: "won", decidedAt: new Date("2026-08-09T09:00:00Z") },
      store,
    );

    const askedAbout = async (filter: typeof everything, reader: typeof owner) => {
      const sent = vi.spyOn(globalThis, "fetch");

      try {
        await listWorklist(today, orgId, await signedInAs(reader.email), {
          filter,
          viewerId: reader.id,
        });

        const calls = sent.mock.calls.map(
          ([input, init]) => `${input instanceof Request ? input.url : input} ${init?.body ?? ""}`,
        );

        // The two questions about answers: who was Quoted, and who found no supplier.
        return [/items_with_quotes|\/quotes\?/, /no_supplier_found/].map((question) =>
          calls.filter((call) => question.test(call)).join("\n"),
        );
      } finally {
        sent.mockRestore();
      }
    };

    await addAssignee({ tenderItemId: open.itemIds[0], userId: colleague.id }, store);
    await addAssignee({ tenderItemId: finished.itemIds[0], userId: colleague.id }, store);

    for (const reader of [owner, colleague]) {
      for (const calls of await askedAbout(landingFilter, reader)) {
        expect(calls).toContain(open.itemIds[0]);
        expect(calls).not.toContain(finished.itemIds[0]);
      }

      // Everything draws it, so there both are asked about it.
      for (const calls of await askedAbout(everything, reader)) {
        expect(calls).toContain(finished.itemIds[0]);
      }
    }
  });

  it("draws the latest finished Tenders, and says how many there are", async () => {
    const all = Array.from({ length: finishedShown + 1 }, (_, index) => ({
      ...{ id: crypto.randomUUID(), org_id: orgId, owner_user_id: owner.id },
      ...{ reference: `T-9${String(index).padStart(3, "0")}`, client_name: "Siam Harbor" },
      ...{ title: "Gloves", date_received: "2026-08-01", reporting_currency: "THB" },
      ...{ internal_quote_deadline: "2026-08-25", client_submission_deadline: "2026-09-01" },
    }));

    await service.from("tenders").insert(all).throwOnError();
    await service
      .from("tender_items")
      .insert(
        all.map(({ id }, index) => ({
          ...{ org_id: orgId, tender_id: id, ordinal: 0, product_name: "Gloves", quantity: 1 },
          ...{ unit: "piece", outcome: "lost" },
          outcome_at: new Date(Date.UTC(2026, 6, 1, index)).toISOString(),
        })),
      )
      .throwOnError();

    const finished = (await worklist()).find((section) => section.group === "finished")!;

    expect(finished.total).toBe(all.length);
    expect(finished.tenders.map((row) => row.id)).toEqual(
      all.slice(1).reverse().map((row) => row.id),
    );
  });

  it("takes the latest by the day they were finished, whoever owns them", async () => {
    // Sent long ago and answered last, against fifty sent later and answered before it.
    const all = Array.from({ length: finishedShown + 1 }, (_, index) => ({
      id: crypto.randomUUID(),
      org_id: orgId,
      owner_user_id: index % 2 === 0 ? owner.id : colleague.id,
      reference: `T-8${String(index).padStart(3, "0")}`,
      client_name: "Siam Harbor",
      title: "Gloves",
      date_received: "2026-05-01",
      reporting_currency: "THB",
      internal_quote_deadline: "2026-05-25",
      client_submission_deadline: "2026-06-01",
      submitted_at: new Date(Date.UTC(2026, 5, 1, finishedShown - index)).toISOString(),
    }));

    await service.from("tenders").insert(all).throwOnError();
    await service
      .from("tender_items")
      .insert(
        all.map(({ id }, index) => ({
          org_id: orgId,
          tender_id: id,
          ordinal: 0,
          product_name: "Gloves",
          quantity: 1,
          unit: "piece",
          outcome: "lost",
          outcome_at: new Date(Date.UTC(2026, 6, 1, index)).toISOString(),
        })),
      )
      .throwOnError();

    for (const reader of [owner, colleague]) {
      const finished = (await worklist(reader)).find((section) => section.group === "finished")!;

      expect(finished.tenders.map((row) => row.id)).toEqual(
        all.slice(1).reverse().map((row) => row.id),
      );
      // The day itself is still said to the Owner alone.
      expect(finished.tenders.every((row) => (row.finishedAt !== null) === row.isOwner)).toBe(true);
      expect(new Set(finished.tenders.map((row) => row.isOwner)).size).toBe(2);
    }
  });

  it("carries what a row shows: the reference, the Owner's name and the Item count", async () => {
    const { id } = await aTender({ items: [anItem(), anItem("Surgical masks")] });
    const row = await groupRow(id);

    expect(row).toMatchObject({
      clientName: "Bangkok General Hospital",
      title: "Surgical consumables Q3",
      ownerName: owner.email,
      itemCount: 2,
    });
    expect(row.reference).toMatch(/^T-\d+$/);
  });

  it("counts the Tenders it left off the list, so an empty one can say which empty it is", async () => {
    // "Nothing recorded yet" and "everything is finished" are the same empty list and
    // must not read as the same sentence.
    const { id, itemIds } = await aTender();

    await setItemOutcome(
      { itemId: itemIds[0], outcome: "won", decidedAt: new Date("2026-08-09T09:00:00Z") },
      await signedInAs(owner.email),
    );

    const list = await listWorklist(today, orgId, await signedInAs(owner.email));

    expect(await groupOf(id)).toBe("finished");
    expect(list.onList).toBe(0);
    expect(list.total).toBe(1);
  });

  it("counts the missed submissions a filter hid, and puts them back on request", async () => {
    // ADR-0007 calls Submission Missed the failure the product exists to prevent, and
    // ADR-0025 refuses to let a filter bury it *silently*. Both halves are asserted here
    // because the second is meaningless without the first.
    const { id } = await aTender({
      internalQuoteDeadline: "2026-08-01",
      clientSubmissionDeadline: "2026-08-05",
    });
    const store = await signedInAs(owner.email);
    const carries = (list: Awaited<ReturnType<typeof listWorklist>>) =>
      list.sections.flatMap((section) => section.tenders).some((row) => row.id === id);

    // A filter nothing on this list satisfies, so the missed submission is dropped like
    // any other row rather than exempted from the filter it does not match.
    const hidden = { ...everything, text: "no such client" };

    expect(carries(await listWorklist(today, orgId, store, { filter: hidden }))).toBe(false);
    expect((await listWorklist(today, orgId, store, { filter: hidden })).suppressedMissed).toBe(1);

    // The reveal puts back exactly what it counted, and nothing it did not: the search
    // text still holds, so this is not a second Clear wearing a different label.
    const revealed = await listWorklist(today, orgId, store, {
      filter: { ...hidden, revealMissed: true },
    });

    expect(carries(revealed)).toBe(true);
    // Still counted, because the notice has to keep saying why a row nothing matched is
    // on screen — and because the control that turns the reveal off lives in it.
    expect(revealed.suppressedMissed).toBe(1);
    // And still not `matched`, which means *survived the filter*. "1 of 1" beside a row
    // the filter rejected would be the screen lying about its own arithmetic.
    expect(revealed.matched).toBe(0);
  });

  it("shows another org nothing, and a stranger nothing at all", async () => {
    await aTender();

    const theirs = await listWorklist(today, orgId, await signedInAs(outsider.email));
    const nobodys = await listWorklist(today, orgId, memoryCookieStore());

    expect(theirs.sections.flatMap((section) => section.tenders)).toEqual([]);
    expect(theirs.total).toBe(0);
    expect(nobodys.sections.flatMap((section) => section.tenders)).toEqual([]);
  });
});

/** The one row a test is about, wherever the list put it. */
async function groupRow(tenderId: string, as = owner) {
  const sections = await worklist(as);
  const row = sections
    .flatMap((section) => section.tenders)
    .find((tender) => tender.id === tenderId);

  if (!row) throw new Error("the worklist does not carry that Tender");

  return row;
}
