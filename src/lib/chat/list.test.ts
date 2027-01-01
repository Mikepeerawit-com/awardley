import { inspect } from "node:util";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { POST } from "@/app/api/mcp/route";
import { JourneyWorld, type JourneyMember } from "@/journeys/fixtures";
import { createServiceClient } from "@/lib/supabase/service-client";
import { listMyWork } from "@/lib/tenders/my-work";
import { updateTender } from "@/lib/tenders/tenders";
import {
  forgetCalls,
  justBefore,
  mcpRequest,
  morning,
  saved,
  secretOf,
  sendCode,
  sendList,
  switchOnFor,
} from "@/test/chat";

import { createConnectCode } from "./connection";

/**
 * What the assistant is told, asked the way it asks: through the address, by secret, against the
 * real local database (ADR-0046).
 *
 * Every date is placed round one fixed morning, Tuesday 5 January 2027 in Bangkok.
 */

const world = new JourneyWorld();
const service = createServiceClient();

/** In both organisations, and connected to the bot once for each. */
let mali: JourneyMember;
let anan: JourneyMember;
let nok: JourneyMember;
let first = "";
let second = "";
let supplier = "";

const sender = { maliFirst: "", maliSecond: "", anan: "", nok: "" };

async function connect(who: JourneyMember, orgId = first): Promise<string> {
  await saved(service.from("users").update({ active_org_id: orgId }).eq("id", who.id));

  const id = `made-up-${crypto.randomUUID()}`;
  const made = await createConnectCode(await world.signedInStore(who), new Date(morning), orgId);

  expect((await sendCode(id, made!.code)).status).toBe("connected");

  return id;
}

async function insertAll(table: string, rows: object[]) {
  // In pieces, because one insert of a thousand rows is a long line to send.
  for (let from = 0; from < rows.length; from += 500) {
    const { error } = await service.from(table).insert(rows.slice(from, from + 500));

    if (error) throw error;
  }
}

type Item = { id: string; outcome?: string; name?: string; price?: number };

const items = (count: number): Item[] =>
  Array.from({ length: count }, () => ({ id: crypto.randomUUID() }));

/**
 * What a test calls each Tender. The database numbers them itself, `T-1001` and on in every
 * organisation, so one reference may be two Tenders. A reference this organisation has not
 * given out fails the test. One that both have given out reads as this one's, which is why
 * whose lines they are is asked of the text itself, below.
 */
const labels = new Map<string, string>();

const labelled = (text: string, orgId: string) =>
  text.replace(/T-\d+/g, (reference) => {
    const label = labels.get(`${orgId} ${reference}`);

    if (label === undefined) throw new Error(`${reference} is not this organisation's`);

    return label;
  });

/** One Tender with its Items, each Item held by everybody in `assigned`. */
async function aTender(
  label: string,
  {
    owner = nok,
    orgId = first,
    assigned = [],
    holds = items(1),
    ...fields
  }: {
    owner?: JourneyMember;
    orgId?: string;
    assigned?: JourneyMember[];
    holds?: Item[];
    client_name?: string;
    title?: string;
    internal_quote_deadline?: string;
    client_submission_deadline?: string;
    expected_decision_date?: string;
    submitted_at?: string;
  } = {},
): Promise<{ id: string; holds: Item[]; reference: string }> {
  const id = crypto.randomUUID();

  await insertAll("tenders", [
    {
      id,
      org_id: orgId,
      owner_user_id: owner.id,
      client_name: "Example Hospital",
      title: "Example request",
      date_received: "2026-12-20",
      internal_quote_deadline: "2027-01-08",
      client_submission_deadline: "2027-01-12",
      ...fields,
    },
  ]);

  const { data, error } = await service
    .from("tenders")
    .select("reference")
    .eq("id", id)
    .single();

  if (error) throw error;

  labels.set(`${orgId} ${data.reference}`, label);
  await insertAll(
    "tender_items",
    holds.map((item, ordinal) => ({
      id: item.id,
      org_id: orgId,
      tender_id: id,
      ordinal,
      product_name: item.name ?? "Example gloves",
      quantity: 1,
      unit: "piece",
      outcome: item.outcome ?? null,
      outcome_at: item.outcome ? "2027-01-04T02:00:00Z" : null,
      selling_price_per_unit: item.price ?? null,
      landed_cost_per_unit: item.price ?? null,
    })),
  );
  await insertAll(
    "tender_item_assignees",
    assigned.flatMap((who) =>
      holds.map((item) => ({ org_id: orgId, tender_item_id: item.id, user_id: who.id })),
    ),
  );

  return { id, holds, reference: data.reference };
}

