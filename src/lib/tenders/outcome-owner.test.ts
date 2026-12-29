import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { signIn } from "@/lib/auth/session";
import { recordingEmail } from "@/lib/email/email-stub";
import { createServiceClient } from "@/lib/supabase/service-client";
import { createSessionClient, memoryCookieStore } from "@/lib/supabase/session-client";
import { recordingRobot } from "@/lib/wecom/robot-stub";

import {
  addTenderItems,
  recordSubmission,
  removeTenderItem,
  setItemOutcome,
  updateTender,
  updateTenderItem,
} from "./tenders";

/**
 * The Owner records the Outcome (ADR-0044): that the Bid went out, and how each Item ended.
 *
 * Asked by a real signed-in member of every kind, three ways: the functions, the server
 * actions the screen posts to, and the database's own API. What is checked is what the
 * database holds afterwards, and who would have been told.
 */

const request = vi.hoisted(() => ({ cookies: null as unknown }));

vi.mock("next/headers", () => ({
  cookies: async () => request.cookies,
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
// Reaches for the client router's context, which does not exist under `react-server`.
vi.mock("next/navigation", () => ({ redirect: () => {} }));

const { clearSubmissionAction, recordSubmissionAction, setItemOutcomeAction } = await import(
  "@/app/actions/tenders"
);

const service = createServiceClient();
const run = crypto.randomUUID().slice(0, 8);
const at = new Date("2026-08-10T02:00:00Z");
const then = "2026-08-09T02:00:00+00:00";

const colleagues = ["member", "assignee", "admin"] as const;
const roles = ["owner", ...colleagues, "outsider", "disabled"] as const;

type Role = (typeof roles)[number];
type Staged = { tender: string; item: string; other: string };

const ids = {} as Record<Role, string>;
const stores = Object.fromEntries(
  roles.map((role) => [role, memoryCookieStore()]),
) as Record<Role, ReturnType<typeof memoryCookieStore>>;

let org = "";
let otherOrg = "";
let supplier = "";

/** Messages that would have left for the email or the group robot service. */
let sent: string[] = [];
/** Run once, just before the next write this file's process sends to the database. */
let beforeWrite: (() => Promise<void>) | null = null;
/** The tables this process has asked the database to change a row of. */
let changes: string[] = [];
/** A table whose reads fail, as they do when the database cannot be reached. */
let unreadable: string | null = null;

async function must(write: PromiseLike<{ error: unknown }>) {
  const { error } = await write;

  if (error) throw error;
}

async function staged(table: string, row: Record<string, unknown>): Promise<string> {
  const { data, error } = await service.from(table).insert(row).select("id").single();

  if (error) throw error;

  return data.id;
}

const fields = {
  clientName: "Bangkok General",
  title: "Examination gloves",
  dateReceived: "2026-08-01",
  internalQuoteDeadline: "2026-08-20",
  clientSubmissionDeadline: "2026-08-28",
  expectedDecisionDate: null,
  notes: null,
};

const tenderRow = (owner: Role) => ({
  org_id: org,
  client_name: fields.clientName,
  title: fields.title,
  date_received: fields.dateReceived,
  internal_quote_deadline: fields.internalQuoteDeadline,
  client_submission_deadline: fields.clientSubmissionDeadline,
  owner_user_id: ids[owner],
});

const itemRow = (tender_id: string) => ({
  ...{ org_id: org, tender_id, ordinal: 0 },
  ...{ product_name: "Gloves", quantity: 500, unit: "box of 50" },
});

const won = { outcome: "won", outcome_at: then };

/** Two Items, the first one quoted by the Assignee so that its Outcome is news to somebody. */
async function aTender(
  { recorded = false, owner = "owner" }: { recorded?: boolean; owner?: Role } = {},
): Promise<Staged> {
  const outcome = recorded ? won : {};
  const tender = await staged("tenders", {
    ...tenderRow(owner),
    submitted_at: recorded ? then : null,
  });
  const item = await staged("tender_items", { ...itemRow(tender), ...outcome });
  const other = await staged("tender_items", { ...itemRow(tender), ...outcome, ordinal: 1 });

  await must(
    service
      .from("tender_item_assignees")
      .insert({ org_id: org, tender_item_id: item, user_id: ids.assignee }),
  );
  await staged("quotes", {
    ...{ org_id: org, tender_item_id: item, supplier_id: supplier },
    ...{ created_by_user_id: ids.assignee, unit_price: 125.5, currency: "THB" },
    ...{ quoted_unit: "box of 50", fx_rate_mid: 1, fx_rate_applied: 1 },
    ...{ fx_rate_as_of: "2026-08-05", match_type: "exact", quoted_at: "2026-08-05" },
  });

  return { tender, item, other };
}

/** What the database holds, and who has been told. */
async function stored({ tender, item }: Staged) {
  const [{ data: t }, { data: i }, { data: bells }] = await Promise.all([
    service.from("tenders").select("submitted_at, owner_user_id").eq("id", tender).single(),
    service.from("tender_items").select("outcome, outcome_at").eq("id", item).maybeSingle(),
    service.from("notifications").select("id").eq("tender_id", tender),
  ]);

  return {
    submitted: t!.submitted_at,
    owner: roles.find((role) => ids[role] === t!.owner_user_id),
    outcome: i?.outcome,
    outcomeAt: i?.outcome_at,
    bells: bells!.length,
  };
}

const session = (who: Role) => createSessionClient(stores[who]);

/** The SQLSTATE the database's own API refused with, or how many rows it wrote. */
async function api(
  write: PromiseLike<{ data: unknown[] | null; error: { code: string } | null }>,
) {
  const { data, error } = await write;

  return error?.code ?? data?.length;
}

const patch = (who: Role, table: string, id: string, change: Record<string, unknown>) =>
  api(session(who).from(table).update(change).eq("id", id).select("id"));

const insert = (who: Role, table: string, row: Record<string, unknown>) =>
  api(session(who).from(table).insert(row).select("id"));

const upsert = (who: Role, table: string, row: Record<string, unknown>) =>
  api(session(who).from(table).upsert(row).select("id"));

function posted(values: Record<string, string>) {
  const form = new FormData();

  for (const [name, value] of Object.entries(values)) form.set(name, value);

  return form;
}

type Act = { does: string; recorded: boolean; submission?: boolean; outcome?: string | null };

const acts: Act[] = [
  { does: "records the Bid as sent", recorded: false, submission: true },
  { does: "takes that back", recorded: true, submission: false },
  ...["won", "lost", "no_bid", "cancelled"].map((outcome) => ({
    ...{ does: `records ${outcome}`, recorded: false, outcome },
  })),
  { does: "clears an Outcome", recorded: true, outcome: null },
];

/** Each way in, answering `ok`, a reason, a SQLSTATE or a count of rows. */
const ways = {
  async function(who: Role, on: Staged, act: Act) {
    const outbound = { robot: recordingRobot(), email: recordingEmail() };
    const result =
      act.submission === undefined
        ? await setItemOutcome(
            { itemId: on.item, outcome: act.outcome ?? null, decidedAt: at },
            stores[who],
            outbound,
          )
        : await recordSubmission(
            { tenderId: on.tender, submittedAt: act.submission ? at : null },
            stores[who],
          );

    sent.push(...[...outbound.email.sent, ...outbound.robot.sent].map(({ url }) => url));

    return result.ok ? "ok" : result.reason;
  },
  async action(who: Role, on: Staged, act: Act) {
    request.cookies = stores[who];

    const ref = { tenderId: on.tender, itemId: on.item };
    const state =
      act.submission === undefined
        ? await setItemOutcomeAction({}, posted({ ...ref, outcome: act.outcome ?? "" }))
        : act.submission
          ? await recordSubmissionAction({}, posted(ref))
          : await clearSubmissionAction({}, posted(ref));

    return state.error ?? "ok";
  },
  api: (who: Role, on: Staged, act: Act) =>
    act.submission === undefined
      ? patch(who, "tender_items", on.item, {
          outcome: act.outcome,
          outcome_at: act.outcome === null ? null : at.toISOString(),
        })
      : patch(who, "tenders", on.tender, {
          submitted_at: act.submission ? at.toISOString() : null,
        }),
};

const wayNames = ["function", "action", "api"] as const;

beforeAll(async () => {
  const real = globalThis.fetch;

  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);

    if (["127.0.0.1", "localhost"].includes(url.hostname)) {
      const table = url.pathname.split("/").at(-1)!;

      if (init?.method === "GET" && table === unreadable) {
        return Response.json({ code: "XX000", message: "" }, { status: 500 });
      }

      if (init?.method === "PATCH") changes.push(table);

      const due = init?.method === "PATCH" ? beforeWrite : null;

      if (due) {
        beforeWrite = null;
        await due();
      }

      return real(input, init);
    }

    sent.push(url.href);

    return Response.json({ id: "kept here", errcode: 0, errmsg: "ok" });
  });

  org = await staged("orgs", { name: `Outcome owner ${run}`, plan_id: "paid" });
  otherOrg = await staged("orgs", { name: `Outcome other ${run}`, plan_id: "paid" });
  supplier = await staged("suppliers", { org_id: org, name: "Ace Medical" });

  for (const role of roles) {
    const email = `outcome-${role}-${run}@example.test`;
    const password = "correct-horse-battery-staple";
    const account = { email, password, email_confirm: true };
    const { data, error } = await service.auth.admin.createUser(account);

    if (error) throw error;

    const org_id = role === "outsider" ? otherOrg : org;

    ids[role] = data.user.id;
    await staged("users", { id: ids[role], active_org_id: org_id, name: role, email });
    await staged("memberships", {
      ...{ user_id: ids[role], org_id },
      is_org_admin: role === "admin" || role === "outsider",
    });

    const signedIn = await signIn({ email, password }, stores[role]);

    if (!signedIn.ok) throw new Error(`could not sign in as ${role}`);
  }

  // After signing in, which a Disabled member cannot do.
  await must(
    service.from("memberships").update({ disabled_at: then }).eq("user_id", ids.disabled),
  );
  await must(
    service.from("group_robots").insert({
      ...{ org_id: org, updated_by: ids.owner },
      webhook_url: `https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=${run}`,
    }),
  );
});

