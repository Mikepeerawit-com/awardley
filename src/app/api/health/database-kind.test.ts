import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { databaseKind } from "@/lib/deploy/live-project.mts";
import { migrationsOnDisk } from "@/lib/schema/migrations-on-disk.mts";

import { GET } from "./route";

/**
 * Which kind of database this deployment says it talks to (ADR-0043).
 *
 * The one health test that asks no database. The kind is read off the address, and the
 * address of a hosted project is exactly what a local stack cannot have — so PostgREST's
 * answer is supplied here, and every fault that is really about Postgres stays in the two
 * suites that ask a real one.
 */

const live = "aaaaaaaaaaaaaaaaaaaa";
const preview = "bbbbbbbbbbbbbbbbbbbb";

const configured = vi.hoisted(() => ({ liveRef: "" }));

// The shipped constant is somebody's real project or nothing at all; neither is a fixture.
vi.mock("@/lib/deploy/live-project.mts", async (original) => {
  const real = await original<typeof import("@/lib/deploy/live-project.mts")>();

  return { ...real, databaseKind: (url?: string) => real.databaseKind(url, configured.liveRef) };
});

const versions = migrationsOnDisk();

async function health(ref: string, applied: string[] = versions) {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", `https://${ref}.supabase.co`);
  vi.stubGlobal("fetch", async () =>
    Response.json({ applied, tables: { probed: "tenders", readable: true } }),
  );

  const response = await GET(new Request("http://localhost/api/health"));
  const text = await response.text();

  return { status: response.status, text, body: JSON.parse(text) };
}

describe("GET /api/health, on which database it talks to", () => {
  beforeEach(() => {
    configured.liveRef = live;
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "sb_secret_never_shown");
    vi.stubEnv("EXPECTED_SCHEMA_MIGRATIONS", versions.join(","));
    vi.stubEnv("APP_ORIGIN", "https://tenders.example.test");
    vi.stubEnv("RESEND_API_KEY", "re_test_key_never_sent_anywhere");
    vi.stubEnv("EMAIL_FROM", "Awardley <test@example.test>");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("says live on the live project and preview on any other", async () => {
    expect((await health(live)).body.databaseKind).toBe("live");
    expect((await health(preview)).body.databaseKind).toBe("preview");
  });

  it("says null, never preview, while the live project's ref is not filled in", async () => {
    configured.liveRef = "";

    expect(databaseKind(`https://${live}.supabase.co`)).toBeNull();
    expect((await health(live)).body.databaseKind).toBeNull();
  });

  it("shows neither the address nor the key", async () => {
    const { text } = await health(live);

    expect(text).not.toContain(live);
    expect(text).not.toContain("supabase.co");
    expect(text).not.toContain("sb_secret_never_shown");
  });

  it("still says which when it has no key to ask with", async () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");

    const { status, body } = await health(live);

    expect(status).toBe(500);
    expect(body).toMatchObject({ status: "misconfigured", databaseKind: "live" });
  });

  it("lists every applied migration, so a gap below the newest is visible", async () => {
    const gap = versions.filter((_version, index) => index !== 3);
    const { body } = await health(live, gap);

    expect(body.appliedMigrations).toEqual(gap);
    expect(body.schema.behind).toBe(1);
  });

  it("does not call a preview broken for lacking the email key it may not hold", async () => {
    vi.stubEnv("RESEND_API_KEY", "");

    const onPreview = await health(preview);
    expect(onPreview.status).toBe(200);
    expect(onPreview.body).toMatchObject({ status: "ok", email: { configured: false } });

    // The same silence on production is the fault it always was.
    const onLive = await health(live);
    expect(onLive.status).toBe(503);
    expect(onLive.body.status).toBe("no-email-config");
  });
});
