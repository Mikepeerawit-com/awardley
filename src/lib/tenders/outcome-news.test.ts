import postgres from "postgres";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { signIn } from "@/lib/auth/session";
import { respondingRates } from "@/lib/fx/rate-stub";
import { createQuote } from "@/lib/quotes/quotes";
import { selectQuote } from "@/lib/comparison/sheet";
import { createServiceClient } from "@/lib/supabase/service-client";
import {
  memoryCookieStore,
  type SessionCookieStore,
} from "@/lib/supabase/session-client";
import { recordingEmail, type EmailStub } from "@/lib/email/email-stub";
import { recordingRobot, type RobotStub } from "@/lib/wecom/robot-stub";

import { shortNames } from "@/lib/org/short-names";

import { pricesThatGo } from "./goes-with-item";
import { lossesMark } from "./losses";
import { outcomeNews, requestItems } from "./request-items";
import { loadTenderScreen } from "./tender-screen";
import {
  addAssignee,
  addTenderItems,
  createTender,
  removeTenderItem,
  setItemOutcome,
} from "./tenders";

/**
 * The news that follows a Tender Item being won or lost.
 *
 * Run through `setItemOutcome` rather than through `announceOutcome` directly, because
 * the thing worth proving is not that a builder builds — `messages.test.ts` has that —
 * but that **recording an Outcome tells the people who quoted**. The seam is the write,
 * the stub stands at the webhook, and the assertions are about the messages that would
 * be posted and the bell rows left behind.
 *
 * Unlike the cron, this path is scoped to one Item, so it can live in its own file: it
 * consumes nothing another suite is holding and posts nothing into another suite's stub.
 */

const password = "correct-horse-battery-staple";
const run = crypto.randomUUID().slice(0, 8);

const service = createServiceClient();

/** Unique to this run, so a message of ours is tellable from a neighbouring suite's. */
const client = `Chiang Mai Central ${run}`;

const webhook = `https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=${run}`;

const decidedAt = new Date("2026-08-10T02:00:00Z");

const owner = { id: "", email: `news-owner-${run}@example.test`, wecom: `n-owner-${run}` };
const nok = { id: "", email: `news-nok-${run}@example.test`, wecom: `n-nok-${run}` };
const anong = { id: "", email: `news-anong-${run}@example.test`, wecom: `n-anong-${run}` };

let orgId = "";

async function signedInAs(who: { email: string }): Promise<SessionCookieStore> {
  const store = memoryCookieStore();
  const result = await signIn({ email: who.email, password }, store);

  if (!result.ok) throw new Error(`could not sign in as ${who.email}`);

  return store;
}

async function createMember(who: { id: string; email: string; wecom: string }) {
  const { data, error } = await service.auth.admin.createUser({
    email: who.email,
    password,
    email_confirm: true,
  });

  if (error) throw error;

  who.id = data.user.id;

  const { error: profileError } = await service.from("users").insert({
    id: who.id,
    active_org_id: orgId,
    // The name the group is told we bid on. A colleague's, never a supplier's.
    name: who === nok ? "Nok" : who === anong ? "Anong" : "Owner",
    email: who.email,
    wecom_userid: who.wecom,
  });

  if (profileError) throw profileError;

  const { error: membershipError } = await service.from("memberships").insert({
    user_id: who.id,
    org_id: orgId,
  });

  if (membershipError) throw membershipError;
}

/** A Tender with one Item, and whoever should be able to quote on it assigned. */
async function aTender(assignees: { id: string }[] = []): Promise<{
  id: string;
  itemId: string;
}> {
  const store = await signedInAs(owner);
  const result = await createTender(
    {
      clientName: client,
      title: "Theatre consumables",
      dateReceived: "2026-08-01",
      internalQuoteDeadline: "2026-08-25",
      clientSubmissionDeadline: "2026-09-01",
      expectedDecisionDate: null,
      ownerUserId: owner.id,
      notes: null,
      items: [
        { productName: "PICC catheter 4Fr", description: null, quantity: 12, unit: "box" },
      ],
    },
    store,
  );

  if (!result.ok) throw new Error(`could not create a Tender: ${result.reason}`);

  const { data } = await service
    .from("tender_items")
    .select("id")
    .eq("tender_id", result.tenderId)
    .single();

  for (const assignee of assignees) {
    const added = await addAssignee(
      { tenderItemId: data!.id, userId: assignee.id },
      store,
    );

    if (!added.ok) throw new Error(`could not assign: ${added.reason}`);
  }

  return { id: result.tenderId, itemId: data!.id };
}

/** One supplier's price, entered by one Assignee. Returns the Quote's id. */
async function quoteOn(
  itemId: string,
  who: { email: string },
  supplier: string,
): Promise<string> {
  const result = await createQuote(
    {
      tenderItemId: itemId,
      supplierName: `${supplier} ${run}`,
      unitPrice: 120,
      currency: "THB",
      quotedUnit: "box",
      leadTimeDays: null,
      matchType: "exact",
      alternativeProductName: null,
      detailNotes: null,
      quotedAt: "2026-08-05",
    },
    await signedInAs(who),
    respondingRates(1),
  );

  if (!result.ok) throw new Error(`could not quote: ${result.reason}`);

  return result.quoteId;
}

async function decide(
  itemId: string,
  outcome: string,
  robot: RobotStub,
  email: EmailStub = recordingEmail(),
): Promise<void> {
  const result = await setItemOutcome(
    { itemId, outcome, decidedAt },
    await signedInAs(owner),
    { robot, email },
  );

  if (!result.ok) throw new Error(`could not record the Outcome: ${result.reason}`);
}

/** Only what this suite posted — other suites' orgs share the run. */
function mine(robot: RobotStub) {
  return robot.sent.filter((message) => message.payload.text.content.includes(client));
}

/** The one message @-ing this person, if there is one. */
function addressedTo(robot: RobotStub, who: { wecom: string }) {
  return mine(robot).find((message) =>
    (message.payload.text.mentioned_list ?? []).includes(who.wecom),
  )?.payload.text.content;
}