const aQuote = (item: Item, who: JourneyMember, unitPrice = 10) =>
  insertAll("quotes", [
    {
      ...{ org_id: first, tender_item_id: item.id, supplier_id: supplier },
      ...{ created_by_user_id: who.id, unit_price: unitPrice, currency: "THB" },
      ...{ quoted_unit: "piece", match_type: "exact" },
      ...{ fx_rate_mid: 1, fx_rate_applied: 1, fx_rate_as_of: "2027-01-04" },
      ...{ quoted_at: "2027-01-04" },
    },
  ]);

/** The text exactly as the bot gets it. */
async function rawListFor(senderId: string, at = morning): Promise<string> {
  const answer = await sendList(senderId, at);

  expect(answer.status).toBe("ok");

  return answer.text;
}

const listFor = async (senderId: string, at = morning): Promise<string> =>
  labelled(await rawListFor(senderId, at), senderId === sender.maliSecond ? second : first);

beforeAll(async () => {
  first = await world.createOrg("First Example Co");
  second = await world.createOrg("Second Example Co");
  mali = await world.createMember(first, { name: "Mali Example", emailPrefix: "list-mali" });
  anan = await world.createMember(first, { name: "Anan Example", emailPrefix: "list-anan" });
  nok = await world.createMember(first, { name: "Nok Example", emailPrefix: "list-nok" });
  await insertAll("memberships", [
    { user_id: mali.id, org_id: second },
    { user_id: nok.id, org_id: second },
  ]);

  const { data, error } = await service
    .from("suppliers")
    .insert({ org_id: first, name: `Example Supply ${world.run}` })
    .select("id")
    .single();

  if (error) throw error;

  supplier = data.id;
  switchOnFor(mali.id, anan.id, nok.id);
  sender.maliSecond = await connect(mali, second);
  sender.maliFirst = await connect(mali);
  sender.anan = await connect(anan);
  sender.nok = await connect(nok);
});

beforeEach(() => switchOnFor(mali.id, anan.id, nok.id));

afterEach(async () => {
  vi.restoreAllMocks();
  await saved(service.from("tenders").delete().in("org_id", [first, second]));
  await saved(
    service.from("users").update({ locale: "en", active_org_id: first }).eq("id", mali.id),
  );
  await saved(
    service.from("orgs").update({ timezone: "Asia/Bangkok" }).in("id", [first, second]),
  );
  labels.clear();
  vi.unstubAllEnvs();
});

afterAll(() => world.cleanup());

describe("the text", () => {
  beforeEach(async () => {
    await aTender("R-101", { assigned: [mali], holds: items(3) });
    await aTender("R-102", { assigned: [mali], internal_quote_deadline: "2027-01-05" });
    await aTender("R-103", { assigned: [mali], internal_quote_deadline: "2027-01-04" });
    await aTender("R-104", { owner: mali });
    await aTender("R-105", {
      owner: mali,
      internal_quote_deadline: "2027-01-02",
      client_submission_deadline: "2027-01-05",
    });
    await aTender("R-106", {
      owner: mali,
      internal_quote_deadline: "2027-01-02",
      client_submission_deadline: "2027-01-04",
    });
    await aTender("R-107", {
      owner: mali,
      submitted_at: "2027-01-03T02:00:00Z",
      expected_decision_date: "2027-01-20",
    });
  });

  it("is short, dated for the company and in the reader's English", async () => {
    expect(await listFor(sender.maliFirst)).toBe(
      [
        "Your Awardley list, Tue 5 Jan",
        "",
        "Prices you owe",
        "R-103 · 1 item · was due Mon 4 Jan",
        "R-102 · 1 item · due today",
        "R-101 · 3 items · due Fri 8 Jan",
        "",
        "Requests you own",
        "R-106 · not marked as sent, past the client's date · Mon 4 Jan",
        "R-105 · bid due to the client · today",
        "R-104 · prices due from the team · Fri 8 Jan",
        "R-107 · ask the client for their decision · Wed 20 Jan",
        "",
        "Open Awardley to work on these.",
      ].join("\n"),
    );
  });

  it("is in Chinese for somebody who reads the app in Chinese", async () => {
    await saved(service.from("users").update({ locale: "zh-Hans" }).eq("id", mali.id));

    expect(await listFor(sender.maliFirst)).toBe(
      [
        "你的 Awardley 清单，1月5日周二",
        "",
        "等待你报价",
        "R-103 · 1 个产品项 · 已逾期，原定 1月4日周一 截止",
        "R-102 · 1 个产品项 · 今天截止",
        "R-101 · 3 个产品项 · 1月8日周五 截止",
        "",
        "你负责的招标",
        "R-106 · 没有标记为已发给客户，已过答复客户截止日 · 1月4日周一",
        "R-105 · 客户投标截止 · 今天",
        "R-104 · 内部报价截止 · 1月8日周五",
        "R-107 · 向客户询问决标结果 · 1月20日周三",
        "",
        "请打开 Awardley 处理以上事项。",
      ].join("\n"),
    );
  });
});

