import { createHash } from "node:crypto";

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { createServiceClient } from "@/lib/supabase/service-client";

/**
 * **Signing in on a device that has never seen this member.**
 *
 * `preferences.test.ts` proves the row remembers a theme across sessions. What it cannot
 * say is that anything ever *reads* the row back out onto a browser: the renderer paints
 * from a cookie, and on a phone that has never held one — or one the WeCom webview threw
 * away after seven idle days (research 17) — the row is the only copy there is. Signing in
 * is the moment it reaches that browser, and it is one line in `signInAction`. Delete it
 * and the member arrives painted `system` with their pinned theme still on the row,
 * which is the acceptance criterion "applies on any device they sign in on" failing
 * silently.
 *
 * **This is the one action in the app that is reachable from a test**, and only because
 * `next/headers` is stubbed with a jar of the shape it hands out. The cookie writes are
 * what is under test here, so faking the jar is faking the boundary rather than the
 * behaviour — everything between it and Postgres is real, including the sign-in itself.
 */

const jar = vi.hoisted(() => {
  const store = new Map<string, string>();

  return {
    store,
    /** The visitor's address as Vercel would send it, or null for a request with none. */
    address: { current: null as string | null },
    cookies: {
      getAll: () => [...store].map(([name, value]) => ({ name, value })),
      get: (name: string) => {
        const value = store.get(name);

        return value === undefined ? undefined : { name, value };
      },
      set: (name: string, value: string) => void store.set(name, value),
    },
  };
});

// `setLocale` reads the request's `Host` to decide how wide to write the cookie, so the
// stub has to answer that too. A bare `localhost` keeps the write host-only, which is the
// shape the jar below models — the width itself is `config.test.ts`'s subject, not this
// suite's.
vi.mock("next/headers", () => ({
  cookies: async () => jar.cookies,
  headers: async () =>
    new Headers({
      host: "localhost:3000",
      ...(jar.address.current && { "x-vercel-forwarded-for": jar.address.current }),
    }),
}));

// `next/navigation` reaches for the client router's context, which does not exist under
// the `react-server` condition this project resolves with — and `redirect()` is a throw
// either way, so the stub is the same shape as the real control flow. It also makes the
// destination something this suite can read.
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));

const { signInAction } = await import("./auth");

const password = "correct-horse-battery-staple";
const run = crypto.randomUUID().slice(0, 8);

const service = createServiceClient();

const member = { id: "", email: `signin-${run}@example.test` };
let orgId = "";

beforeAll(async () => {
  const { data, error } = await service
    .from("orgs")
    .insert({ name: `Sign-in ${run}` })
    .select("id")
    .single();

  if (error) throw error;

  orgId = data.id;

  const { data: created, error: authError } = await service.auth.admin.createUser({
    email: member.email,
    password,
    email_confirm: true,
  });

  if (authError) throw authError;

  member.id = created.user.id;

  // The member as they are on the device they chose it all on: a language and a theme,
  // both pinned, both on their own row.
  const { error: profileError } = await service.from("users").insert({
    id: member.id,
    active_org_id: orgId,
    name: member.email,
    email: member.email,
    locale: "zh-Hans",
    theme: "dark",
  });

  if (profileError) throw profileError;

  const { error: membershipError } = await service.from("memberships").insert({
    user_id: member.id,
    org_id: orgId,
  });

  if (membershipError) throw membershipError;
});

const attemptKey = (value: string) => createHash("sha256").update(value).digest("hex");
const stranger = `nobody-${run}@example.test`;

async function forgetAttempts(): Promise<void> {
  const { error } = await service
    .from("sign_in_attempts")
    .delete()
    .in("email_key", [attemptKey(member.email), attemptKey(stranger)]);

  if (error) throw error;
}

afterEach(async () => {
  vi.restoreAllMocks();
  jar.address.current = null;
  await forgetAttempts();
});

afterAll(async () => {
  if (member.id !== "") {
    await service.from("users").delete().eq("id", member.id);
    await service.auth.admin.deleteUser(member.id);
  }

  if (orgId !== "") await service.from("orgs").delete().eq("id", orgId);
});

/** Sign in through the action, swallowing the redirect it ends with. */
async function signInOnAFreshBrowser(): Promise<void> {
  jar.store.clear();

  const form = new FormData();

  form.set("email", member.email);
  form.set("password", password);

  // `redirect()` throws to unwind the request, so the successful path is the one that
  // does not return — and a member who has already chosen a language lands on the app
  // rather than back at the first-run question.
  await expect(signInAction({}, form)).rejects.toThrow("redirect:/");
}

describe("signing in", () => {
  it("carries the member's theme onto a browser that has never held it", async () => {
    await signInOnAFreshBrowser();

    expect(jar.store.get("THEME")).toBe("dark");
  });

  it("carries their language too, which is the same promise one ticket older", async () => {
    await signInOnAFreshBrowser();

    expect(jar.store.get("NEXT_LOCALE")).toBe("zh-Hans");
  });

  it("writes neither for credentials it refuses", async () => {
    jar.store.clear();

    const form = new FormData();

    form.set("email", member.email);
    form.set("password", "not the password");

    // A refusal returns rather than redirecting, and it must not have painted anything on
    // its way out: the jar belongs to whoever is actually signed in.
    await expect(signInAction({}, form)).resolves.toMatchObject({ error: "invalid" });

    expect(jar.store.get("THEME")).toBeUndefined();
    expect(jar.store.get("NEXT_LOCALE")).toBeUndefined();
  });
});