async function notificationsOn(itemId: string) {
  const { data } = await service
    .from("notifications")
    .select("user_id, type, tender_id, tender_item_id, body")
    .eq("tender_item_id", itemId);

  return data ?? [];
}

beforeAll(async () => {
  const { data: org, error } = await service
    .from("orgs")
    // On the uncapped tier: a new org defaults to `free`, which allows one open Tender
    // (ADR-0040), and the announcements below are read off more than one. The seeded row
    // is referenced and never written.
    .insert({ name: `Outcome news ${run}`, plan_id: "paid" })
    .select("id")
    .single();

  if (error) throw error;

  orgId = org.id;

  await createMember(owner);
  await createMember(nok);
  await createMember(anong);

  const { error: robotError } = await service
    .from("group_robots")
    .insert({ org_id: orgId, webhook_url: webhook, updated_by: owner.id });

  if (robotError) throw robotError;
});

afterAll(async () => {
  await service.from("group_robots").delete().eq("org_id", orgId);
  await service.from("notifications").delete().eq("org_id", orgId);
  await service.from("tenders").delete().eq("org_id", orgId);
  await service.from("suppliers").delete().eq("org_id", orgId);
  await service.from("users").delete().in("id", [owner.id, nok.id, anong.id]);

  for (const who of [owner, nok, anong]) await service.auth.admin.deleteUser(who.id);

  await service.from("orgs").delete().eq("id", orgId);
});

describe("who hears about a won Item", () => {
  it("tells every Assignee who quoted it, not only the one we bid", async () => {
    // The rule the whole feature turns on. Assignees compete rather than divide, and the
    // Assignee whose supplier was not chosen has no other feedback anywhere in this app
    // on how theirs compared — silence teaches them not to bother next time.
    const tender = await aTender([nok, anong]);
    const winning = await quoteOn(tender.itemId, nok, "Ace Medical");

    await quoteOn(tender.itemId, anong, "Siam Surgical");
    await selectQuote(
      { tenderItemId: tender.itemId, quoteId: winning },
      await signedInAs(owner),
    );

    const robot = recordingRobot();

    await decide(tender.itemId, "won", robot);

    expect(addressedTo(robot, nok)).toBeDefined();
    expect(addressedTo(robot, anong)).toBeDefined();
  });

  it("words it differently for the Assignee we bid than for the others", async () => {
    const tender = await aTender([nok, anong]);
    const winning = await quoteOn(tender.itemId, nok, "Ace Medical");

    await quoteOn(tender.itemId, anong, "Siam Surgical");
    await selectQuote(
      { tenderItemId: tender.itemId, quoteId: winning },
      await signedInAs(owner),
    );

    const robot = recordingRobot();

    await decide(tender.itemId, "won", robot);

    // "your quote was selected and won" against "the tender was won on Nok's quote".
    expect(addressedTo(robot, nok)).toContain("你的报价");
    expect(addressedTo(robot, anong)).toContain("Nok");
    expect(addressedTo(robot, anong)).not.toBe(addressedTo(robot, nok));
  });

  it("names the colleague we bid on and never the supplier", async () => {
    // ADR-0012 permits the one and forbids the other in the same breath: who to go and
    // ask is what makes the message actionable, and supplier identity is commercially
    // sensitive in a group whose membership nobody in this app controls.
    const tender = await aTender([nok, anong]);
    const winning = await quoteOn(tender.itemId, nok, "Ace Medical");

    await quoteOn(tender.itemId, anong, "Siam Surgical");
    await selectQuote(
      { tenderItemId: tender.itemId, quoteId: winning },
      await signedInAs(owner),
    );

    const robot = recordingRobot();

    await decide(tender.itemId, "won", robot);

    for (const message of mine(robot)) {
      expect(message.payload.text.content).not.toContain("Ace Medical");
      expect(message.payload.text.content).not.toContain("Siam Surgical");
    }
  });

  it("collapses to one message when the only quoter is the one we bid", async () => {
    const tender = await aTender([nok]);
    const winning = await quoteOn(tender.itemId, nok, "Ace Medical");

    await selectQuote(
      { tenderItemId: tender.itemId, quoteId: winning },
      await signedInAs(owner),
    );

    const robot = recordingRobot();

    await decide(tender.itemId, "won", robot);

    expect(mine(robot)).toHaveLength(1);
    expect(addressedTo(robot, nok)).toContain("你的报价");
  });
});

describe("who hears about a lost Item", () => {
  it("tells everyone who quoted, with the loss worded for each of them", async () => {
    // A loss is not the selected Assignee's failure, but they are the one who will be
    // asked about it — and finding out from the group beats finding out in a meeting.
    const tender = await aTender([nok, anong]);
    const bid = await quoteOn(tender.itemId, nok, "Ace Medical");

    await quoteOn(tender.itemId, anong, "Siam Surgical");
    await selectQuote(
      { tenderItemId: tender.itemId, quoteId: bid },
      await signedInAs(owner),
    );

    const robot = recordingRobot();

    await decide(tender.itemId, "lost", robot);

    expect(addressedTo(robot, nok)).toContain("未中标");
    expect(addressedTo(robot, nok)).toContain("你的报价");
    expect(addressedTo(robot, anong)).toContain("Nok");
  });

  it("attributes nothing when no Quote was ever selected", async () => {
    // Ordinary on an Item nobody got round to picking from. A guess here would credit a
    // colleague with a Bid that was never made.
    const tender = await aTender([nok]);

    await quoteOn(tender.itemId, nok, "Ace Medical");

    const robot = recordingRobot();

    await decide(tender.itemId, "lost", robot);

    expect(mine(robot)).toHaveLength(1);
    expect(addressedTo(robot, nok)).toContain("未记录");
  });
});

