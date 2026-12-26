import { afterEach, describe, expect, it, vi } from "vitest";

import {
  databaseKind,
  deploymentFault,
  LIVE_SUPABASE_PROJECT_REF,
  isProjectRef,
  projectRefOfAddress,
  projectRefOfKey,
  refuseMixedDeployment,
} from "./live-project.mts";

/** No database, and the one request is answered here. Every fault the guard names is produced here (ADR-0016). */

const live = "aaaaaaaaaaaaaaaaaaaa";
const preview = "bbbbbbbbbbbbbbbbbbbb";

const address = (ref: string) => `https://${ref}.supabase.co`;

/** The older key format: a JWT whose payload names its project. */
function jwt(ref: string, role: string): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

  return `${part({ alg: "HS256" })}.${part({ iss: "supabase", ref, role })}.signature`;
}

const goodPreview = {
  VERCEL: "1",
  VERCEL_ENV: "preview",
  NEXT_PUBLIC_SUPABASE_URL: address(preview),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: jwt(preview, "anon"),
  SUPABASE_SERVICE_ROLE_KEY: jwt(preview, "service_role"),
};

describe("a preview build", () => {
  it("passes on its own project, with its own keys", () => {
    expect(deploymentFault(goodPreview, live)).toBeNull();
  });

  it("finds nothing wrong on the face of the newer opaque keys, which have to be asked about", () => {
    const env = {
      ...goodPreview,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "sb_publishable_abc",
      SUPABASE_SERVICE_ROLE_KEY: "sb_secret_abc",
    };

    expect(deploymentFault(env, live)).toBeNull();
  });

  it("passes with the preview project's own connection settings, a Stripe test key and a Beta Code", () => {
    const env = {
      ...goodPreview,
      SUPABASE_URL: address(preview),
      SUPABASE_ANON_KEY: jwt(preview, "anon"),
      POSTGRES_URL: `postgres://postgres.${preview}:pw@aws-0.pooler.supabase.com:6543/postgres`,
      POSTGRES_HOST: `db.${preview}.supabase.co`,
      POSTGRES_USER: "postgres",
      POSTGRES_DATABASE: "postgres",
      STRIPE_SECRET_KEY: "rk_test_abc",
      STRIPE_PRICE_ID: "price_abc",
      SIGNUP_CODE: "a-code-of-its-own",
    };

    expect(deploymentFault(env, live)).toBeNull();
  });

  it("passes with a Stripe test key and a blank Resend one", () => {
    const env = { ...goodPreview, STRIPE_SECRET_KEY: "sk_test_abc", RESEND_API_KEY: "  " };

    expect(deploymentFault(env, live)).toBeNull();
  });

  it.each([
    ["the live address", { NEXT_PUBLIC_SUPABASE_URL: address(live) }, /^NEXT_PUBLIC_SUPABASE_URL points at the live/],
    ["the live address in capitals with a path", { NEXT_PUBLIC_SUPABASE_URL: ` HTTPS://${live.toUpperCase()}.supabase.co/rest ` }, /^NEXT_PUBLIC_SUPABASE_URL points at the live/],
    ["an address that names no project", { NEXT_PUBLIC_SUPABASE_URL: "https://db.example.com" }, /^NEXT_PUBLIC_SUPABASE_URL is not/],
    ["no address", { NEXT_PUBLIC_SUPABASE_URL: undefined }, /^NEXT_PUBLIC_SUPABASE_URL is not set/],
    ["no anon key", { NEXT_PUBLIC_SUPABASE_ANON_KEY: "" }, /^NEXT_PUBLIC_SUPABASE_ANON_KEY is not set/],
    ["no service role key", { SUPABASE_SERVICE_ROLE_KEY: " " }, /^SUPABASE_SERVICE_ROLE_KEY is not set/],
    ["the live service role key", { SUPABASE_SERVICE_ROLE_KEY: jwt(live, "service_role") }, /^SUPABASE_SERVICE_ROLE_KEY belongs/],
    ["the live anon key", { NEXT_PUBLIC_SUPABASE_ANON_KEY: jwt(live, "anon") }, /^NEXT_PUBLIC_SUPABASE_ANON_KEY belongs/],
    ["a live Stripe secret key", { STRIPE_SECRET_KEY: "sk_live_abc" }, /^STRIPE_SECRET_KEY is not a/],
    ["a Stripe key of no known kind", { STRIPE_SECRET_KEY: "whatever" }, /^STRIPE_SECRET_KEY is not a/],
    ["a live Stripe restricted key", { STRIPE_SECRET_KEY: "rk_live_abc" }, /^STRIPE_SECRET_KEY is not a/],
    ["a webhook secret", { STRIPE_WEBHOOK_SECRET: "whsec_abc" }, /^STRIPE_WEBHOOK_SECRET is set/],
    ["a webhook secret beside a test key", { STRIPE_SECRET_KEY: "sk_test_abc", STRIPE_WEBHOOK_SECRET: "whsec_abc" }, /^STRIPE_WEBHOOK_SECRET is set/],
    ["a database address", { DATABASE_URL: "postgres://somewhere/db" }, /^DATABASE_URL is set/],
    ["a direct database address, even its own", { DIRECT_URL: `postgres://postgres:pw@db.${preview}.supabase.co/postgres` }, /^DIRECT_URL is set/],
    ["a cron secret", { CRON_SECRET: "cron-value" }, /^CRON_SECRET is set/],
    ["the live Postgres address", { POSTGRES_URL: `postgres://postgres.${live}:pw@aws-0.pooler.supabase.com:6543/postgres` }, /^POSTGRES_URL does not show/],
    ["the live Postgres host", { POSTGRES_HOST: `db.${live}.supabase.co` }, /^POSTGRES_HOST does not show/],
    ["a Postgres address naming both projects", { POSTGRES_URL: `postgres://postgres.${live}:pw@db.${preview}.supabase.co` }, /^POSTGRES_URL does not show/],
    ["a Postgres password, which cannot say whose it is", { POSTGRES_PASSWORD: "pw-value" }, /^POSTGRES_PASSWORD does not show/],
    ["the live address under its other name", { SUPABASE_URL: address(live) }, /^SUPABASE_URL does not show/],
    ["an opaque key under its other name", { SUPABASE_SECRET_KEY: "sb_secret_live" }, /^SUPABASE_SECRET_KEY does not show/],
    ["the live anon key under its other name", { SUPABASE_ANON_KEY: jwt(live, "anon") }, /^SUPABASE_ANON_KEY does not show/],
    ["a Resend key", { RESEND_API_KEY: "re_abc" }, /^RESEND_API_KEY is set/],
  ])("fails on %s, naming the variable and not its value", (_name, change, expected) => {
    const env: Record<string, string | undefined> = { ...goodPreview, ...change };
    const fault = deploymentFault(env, live);

    expect(fault).toMatch(expected);

    for (const value of Object.values(change)) {
      if (value?.trim()) expect(fault).not.toContain(value.trim());
    }
    expect(fault).not.toContain(live);
    expect(fault).not.toContain(preview);
  });
});

