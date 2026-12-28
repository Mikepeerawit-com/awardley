import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createServiceClient } from "@/lib/supabase/service-client";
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

function press(token?: string) {
  const form = new FormData();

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
  it("goes on to choosing a password, once", async () => {
    const { id, token } = await tokenFor(
      "invite",
      `pressed-${crypto.randomUUID()}@example.test`,
    );

    try {
      await expect(press(token)).rejects.toThrow("redirect:/set-password");
      expect(jar.written.size).toBeGreaterThan(0);

      await expect(press(token)).resolves.toEqual({ error: "link_invalid" });
    } finally {
      await service.auth.admin.deleteUser(id);
    }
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
