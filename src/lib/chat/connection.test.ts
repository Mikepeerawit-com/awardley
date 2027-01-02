import { createHash, randomBytes } from "node:crypto";

import postgres from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { JourneyWorld, type JourneyMember } from "@/journeys/fixtures";
import { createServiceClient } from "@/lib/supabase/service-client";
import {
  createSessionClient,
  memoryCookieStore,
  type SessionCookieStore,
} from "@/lib/supabase/session-client";
import { reportUnlessRoutine } from "@/test/postgres-notices";
import {
  aSecret,
  addressesAsked,
  callTool,
  justBefore,
  morning,
  saved,
  secretOf,
  sendCode,
  sendList,
  switchOnFor,
} from "@/test/chat";

import {
  codeAlphabet,
  createConnectCode,
  disconnectChat,
  chatConnection,
  isOnFor,
} from "./connection";

/**
 * Connecting a chat ID and taking it away again, against the real local database: the code
 * from Settings, the bot's two addresses, and the function in between (ADR-0046).
 */

const world = new JourneyWorld();
const service = createServiceClient();

/** A place in both organisations, looking at the first. */
let mali: JourneyMember;
let anan: JourneyMember;
let first = "";
let second = "";
/** The one Mali is looking at, which is the one their Settings page is drawn for. */
let shown = "";
let maliStore: SessionCookieStore;
let ananStore: SessionCookieStore;

/** As a secret's hash is kept, and of no secret at all. */
const aHash = () => randomBytes(32).toString("hex");

/** Made up for one test, so no two of them meet in the table. */
const aSender = () => `made-up-${crypto.randomUUID()}`;

const minutesLater = (minutes: number) =>
  new Date(new Date(morning).getTime() + minutes * 60_000).toISOString();

async function aCode(store = maliStore, at = morning): Promise<string> {
  const page = store === maliStore ? shown : first;
  const made = await createConnectCode(store, new Date(at), page);

  if (made === null) throw new Error("no code was made");

  return made.code;
}

async function lookAt(orgId: string) {
  await saved(service.from("users").update({ active_org_id: orgId }).eq("id", mali.id));
  shown = orgId;
}

async function linksOf(who: JourneyMember) {
  const { data, error } = await service
    .from("chat_links")
    .select("org_id, sender_id")
    .eq("user_id", who.id)
    .order("connected_at");

  if (error) throw error;

  return data;
}

const connected = (who: JourneyMember, company: string) => ({
  status: "connected",
  name: who.name,
  company: `${company} ${world.run}`,
  secret: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
});

beforeAll(async () => {
  first = await world.createOrg("First Example Co");
  second = await world.createOrg("Second Example Co");
  mali = await world.createMember(first, { name: "Mali Example", emailPrefix: "chat-mali" });
  anan = await world.createMember(first, { name: "Anan Example", emailPrefix: "chat-anan" });
  await saved(service.from("memberships").insert({ user_id: mali.id, org_id: second }));
  shown = first;
  maliStore = await world.signedInStore(mali);
  ananStore = await world.signedInStore(anan);
});

beforeEach(() => switchOnFor(mali.id, anan.id));

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();

  const people = [mali.id, anan.id];

  await saved(service.from("chat_links").delete().in("user_id", people));
  await saved(service.from("chat_link_codes").delete().in("user_id", people));
  await saved(
    service.from("memberships").update({ disabled_at: null }).in("user_id", people),
  );
  await saved(service.from("users").update({ disabled_at: null }).in("id", people));
  await lookAt(first);
});

afterAll(() => world.cleanup());

