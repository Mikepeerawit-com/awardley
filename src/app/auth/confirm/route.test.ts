import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createServiceClient } from "@/lib/supabase/service-client";
import { passwordPending } from "@/lib/auth/password";
import { signIn } from "@/lib/auth/session";
import { memoryCookieStore } from "@/lib/supabase/session-client";
import { proxy } from "@/proxy";

/**
 * What opening a link does, and what pressing Join does (#218).
 *
 * The rule under test is that a GET never spends an Invite. Every other link type still
 * goes through this address the way it always did, and that half is here so that a change
 * for Invites cannot move them.
 */

const browser = vi.hoisted(() => ({ jar: null as unknown }));

vi.mock("next/headers", () => ({ cookies: async () => browser.jar }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));

// Client components do not load under `react-server`, and what is asked of the page here
// is only whether rendering it reaches for anything.
vi.mock("@/components/auth/join-form", () => ({ JoinForm: () => null }));
vi.mock("@/components/auth/join-screen", () => ({ JoinScreen: () => null }));

const { GET } = await import("./route");
const { joinAction } = await import("./join/actions");
const { default: JoinPage, metadata } = await import("./join/page");

const service = createServiceClient();
const person = { id: "", email: `confirm-${crypto.randomUUID()}@example.test` };

let jar = memoryCookieStore();

const open = (query: string) =>
  GET(new Request(`http://app.example.test/auth/confirm${query}`));

const password = "a-made-up-password";

function press(token?: string, chosen = password, repeated = chosen) {
  const form = new FormData();

  form.set("password", chosen);
  form.set("confirmation", repeated);

  if (token !== undefined) form.set("token_hash", token);

  return joinAction({}, form);
}

/** The token an email of this type would carry. Sends nothing. */
async function tokenFor(type: "invite" | "magiclink", email: string) {
  const { data, error } = await service.auth.admin.generateLink({ type, email });

  if (error) throw error;

  return { id: data.user.id, token: data.properties.hashed_token };
}

beforeAll(async () => {
  const { data, error } = await service.auth.admin.createUser({
    email: person.email,
    email_confirm: true,
  });

  if (error) throw error;

  person.id = data.user.id;
});

afterAll(async () => {
  await service.auth.admin.deleteUser(person.id);
});

