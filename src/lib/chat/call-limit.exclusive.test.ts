import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { JourneyWorld } from "@/journeys/fixtures";
import { createServiceClient } from "@/lib/supabase/service-client";
import {
  aSecret,
  callTool,
  forgetCalls,
  mcpRequest,
  morning,
  saved,
  secretOf,
  sendCode,
  switchOnFor,
} from "@/test/chat";
import { POST } from "@/app/api/mcp/route";

import { createConnectCode } from "./connection";

/**
 * How often the assistant may ask: 20 times a minute for one connection, and 60 for all of it
 * (ADR-0046). An exclusive suite, because the larger count is everybody's.
 */

const world = new JourneyWorld();
const people: string[] = [];
const secrets: string[] = [];

const after = (seconds: number) =>
  new Date(Date.parse(morning) + seconds * 1_000).toISOString();

/** All at once, which is when a count that is not kept in one step goes wrong. */
async function statuses(times: number, secret: () => string, at = morning) {
  const answers = await Promise.all(Array.from({ length: times }, () => callTool(secret(), at)));
  const tally = (status: string) => answers.filter((answer) => answer.status === status).length;

  return { ok: tally("ok"), busy: tally("busy"), not_connected: tally("not_connected") };
}

beforeAll(async () => {
  const org = await world.createOrg("Example Co");

  for (const name of ["Mali Example", "Anan Example"]) {
    const member = await world.createMember(org, {
      name,
      emailPrefix: `limit-${people.length}`,
    });

    people.push(member.id);
    switchOnFor(...people);

    const made = await createConnectCode(
      await world.signedInStore(member),
      new Date(morning),
      org,
    );
    const sender = `made-up-${crypto.randomUUID()}`;

    await sendCode(sender, made!.code);
    secrets.push(secretOf(sender));
  }
});

beforeEach(async () => {
  switchOnFor(...people);
  await forgetCalls();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

afterAll(async () => {
  await forgetCalls();
  await saved(createServiceClient().from("chat_links").delete().in("user_id", people));
  await world.cleanup();
});

describe("the limit for one connection", () => {
  it("is twenty in a minute, and is nobody else's", async () => {
    expect(await statuses(23, () => secrets[0])).toEqual({ ok: 20, busy: 3, not_connected: 0 });
    expect((await callTool(secrets[1])).status).toBe("ok");

    const response = await POST(mcpRequest(secrets[0]));
    const { result } = await response.json();

    expect(result.content).toEqual([{ type: "text", text: "Please try again in a minute." }]);
    expect(result.structuredContent).toEqual({ status: "busy" });

    // Asking while it is busy has not made the wait any longer.
    expect((await callTool(secrets[0], after(59))).status).toBe("busy");
    expect((await callTool(secrets[0], after(60))).status).toBe("ok");
  });
});

describe("the limit for the assistant", () => {
  it("is sixty in a minute, with secrets that are nobody's among them", async () => {
    expect(await statuses(58, aSecret)).toEqual({ ok: 0, busy: 0, not_connected: 58 });
    expect(await statuses(2, () => secrets[0])).toEqual({ ok: 2, busy: 0, not_connected: 0 });
    expect(await statuses(1, () => secrets[1])).toEqual({ ok: 0, busy: 1, not_connected: 0 });
    expect(await statuses(1, aSecret)).toEqual({ ok: 0, busy: 1, not_connected: 0 });
    expect((await callTool(secrets[1], after(60))).status).toBe("ok");
  });
});