describe("a Connect Code", () => {
  it("is two groups of four that nobody can misread, and is kept only as a hash", async () => {
    const code = await aCode();

    expect(codeAlphabet).not.toMatch(/[01OIL]/);
    expect(codeAlphabet).toHaveLength(31);
    expect(code).toMatch(new RegExp(`^AW-[${codeAlphabet}]{4}-[${codeAlphabet}]{4}$`));
    expect(await aCode()).not.toBe(code);

    const { data } = await service
      .from("chat_link_codes")
      .select("code_hash, expires_at")
      .eq("user_id", mali.id);

    expect(data).toEqual([
      {
        code_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
        expires_at: expect.stringContaining("2027-01-05T02:10:00"),
      },
    ]);
  });

  it("connects the chat ID that sent it, and says to whom", async () => {
    const sender = aSender();

    expect(await sendCode(sender, await aCode())).toEqual(connected(mali, "First Example Co"));
    expect(await linksOf(mali)).toEqual([{ org_id: first, sender_id: sender }]);
    expect((await sendList(sender)).status).toBe("ok");
  });

  it.each([
    ["in small letters", (code: string) => code.toLowerCase()],
    ["with spaces round it", (code: string) => `  ${code} `],
    ["without the first dash", (code: string) => code.replace("AW-", "AW")],
    ["without either dash", (code: string) => code.replaceAll("-", "")],
  ])("is taken %s", async (_how, typed) => {
    expect((await sendCode(aSender(), typed(await aCode()))).status).toBe("connected");
  });

  it("works once", async () => {
    const code = await aCode();
    const sender = aSender();

    expect((await sendCode(sender, code)).status).toBe("connected");
    expect(await sendCode(sender, code)).toEqual({ status: "invalid_code" });
    expect(await sendCode(aSender(), code)).toEqual({ status: "invalid_code" });
  });

  it("runs out at ten minutes, and works until then", async () => {
    const code = await aCode();

    expect(await sendCode(aSender(), code, minutesLater(10))).toEqual({
      status: "invalid_code",
    });
    expect((await sendCode(aSender(), code, minutesLater(9.99))).status).toBe("connected");
  });

  it("is dead as soon as the same person has a newer one, for another company too", async () => {
    const older = await aCode();

    await lookAt(second);

    const newer = await aCode();

    expect(await sendCode(aSender(), older)).toEqual({ status: "invalid_code" });
    expect((await sendCode(aSender(), newer)).status).toBe("connected");
  });

  it("says the same of one that was never made and of something that is no code", async () => {
    for (const typed of ["AW-AAAA-AAAA", "AW-AAAA", "AW-AAAA-AAA0", "list"]) {
      expect(await sendCode(aSender(), typed)).toEqual({ status: "invalid_code" });
    }
  });

  it("gives one link when it arrives five times at once", async () => {
    const code = await aCode();
    const answers = await Promise.all(
      Array.from({ length: 5 }, () => sendCode(aSender(), code)),
    );

    expect(answers.map(({ status }) => status).sort()).toEqual([
      "connected",
      ...Array.from({ length: 4 }, () => "invalid_code"),
    ]);
    expect(await linksOf(mali)).toHaveLength(1);
  });

  it("makes a second call wait for the first, and then finds the code used", async () => {
    const connect = () =>
      postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: reportUnlessRoutine });
    const [one, two] = [connect(), connect()];

    await aCode();

    const { data } = await service
      .from("chat_link_codes")
      .select("code_hash")
      .eq("user_id", mali.id)
      .single();
    const redeem = (sql: postgres.Sql | postgres.TransactionSql) => sql`
      select status from redeem_chat_link_code(
        ${data!.code_hash}, 'clawbot', ${aSender()}, ${[mali.id]}::uuid[], ${morning},
        ${aHash()}
      )`;

    try {
      let later: Promise<unknown[]> | undefined;

      await one.begin(async (tx) => {
        expect([...(await redeem(tx))]).toEqual([{ status: "connected" }]);

        // Sent while the first has not committed, which is the moment that matters.
        later = redeem(two).then((rows) => [...rows]);
        await new Promise((resolve) => setTimeout(resolve, 300));
      });

      expect(await later).toEqual([{ status: "invalid_code" }]);
      expect(await linksOf(mali)).toHaveLength(1);
    } finally {
      await Promise.all([one.end(), two.end()]);
    }
  });

  it("is no good once the Membership or the account behind it has ended", async () => {
    const ended = { disabled_at: morning };

    const forMembership = await aCode();
    await saved(
      service.from("memberships").update(ended).match({ user_id: mali.id, org_id: first }),
    );
    expect(await sendCode(aSender(), forMembership)).toEqual({ status: "invalid_code" });

    const forAccount = await aCode(ananStore);
    await saved(service.from("users").update(ended).eq("id", anan.id));
    expect(await sendCode(aSender(), forAccount)).toEqual({ status: "invalid_code" });
  });

  it("is no good once the setting no longer names its owner", async () => {
    const code = await aCode();

    switchOnFor(anan.id);

    expect(await sendCode(aSender(), code)).toEqual({ status: "invalid_code" });
  });
});