beforeEach(() => {
  sent = [];
  beforeWrite = null;
  changes = [];
  unreadable = null;
});

afterAll(async () => {
  const orgs = [org, otherOrg];

  vi.unstubAllGlobals();

  for (const table of ["group_robots", "notifications", "tenders", "suppliers"]) {
    await service.from(table).delete().in("org_id", orgs);
  }

  await service.from("users").delete().in("id", Object.values(ids));
  for (const id of Object.values(ids)) await service.auth.admin.deleteUser(id);
  await service.from("orgs").delete().in("id", orgs);
});

describe.each(wayNames)("by the %s", (way) => {
  const refusal = way === "api" ? "42501" : "not_owner_outcome";
  const unseen = way === "api" ? 0 : "not_found";

  it.each(acts)("the Owner $does", async (act) => {
    const on = await aTender(act);

    expect(await ways[way]("owner", on, act)).toBe(way === "api" ? 1 : "ok");
    expect(changes).toEqual([act.submission === undefined ? "tender_items" : "tenders"]);

    const now = await stored(on);

    if (act.submission === undefined) {
      expect(now.outcome).toBe(act.outcome);
      expect(now.outcomeAt === null).toBe(act.outcome === null);
    } else {
      expect(now.submitted !== null).toBe(act.submission);
    }

    // The Assignee who quoted it is told, by email and in the group, of a win or a loss.
    const news = way !== "api" && ["won", "lost"].includes(act.outcome ?? "");

    expect(sent).toHaveLength(news ? 2 : 0);
    expect(now.bells).toBe(news ? 1 : 0);
  });

  it.each([
    ...colleagues.map((who) => [who, refusal] as const),
    ["outsider", unseen] as const,
    ["disabled", way === "api" ? 0 : "forbidden"] as const,
  ])("nobody else does: %s", async (who, answer) => {
    for (const act of acts) {
      const on = await aTender(act);
      const before = await stored(on);

      expect(await ways[way](who, on, act), act.does).toBe(answer);
      expect(await stored(on), act.does).toEqual(before);
    }

    expect(sent).toEqual([]);
    // The app says no by itself, and does not leave it to the database to.
    if (way !== "api") expect(changes).toEqual([]);
  });
});