describe("a production build", () => {
  const production = { VERCEL_ENV: "production", NEXT_PUBLIC_SUPABASE_URL: address(live) };

  it("passes on the live project, live Stripe and Resend keys included", () => {
    const env = { ...production, STRIPE_SECRET_KEY: "sk_live_abc", RESEND_API_KEY: "re_abc" };

    expect(deploymentFault(env, live)).toBeNull();
  });

  it.each([address(preview), undefined, "http://127.0.0.1:54321"])(
    "fails when it points anywhere else (%s)",
    (url) => {
      const env = { ...production, NEXT_PUBLIC_SUPABASE_URL: url };

      expect(deploymentFault(env, live)).toMatch(/^NEXT_PUBLIC_SUPABASE_URL does not point/);
    },
  );
});

describe("while the live project's ref is missing or malformed", () => {
  it.each(["", "not-a-ref", address(live), live.toUpperCase(), `${live} `])(
    "fails preview and production alike (%j)",
    (ref) => {
      expect(deploymentFault(goodPreview, ref)).toMatch(/LIVE_SUPABASE_PROJECT_REF/);
      expect(
        deploymentFault({ VERCEL_ENV: "production", NEXT_PUBLIC_SUPABASE_URL: address(live) }, ref),
      ).toMatch(/LIVE_SUPABASE_PROJECT_REF/);
    },
  );

  it("names no database kind rather than guessing preview", () => {
    expect(databaseKind(address(live), "")).toBeNull();
    expect(databaseKind(address(live), address(live))).toBeNull();
  });

  it("ships a constant that is filled in, and shaped like a ref", () => {
    expect(isProjectRef(LIVE_SUPABASE_PROJECT_REF)).toBe(true);
  });
});

describe("a build that is not a Vercel deployment", () => {
  it.each([{}, { VERCEL_ENV: "development", VERCEL: "1" }, { CI: "true" }])(
    "is left alone (%j)",
    (env) => {
      expect(deploymentFault({ ...env, RESEND_API_KEY: "re_abc" }, "")).toBeNull();
    },
  );

  it("does not include a Vercel build that will not say what it is", () => {
    expect(deploymentFault({ VERCEL: "1" }, live)).toMatch(/^VERCEL_ENV/);
    expect(deploymentFault({ VERCEL_ENV: "staging" }, live)).toMatch(/^VERCEL_ENV/);
  });
});

describe("a Vercel build with its system variables switched off", () => {
  // Nothing in the environment says Vercel at all; only where it is running does.
  const silent = { ...goodPreview, VERCEL: undefined, VERCEL_ENV: undefined };

  it.each(["/vercel/path0", "/vercel"])("is known by its folder (%s), and refused", (directory) => {
    expect(deploymentFault(silent, live, directory)).toMatch(/^VERCEL_ENV does not say/);
    expect(deploymentFault({ VERCEL_ENV: "development" }, live, directory)).toMatch(/^VERCEL_ENV/);
  });

  it.each(["/Users/somebody/vercel/awardley", "/home/runner/work/awardley", "/vercel-notes"])(
    "does not take a laptop or CI for one (%s)",
    (directory) => {
      expect(deploymentFault(silent, live, directory)).toBeNull();
    },
  );

  it("is judged as usual when it does say", () => {
    expect(deploymentFault(goodPreview, live, "/vercel/path0")).toBeNull();
  });
});