describe("a chat ID", () => {
  it("that is somebody else's stays theirs, and the code is not spent on it", async () => {
    const sender = aSender();
    await sendCode(sender, await aCode(ananStore));
    const code = await aCode();

    expect(await sendCode(sender, code)).toEqual({ status: "already_connected" });
    expect(await linksOf(anan)).toEqual([{ org_id: first, sender_id: sender }]);
    expect(await linksOf(mali)).toEqual([]);
    expect((await sendCode(aSender(), code)).status).toBe("connected");
  });

  it("is replaced when the same person connects another", async () => {
    const [old, replacement] = [aSender(), aSender()];
    await sendCode(old, await aCode());
    await sendCode(replacement, await aCode());

    expect(await linksOf(mali)).toEqual([{ org_id: first, sender_id: replacement }]);
    expect(await sendList(old)).toEqual({ status: "not_connected" });
  });

  it("moves to the company a new code was made in", async () => {
    const sender = aSender();
    await sendCode(sender, await aCode());
    await lookAt(second);

    expect(await sendCode(sender, await aCode())).toEqual(connected(mali, "Second Example Co"));
    expect(await linksOf(mali)).toEqual([{ org_id: second, sender_id: sender }]);
  });

  it("moves even when both companies already had one of their own", async () => {
    const [one, two] = [aSender(), aSender()];
    await sendCode(one, await aCode());
    await lookAt(second);
    await sendCode(two, await aCode());

    expect(await linksOf(mali)).toHaveLength(2);
    expect((await sendCode(one, await aCode())).status).toBe("connected");
    expect(await linksOf(mali)).toEqual([{ org_id: second, sender_id: one }]);
  });
});

describe("somebody who is no longer answered", () => {
  let sender = "";

  beforeEach(async () => {
    sender = aSender();
    await sendCode(sender, await aCode());
    expect((await sendList(sender)).status).toBe("ok");
  });

  const answeredNothing = async () =>
    expect(await sendList(sender)).toEqual({ status: "not_connected" });

  it("was Disabled in the organisation", async () => {
    await saved(
      service
        .from("memberships")
        .update({ disabled_at: morning })
        .match({ user_id: mali.id, org_id: first }),
    );

    await answeredNothing();
  });

  it("has an account that was switched off", async () => {
    await saved(service.from("users").update({ disabled_at: morning }).eq("id", mali.id));

    await answeredNothing();
  });

  it.each<[string, () => Promise<void>]>([
    ["disconnected", () => saved(service.from("chat_links").delete().eq("sender_id", sender))],
    [
      "was Disabled in the organisation",
      () =>
        saved(
          service
            .from("memberships")
            .update({ disabled_at: morning })
            .match({ user_id: mali.id, org_id: first }),
        ),
    ],
  ])("%s while their list was being read", async (_what, end) => {
    const came = justBefore(/\/rest\/v1\/tender/, end);

    await answeredNothing();
    expect(came()).toBe(true);
  });

  it("disconnected, which also ends a code they had not used", async () => {
    const unused = await aCode();

    expect(await disconnectChat(maliStore, shown)).toBe(true);
    await answeredNothing();
    expect(await sendCode(sender, unused)).toEqual({ status: "invalid_code" });
  });

  it("is no longer named in the setting", async () => {
    switchOnFor(anan.id);

    await answeredNothing();
  });

  it("lost the Membership altogether, and the link and the code with it", async () => {
    await lookAt(second);
    await sendCode(sender, await aCode());
    await aCode();
    await saved(
      service.from("memberships").delete().match({ user_id: mali.id, org_id: second }),
    );

    try {
      const { data: codes } = await service
        .from("chat_link_codes")
        .select("user_id")
        .eq("user_id", mali.id);

      expect(await linksOf(mali)).toEqual([]);
      expect(codes).toEqual([]);
      await answeredNothing();
    } finally {
      await saved(service.from("memberships").insert({ user_id: mali.id, org_id: second }));
    }
  });

  it("was never connected", async () => {
    expect(await sendList(aSender())).toEqual({ status: "not_connected" });
  });
});