describe("the day an Item was decided", () => {
  it("is the Owner's to move, with the Outcome left as it is", async () => {
    const on = await aTender({ recorded: true });
    const before = await stored(on);
    const moved = { outcome_at: at.toISOString() };

    for (const who of colleagues) {
      expect(await patch(who, "tender_items", on.item, moved), who).toBe("42501");
    }

    expect(await stored(on)).toEqual(before);
    expect(await patch("owner", "tender_items", on.item, moved)).toBe(1);

    const now = await stored(on);

    expect(now.outcome).toBe("won");
    expect(new Date(now.outcomeAt)).toEqual(at);
  });

  it("stands when only the Outcome is changed, which is the Owner's too", async () => {
    const on = await aTender({ recorded: true });
    const before = await stored(on);

    for (const who of colleagues) {
      expect(await patch(who, "tender_items", on.item, { outcome: "lost" }), who).toBe("42501");
    }

    expect(await stored(on)).toEqual(before);
    expect(await patch("owner", "tender_items", on.item, { outcome: "lost" })).toBe(1);
    expect(await stored(on)).toEqual({ ...before, outcome: "lost" });
  });
});

describe("an Item's id", () => {
  it.each(["owner", ...colleagues] as const)("is given out once: %s", async (who) => {
    const on = await aTender({ recorded: true });
    const items = session(who).from("tender_items");
    const again = { ...itemRow(on.tender), id: on.item };

    // A new id on the row that is there changes nothing about it.
    expect(await patch(who, "tender_items", on.item, { id: crypto.randomUUID() })).toBe(1);
    expect(await stored(on)).toMatchObject({ outcome: "won", outcomeAt: then });

    // Taken off, it is gone: the same line put back is a new Item.
    expect(await api(items.delete().eq("id", on.item).select("id"))).toBe(1);

    for (const add of [insert, upsert]) expect(await add(who, "tender_items", again)).toBe(1);

    const { data } = await service.from("tender_items").select("id").eq("tender_id", on.tender);

    expect(data).toHaveLength(3);
    expect(data!.map(({ id }) => id)).not.toContain(on.item);
  });

  it("is not one an insert can name, even while the Item is there", async () => {
    const on = await aTender({ recorded: true });
    const before = await stored(on);
    const row = { ...itemRow(on.tender), id: on.item, unit: "carton" };

    for (const add of [insert, upsert]) expect(await add("member", "tender_items", row)).toBe(1);

    const { data } = await service.from("tender_items").select("id, unit").eq("tender_id", on.tender);

    // Two new Items beside the two that were there, and the one it named is as it was.
    expect(data).toHaveLength(4);
    expect(data!.filter(({ unit }) => unit === "carton").map(({ id }) => id)).not.toContain(on.item);
    expect(await stored(on)).toEqual(before);
  });
});