beforeEach(() => {
  jar = memoryCookieStore();
  browser.jar = jar;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("opening an Invite's link", () => {
  it("goes to the Join page without asking the auth server or signing anyone in", async () => {
    const fetched = vi.fn();
    vi.stubGlobal("fetch", fetched);

    const response = await open("?token_hash=a%2Bb&type=invite");

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("/auth/confirm/join?token_hash=a%2Bb");
    expect(response.headers.get("referrer-policy")).toBe("strict-origin");
    expect(response.headers.get("cache-control")).toBe("no-store");

    await JoinPage({ searchParams: Promise.resolve({ token_hash: "a+b" }) });

    expect(fetched).not.toHaveBeenCalled();
    expect(jar.written.size).toBe(0);
  });

  it("shows the page for a link that lost its token too", async () => {
    const response = await open("?type=invite");

    expect(response.headers.get("location")).toBe("/auth/confirm/join");
  });

  it("reaches the page with no session", async () => {
    const response = await proxy(
      new NextRequest("http://app.example.test/auth/confirm/join?token_hash=x"),
    );

    expect(response.headers.get("location")).toBeNull();
    expect(response.status).toBe(200);
  });

  it("keeps the token out of the referrer without breaking the form", () => {
    // `no-referrer` would post the form with `Origin: null`, which Next refuses.
    expect(metadata.referrer).toBe("strict-origin");
  });
});

describe("pressing Join", () => {
  const invitee = { id: "", email: "", token: "" };
  let orgId = "";

  async function setDisabled(disabledAt: string | null) {
    const { error } = await service
      .from("memberships")
      .update({ disabled_at: disabledAt })
      .eq("user_id", invitee.id);

    if (error) throw error;
  }

  const signInElsewhere = () =>
    signIn({ email: invitee.email, password }, memoryCookieStore());

  beforeEach(async () => {
    invitee.email = `pressed-${crypto.randomUUID()}@example.test`;
    Object.assign(invitee, await tokenFor("invite", invitee.email));

    const { data, error } = await service
      .from("orgs")
      .insert({ name: "Pressed Join" })
      .select("id")
      .single();

    if (error) throw error;

    orgId = data.id;

    const { error: profileError } = await service
      .from("users")
      .insert({ id: invitee.id, active_org_id: orgId, name: "Nok", email: invitee.email });

    if (profileError) throw profileError;

    const { error: placeError } = await service
      .from("memberships")
      .insert({ user_id: invitee.id, org_id: orgId });

    if (placeError) throw placeError;
  });

  afterEach(async () => {
    await service.from("users").delete().eq("id", invitee.id);
    await service.auth.admin.deleteUser(invitee.id);
    await service.from("orgs").delete().eq("id", orgId);
  });

  describe("uses the link up together with a saved password", () => {
    it("once, and not for a password that is refused", async () => {
      await expect(press(invitee.token, "short")).resolves.toEqual({ error: "too_short" });
      await expect(press(invitee.token, "密".repeat(25))).resolves.toEqual({ error: "too_long" });
      await expect(press(invitee.token, password, "another-one")).resolves.toEqual({
        error: "mismatch",
      });
      expect(jar.written.size).toBe(0);

      await expect(press(invitee.token)).rejects.toThrow("redirect:/choose-language");
      expect(jar.written.size).toBeGreaterThan(0);
      expect(passwordPending(invitee.id, jar)).toBe(false);
      await expect(signInElsewhere()).resolves.toEqual({ ok: true });

      await expect(press(invitee.token)).resolves.toEqual({ error: "link_invalid" });
    });

    it("for somebody Disabled, who can sign in once they are restored", async () => {
      await setDisabled("2026-09-01T00:00:00Z");

      await expect(press(invitee.token)).resolves.toEqual({ error: "disabled" });
      expect(jar.getAll().filter(({ value }) => value !== "")).toEqual([]);

      await setDisabled(null);
      await expect(signInElsewhere()).resolves.toEqual({ ok: true });
    });

    it.each([
      ["somebody with an open place", null],
      ["somebody Disabled", "2026-09-01T00:00:00Z"],
    ])("or lets the same link try again when it was not saved: %s", async (_, disabledAt) => {
      const real = globalThis.fetch;

      vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) =>
        init?.method === "PUT"
          ? Response.json({ msg: "oops" }, { status: 500 })
          : real(input, init),
      );
      await setDisabled(disabledAt);

      await expect(press(invitee.token)).resolves.toEqual({ error: "not_saved" });
      await expect(press(invitee.token)).resolves.toEqual({ error: "not_saved" });
      expect(passwordPending(invitee.id, jar)).toBe(true);

      vi.unstubAllGlobals();

      // Only the link they used, and only in the browser they used it in.
      await expect(press("another-link")).resolves.toEqual({ error: "link_invalid" });
      browser.jar = memoryCookieStore();
      await expect(press(invitee.token)).resolves.toEqual({ error: "link_invalid" });
      browser.jar = jar;

      if (disabledAt === null) {
        await expect(press(invitee.token)).rejects.toThrow("redirect:/choose-language");
      } else {
        await expect(press(invitee.token)).resolves.toEqual({ error: "disabled" });
        await setDisabled(null);
      }

      expect(passwordPending(invitee.id, jar)).toBe(false);
      await expect(signInElsewhere()).resolves.toEqual({ ok: true });
    });
  });

  it("answers a broken link with the reason and nothing else, and logs no token", async () => {
    const written = (["log", "info", "warn", "error", "debug"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {}),
    );

    await expect(press("a-secret-token")).resolves.toEqual({ error: "link_invalid" });
    await expect(press()).resolves.toEqual({ error: "link_invalid" });

    const said = written.flatMap((spy) => spy.mock.calls).flat().map(String).join("\n");

    expect(said).not.toContain("a-secret-token");
  });
});

describe("every other link type", () => {
  it("is still verified by opening it", async () => {
    const { token } = await tokenFor("magiclink", person.email);

    await expect(open(`?token_hash=${token}&type=magiclink`)).rejects.toThrow(
      "redirect:/set-password",
    );
    expect(jar.written.size).toBeGreaterThan(0);
  });

  it.each(["?token_hash=broken&type=magiclink", "?token_hash=broken", "?type=magiclink", ""])(
    "still ends at the login screen when it is broken (%j)",
    async (query) => {
      await expect(open(query)).rejects.toThrow("redirect:/login?error=link");
    },
  );
});
