import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import * as mcpRoute from "@/app/api/mcp/route";
import { JourneyWorld, type JourneyMember } from "@/journeys/fixtures";
import { runInstantHeader } from "@/lib/run-instant";
import { createServiceClient } from "@/lib/supabase/service-client";
import type { SessionCookieStore } from "@/lib/supabase/session-client";
import {
  aSecret,
  botKey,
  callTool,
  forgetCalls,
  mcpRequest,
  morning,
  saved,
  secretOf,
  sendCode,
  switchOnFor,
} from "@/test/chat";

import { createConnectCode, disconnectChat } from "./connection";

/**
 * The assistant's address, asked the way it asks: who gets an answer, for how long, and what
 * else there is to find (ADR-0046). What is on the list is `list.test.ts`'s.
 *
 * Every refusal is asked beside the same request going through (ADR-0016).
 */

const world = new JourneyWorld();
const service = createServiceClient();
const nothingWaiting = "Nothing is waiting for you in Awardley.";
const sender = `made-up-${crypto.randomUUID()}`;
const notConnected = { status: "not_connected" };

let mali: JourneyMember;
let org = "";
let store: SessionCookieStore;
let secret = "";

/** Connects Mali with a new code, and says what the secret is now. */
async function connect(): Promise<string> {
  const made = await createConnectCode(store, new Date(morning), org);

  expect((await sendCode(sender, made!.code)).status).toBe("connected");

  return secretOf(sender);
}

const setMembership = (disabled_at: string | null) =>
  saved(service.from("memberships").update({ disabled_at }).eq("user_id", mali.id));
const setAccount = (disabled_at: string | null) =>
  saved(service.from("users").update({ disabled_at }).eq("id", mali.id));

beforeAll(async () => {
  org = await world.createOrg("Example Co");
  mali = await world.createMember(org, { name: "Mali Example", emailPrefix: "mcp-mali" });
  store = await world.signedInStore(mali);
});

beforeEach(async () => {
  switchOnFor(mali.id);
  await forgetCalls();
  secret = await connect();
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await setMembership(null);
  await setAccount(null);
  await saved(service.from("chat_links").delete().eq("user_id", mali.id));
  await saved(service.from("chat_link_codes").delete().eq("user_id", mali.id));
});

afterAll(() => world.cleanup());

describe("the two locks", () => {
  const without = (...names: string[]) => {
    const request = mcpRequest(secret);

    for (const name of names) request.headers.delete(name);

    return request;
  };
  const withHeader = (name: string, value: string) =>
    mcpRequest(secret, { headers: { [name]: value } });

  it("answer the right key with the right secret, and let nobody store the answer", async () => {
    const response = await mcpRoute.POST(mcpRequest(secret));

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("cache-control")).toBe("no-store");

    const { result } = await response.json();

    expect(result.content).toEqual([{ type: "text", text: nothingWaiting }]);
    expect(result.structuredContent).toEqual({ status: "ok" });
  });

  it.each<[string, () => Request]>([
    ["the key without a secret", () => without("x-connection-secret")],
    ["a secret without the key", () => without("authorization")],
    ["neither", () => without("authorization", "x-connection-secret")],
    ["another key", () => withHeader("authorization", `Bearer ${botKey.slice(0, -1)}x`)],
    ["the key without its scheme", () => withHeader("authorization", botKey)],
    ["a secret that is too short", () => withHeader("x-connection-secret", secret.slice(1))],
    ["a secret that is too long", () => withHeader("x-connection-secret", `${secret}A`)],
    ["a secret of other characters", () => withHeader("x-connection-secret", "*".repeat(43))],
    ["a page somewhere else", () => withHeader("origin", "https://other.example.test")],
    ["a page of our own", () => withHeader("origin", "https://app.example.test")],
    ["an origin that is nothing", () => withHeader("origin", "null")],
  ])("give %s a bare 404, before the body is read", async (_what, ask) => {
    const request = ask();
    const response = await mcpRoute.POST(request);

    expect(response.status).toBe(404);
    expect(await response.text()).toBe("");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(request.bodyUsed).toBe(false);
  });

  it.each([undefined, "", "k".repeat(31)])(
    "give everybody a bare 404 when the key is set to %j",
    async (key) => {
      vi.stubEnv("CHAT_BOT_KEY", key);

      const response = await mcpRoute.POST(withHeader("authorization", `Bearer ${key ?? ""}`));

      expect(response.status).toBe(404);
    },
  );

  it.each(["GET", "HEAD", "OPTIONS", "PUT", "PATCH", "DELETE"] as const)(
    "take no %s, and say so only to somebody with both",
    async (method) => {
      const { headers } = mcpRequest(secret);
      const ask = () =>
        mcpRoute[method](new Request("https://app.example.test/api/mcp", { method, headers }));

      expect((await ask()).status).toBe(405);
      headers.delete("x-connection-secret");
      expect((await ask()).status).toBe(404);
    },
  );

  it("tell a secret that is nobody's what an ended connection is told", async () => {
    const response = await mcpRoute.POST(mcpRequest(aSecret()));
    const { result } = await response.json();

    expect(response.status).toBe(200);
    expect(result.content).toEqual([{ type: "text", text: "not_connected" }]);
    expect(result.structuredContent).toEqual(notConnected);
  });

  it("end the older secret when a new code is used, and keep neither", async () => {
    const newer = await connect();

    expect(newer).not.toBe(secret);
    expect(await callTool(secret)).toEqual(notConnected);
    expect(await callTool(newer)).toEqual({ status: "ok", text: nothingWaiting });

    const { data } = await service.from("chat_links").select().eq("user_id", mali.id);

    expect(data).toEqual([
      expect.objectContaining({ secret_hash: expect.stringMatching(/^[0-9a-f]{64}$/) }),
    ]);
    expect(JSON.stringify(data)).not.toContain(newer);
  });

  it("stop at 8 KB", async () => {
    const response = await mcpRoute.POST(
      mcpRequest(secret, { params: { name: "my_open_work", pad: "x".repeat(8_192) } }),
    );

    expect(response.status).toBe(413);
  });
});