describe("a Tender that could not be read", () => {
  it.each(["function", "action"] as const)("is not said to be gone, by the %s", async (way) => {
    for (const act of [acts[0], acts[2]]) {
      const on = await aTender(act);

      unreadable = act.submission === undefined ? "tender_items" : "tenders";
      expect(await ways[way]("owner", on, act), act.does).toBe("failed");
      unreadable = null;

      expect(await stored(on)).toMatchObject({ submitted: null, outcome: null, bells: 0 });
    }

    expect(changes).toEqual([]);
    expect(sent).toEqual([]);
  });
});

describe("a hand-over", () => {
  it("made while the Owner is recording is what the answer goes by", async () => {
    for (const act of [acts[0], acts[2]]) {
      const on = await aTender();

      beforeWrite = () =>
        must(
          service.from("tenders").update({ owner_user_id: ids.member }).eq("id", on.tender),
        );

      expect(await ways.function("owner", on, act)).toBe("not_owner_outcome");
      expect(await stored(on)).toMatchObject({ submitted: null, outcome: null, bells: 0 });
    }

    expect(sent).toEqual([]);
  });

  it("may be the Owner's own last word, in one write", async () => {
    const on = await aTender();
    const both = { owner_user_id: ids.member, submitted_at: then };

    expect(await patch("owner", "tenders", on.tender, both)).toBe(1);
    expect(await stored(on)).toMatchObject({ submitted: then, owner: "member" });
    expect(await patch("owner", "tenders", on.tender, { submitted_at: null })).toBe("42501");
  });

  it("cannot be taken by a colleague, on its own or with the recording", async () => {
    for (const who of colleagues) {
      const on = await aTender();
      const mine = { owner_user_id: ids[who] };

      expect(await patch(who, "tenders", on.tender, mine), who).toBe("42501");
      expect(await patch(who, "tenders", on.tender, { ...mine, submitted_at: then }), who).toBe(
        "42501",
      );
      expect(
        await updateTender({ ...fields, tenderId: on.tender, ownerUserId: ids[who] }, at, stores[who]),
      ).toEqual({ ok: false, reason: "not_owner" });
      expect(await stored(on)).toMatchObject({ submitted: null, owner: "owner" });
    }
  });

  it("comes first where the Owner is Disabled, and then the new Owner records", async () => {
    const on = await aTender({ owner: "disabled" });
    const [send] = acts;
    const mine = { owner_user_id: ids.admin };

    expect(await ways.function("admin", on, send)).toBe("not_owner_outcome");
    expect(await ways.api("admin", on, send)).toBe("42501");
    expect(await ways.api("admin", on, acts[2])).toBe("42501");
    expect(await patch("admin", "tenders", on.tender, { ...mine, submitted_at: then })).toBe(
      "42501",
    );
    expect(await stored(on)).toMatchObject({ submitted: null, outcome: null, owner: "disabled" });

    expect(
      await updateTender({ ...fields, tenderId: on.tender, ownerUserId: ids.admin }, at, stores.admin),
    ).toEqual({ ok: true });

    for (const act of [send, acts[2]]) expect(await ways.function("admin", on, act)).toBe("ok");
  });
});

