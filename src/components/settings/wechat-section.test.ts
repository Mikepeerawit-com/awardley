import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { JourneyWorld, type JourneyMember } from "@/journeys/fixtures";
import { createServiceClient } from "@/lib/supabase/service-client";
import type { SessionCookieStore } from "@/lib/supabase/session-client";
import { saved, switchOnFor } from "@/test/chat";

import { WechatSection } from "./wechat-section";

/** What Settings hands the card: whose page it is, for the button to send back. */

let store: SessionCookieStore;

vi.mock("next/headers", () => ({ cookies: async () => store }));
vi.mock("next-intl/server", () => ({ getFormatter: async () => ({ dateTime: String }) }));
vi.mock("@/components/settings/wechat-card", () => ({ WechatCard: () => null }));

const world = new JourneyWorld();
let member: JourneyMember;
let second = "";

beforeAll(async () => {
  const service = createServiceClient();

  member = await world.createMember(await world.createOrg("Example Co"), {
    name: "Mali Example",
    emailPrefix: "wechat-section",
  });
  second = await world.createOrg("Second Example Co");
  await saved(service.from("memberships").insert({ user_id: member.id, org_id: second }));
  store = await world.signedInStore(member);
});

beforeEach(() => switchOnFor(member.id));
afterEach(() => vi.unstubAllEnvs());
afterAll(() => world.cleanup());

describe("the WeChat section", () => {
  it("tells the card which organisation the page is drawn for", async () => {
    expect((await WechatSection())?.props).toEqual({ orgId: member.orgId, connectedOn: null });

    await saved(
      createServiceClient()
        .from("users")
        .update({ active_org_id: second })
        .eq("id", member.id),
    );

    expect((await WechatSection())?.props).toEqual({ orgId: second, connectedOn: null });
  });

  it("is not drawn for somebody the setting does not name", async () => {
    switchOnFor(crypto.randomUUID());

    expect(await WechatSection()).toBeNull();
  });
});