describe("the section in Settings", () => {
  it("says since when the reader is connected, in the company they are looking at", async () => {
    expect(await chatConnection(maliStore)).toEqual({ orgId: first, connectedAt: null });

    await sendCode(aSender(), await aCode());

    expect(await chatConnection(maliStore)).toEqual({
      orgId: first,
      connectedAt: expect.stringContaining("2027-01-05T02:00:00"),
    });

    await lookAt(second);

    expect(await chatConnection(maliStore)).toEqual({ orgId: second, connectedAt: null });
  });

  it("disconnects the company they are looking at and no other", async () => {
    const [one, two] = [aSender(), aSender()];
    await sendCode(one, await aCode());
    await lookAt(second);
    await sendCode(two, await aCode());
    await disconnectChat(maliStore, shown);

    expect(await linksOf(mali)).toEqual([{ org_id: first, sender_id: one }]);
  });

  it("leaves a code they have just made for the other company", async () => {
    const [one, two] = [aSender(), aSender()];

    await sendCode(one, await aCode());
    await lookAt(second);

    const pending = await aCode();

    await lookAt(first);
    expect(await disconnectChat(maliStore, shown)).toBe(true);
    expect(await linksOf(mali)).toEqual([]);
    expect(await sendCode(two, pending)).toEqual(connected(mali, "Second Example Co"));
  });

  it("does nothing for a page that shows another company", async () => {
    await sendCode(aSender(), await aCode());

    const pending = await aCode();

    for (const page of [second, "", "not an id"]) {
      expect(await createConnectCode(maliStore, new Date(morning), page)).toBeNull();
      expect(await disconnectChat(maliStore, page)).toBe(false);
    }

    expect(await linksOf(mali)).toHaveLength(1);
    expect((await sendCode(aSender(), pending)).status).toBe("connected");
  });

  it("disconnects nobody else", async () => {
    await sendCode(aSender(), await aCode(ananStore));
    await disconnectChat(maliStore, shown);

    expect(await linksOf(anan)).toHaveLength(1);
  });

  it.each([
    ["another person", () => anan.id],
    ["nobody", () => ""],
    ["something that is no id", () => "everybody, *"],
  ])("is not there, and its actions are refused, when the setting names %s", async (_who, ids) => {
    await sendCode(aSender(), await aCode());
    vi.stubEnv("CHAT_LINK_USER_IDS", ids());

    expect(await chatConnection(maliStore)).toBeNull();
    expect(await createConnectCode(maliStore, new Date(morning), shown)).toBeNull();
    expect(await disconnectChat(maliStore, shown)).toBe(false);
    expect(await linksOf(mali)).toHaveLength(1);
  });

  it.each([
    ["no key", ""],
    ["a key that is too short", "k".repeat(31)],
  ])("is not there, and gives no code, while the assistant has %s", async (_what, key) => {
    expect(await createConnectCode(maliStore, new Date(morning), shown)).not.toBeNull();
    expect(isOnFor(mali.id)).toBe(true);

    vi.stubEnv("CHAT_BOT_KEY", key);

    expect(isOnFor(mali.id)).toBe(false);
    expect(await chatConnection(maliStore)).toBeNull();
    expect(await createConnectCode(maliStore, new Date(morning), shown)).toBeNull();
  });

  it("is refused to somebody without a live Membership, and to nobody signed in", async () => {
    await saved(
      service.from("memberships").update({ disabled_at: morning }).eq("user_id", mali.id),
    );

    expect(await createConnectCode(maliStore, new Date(morning), shown)).toBeNull();
    expect(await createConnectCode(memoryCookieStore(), new Date(morning), shown)).toBeNull();
  });

  it("reads the setting with spaces and capitals in it", async () => {
    vi.stubEnv("CHAT_LINK_USER_IDS", ` ${anan.id} , ${mali.id.toUpperCase()} `);

    expect(await chatConnection(maliStore)).toEqual({ orgId: first, connectedAt: null });
  });
});