/**
 * Two transactions at once. PostgREST cannot hold one open, so each is made on a connection of
 * its own, the Owner's as PostgREST makes one. Nothing here is a matter of timing: the first
 * commits once Postgres reports the second waiting for it, or once the second has finished.
 */
describe("a hand-over at the same moment", () => {
  type Write = (tx: postgres.ReservedSql) => Promise<{ count: number }>;

  let sql: postgres.Sql;

  beforeAll(() => {
    sql = postgres(process.env.SUPABASE_DB_URL!, { max: 3, onnotice: () => {} });
  });

  afterAll(() => sql.end());

  const byTheOwner =
    (write: Write): Write =>
    async (tx) => {
      const claims = JSON.stringify({ sub: ids.owner, role: "authenticated" });

      await tx`select set_config('request.jwt.claims', ${claims}, true)`;
      await tx`set local role authenticated`;

      return write(tx);
    };

  const handOver =
    ({ tender }: Staged): Write =>
    async (tx) =>
      tx`update tenders set owner_user_id = ${ids.member} where id = ${tender}`;

  /** How many rows each wrote, or the SQLSTATE the second was refused with. */
  async function together(first: Write, second: Write, waits: boolean) {
    const [one, two] = [await sql.reserve(), await sql.reserve()];

    try {
      const [{ pid }] = await two`select pg_backend_pid() as pid`;

      await one`begin`;
      await two`begin`;
      // A second one that is not to wait is refused if it does, and not left hanging.
      if (!waits) await two`set local lock_timeout = '2s'`;

      const { count } = await first(one);
      const answered = second(two).then(
        (written) => written.count,
        (error: { code: string }) => error.code,
      );
      const waiting = async () => {
        const [row] = await sql`select cardinality(pg_blocking_pids(${pid})) as by`;

        return row.by > 0;
      };

      if (waits) await expect.poll(waiting, { timeout: 4000 }).toBe(true);
      else await answered;

      await one`commit`;

      const answer = await answered;

      await two`commit`;

      return [count, answer];
    } finally {
      await one`rollback`;
      await two`rollback`;
      one.release();
      two.release();
    }
  }

  const takingBack =
    (on: Staged): Write =>
    async (tx) =>
      tx`update tenders set submitted_at = null where id = ${on.tender}`;

  const onAnItem: [string, (on: Staged) => Write][] = [
    [
      "clearing an Outcome",
      (on) => async (tx) =>
        tx`update tender_items set outcome = null, outcome_at = null where id = ${on.item}`,
    ],
    [
      "adding an Item already decided",
      (on) => async (tx) =>
        tx`insert into tender_items ${tx({ ...itemRow(on.tender), ...won })}`,
    ],
  ];

  it("takes turns with the Bid, and the later one goes by the Owner there is then", async () => {
    const on = await aTender({ recorded: true });
    const before = await stored(on);

    expect(await together(handOver(on), byTheOwner(takingBack(on)), true)).toEqual([1, "42501"]);
    expect(await stored(on)).toEqual({ ...before, owner: "member" });

    const other = await aTender({ recorded: true });

    expect(await together(byTheOwner(takingBack(other)), handOver(other), true)).toEqual([1, 1]);
    expect(await stored(other)).toMatchObject({ submitted: null, owner: "member" });
  });

  // An Item's write that waited for its Tender could be waited for by whoever holds the Tender.
  it.each(onAnItem)("neither waits for the Owner %s", async (_does, write) => {
    const on = await aTender({ recorded: true });
    const other = await aTender({ recorded: true });

    expect(await together(handOver(on), byTheOwner(write(on)), false)).toEqual([1, 1]);
    expect(await together(byTheOwner(write(other)), handOver(other), false)).toEqual([1, 1]);
  });
});