describe("the readings underneath", () => {
  it("tells live from preview, and neither from a local address", () => {
    expect(databaseKind(address(live), live)).toBe("live");
    expect(databaseKind(address(preview), live)).toBe("preview");
    expect(databaseKind("http://127.0.0.1:54321", live)).toBeNull();
    expect(databaseKind(undefined, live)).toBeNull();
  });

  it("is not fooled by an address that only contains the domain", () => {
    expect(projectRefOfAddress(`https://${live}.supabase.co.example.com`)).toBeNull();
    expect(projectRefOfAddress(`https://example.com/${live}.supabase.co`)).toBeNull();
  });

  it("reads no project out of a key that is not a readable JWT", () => {
    expect(projectRefOfKey("a.b.c")).toBeNull();
    expect(projectRefOfKey(`a.${Buffer.from("null").toString("base64url")}.c`)).toBeNull();
    expect(projectRefOfKey(undefined)).toBeNull();
  });
});

/**
 * A project's front door, as far as the guard sees it: it lets in the keys it issued and
 * answers 401 to the rest. Remembers every address it was asked at.
 */
function project(issued: string[], answer?: (key: string) => Response | Promise<Response>) {
  const asked: string[] = [];

  const request = (async (input: string | URL | Request, init?: RequestInit) => {
    const key = new Headers(init?.headers).get("apikey") ?? "";

    asked.push(String(input));
    if (answer) return answer(key);

    return new Response("{}", { status: issued.includes(key) ? 200 : 401 });
  }) as typeof globalThis.fetch;

  return { asked, request };
}

describe("asking the preview project whether the keys are its own", () => {
  const opaque = {
    ...goodPreview,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "sb_publishable_preview",
    SUPABASE_SERVICE_ROLE_KEY: "sb_secret_preview",
  };
  const own = [opaque.NEXT_PUBLIC_SUPABASE_ANON_KEY, opaque.SUPABASE_SERVICE_ROLE_KEY];

  it("builds when it says yes to both, having asked nobody else", async () => {
    const { asked, request } = project(own);

    await expect(refuseMixedDeployment(opaque, live, request)).resolves.toBeUndefined();
    expect(new Set(asked)).toEqual(new Set([`${address(preview)}/auth/v1/settings`]));
  });

  it.each([
    ["SUPABASE_SERVICE_ROLE_KEY", "sb_secret_live"],
    ["NEXT_PUBLIC_SUPABASE_ANON_KEY", "sb_publishable_live"],
  ])("refuses an opaque live key in %s, without showing it", async (name, key) => {
    const { request } = project(own);
    const failure = refuseMixedDeployment({ ...opaque, [name]: key }, live, request);

    await expect(failure).rejects.toThrow(new RegExp(`^${name} is not a key of`));
    await expect(failure).rejects.not.toThrow(key);
  });

  it.each([
    ["nothing answers", () => Promise.reject(new Error("fetch failed"))],
    ["the project is paused", () => new Response("", { status: 540 })],
    ["it only answers the made-up key", (key: string) => new Response("", { status: own.includes(key) ? 503 : 401 })],
  ])("refuses when %s", async (_name, answer) => {
    const { request } = project([], answer);

    await expect(refuseMixedDeployment(opaque, live, request)).rejects.toThrow(/did not answer/);
  });

  it("refuses when the address would let any key in, because then a yes means nothing", async () => {
    const { request } = project([], () => new Response("{}", { status: 200 }));

    await expect(refuseMixedDeployment(opaque, live, request)).rejects.toThrow(/made-up key/);
  });

  it("never sends anything to the live project, nor from a build that is not a preview", async () => {
    const { asked, request } = project(own);
    const onLive = { ...opaque, NEXT_PUBLIC_SUPABASE_URL: address(live) };

    await expect(refuseMixedDeployment(onLive, live, request)).rejects.toThrow(/points at the live/);
    await refuseMixedDeployment({ ...onLive, VERCEL_ENV: "production" }, live, request);
    await refuseMixedDeployment({}, live, request);

    expect(asked).toEqual([]);
  });
});

describe("next.config.ts", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("knows a Vercel build by the folder it runs in", async () => {
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("VERCEL", "");
    const { default: config } = await import("../../../next.config");
    const folder = vi.spyOn(process, "cwd").mockReturnValue("/vercel/path0");

    try {
      await expect(config()).rejects.toThrow(/^VERCEL_ENV does not say/);
    } finally {
      folder.mockRestore();
    }
  });

  // The guard is worth nothing if nobody calls it, or if nobody waits for it.
  it("stops the build", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");

    const { default: config } = await import("../../../next.config");

    await expect(config()).rejects.toThrow(/^NEXT_PUBLIC_SUPABASE_URL is not set/);
  });
});