describe("what is on it", () => {
  it("is one sentence when nothing is waiting", async () => {
    await aTender("R-201", { owner: anan, assigned: [nok] });

    expect(await listFor(sender.maliFirst)).toBe("Nothing is waiting for you in Awardley.");
  });

  it("leaves out an owned Tender that is decided", async () => {
    await aTender("R-211", { owner: mali, holds: [{ ...items(1)[0], outcome: "won" }] });
    await aTender("R-213", { owner: mali, holds: [...items(1), { ...items(1)[0], outcome: "lost" }] });

    const text = await listFor(sender.maliFirst);

    expect(text).toContain("R-213");
    expect(text).not.toContain("R-211");
  });

  it.each([
    ["en", "awaiting the client's decision", "Nothing is waiting for you"],
    ["zh-Hans", "等待客户决标", "没有等待你处理的事项"],
  ])("has an owned Tender that waits with no day to ask on, alone or last, in %s", async (locale, said, empty) => {
    await saved(service.from("users").update({ locale }).eq("id", mali.id));
    await aTender("R-212", { owner: mali, submitted_at: "2027-01-03T02:00:00Z" });

    const alone = await listFor(sender.maliFirst);

    expect(alone).toContain(`\nR-212 · ${said}\n`);
    expect(alone).not.toContain(empty);

    await aTender("R-214", {
      owner: mali,
      submitted_at: "2027-01-03T02:00:00Z",
      expected_decision_date: "2027-12-20",
    });

    expect((await listFor(sender.maliFirst)).match(/^R-\d+/gm)).toEqual(["R-214", "R-212"]);
  });

  it("is only ever the person's own, in the company they connected", async () => {
    // Both organisations count on from one number, so each reference below is given out twice.
    await saved(
      service
        .from("tender_reference_counters")
        .upsert([first, second].map((org_id) => ({ org_id, last_issued: 5_000 }))),
    );

    const mine = await aTender("R-301", {
      ...{ assigned: [mali], owner: mali, holds: items(2) },
      internal_quote_deadline: "2027-01-06",
    });
    const anans = await aTender("R-302", {
      ...{ assigned: [anan], owner: anan, holds: items(3) },
      internal_quote_deadline: "2027-01-07",
    });
    const mineThere = await aTender("R-303", {
      ...{ orgId: second, assigned: [mali], owner: mali, holds: items(4) },
      internal_quote_deadline: "2027-01-08",
    });
    const noksThere = await aTender("R-304", {
      ...{ orgId: second, assigned: [nok], owner: nok, holds: items(5) },
      internal_quote_deadline: "2027-01-09",
    });

    expect(mineThere.reference).toBe(mine.reference);
    expect(noksThere.reference).toBe(anans.reference);

    // The whole text as it is sent, because a line too many may carry a reference that belongs.
    const whole = (reference: string, count: number, day: string) =>
      [
        "Your Awardley list, Tue 5 Jan",
        `Prices you owe\n${reference} · ${count} items · due ${day}`,
        `Requests you own\n${reference} · prices due from the team · ${day}`,
        "Open Awardley to work on these.",
      ].join("\n\n");

    // Whichever of the two they are looking at in the app just now.
    for (const active of [first, second]) {
      await saved(service.from("users").update({ active_org_id: active }).eq("id", mali.id));

      expect(await rawListFor(sender.maliFirst)).toBe(whole(mine.reference, 2, "Wed 6 Jan"));
      expect(await rawListFor(sender.maliSecond)).toBe(
        whole(mineThere.reference, 4, "Fri 8 Jan"),
      );
    }

    expect(await rawListFor(sender.anan)).toBe(whole(anans.reference, 3, "Thu 7 Jan"));
    // Connected to the first only, so what they have in the second stays there.
    expect(await rawListFor(sender.nok)).toBe("Nothing is waiting for you in Awardley.");
  });

  it.each([
    ["the Items are read", /\/tender_items\?.*product_name/],
    ["their own answers are read", /\/quotes\?/],
  ])("leaves out a price they stop owing just before %s", async (_when, address) => {
    // Anan stays on it, so the Item still has an Assignee afterwards.
    const { holds } = await aTender("R-311", { assigned: [mali, anan] });

    expect(await listFor(sender.maliFirst)).toContain("R-311");

    const came = justBefore(address, () =>
      saved(
        service
          .from("tender_item_assignees")
          .delete()
          .match({ tender_item_id: holds[0].id, user_id: mali.id }),
      ),
    );

    expect(await rawListFor(sender.maliFirst)).toBe("Nothing is waiting for you in Awardley.");
    expect(came()).toBe(true);
  });

  it("leaves out a Tender that is handed over just before its Items are read", async () => {
    const { id } = await aTender("R-321", { owner: mali });

    expect(await listFor(sender.maliFirst)).toContain("R-321");

    const came = justBefore(/\/tender_items\?(?!.*product_name)/, () =>
      saved(service.from("tenders").update({ owner_user_id: anan.id }).eq("id", id)),
    );

    expect(await rawListFor(sender.maliFirst)).toBe("Nothing is waiting for you in Awardley.");
    expect(came()).toBe(true);
  });

  it("counts the same prices as My work", async () => {
    const mixed = await aTender("R-401", {
      assigned: [mali, anan],
      holds: [...items(5), { ...items(1)[0], outcome: "cancelled" }],
    });

    // Mali has answered two of the five. Anan answered another, which is not Mali's answer.
    await aQuote(mixed.holds[0], mali);
    await insertAll("no_supplier_found", [
      { org_id: first, tender_item_id: mixed.holds[1].id, user_id: mali.id },
    ]);
    await aQuote(mixed.holds[2], anan);
    await aTender("R-402", { assigned: [mali], holds: items(2) });
    await aTender("R-403", { assigned: [mali], submitted_at: "2027-01-03T02:00:00Z" });
    await aTender("R-404", { assigned: [anan], holds: items(4) });
    await aTender("R-405", { orgId: second, assigned: [mali], holds: items(4) });

    for (const [who, senderId, expected] of [
      [mali, sender.maliFirst, [["R-401", 3], ["R-402", 2]]],
      [anan, sender.anan, [["R-401", 4], ["R-404", 4]]],
    ] as const) {
      const screen = await listMyWork("2027-01-05", first, await world.signedInStore(who));
      // Lines and not an object, which would keep one of two lines with the same reference.
      const onScreen = [
        ...Map.groupBy(screen, (row) => labelled(row.reference, first)),
      ].map(([reference, rows]) => [reference, rows.length]);
      const inChat = [...(await listFor(senderId)).matchAll(/^(\S+) · (\d+) items?/gm)].map(
        ([, reference, count]) => [reference, Number(count)],
      );

      expect(onScreen).toEqual(expected);
      expect(inChat).toEqual(onScreen);
    }
  });

  it("follows a Tender that is handed over", async () => {
    const { id } = await aTender("R-501", { owner: mali });

    expect(await listFor(sender.maliFirst)).toContain("R-501");
    expect(await listFor(sender.anan)).not.toContain("R-501");

    const handed = await updateTender(
      {
        tenderId: id,
        ownerUserId: anan.id,
        clientName: "Example Hospital",
        title: "Example request",
        dateReceived: "2026-12-20",
        internalQuoteDeadline: "2027-01-08",
        clientSubmissionDeadline: "2027-01-12",
        expectedDecisionDate: null,
        notes: null,
      },
      new Date(morning),
      await world.signedInStore(mali),
    );

    expect(handed.ok).toBe(true);
    expect(await listFor(sender.maliFirst)).not.toContain("R-501");
    expect(await listFor(sender.anan)).toContain("R-501");
  });

  it("names nothing but the reference, however much the Tender holds", async () => {
    const { id, holds } = await aTender("R-601", {
      owner: mali,
      assigned: [mali],
      client_name: "SALT-CLIENT",
      title: "SALT-TITLE",
      holds: [
        { ...items(1)[0], name: "SALT-ITEM", price: 987_654 },
        { ...items(1)[0], name: "SALT-OTHER", price: 987_654 },
      ],
    });
    await saved(
      service.from("suppliers").update({ name: "SALT-SUPPLIER" }).eq("id", supplier),
    );
    await aQuote(holds[1], mali, 987_654);

    const salted = await service
      .from("tenders")
      .update({ notes: "SALT-NOTE" })
      .eq("id", id)
      .select("notes, reporting_currency");

    // It is all there to be named, the currency the Tender was stamped with included.
    expect(salted.data).toEqual([{ notes: "SALT-NOTE", reporting_currency: "THB" }]);

    const said = (["log", "info", "warn", "error", "debug"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {}),
    );
    const ids = [id, mali.id, mali.name, first, ...holds.map((item) => item.id)];
    const expectNothingOf = (told: string) => {
      expect(told).not.toMatch(/SALT|987|THB|฿|http|Example/);
      for (const hidden of ids) expect(told).not.toContain(hidden);
    };

    for (const locale of ["en", "zh-Hans"]) {
      await saved(service.from("users").update({ locale }).eq("id", mali.id));

      const text = await listFor(sender.maliFirst);

      // It did read this Tender, and in both parts.
      expect(text.match(/R-601/g)).toHaveLength(2);
      expectNothingOf(text);
      // And the whole of the answer, with everything the protocol puts round the text.
      await forgetCalls();
      expectNothingOf(await (await POST(mcpRequest(secretOf(sender.maliFirst)))).text());
    }

    // A database that says what was in the row when it cannot read it.
    const send = globalThis.fetch;
    const told = { code: "XX000", message: `SALT-ITEM 987654 ${id}`, details: "SALT-CLIENT" };

    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) =>
      String(input).includes("/tender_items?")
        ? Promise.resolve(Response.json(told, { status: 500 }))
        : send(input, init),
    );
    await forgetCalls();

    const refused = await (await POST(mcpRequest(secretOf(sender.maliFirst)))).text();
    // As the console writes it, with the message and the cause of an error.
    const logged = inspect(said.flatMap((spy) => spy.mock.calls), { depth: null });

    expect(refused).toContain("Awardley could not answer.");
    expectNothingOf(refused);
    expect(logged).toContain("XX000");
    expectNothingOf(logged);
  });
});