describe("what stays quiet", () => {
  it("says nothing when we chose not to bid", async () => {
    // `no_bid` is us deciding, not the client. It is a verdict on nobody's sourcing.
    const tender = await aTender([nok]);

    await quoteOn(tender.itemId, nok, "Ace Medical");

    const robot = recordingRobot();

    await decide(tender.itemId, "no_bid", robot);

    expect(mine(robot)).toEqual([]);
  });

  it("says nothing when the client pulled the Item", async () => {
    const tender = await aTender([nok]);

    await quoteOn(tender.itemId, nok, "Ace Medical");

    const robot = recordingRobot();

    await decide(tender.itemId, "cancelled", robot);

    expect(mine(robot)).toEqual([]);
  });

  it("says nothing when nobody quoted the Item at all", async () => {
    // There is nobody the news would be feedback for. The Tender's own outcome is on the
    // worklist, where the Owner reads it.
    const tender = await aTender([nok]);
    const robot = recordingRobot();

    await decide(tender.itemId, "won", robot);

    expect(mine(robot)).toEqual([]);
  });

  it("says it once, however many times the same Outcome is saved", async () => {
    // Re-recording an Outcome an Item already has is not a decision — `setItemOutcome`
    // refuses to re-date it — so the group is not told twice about one result.
    const tender = await aTender([nok]);

    await quoteOn(tender.itemId, nok, "Ace Medical");

    const robot = recordingRobot();

    await decide(tender.itemId, "won", robot);
    await decide(tender.itemId, "won", robot);

    expect(mine(robot)).toHaveLength(1);
  });
});

/**
 * The email the news arrives by (ADR-0034). The group post above is the extra; this is
 * the floor, and for the customer with no WeCom it is the entire feature.
 */
describe("the email the news arrives by", () => {
  const to = (email: EmailStub, who: { email: string }) =>
    email.sent.find((sent) => sent.payload.to === who.email)?.payload;

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("still saves the Outcome and posts to the group when email is not configured", async () => {
    // The transport throws on a blank key, and /api/health is where that deployment
    // fault is caught — never here, by failing a write that already succeeded, and
    // never at the group's expense, which is the channel such a deployment still has.
    const tender = await aTender([nok]);

    await quoteOn(tender.itemId, nok, "Ace Medical");

    vi.stubEnv("RESEND_API_KEY", "");

    const robot = recordingRobot();
    const result = await setItemOutcome(
      { itemId: tender.itemId, outcome: "won", decidedAt },
      await signedInAs(owner),
      { robot, email: recordingEmail() },
    );

    expect(result.ok).toBe(true);
    expect(addressedTo(robot, nok)).toBeDefined();
  });

  it("mails every Assignee who quoted, each told their own fact", async () => {
    const tender = await aTender([nok, anong]);
    const winning = await quoteOn(tender.itemId, nok, "Ace Medical");

    await quoteOn(tender.itemId, anong, "Siam Surgical");
    await selectQuote(
      { tenderItemId: tender.itemId, quoteId: winning },
      await signedInAs(owner),
    );

    const email = recordingEmail();

    await decide(tender.itemId, "won", recordingRobot(), email);

    // The Assignee we bid hears it was theirs; the other hears whose it was — a
    // colleague's name, never a supplier's. The Owner did not quote and gets nothing.
    expect(to(email, nok)?.subject).toContain(client);
    expect(to(email, nok)?.text).toContain("Your quote was the one we bid");
    expect(to(email, anong)?.text).toContain("Nok");
    expect(to(email, owner)).toBeUndefined();
  });

  it("mails a loss too — the one piece of feedback this app gives must arrive", async () => {
    const tender = await aTender([nok]);

    await quoteOn(tender.itemId, nok, "Ace Medical");

    const email = recordingEmail();

    await decide(tender.itemId, "lost", recordingRobot(), email);

    expect(to(email, nok)?.subject).toContain("not won");
    expect(to(email, nok)?.text).toContain("not selected");
  });

  it("stays silent on every channel for no_bid and cancelled", async () => {
    // Neither is a verdict on anybody's sourcing, and a channel that speaks about
    // non-events is one people learn to ignore — inboxes fastest of all.
    const tender = await aTender([nok]);

    await quoteOn(tender.itemId, nok, "Ace Medical");

    for (const outcome of ["no_bid", "cancelled"]) {
      const robot = recordingRobot();
      const email = recordingEmail();

      await decide(tender.itemId, outcome, robot, email);

      expect(mine(robot)).toEqual([]);
      expect(email.sent.filter((sent) => sent.payload.to.includes(run))).toEqual([]);
    }
  });
});

describe("the in-app rows the bell will read", () => {
  it("writes one per quoter, saying whose Quote we bid", async () => {
    const tender = await aTender([nok, anong]);
    const bid = await quoteOn(tender.itemId, nok, "Ace Medical");

    await quoteOn(tender.itemId, anong, "Siam Surgical");
    await selectQuote(
      { tenderItemId: tender.itemId, quoteId: bid },
      await signedInAs(owner),
    );

    await decide(tender.itemId, "won", recordingRobot());

    const rows = await notificationsOn(tender.itemId);

    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.type === "outcome:won")).toBe(true);
    // Both ids, so the bell can build a link without a second lookup.
    expect(rows.every((row) => row.tender_id === tender.id)).toBe(true);
    expect(new Map(rows.map((row) => [row.user_id, row.body]))).toEqual(
      new Map([
        [nok.id, "selected"],
        [anong.id, "not_selected"],
      ]),
    );
  });

  it("writes them even when WeCom refuses the post", async () => {
    // The opposite call from the reminder path, and for a reason: a refused reminder is
    // retried tomorrow, so writing its bell rows now would double them. This fires once
    // and is never retried, so skipping the bell would leave the loser told by nothing.
    const tender = await aTender([nok]);

    await quoteOn(tender.itemId, nok, "Ace Medical");
    await decide(tender.itemId, "lost", recordingRobot(500));

    expect(await notificationsOn(tender.itemId)).toHaveLength(1);
  });
});