describe("what an address says", () => {
  it("is never the chat ID, the code or the secret, whatever the answer is", async () => {
    const [sender, stranger, code] = [aSender(), aSender(), await aCode()];
    const asked = addressesAsked();

    expect((await sendCode(sender, code)).status).toBe("connected");
    expect((await sendCode(stranger, code)).status).toBe("invalid_code");
    expect((await sendList(sender)).status).toBe("ok");
    expect((await sendList(stranger)).status).toBe("not_connected");

    const secret = secretOf(sender);

    expect(asked.length).toBeGreaterThanOrEqual(4);
    for (const kept of [sender, stranger, code, code.slice(3), secret]) {
      expect(asked.filter((address) => address.includes(kept))).toEqual([]);
    }
  });
});

describe("who can reach the tables and the functions", () => {
  it("is held by row level security too, on every table", async () => {
    const sql = postgres(process.env.SUPABASE_DB_URL!, {
      max: 1,
      onnotice: reportUnlessRoutine,
    });

    try {
      const rows = await sql`
        select c.relname as name, c.relrowsecurity as kept,
          (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies
        from pg_class c
        where c.oid in (
          'public.chat_links'::regclass,
          'public.chat_link_codes'::regclass,
          'public.chat_calls'::regclass
        )
        order by 1
      `;

      expect([...rows]).toEqual([
        { name: "chat_calls", kept: true, policies: 0 },
        { name: "chat_link_codes", kept: true, policies: 0 },
        { name: "chat_links", kept: true, policies: 0 },
      ]);
    } finally {
      await sql.end();
    }
  });

  it.each([
    ["somebody signed out", () => memoryCookieStore()],
    ["a signed-in member, their own rows included", () => maliStore],
  ])("is not %s", async (_who, store) => {
    await sendCode(aSender(), await aCode());

    const client = createSessionClient(store());
    const answers = await Promise.all([
      client.from("chat_links").select("sender_id"),
      client.from("chat_links").select("secret_hash"),
      client.from("chat_calls").select("id"),
      client.from("chat_calls").insert({ called_at: morning }),
      client.from("chat_calls").delete().gt("called_at", "2000-01-01"),
      client.from("chat_links").delete().eq("user_id", mali.id),
      client.from("chat_link_codes").select("code_hash"),
      client.from("chat_link_codes").delete().eq("user_id", mali.id),
      client.rpc("redeem_chat_link_code", {
        p_code_hash: "x",
        p_route: "clawbot",
        p_sender_id: "x",
        p_user_ids: [mali.id],
        p_at: morning,
        p_secret_hash: aHash(),
      }),
      client.rpc("find_chat_reader", {
        p_route: "clawbot",
        p_secret_hash: aHash(),
        p_user_ids: [mali.id],
      }),
      client.rpc("count_chat_call", {
        p_route: "clawbot",
        p_secret_hash: aHash(),
        p_at: morning,
      }),
    ]);

    // The code, so an empty answer from RLS alone cannot pass for a closed grant.
    expect(answers.map(({ error }) => error?.code)).toEqual(Array(11).fill("42501"));
    // Refused at the function itself, and not only at the first table it reads.
    expect(answers[8].error?.message).toContain("function redeem_chat_link_code");
    expect(answers[9].error?.message).toContain("function find_chat_reader");
    expect(answers[10].error?.message).toContain("function count_chat_call");
  });
});

describe("a second chat app, later on", () => {
  const linkOn = (route: string, sender_id = aSender(), secret = aSecret()) =>
    service.from("chat_links").insert({
      user_id: mali.id,
      org_id: first,
      route,
      sender_id,
      connected_at: morning,
      secret_hash: createHash("sha256").update(secret).digest("hex"),
    });

  it("has a link of its own beside the first, and answers to nothing until it is opened", async () => {
    const sender = aSender();

    await sendCode(sender, await aCode());

    const secret = aSecret();

    // The same ID on the other app is somebody else's business there.
    expect((await linkOn("another-app", sender, secret)).error).toBeNull();
    expect(await linksOf(mali)).toHaveLength(2);

    expect(await disconnectChat(maliStore, shown)).toBe(true);
    expect(await linksOf(mali)).toHaveLength(1);
    expect(await sendList(sender)).toEqual({ status: "not_connected" });
    expect(await callTool(secret)).toEqual({ status: "not_connected" });
    expect(await linksOf(mali)).toHaveLength(1);
  });

  it.each(["", "Another App", "app:one", "a".repeat(33)])("is not called %j", async (route) => {
    expect((await linkOn(route)).error?.message).toContain("chat_links_route_is_a_name");
  });
});