describe("the day", () => {
  it("changes at midnight in Bangkok, not at the server's", async () => {
    await aTender("R-701", { assigned: [mali], internal_quote_deadline: "2027-01-05" });

    const before = await listFor(sender.maliFirst, "2027-01-05T16:59:59Z");
    const after = await listFor(sender.maliFirst, "2027-01-05T17:00:00Z");

    expect(before).toContain("list, Tue 5 Jan\n");
    expect(before).toContain("R-701 · 1 item · due today");
    expect(after).toContain("list, Wed 6 Jan\n");
    expect(after).toContain("R-701 · 1 item · was due Tue 5 Jan");
  });

  it("is the day of the company that is asked about", async () => {
    await saved(
      service.from("orgs").update({ timezone: "America/New_York" }).eq("id", second),
    );
    await aTender("R-711", { orgId: second, owner: mali });
    await aTender("R-712", { owner: mali });

    expect(await listFor(sender.maliFirst)).toContain("list, Tue 5 Jan\n");
    expect(await listFor(sender.maliSecond)).toContain("list, Mon 4 Jan\n");
  });
});

describe("more than a thousand rows", () => {
  it("counts every Item that is owed", async () => {
    await aTender("R-801", { assigned: [mali], holds: items(1_203) });

    expect(await listFor(sender.maliFirst)).toContain("R-801 · 1,203 items · ");
  }, 30_000);

  it("sees the one open Item behind a thousand decided ones", async () => {
    const holds = items(1_101)
      .map((item) => ({ ...item, outcome: "won" }) as Item)
      .sort((a, b) => (a.id < b.id ? -1 : 1));

    holds[holds.length - 1].outcome = undefined;
    await aTender("R-811", { owner: mali, holds });

    expect(await listFor(sender.maliFirst)).toContain("R-811");
  }, 30_000);

  it("lists twenty Tenders and counts the rest", async () => {
    const ids = Array.from({ length: 1_025 }, () => crypto.randomUUID());

    await insertAll(
      "tenders",
      ids.map((id) => ({
        ...{ id, org_id: first, owner_user_id: mali.id },
        ...{ client_name: "Example Hospital", title: "Example", date_received: "2026-12-20" },
        ...{ internal_quote_deadline: "2027-01-08", client_submission_deadline: "2027-01-12" },
      })),
    );
    await insertAll(
      "tender_items",
      ids.map((tender_id) => ({
        ...{ tender_id, org_id: first, ordinal: 0, product_name: "Example gloves" },
        ...{ quantity: 1, unit: "piece" },
      })),
    );

    const text = await rawListFor(sender.maliFirst);

    expect(text.match(/^T-\d+ · /gm)).toHaveLength(20);
    expect(text).toContain("\nand 1005 more in Awardley\n");
  }, 60_000);
});
