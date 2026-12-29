import postgres from "postgres";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createServiceClient } from "@/lib/supabase/service-client";
import { memoryCookieStore } from "@/lib/supabase/session-client";

import { joinWithInvite } from "./invite-join";

/**
 * What one press of Join can come to, against the real auth server. The whole way in,
 * through the real email, is `invite-flow.test.ts`; this is the refusals.
 *
 * `generateLink` mints the same token the email carries and sends nothing.
 */

const service = createServiceClient();
const invitee = { id: "", token: "" };

beforeEach(async () => {
  const { data, error } = await service.auth.admin.generateLink({
    type: "invite",
    email: `join-${crypto.randomUUID()}@example.test`,
  });

  if (error) throw error;

  invitee.id = data.user.id;
  invitee.token = data.properties.hashed_token;
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await service.auth.admin.deleteUser(invitee.id);
});

describe("pressing Join", () => {
  it("signs in the person who was invited, once", async () => {
    const first = memoryCookieStore();
    const second = memoryCookieStore();

    await expect(joinWithInvite(invitee.token, first)).resolves.toEqual({ ok: true });
    expect(first.written.size).toBeGreaterThan(0);

    await expect(joinWithInvite(invitee.token, second)).resolves.toEqual({
      ok: false,
      reason: "link_invalid",
    });
    expect(second.written.size).toBe(0);
  });

  it("refuses an expired link", async () => {
    const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1 });

    try {
      const aged = await sql`
        update auth.users
           set confirmation_sent_at = now() - interval '30 days'
         where id = ${invitee.id}
        returning id`;

      expect(aged).toHaveLength(1);
    } finally {
      await sql.end();
    }

    await expect(joinWithInvite(invitee.token, memoryCookieStore())).resolves.toEqual({
      ok: false,
      reason: "link_invalid",
    });
  });

  it.each(["", "not-a-token"])("refuses a broken link (%j)", async (token) => {
    await expect(joinWithInvite(token, memoryCookieStore())).resolves.toEqual({
      ok: false,
      reason: "link_invalid",
    });
  });

  it("leaves whoever was already signed in signed in when it is refused", async () => {
    const store = memoryCookieStore();

    await joinWithInvite(invitee.token, store);

    const before = store.getAll();

    await joinWithInvite("not-a-token", store);

    expect(store.getAll()).toEqual(before);
  });

  it.each([
    ["is busy", async () => Response.json({ msg: "slow down" }, { status: 429 })],
    ["is broken", async () => Response.json({ msg: "oops" }, { status: 500 })],
    ["is down", async () => new Response("bad gateway", { status: 502 })],
    [
      "cannot be reached",
      async () => {
        throw new TypeError("fetch failed");
      },
    ],
  ])("does not blame the link when the auth server %s", async (_, answer) => {
    vi.stubGlobal("fetch", answer);

    await expect(joinWithInvite(invitee.token, memoryCookieStore())).resolves.toEqual({
      ok: false,
      reason: "try_again",
    });

    // And the Invite is still good.
    vi.unstubAllGlobals();

    await expect(joinWithInvite(invitee.token, memoryCookieStore())).resolves.toEqual({
      ok: true,
    });
  });
});