describe("a row that arrives with it filled in", () => {
  it.each(colleagues)("is refused from a colleague: %s", async (who) => {
    const on = await aTender();
    const tender = { ...tenderRow("owner"), id: crypto.randomUUID(), submitted_at: then };
    const item = { ...itemRow(on.tender), ...won };
    // By the Tender and not by an id: a new Item's id is the database's own.
    const items = async () =>
      (await service.from("tender_items").select("id").eq("tender_id", on.tender).order("id")).data;
    const before = await items();

    expect(before).toHaveLength(2);
    expect(await insert(who, "tenders", tender)).toBe("42501");
    expect(await insert(who, "tender_items", item)).toBe("42501");
    expect((await service.from("tenders").select("id").eq("id", tender.id)).data).toEqual([]);
    expect(await items()).toEqual(before);

    // Over the row that is there: an update of the Tender, and a new Item.
    expect(await upsert(who, "tenders", { ...tender, id: on.tender })).toBe("42501");
    expect(await upsert(who, "tender_items", { ...item, id: on.item })).toBe("42501");
    // And by naming another Tender for the Item, one that is their own.
    const own = await aTender({ owner: who });

    expect(await patch(who, "tender_items", on.item, { tender_id: own.tender, ...won })).toBe(
      "42501",
    );
    expect(await stored(on)).toMatchObject({ submitted: null, outcome: null });

    // Taken off and put back already decided.
    expect(await api(session(who).from("tender_items").delete().eq("id", on.item).select("id"))).toBe(1);
    expect(await insert(who, "tender_items", { ...item, id: on.item })).toBe("42501");
    expect(await items()).toEqual(before!.filter(({ id }) => id !== on.item));
  });

  it("is the Owner's to enter", async () => {
    const id = crypto.randomUUID();

    expect(await insert("owner", "tenders", { ...tenderRow("owner"), id, submitted_at: then })).toBe(1);
    expect(await insert("owner", "tender_items", { ...itemRow(id), ...won })).toBe(1);
  });
});

describe("everything else about a Tender", () => {
  it.each(colleagues)("is still a colleague's to correct, once recorded: %s", async (who) => {
    const on = await aTender({ recorded: true });
    const before = await stored(on);
    const line = { productName: "Masks", description: null, quantity: 3, unit: "box" };

    expect(
      await updateTender({ ...fields, title: `Corrected by ${who}`, tenderId: on.tender }, at, stores[who]),
    ).toEqual({ ok: true });
    expect(await updateTenderItem({ ...line, itemId: on.item }, stores[who])).toEqual({ ok: true });
    expect(await addTenderItems({ tenderId: on.tender, items: [line] }, stores[who])).toMatchObject({
      ok: true,
    });
    expect(await removeTenderItem(on.other, stores[who])).toEqual({ ok: true });

    // Naming the columns and leaving them as they are is not recording anything.
    expect(await patch(who, "tenders", on.tender, { notes: who, submitted_at: then })).toBe(1);
    expect(await patch(who, "tender_items", on.item, { unit: "carton", ...won })).toBe(1);
    const whole = { ...tenderRow("owner"), id: on.tender, submitted_at: then };

    expect(await upsert(who, "tenders", whole)).toBe(1);

    // And a new one of either, with nothing recorded on it.
    expect(await insert(who, "tenders", tenderRow("owner"))).toBe(1);
    expect(await insert(who, "tender_items", itemRow(on.tender))).toBe(1);

    expect(await stored(on)).toEqual(before);
  });
});