describe("a connection that has ended", () => {
  it.each<[string, () => Promise<void> | void, () => Promise<void> | void]>([
    [
      "their place in the organisation has",
      () => setMembership(morning),
      () => setMembership(null),
    ],
    ["their account is Disabled", () => setAccount(morning), () => setAccount(null)],
    [
      "the setting names somebody else",
      () => switchOnFor(crypto.randomUUID()),
      () => switchOnFor(mali.id),
    ],
    ["the setting names nobody", () => switchOnFor(), () => switchOnFor(mali.id)],
  ])("because %s stays so until there is a new code", async (_why, end, putBack) => {
    expect((await callTool(secret)).status).toBe("ok");

    await end();
    expect(await callTool(secret)).toEqual(notConnected);

    await putBack();
    expect(await callTool(secret)).toEqual(notConnected);
    expect((await callTool(await connect())).status).toBe("ok");
  });

  it("because they disconnected is over at once", async () => {
    expect(await disconnectChat(store, org)).toBe(true);
    expect(await callTool(secret)).toEqual(notConnected);
  });
});

describe("what there is to find", () => {
  it("is one tool for the official client, which can call it", async () => {
    const client = new Client({ name: "made-up-assistant", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(
      new URL("https://app.example.test/api/mcp"),
      {
        fetch: (url, init) => mcpRoute[(init?.method ?? "GET") as "GET"](new Request(url, init)),
        requestInit: {
          headers: {
            authorization: `Bearer ${botKey}`,
            "x-connection-secret": secret,
            [runInstantHeader]: morning,
          },
        },
      },
    );

    await client.connect(transport);

    try {
      const { tools } = await client.listTools();

      expect(tools).toHaveLength(1);
      expect(tools[0]).toMatchObject({
        name: "my_open_work",
        annotations: { readOnlyHint: true },
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
      });
      expect(Object.keys(client.getServerCapabilities() ?? {})).toEqual(["tools"]);
      expect(transport.sessionId).toBeUndefined();
      expect(await client.callTool({ name: "my_open_work", arguments: {} })).toMatchObject({
        content: [{ type: "text", text: nothingWaiting }],
        structuredContent: { status: "ok" },
      });
    } finally {
      await client.close();
    }
  });

  it("takes no field it does not know", async () => {
    const response = await mcpRoute.POST(
      mcpRequest(secret, {
        params: { name: "my_open_work", arguments: { person: mali.id } },
      }),
    );
    const { result } = await response.json();

    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).not.toContain(nothingWaiting);
  });
});

describe("the log", () => {
  const listen = () =>
    (["log", "info", "warn", "error", "debug"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {}),
    );
  const line = (worked: boolean) => [
    "Chat: a tool was called.",
    { at: "2027-01-05T02:00:00.000Z", tool: "my_open_work", worked },
  ];

  it("has the time, the tool and whether it worked, and nothing else", async () => {
    const said = listen();

    await callTool(secret);
    await callTool(aSecret());

    expect(said.flatMap((spy) => spy.mock.calls)).toEqual([line(true), line(false)]);
  });

  it("has a fault by its code alone, and the answer has none of it", async () => {
    const said = listen();

    // A database that refuses the app itself.
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "made-up-key");

    const response = await mcpRoute.POST(mcpRequest(secret));
    const { result } = await response.json();

    expect(result.content).toEqual([{ type: "text", text: "Awardley could not answer." }]);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(said.flatMap((spy) => spy.mock.calls)).toEqual([
      line(false),
      ["Chat: could not answer the assistant.", { code: expect.any(String) }],
    ]);
  });
});
