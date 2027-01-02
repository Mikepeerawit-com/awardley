import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as linkRoute from "@/app/api/chat/link/route";
import { runInstantHeader } from "@/lib/run-instant";
import { botKey, botRequest, switchOnFor } from "@/test/chat";

/**
 * The door in front of the address that takes a code: whom it answers, and what it will read.
 *
 * Every refusal is asked beside the same request going through, so that a check which refused
 * everything, or nothing, would show (ADR-0016).
 */

/** As long as the right one, and different only in its last character. */
const otherKey = `${botKey.slice(0, -1)}x`;

const sender = `door-${crypto.randomUUID()}`;
const linkBody = { route: "clawbot", senderId: sender, code: "AW-AAAA-AAAA" };

const doors = [
  ["/api/chat/link", linkRoute, linkBody, { status: "invalid_code" }],
] as const;

beforeEach(() => switchOnFor(crypto.randomUUID()));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe.each(doors)("%s", (_path, route, body, answered) => {
  const send = (sent: unknown, headers?: Record<string, string>) =>
    route.POST(botRequest(typeof sent === "string" ? sent : JSON.stringify(sent), headers));

  it("answers the right key, and lets nobody store the answer", async () => {
    const response = await send(body);

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual(answered);
  });

  it("answers a request without the header with a bare 404, before it reads the body", async () => {
    const request = botRequest(JSON.stringify(body));

    request.headers.delete("authorization");
    expect(request.headers.has("authorization")).toBe(false);

    const response = await route.POST(request);

    expect(response.status).toBe(404);
    expect(await response.text()).toBe("");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(request.bodyUsed).toBe(false);
  });

  it.each([
    ["an empty key", { authorization: "" }],
    ["a longer key", { authorization: `Bearer ${botKey}x` }],
    ["another key of the same length", { authorization: `Bearer ${otherKey}` }],
    ["the key without its scheme", { authorization: botKey }],
  ])("answers %s with a bare 404, before it reads the body", async (_what, headers) => {
    const request = botRequest(JSON.stringify(body), headers);
    const response = await route.POST(request);

    expect(response.status).toBe(404);
    expect(await response.text()).toBe("");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(request.bodyUsed).toBe(false);
  });

  it.each([
    ["is not set", undefined],
    ["is empty", ""],
    ["is a byte too short", "k".repeat(31)],
  ])("answers everybody a bare 404 when the setting %s", async (_what, key) => {
    vi.stubEnv("CHAT_BOT_KEY", key);

    for (const authorization of [`Bearer ${key ?? ""}`, "Bearer undefined", "Bearer", "", null]) {
      const request = botRequest(JSON.stringify(body), { authorization: authorization ?? "" });

      if (authorization === null) request.headers.delete("authorization");

      const response = await route.POST(request);

      expect(response.status).toBe(404);
      expect(await response.text()).toBe("");
      expect(request.bodyUsed).toBe(false);
    }
  });

  it("takes a key of exactly 32 bytes", async () => {
    vi.stubEnv("CHAT_BOT_KEY", "k".repeat(32));

    expect((await send(body, { authorization: `Bearer ${"k".repeat(32)}` })).status).toBe(200);
  });

  it.each(["GET", "HEAD", "OPTIONS", "PUT", "PATCH", "DELETE"] as const)(
    "takes no %s, and says so only to the right key",
    async (method) => {
      const response = await route[method](botRequest(null, {}, method));

      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("POST");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(
        (await route[method](botRequest(null, { authorization: "" }, method))).status,
      ).toBe(404);
    },
  );

  it.each<[string, unknown]>([
    ["an unknown field", { ...body, extra: "x" }],
    ["a field that is missing", { route: "clawbot" }],
    ["no route", { ...body, route: undefined }],
    ["a route that is not open", { ...body, route: "wecom" }],
    ["a route of the wrong type", { ...body, route: ["clawbot"] }],
    ["a chat ID of the wrong type", { ...body, senderId: 7 }],
    ["an empty chat ID", { ...body, senderId: "" }],
    ["a chat ID that is too long", { ...body, senderId: "x".repeat(201) }],
    ["a chat ID with something in it that cannot be seen", { ...body, senderId: "a\u0000b" }],
    ["a list", [body]],
    ["nothing", null],
    ["text that is no JSON", "senderId=x"],
    ["an empty body", ""],
  ])("refuses %s", async (_what, sent) => {
    const response = await send(sent);

    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ status: "bad_request" });
  });

  it("refuses a body that does not say it is JSON", async () => {
    expect((await send(body, { "content-type": "text/plain" })).status).toBe(400);
    expect(
      (await send(body, { "content-type": "application/json; charset=utf-8" })).status,
    ).toBe(200);
  });

  it("takes a chat ID of 200 characters", async () => {
    expect((await send({ ...body, senderId: "微".repeat(200) })).status).toBe(200);
  });

  it("stops at 2 KB, whether or not the request says how long it is", async () => {
    const fits = JSON.stringify(body).padEnd(2_048);
    const over = `${fits} `;

    expect((await send(fits)).status).toBe(200);
    expect((await send(over)).status).toBe(413);
    expect((await send(fits, { "content-length": "2049" })).status).toBe(413);

    const response = await send(over, { "content-length": "10" });

    expect(response.status).toBe(413);
    expect(await response.text()).toBe("");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("refuses an instant that cannot be read rather than use another", async () => {
    expect((await send(body, { [runInstantHeader]: "soon" })).status).toBe(400);
  });

  it("says nothing about a fault, to the bot or in the log", async () => {
    const said = (["log", "info", "warn", "error"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {}),
    );
    // A database that refuses the app itself.
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "made-up-key");

    const response = await send(body);

    expect(response.status).toBe(500);
    expect(await response.text()).toBe("");
    expect(response.headers.get("cache-control")).toBe("no-store");

    const logged = JSON.stringify(said.flatMap((spy) => spy.mock.calls));

    expect(logged).toContain("could not answer the bot");
    for (const secret of [sender, linkBody.code, botKey]) expect(logged).not.toContain(secret);
  });

  it("writes nothing down about a call that went well", async () => {
    const said = (["log", "info", "warn", "error"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {}),
    );

    await send(body);

    expect(said.flatMap((spy) => spy.mock.calls)).toEqual([]);
  });
});