/** One submit of the form, on a browser holding nothing. */
function submit(email: string, typedPassword: string) {
  jar.store.clear();

  const form = new FormData();

  form.set("email", email);
  form.set("password", typedPassword);

  return signInAction({}, form);
}

async function failFiveTimes(email: string): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await expect(submit(email, "not the password")).resolves.toMatchObject({
      error: "invalid",
    });
  }
}

/** Answer requests whose URL contains `path` with a fault, and let the rest through. */
function breakRequestsTo(path: string, status: number) {
  const real = globalThis.fetch;
  const broken: string[] = [];

  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);

    if (!url.includes(path)) return real(input, init);

    broken.push(url);

    return Response.json({ code: "fault", message: "out of order" }, { status });
  });

  return broken;
}

describe("too many failed sign-ins", () => {
  it("refuses even the right password, and signs nobody in", async () => {
    await failFiveTimes(member.email);

    const asked = breakRequestsTo("/auth/v1/", 500);

    await expect(submit(member.email, password)).resolves.toEqual({
      error: "blocked",
      email: member.email,
    });
    expect(jar.store.size).toBe(0);
    // The password was never put to the auth service at all.
    expect(asked).toEqual([]);
  });

  it("says the same thing about an email that has no account", async () => {
    await failFiveTimes(stranger);

    await expect(submit(stranger, password)).resolves.toEqual({
      error: "blocked",
      email: stranger,
    });
  });

  it("gives another spelling of the email no allowance of its own", async () => {
    await failFiveTimes(member.email);

    await expect(submit(` ${member.email.toUpperCase()}`, password)).resolves.toMatchObject(
      { error: "blocked" },
    );

    // The auth service lowercases `İ` to a plain `i` and JavaScript does not, so this is
    // counted as a different email — and must therefore not reach this member's account.
    const lookalike = member.email.replace("i", "\u0130");

    try {
      await expect(submit(lookalike, password)).resolves.toMatchObject({
        error: "invalid",
      });
    } finally {
      await service
        .from("sign_in_attempts")
        .delete()
        .eq("email_key", attemptKey(lookalike.toLowerCase()));
    }
  });

  it("counts the visitor's address across different emails", async () => {
    const address = `signin-visitor-${run}`;
    const { error } = await service.from("sign_in_attempts").insert(
      Array.from({ length: 30 }, (_, i) => ({
        email_key: attemptKey(`other-${i}-${run}`),
        visitor_key: attemptKey(address),
      })),
    );

    if (error) throw error;

    try {
      jar.address.current = address;
      await expect(submit(member.email, password)).resolves.toMatchObject({
        error: "blocked",
      });

      jar.address.current = `${address}-elsewhere`;
      await expect(submit(member.email, password)).rejects.toThrow("redirect:/");
    } finally {
      await service
        .from("sign_in_attempts")
        .delete()
        .eq("visitor_key", attemptKey(address));
    }
  });

  it("lets them in again once the 15 minutes have passed", async () => {
    await failFiveTimes(member.email);
    await expect(submit(member.email, password)).resolves.toMatchObject({
      error: "blocked",
    });

    const { data, error } = await service
      .from("sign_in_attempts")
      .select("id, attempted_at")
      .eq("email_key", attemptKey(member.email));

    if (error) throw error;

    for (const row of data) {
      await service
        .from("sign_in_attempts")
        .update({
          attempted_at: new Date(Date.parse(row.attempted_at) - 16 * 60_000).toISOString(),
        })
        .eq("id", row.id);
    }

    await expect(submit(member.email, password)).rejects.toThrow("redirect:/");
  });
});

describe("what does not use up a try", () => {
  it("is signing in successfully", async () => {
    for (let i = 0; i < 7; i += 1) {
      await expect(submit(member.email, password)).rejects.toThrow("redirect:/");
    }
  });

  it("is the right password on a disabled account", async () => {
    await service
      .from("users")
      .update({ disabled_at: "2026-01-01T00:00:00Z" })
      .eq("id", member.id);

    try {
      for (let i = 0; i < 6; i += 1) {
        await expect(submit(member.email, password)).resolves.toMatchObject({
          error: "disabled",
        });
      }
    } finally {
      await service.from("users").update({ disabled_at: null }).eq("id", member.id);
    }
  });

  it.each([429, 500])("is the auth service answering %i", async (status) => {
    const asked = breakRequestsTo("/auth/v1/token", status);

    for (let i = 0; i < 6; i += 1) {
      await expect(submit(member.email, password)).resolves.toMatchObject({
        error: "invalid",
      });
    }

    expect(asked.length).toBeGreaterThanOrEqual(6);
  });
});

describe("a limiter that is failing", () => {
  it("still lets people sign in, and logs nothing about who", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const asked = breakRequestsTo("/rpc/begin_sign_in_attempt", 500);

    await expect(submit(member.email, password)).rejects.toThrow("redirect:/");

    expect(asked).toHaveLength(1);
    expect(log).toHaveBeenCalledOnce();
    expect(JSON.stringify(log.mock.calls)).not.toContain(member.email);
  });
});