describe("what a failed post costs the person recording the Outcome", () => {
  it("nothing — the Outcome is saved and the write reports success", async () => {
    // Sending them back to retry would save again, send nothing (the Outcome is already
    // recorded), and tell them it worked. Reporting failure would cost them their
    // Outcome and buy them nothing.
    const tender = await aTender([nok]);

    await quoteOn(tender.itemId, nok, "Ace Medical");

    const result = await setItemOutcome(
      { itemId: tender.itemId, outcome: "won", decidedAt },
      await signedInAs(owner),
      { robot: recordingRobot(500), email: recordingEmail() },
    );

    expect(result.ok).toBe(true);

    const { data } = await service
      .from("tender_items")
      .select("outcome")
      .eq("id", tender.itemId)
      .single();

    expect(data?.outcome).toBe("won");
  });
});

/**
 * The way into the app (#59).
 *
 * Both outcome messages point at the **Item**, not the Tender it belongs to. That is the
 * distinction worth a test: the Tender's screen would look plausible, would resolve, and
 * would drop the reader one level above the Quotes the message is about — including
 * their own, which is the entire subject of "your quote was not selected".
 */
describe("where the outcome news sends people", () => {
  const origin = "https://tenders.example.test";

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("points both messages at the Item's sourcing screen", async () => {
    const tender = await aTender([nok, anong]);
    const winning = await quoteOn(tender.itemId, nok, "Ace Medical");

    await quoteOn(tender.itemId, anong, "Siam Surgical");
    await selectQuote(
      { tenderItemId: tender.itemId, quoteId: winning },
      await signedInAs(owner),
    );

    vi.stubEnv("APP_ORIGIN", origin);

    const robot = recordingRobot();

    await decide(tender.itemId, "won", robot);

    const link = `${origin}/tenders/${tender.id}/items/${tender.itemId}/quote`;

    // Both audiences, both told where. The one whose Quote we bid and the one whose we
    // did not are being told different things about the same Item.
    expect(addressedTo(robot, nok)).toContain(link);
    expect(addressedTo(robot, anong)).toContain(link);
    expect(addressedTo(robot, nok)?.split("\n").at(-1)).toBe(link);
  });

  it("still tells everybody, linkless, when nobody configured an origin", async () => {
    const tender = await aTender([nok]);

    await quoteOn(tender.itemId, nok, "Ace Medical");

    vi.stubEnv("APP_ORIGIN", "");

    const robot = recordingRobot();

    await decide(tender.itemId, "lost", robot);

    expect(addressedTo(robot, nok)).toContain("请进入系统打开该产品项");
    expect(addressedTo(robot, nok)).not.toContain("http");
  });
});

