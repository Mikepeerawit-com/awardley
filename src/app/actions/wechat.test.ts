import { revalidatePath } from "next/cache";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { JourneyWorld, type JourneyMember } from "@/journeys/fixtures";
import { runInstantHeader } from "@/lib/run-instant";
import { createServiceClient } from "@/lib/supabase/service-client";
import type { SessionCookieStore } from "@/lib/supabase/session-client";
import { morning, saved, sendCode, sendList, switchOnFor } from "@/test/chat";

import { connectWechatAction, disconnectWechatAction } from "./wechat";

/** The two buttons in Settings, pressed by somebody signed in (ADR-0046). */

let store: SessionCookieStore;

vi.mock("next/headers", () => ({
  cookies: async () => store,
  headers: async () => new Headers({ [runInstantHeader]: morning }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const world = new JourneyWorld();
const service = createServiceClient();
const sender = `made-up-${crypto.randomUUID()}`;
let member: JourneyMember;
let first = "";
let second = "";

/** What the form on a page drawn for this organisation posts. */
function pageOf(orgId: string): FormData {
  const form = new FormData();

  form.set("orgId", orgId);

  return form;
}

const connect = (orgId: string) => connectWechatAction({}, pageOf(orgId));
const disconnect = (orgId: string) => disconnectWechatAction({}, pageOf(orgId));

const lookAt = (orgId: string) =>
  saved(service.from("users").update({ active_org_id: orgId }).eq("id", member.id));

const memberOf = (orgId: string, disabled_at: string | null) =>
  saved(
    service
      .from("memberships")
      .update({ disabled_at })
      .match({ user_id: member.id, org_id: orgId }),
  );

beforeAll(async () => {
  first = await world.createOrg("Example Co");
  second = await world.createOrg("Second Example Co");
  member = await world.createMember(first, {
    name: "Mali Example",
    emailPrefix: "wechat-action",
  });
  await saved(service.from("memberships").insert({ user_id: member.id, org_id: second }));
  store = await world.signedInStore(member);
});

beforeEach(() => switchOnFor(member.id));

afterEach(async () => {
  vi.unstubAllEnvs();
  await saved(service.from("chat_links").delete().eq("user_id", member.id));
  await saved(service.from("chat_link_codes").delete().eq("user_id", member.id));
  await memberOf(first, null);
  await lookAt(first);
});

afterAll(() => world.cleanup());

describe("the WeChat section's actions", () => {
  it("give a code the bot can use for ten minutes, and take the connection away again", async () => {
    const made = await connect(first);

    expect(made).toEqual({
      code: expect.stringMatching(/^AW-\w{4}-\w{4}$/),
      expiresAt: "2027-01-05T02:10:00.000Z",
    });
    expect((await sendCode(sender, made.code!)).status).toBe("connected");
    expect((await sendList(sender)).status).toBe("ok");

    expect(await disconnect(first)).toEqual({});
    expect(revalidatePath).toHaveBeenCalledWith("/settings");
    expect(await sendList(sender)).toEqual({ status: "not_connected" });
  });

  it("refuse somebody the setting does not name", async () => {
    switchOnFor(crypto.randomUUID());

    expect(await connect(first)).toEqual({ failed: true });
    expect(await disconnect(first)).toEqual({ failed: true });
  });

  it.each<[string, () => Promise<void>]>([
    ["another tab switched to the second", () => lookAt(second)],
    [
      "their place in the first ended",
      async () => {
        await memberOf(first, morning);
        await lookAt(second);
      },
    ],
  ])("refuse a page drawn for the first organisation once %s", async (_what, change) => {
    const [here, there] = [`${sender}-first`, `${sender}-second`];

    await sendCode(here, (await connect(first)).code!);
    await lookAt(second);
    await sendCode(there, (await connect(second)).code!);
    await lookAt(first);
    await change();

    const codes = () => service.from("chat_link_codes").select().eq("user_id", member.id);
    const links = () =>
      service.from("chat_links").select().eq("user_id", member.id).order("sender_id");
    const before = [(await codes()).data, (await links()).data];

    expect(before.map((rows) => rows?.length)).toEqual([1, 2]);
    expect(await connect(first)).toEqual({ failed: true });
    expect(await disconnect(first)).toEqual({ failed: true });
    expect([(await codes()).data, (await links()).data]).toEqual(before);

    // The page as it is once it is loaded again.
    expect((await connect(second)).code).toBeTruthy();
    expect(await disconnect(second)).toEqual({});
    expect((await links()).data).toHaveLength(1);
  });

  it("refuse a form that names no organisation", async () => {
    expect(await connectWechatAction({}, new FormData())).toEqual({ failed: true });
    expect(await disconnectWechatAction({}, new FormData())).toEqual({ failed: true });
  });
});