describe("the question asked before it", () => {
  /** What the Owner's page says about the Item, read as the page reads it. */
  async function saysOf(tender: { id: string; itemId: string }, who = owner) {
    const view = await loadTenderScreen(tender.id, { id: who.id, orgId }, await signedInAs(who));

    if (view.tender === null) throw new Error("the Tender could not be read");

    const item = requestItems({ ...view, tender: view.tender }, who.id)[0];
    const isOwner = view.screen === "comparison";

    return {
      view,
      news: outcomeNews(item, {
        names: shortNames(view.members),
        readerId: who.id,
        groupMark: isOwner ? view.groupMark : null,
      }),
    };
  }

  it("names who is told and nobody else: each once, and nobody who was disabled", async () => {
    const tender = await aTender([nok, anong, owner]);

    await quoteOn(tender.itemId, nok, "Ace Medical");
    await quoteOn(tender.itemId, nok, "Siam Surgical");
    await quoteOn(tender.itemId, anong, "Bangkok Medical");
    await quoteOn(tender.itemId, owner, "Chao Phraya");

    const disable = (disabled_at: string | null) =>
      service.from("memberships").update({ disabled_at }).eq("user_id", anong.id).eq("org_id", orgId);

    await disable("2026-08-09T00:00:00Z");

    try {
      const { news } = await saysOf(tender);
      const email = recordingEmail();

      await decide(tender.itemId, "won", recordingRobot(), email);

      expect(news).toMatchObject({ people: ["Nok"], you: true, group: true, any: true });
      expect(email.sent.map(({ payload }) => payload.to).sort()).toEqual([nok.email, owner.email].sort());
    } finally {
      await disable(null);
    }
  });

  it("has nobody to name where nobody gave a price, and then nobody is told", async () => {
    const tender = await aTender([nok]);
    const { news } = await saysOf(tender);
    const [email, robot] = [recordingEmail(), recordingRobot()];

    await decide(tender.itemId, "lost", robot, email);
    expect(news.any).toBe(false);
    expect(email.sent).toEqual([]);
    expect(mine(robot)).toEqual([]);
  });

  describe("where somebody else would be told by the time it is answered", () => {
    /** The Owner's session answers with what its page said, while another one goes on working. */
    const answer = async (itemId: string, told: string | null, outcome = "won") => {
      const [robot, email] = [recordingRobot(), recordingEmail()];
      const result = await setItemOutcome(
        { itemId, outcome, decidedAt, told },
        await signedInAs(owner),
        { robot, email },
      );
      const { data } = await service.from("tender_items").select("outcome").eq("id", itemId).single();

      return { result, sent: email.sent.length + mine(robot).length, saved: data!.outcome };
    };
    const refused = { result: { ok: false, reason: "news_changed" }, sent: 0, saved: null };
    const asDisabled = (disabled_at: string | null) =>
      service.from("memberships").update({ disabled_at }).eq("user_id", anong.id).eq("org_id", orgId);

    it.each([
      ["a first price", [], [nok]],
      ["the price of a second colleague", [nok], [anong]],
    ] as const)("saves and sends nothing after %s, and saves with what is so now", async (_what, before, since) => {
      const tender = await aTender([nok, anong]);

      for (const who of before) await quoteOn(tender.itemId, who, "Ace Medical");

      const page = await saysOf(tender);

      for (const who of since) await quoteOn(tender.itemId, who, "Bangkok Medical");
      expect(await answer(tender.itemId, page.news.mark)).toEqual(refused);

      const { news } = await saysOf(tender);

      expect(news.people).toHaveLength(before.length + 1);
      expect(await answer(tender.itemId, news.mark)).toMatchObject({ result: { ok: true }, saved: "won" });
    });

    it("saves and sends nothing after somebody was disabled", async () => {
      const tender = await aTender([nok, anong]);

      await quoteOn(tender.itemId, nok, "Ace Medical");
      await quoteOn(tender.itemId, anong, "Bangkok Medical");

      const page = await saysOf(tender);

      await asDisabled("2026-08-09T00:00:00Z");
      try {
        expect(await answer(tender.itemId, page.news.mark)).toEqual(refused);
        expect((await saysOf(tender)).news.people).toEqual(["Nok"]);
      } finally {
        await asDisabled(null);
      }
    });

    it("saves and sends nothing where a group has come, and shows no address of it", async () => {
      const tender = await aTender([nok]);

      await quoteOn(tender.itemId, nok, "Ace Medical");
      await service.from("group_robots").delete().eq("org_id", orgId);

      const page = await saysOf(tender);

      await service.from("group_robots").insert({ org_id: orgId, webhook_url: webhook, updated_by: owner.id });
      expect(await answer(tender.itemId, page.news.mark)).toEqual(refused);
      expect((await saysOf(tender)).news.mark).not.toContain("qyapi");
    });

    it("saves and sends nothing where another group has taken the place of the one shown", async () => {
      const tender = await aTender([nok]);
      const postTo = (webhook_url: string) =>
        service.from("group_robots").update({ webhook_url }).eq("org_id", orgId);

      await quoteOn(tender.itemId, nok, "Ace Medical");

      const page = await saysOf(tender);

      await postTo(`${webhook}-two`);
      try {
        expect(await answer(tender.itemId, page.news.mark)).toEqual(refused);
      } finally {
        await postTo(webhook);
      }
    });

    it("saves and sends nothing where the Item has another name than the question had", async () => {
      const tender = await aTender([nok]);

      await quoteOn(tender.itemId, nok, "Ace Medical");

      const page = await saysOf(tender);

      await service.from("tender_items").update({ product_name: "Masks" }).eq("id", tender.itemId);
      expect(await answer(tender.itemId, page.news.mark)).toEqual(refused);
      expect(await answer(tender.itemId, (await saysOf(tender)).news.mark)).toMatchObject({
        saved: "won",
      });
    });

    it("saves where the same colleague gave another price, which is no other news", async () => {
      const tender = await aTender([nok]);

      await quoteOn(tender.itemId, nok, "Ace Medical");

      const page = await saysOf(tender);

      await quoteOn(tender.itemId, nok, "Siam Surgical");
      expect(await answer(tender.itemId, page.news.mark)).toMatchObject({ saved: "won" });
    });

    it("needs no mark for what is told to nobody, nor from a page that sends none", async () => {
      const tender = await aTender([nok]);

      await quoteOn(tender.itemId, nok, "Ace Medical");
      expect(await answer(tender.itemId, "nobody", "no_bid")).toMatchObject({ sent: 0, saved: "no_bid" });
      expect(await answer(tender.itemId, null)).toMatchObject({ result: { ok: true }, saved: "won" });
    });

    it("gives a colleague no right to it", async () => {
      const tender = await aTender([nok]);

      await quoteOn(tender.itemId, nok, "Ace Medical");

      const { news } = await saysOf(tender);
      const result = await setItemOutcome(
        { itemId: tender.itemId, outcome: "won", decidedAt, told: news.mark },
        await signedInAs(nok),
      );

      expect(result).toEqual({ ok: false, reason: "not_owner_outcome" });
    });
  });

  describe("where something changes while it is being saved or sent", () => {
    /** Does something when the Outcome is about to be written, after everything was looked up. */
    const beforeTheWrite = (act: () => Promise<unknown>) => {
      const real = globalThis.fetch;

      vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const isWrite = init?.method === "PATCH" && String(input).includes("/tender_items");

        if (isWrite) await act();

        return real(input, init);
      });
    };
    /** Does something while the first email is on its way. */
    const whileEmailing = (act: () => Promise<unknown>) => {
      const email = recordingEmail();
      const { fetch } = email;

      email.fetch = async (...args) => {
        if (email.sent.length === 0) await act();

        return fetch!(...args);
      };

      return email;
    };
    const save = async (
      itemId: string,
      over: Partial<Parameters<typeof setItemOutcome>[0]>,
      email = recordingEmail(),
    ) => {
      const robot = recordingRobot();
      const result = await setItemOutcome(
        { itemId, outcome: "won", decidedAt, ...over },
        await signedInAs(owner),
        { robot, email },
      );

      return { result, posts: mine(robot).length, to: email.sent.map(({ payload }) => payload.to) };
    };
    const noGroup = () => service.from("group_robots").delete().eq("org_id", orgId);
    const aGroup = (address = webhook) =>
      service
        .from("group_robots")
        .upsert({ org_id: orgId, webhook_url: address, updated_by: owner.id }, { onConflict: "org_id" });

    afterEach(async () => {
      vi.restoreAllMocks();
      await aGroup();
    });

    it("tells nobody of a win that was to be silent, when the first price comes with it", async () => {
      const tender = await aTender([nok]);
      const { news } = await saysOf(tender);

      expect(news.mark).toBe("");
      beforeTheWrite(() => quoteOn(tender.itemId, nok, "Ace Medical"));
      expect(await save(tender.itemId, { told: news.mark })).toEqual({
        result: { ok: true },
        posts: 0,
        to: [],
      });
      expect(await notificationsOn(tender.itemId)).toEqual([]);
    });

    it("tells no second colleague, whose price comes with it", async () => {
      const tender = await aTender([nok, anong]);

      await quoteOn(tender.itemId, nok, "Ace Medical");

      const { news } = await saysOf(tender);

      beforeTheWrite(() => quoteOn(tender.itemId, anong, "Bangkok Medical"));
      expect(await save(tender.itemId, { told: news.mark })).toMatchObject({ to: [nok.email] });
      expect((await notificationsOn(tender.itemId)).map((row) => row.user_id)).toEqual([nok.id]);
    });

    it.each([
      ["set up", null],
      ["changed to another one", `${webhook}-before`],
    ])("posts to no group that is %s while the emails go out", async (_what, before) => {
      const tender = await aTender([nok]);

      await quoteOn(tender.itemId, nok, "Ace Medical");
      if (before === null) await noGroup();
      else await aGroup(before);

      const { news } = await saysOf(tender);
      const sent = await save(
        tender.itemId,
        { told: news.mark },
        whileEmailing(async () => aGroup()),
      );

      expect(sent).toEqual({ result: { ok: true }, posts: 0, to: [nok.email] });
    });

    it.each([
      ["as they were asked about", undefined],
      ["over one that was there", "lost"],
    ])("saves one of two answers given at once, and tells of it once, %s", async (_what, first) => {
      const tender = await aTender([nok]);

      await quoteOn(tender.itemId, nok, "Ace Medical");
      if (first) await decide(tender.itemId, first, recordingRobot());

      const { news } = await saysOf(tender);
      const told = news.mark;
      const both = Promise.withResolvers<void>();
      let writing = 0;

      beforeTheWrite(async () => {
        if (++writing === 2) both.resolve();
        await both.promise;
      });

      const answers = await Promise.all([
        save(tender.itemId, { told, shown: first ?? null }),
        save(tender.itemId, { told, shown: first ?? null }),
      ]);

      expect(answers.map(({ result }) => result)).toContainEqual({ ok: true });
      expect(answers.map(({ result }) => result)).toContainEqual({
        ok: false,
        reason: "outcome_changed",
      });
      expect(answers.flatMap(({ to }) => to)).toEqual([nok.email]);
      expect(
        (await notificationsOn(tender.itemId)).filter(({ type }) => type === "outcome:won"),
      ).toHaveLength(1);
    });

    it("writes nothing over a decision that the page did not show", async () => {
      const tender = await aTender([nok]);

      await quoteOn(tender.itemId, nok, "Ace Medical");

      const { news } = await saysOf(tender);

      await decide(tender.itemId, "won", recordingRobot());
      for (const outcome of ["lost", "won", null]) {
        expect(await save(tender.itemId, { outcome, told: news.mark, shown: null })).toEqual({
          result: { ok: false, reason: "outcome_changed" },
          posts: 0,
          to: [],
        });
      }

      const { data } = await service.from("tender_items").select("outcome").eq("id", tender.itemId).single();

      expect(data).toEqual({ outcome: "won" });
    });
  });

  it("sends nothing on a page that could not read who is told, and knows that without a price nobody is", async () => {
    const tender = await aTender([nok]);
    const unread = async () => {
      const { view } = await saysOf(tender);
      const [row] = requestItems(view as never, owner.id);

      return outcomeNews(row, { names: new Map(), readerId: owner.id, groupMark: null });
    };

    expect((await unread()).mark).toBe("");
    await quoteOn(tender.itemId, nok, "Ace Medical");

    const { mark, people } = await unread();
    const email = recordingEmail();

    expect(people).toBeNull();
    expect(
      await setItemOutcome(
        { itemId: tender.itemId, outcome: "won", decidedAt, told: mark },
        await signedInAs(owner),
        { email, robot: recordingRobot() },
      ),
    ).toEqual({ ok: false, reason: "news_changed" });
    expect(email.sent).toEqual([]);
  });

  describe("an Item that is removed after more has come to it than the question named", { timeout: 30_000 }, () => {
    const twoItems = async () => {
      const tender = await aTender([nok, anong]);
      const added = await addTenderItems(
        {
          tenderId: tender.id,
          items: [{ productName: "Masks", description: null, quantity: 10, unit: "piece" }],
        },
        await signedInAs(owner),
      );

      if (!added.ok) throw new Error(added.reason);

      return tender;
    };
    /** What the edit page of this reader sends along. */
    const namedFor = async (
      tender: { id: string; itemId: string },
      who: typeof owner,
      pictures = 0,
    ) => {
      const { view } = await saysOf(tender, who);
      const prices = await pricesThatGo(view.tender!, view.members, who.id, await signedInAs(who));

      return lossesMark("PICC catheter 4Fr", prices!.get(tender.itemId) ?? [], pictures);
    };
    const remove = async (itemId: string, who: typeof owner, named: string) =>
      removeTenderItem(itemId, await signedInAs(who), named);
    const isThere = async (itemId: string) =>
      (await service.from("tender_items").select("id").eq("id", itemId)).data?.length === 1;
    const changed = { ok: false, reason: "losses_changed" };
    /** The one call that removes it, after everything was looked up. */
    const isRemoval = ([url]: Parameters<typeof fetch>) =>
      String(url).endsWith("/rpc/remove_item_as_seen");

    it("stays when a price came, and goes with the answer to what is so now", async () => {
      const tender = await twoItems();
      const before = await namedFor(tender, owner);

      await quoteOn(tender.itemId, nok, "Ace Medical");
      expect(await remove(tender.itemId, owner, before)).toEqual(changed);
      expect(await isThere(tender.itemId)).toBe(true);
      expect(await remove(tender.itemId, owner, await namedFor(tender, owner))).toEqual({ ok: true });
      expect(await isThere(tender.itemId)).toBe(false);
    });

    /** The same price, saved as often as asked. */
    const sameAgain = async (quoteId: string, length: number, over: { created_at?: string } = {}) => {
      const { data: first } = await service
        .from("quotes")
        .select(
          "org_id, tender_item_id, supplier_id, created_by_user_id, unit_price, currency, " +
            "quoted_unit, fx_rate_mid, fx_rate_applied, fx_rate_as_of, match_type, quoted_at",
        )
        .eq("id", quoteId)
        .single()
        .overrideTypes<Record<string, unknown>, { merge: false }>();
      const { data, error } = await service
        .from("quotes")
        .insert(Array.from({ length }, () => ({ ...first, ...over }) as never))
        .select("id");

      if (error) throw error;

      return data as { id: string }[];
    };

    it("stays when the first price came after the last look, with the delete on its way", async () => {
      const tender = await twoItems();
      const before = await namedFor(tender, owner);
      const real = globalThis.fetch;
      let isQuoted = false;

      vi.stubGlobal("fetch", async (...asked: Parameters<typeof fetch>) => {
        if (!isQuoted && isRemoval(asked)) {
          isQuoted = true;
          await quoteOn(tender.itemId, nok, "Ace Medical");
        }

        return real(...asked);
      });

      try {
        expect(await remove(tender.itemId, owner, before)).toEqual(changed);
      } finally {
        vi.unstubAllGlobals();
      }

      expect(isQuoted).toBe(true);
      expect(await isThere(tender.itemId)).toBe(true);
    });

    it.each([
      ["price", "before one that was seen", 50],
      ["price", "together with one that was seen", 0],
      ["photo", "before one that was seen", 50],
      ["photo", "together with one that was seen", 0],
    ])("stays when a %s came last whose saving began %s", async (late, _when, by) => {
      const tender = await twoItems();
      const quoteId = await quoteOn(tender.itemId, nok, "Ace Medical");
      const photo = (name: string, over: { uploaded_at?: string } = {}) =>
        service
          .from("quote_photos")
          .insert({
            org_id: orgId,
            quote_id: quoteId,
            storage_path: `${orgId}/quotes/${quoteId}/${name}.jpg`,
            uploaded_by_user_id: nok.id,
            ...over,
          })
          .select("uploaded_at")
          .single()
          .throwOnError();
      const { data: seen } = await photo("one");
      const { data: price } = await service
        .from("quotes")
        .select("created_at")
        .eq("id", quoteId)
        .single()
        .throwOnError();
      // The database dates a row by when its saving began.
      const began = (instant: string) =>
        by === 0 ? instant : new Date(Date.parse(instant) - by).toISOString();

      // Many more were saved in the same moment, each by itself.
      for (let nth = 1; nth <= 35; nth += 1) {
        await photo(`more-${nth}`, {
          uploaded_at: new Date(Date.parse(seen.uploaded_at) + nth).toISOString(),
        });
      }

      const before = await namedFor(tender, owner);
      const real = globalThis.fetch;
      let isSaved = false;

      vi.stubGlobal("fetch", async (...asked: Parameters<typeof fetch>) => {
        if (!isSaved && isRemoval(asked)) {
          isSaved = true;
          if (late === "price") await sameAgain(quoteId, 1, { created_at: began(price.created_at) });
          else await photo("two", { uploaded_at: began(seen.uploaded_at) });
        }

        return real(...asked);
      });

      try {
        expect(await remove(tender.itemId, owner, before)).toEqual(changed);
      } finally {
        vi.unstubAllGlobals();
      }

      expect(isSaved).toBe(true);
      expect(await isThere(tender.itemId)).toBe(true);
    });

    it("goes with every price and photo that was named, however many", async () => {
      const tender = await twoItems();
      const quoteId = await quoteOn(tender.itemId, nok, "Ace Medical");
      const quotes = await sameAgain(quoteId, 20);
      const { error } = await service.from("quote_photos").insert(
        quotes.flatMap(({ id }, nth) =>
          Array.from({ length: 10 }, (_, index) => ({
            org_id: orgId,
            quote_id: id,
            storage_path: `${orgId}/quotes/${id}/${index}.jpg`,
            uploaded_by_user_id: nok.id,
            // Each saved by itself, and all within two seconds.
            uploaded_at: new Date(decidedAt.getTime() + (nth * 10 + index) * 10).toISOString(),
          })),
        ),
      );

      expect(error).toBeNull();
      expect(await remove(tender.itemId, owner, await namedFor(tender, owner))).toEqual({ ok: true });
      expect(await isThere(tender.itemId)).toBe(false);
    });

    it("goes at once when all of it was just saved, however much", async () => {
      const tender = await twoItems();
      const quoteId = await quoteOn(tender.itemId, nok, "Ace Medical");

      await sameAgain(quoteId, 60);

      expect(await remove(tender.itemId, owner, await namedFor(tender, owner))).toEqual({ ok: true });
      expect(await isThere(tender.itemId)).toBe(false);
    });

    it("goes with more prices, photos and pictures than one read answers", async () => {
      const tender = await twoItems();
      const quoteId = await quoteOn(tender.itemId, nok, "Ace Medical");
      const more = Array.from({ length: 1_001 }, (_, nth) => nth);

      await sameAgain(quoteId, 1_000);
      await service
        .from("quote_photos")
        .insert(
          more.map((nth) => ({
            org_id: orgId,
            quote_id: quoteId,
            storage_path: `${orgId}/quotes/${quoteId}/${nth}.jpg`,
            uploaded_by_user_id: nok.id,
          })),
        )
        .throwOnError();
      await service
        .from("reference_images")
        .insert(
          more.map((nth) => ({
            org_id: orgId,
            tender_id: tender.id,
            tender_item_id: tender.itemId,
            storage_path: `${orgId}/tenders/${tender.id}/${nth}.jpg`,
            uploaded_by_user_id: nok.id,
          })),
        )
        .throwOnError();

      const named = await namedFor(tender, owner, more.length);

      expect(await remove(tender.itemId, owner, named)).toEqual({ ok: true });
      expect(await isThere(tender.itemId)).toBe(false);
    });

    it.each(["price", "photo", "picture"])(
      "stays when a %s was still being saved as the removal began",
      async (late) => {
        const tender = await twoItems();
        const quoteId = await quoteOn(tender.itemId, nok, "Ace Medical");
        const photoOf = (name: string) => ({
          org_id: orgId,
          quote_id: quoteId,
          storage_path: `${orgId}/quotes/${quoteId}/${name}.jpg`,
          uploaded_by_user_id: nok.id,
        });

        // So that one more changes nothing in what the question says.
        await service.from("quote_photos").insert(photoOf("one")).throwOnError();

        const before = await namedFor(tender, owner);
        const connect = () => postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });
        const [saver, watcher] = [connect(), connect()];
        const save = (tx: postgres.TransactionSql) => {
          if (late === "photo") {
            return tx`insert into quote_photos ${tx(photoOf("two"))} returning id`;
          }

          return late === "picture"
            ? tx`
                insert into reference_images
                  (org_id, tender_id, tender_item_id, storage_path, uploaded_by_user_id)
                values (${orgId}, ${tender.id}, ${tender.itemId},
                  ${`${orgId}/tenders/${tender.id}/one.jpg`}, ${nok.id})
                returning id`
            : tx`
                insert into quotes
                  (org_id, tender_item_id, supplier_id, created_by_user_id, unit_price, currency,
                   quoted_unit, fx_rate_mid, fx_rate_applied, fx_rate_as_of, match_type, quoted_at)
                select org_id, tender_item_id, supplier_id, created_by_user_id, unit_price, currency,
                  quoted_unit, fx_rate_mid, fx_rate_applied, fx_rate_as_of, match_type, quoted_at
                from quotes where id = ${quoteId}
                returning id`;
        };

        try {
          const [removal, saved] = await saver.begin(async (tx) => {
            const [{ pid }] = await tx`select pg_backend_pid() as pid`;
            const [row] = await save(tx);
            const removing = remove(tender.itemId, owner, before);

            // Heard here as well, or a failure before the commit would be nobody's.
            removing.catch(() => {});
            await vi.waitFor(
              async () => {
                const waiting = await watcher`
                  select pid from pg_stat_activity where ${pid}::int = any (pg_blocking_pids(pid))`;

                expect(waiting.length, "the removal waits for the save").toBeGreaterThan(0);
              },
              { timeout: 4_000, interval: 20 },
            );

            // In a function, because `begin` would wait for it before it commits.
            return [() => removing, row.id as string] as const;
          });

          expect(await removal()).toEqual(changed);
          expect(await isThere(tender.itemId)).toBe(true);

          const { data } = await {
            price: () => service.from("quotes").select("id").eq("tender_item_id", tender.itemId),
            photo: () => service.from("quote_photos").select("id").eq("quote_id", quoteId),
            picture: () =>
              service.from("reference_images").select("id").eq("tender_item_id", tender.itemId),
          }[late]!();

          expect(data).toContainEqual({ id: saved });
        } finally {
          await Promise.all([saver.end(), watcher.end()]);
        }
      },
    );

    it("stays when a photo, a picture or another name came", async () => {
      const tender = await twoItems();
      const quoteId = await quoteOn(tender.itemId, nok, "Ace Medical");

      for (const change of [
        () =>
          service.from("quote_photos").insert({
            org_id: orgId,
            quote_id: quoteId,
            storage_path: `${orgId}/quotes/${quoteId}/two.jpg`,
            uploaded_by_user_id: nok.id,
          }),
        () =>
          service.from("reference_images").insert({
            org_id: orgId,
            tender_id: tender.id,
            tender_item_id: tender.itemId,
            storage_path: `${orgId}/tenders/${tender.id}/one.jpg`,
            uploaded_by_user_id: nok.id,
          }),
        () => service.from("tender_items").update({ product_name: "Gauze" }).eq("id", tender.itemId),
      ]) {
        const { data: pictures } = await service
          .from("reference_images")
          .select("id")
          .eq("tender_item_id", tender.itemId);
        const { view } = await saysOf(tender);
        const prices = await pricesThatGo(view.tender!, [], owner.id, await signedInAs(owner));
        const named = lossesMark("PICC catheter 4Fr", prices!.get(tender.itemId)!, pictures!.length);

        expect((await change()).error).toBeNull();
        expect(await remove(tender.itemId, owner, named)).toEqual(changed);
      }
    });

    it("tells a colleague nothing of a price that is not theirs", async () => {
      const tender = await twoItems();
      const before = await namedFor(tender, anong);

      await quoteOn(tender.itemId, nok, "Ace Medical");
      expect(await namedFor(tender, anong)).toBe(before);
      expect(await remove(tender.itemId, anong, before)).toEqual({ ok: true });
    });

    it("stays when the colleague gave a price of their own since", async () => {
      const tender = await twoItems();
      const before = await namedFor(tender, anong);

      await quoteOn(tender.itemId, anong, "Bangkok Medical");
      expect(await remove(tender.itemId, anong, before)).toEqual(changed);
    });
  });

  it("knows of the group and not its address, and tells a colleague neither", async () => {
    const tender = await aTender([nok, anong]);

    await quoteOn(tender.itemId, anong, "Bangkok Medical");

    const [owners, colleagues] = [await saysOf(tender), await saysOf(tender, nok)];

    expect(owners.view).toMatchObject({ groupMark: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(JSON.stringify(owners.view)).not.toContain("qyapi");
    expect(colleagues.view).not.toHaveProperty("groupMark");
    expect(colleagues.news).toEqual({ people: [], you: false, group: false, any: false, mark: "" });
  });

  it("counts for the Owner what goes with an Item, and for a colleague only their own", async () => {
    const tender = await aTender([nok, anong]);

    const withPhoto = await quoteOn(tender.itemId, nok, "Ace Medical");

    await quoteOn(tender.itemId, nok, "Siam Surgical");
    await quoteOn(tender.itemId, anong, "Bangkok Medical");
    await service.from("quote_photos").insert({
      org_id: orgId,
      quote_id: withPhoto,
      storage_path: `${orgId}/quotes/${withPhoto}/one.jpg`,
      uploaded_by_user_id: nok.id,
    });

    const goes = async (who: { id: string; email: string }) => {
      const { view } = await saysOf(tender, { ...owner, ...who });
      const prices = await pricesThatGo(view.tender!, view.members, who.id, await signedInAs(who));

      return prices?.get(tender.itemId) ?? [];
    };

    expect(await goes(owner)).toEqual([
      { userId: nok.id, name: "Nok", count: 2, hasPhotos: true },
      { userId: anong.id, name: "Anong", count: 1, hasPhotos: false },
    ]);
    expect(await goes(anong)).toEqual([{ userId: anong.id, name: "Anong", count: 1, hasPhotos: false }]);
  });
});
