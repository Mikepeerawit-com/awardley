import { execFile } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { migrationsOnDisk } from "@/lib/schema/migrations-on-disk.mts";

import { publicAnswer } from "./public-answer";
import { GET } from "./route";

/**
 * What a stranger is told, and what they are not (#230).
 *
 * PostgREST's answer is supplied here rather than asked for: the subject is which parts of
 * an answer get out, and a recognisable error text is the only way to see one that did.
 * Whether Postgres really produces those faults is `route.exclusive.test.ts`.
 */

const secret = "test-cron-secret";
const origin = "https://tenders.example.test";
const sender = "sender@example.test";
const databaseError = "recognisable text out of the database";

const versions = migrationsOnDisk();
const newest = versions[versions.length - 1];

/** Every path the public answer may hold. Written out, so widening it is a visible edit. */
const allowedPaths = [
  "status",
  "database",
  "databaseKind",
  "appliedMigrations",
  "schema.expected",
  "schema.applied",
  "schema.behind",
  "tables.readable",
  "appOrigin.configured",
  "email.configured",
];

function pathsOf(value: Record<string, unknown>, prefix = ""): string[] {
  return Object.entries(value).flatMap(([name, held]) =>
    held !== null && typeof held === "object" && !Array.isArray(held)
      ? pathsOf(held as Record<string, unknown>, `${prefix}${name}.`)
      : [`${prefix}${name}`],
  );
}

function databaseAnswers(answer: () => Response): void {
  vi.stubGlobal("fetch", async () => answer());
}

async function health(authorization?: string) {
  const response = await GET(
    new Request("http://localhost/api/health", {
      headers: authorization === undefined ? {} : { authorization },
    }),
  );
  const text = await response.text();

  return { status: response.status, text, body: JSON.parse(text) };
}

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", secret);
  vi.stubEnv("APP_ORIGIN", origin);
  vi.stubEnv("EMAIL_FROM", `Awardley <${sender}>`);
  databaseAnswers(() =>
    Response.json({ applied: versions, tables: { probed: "tenders", readable: true } }),
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("GET /api/health, asked by a stranger", () => {
  it.each([
    ["no header", secret, undefined],
    ["a wrong secret of another length", secret, "Bearer wrong"],
    ["a wrong secret of the same length", secret, `Bearer ${"x".repeat(secret.length)}`],
    ["the secret without its scheme", secret, secret],
    ["no header, and no secret configured", "", undefined],
    ["an empty bearer, and no secret configured", "", "Bearer "],
    ["an empty bearer, and a secret of spaces", "  ", "Bearer   "],
  ])("shows only the public fields to %s", async (_caller, configured, authorization) => {
    vi.stubEnv("CRON_SECRET", configured);

    const { status, text, body } = await health(authorization);

    expect(status).toBe(200);
    expect(body).toMatchObject({
      status: "ok",
      database: "reachable",
      schema: { expected: newest, applied: newest, behind: 0 },
      tables: { readable: true },
      appOrigin: { configured: true },
      email: { configured: true },
    });
    expect(allowedPaths).toEqual(expect.arrayContaining(pathsOf(body)));

    for (const detail of [sender, origin, "tenders", "checkedAt"]) {
      expect(text).not.toContain(detail);
    }
  });

  it("names a database fault without repeating what the database said", async () => {
    databaseAnswers(() =>
      Response.json({ code: "PGRST202", message: databaseError }, { status: 404 }),
    );

    const { status, text, body } = await health();

    expect(status).toBe(503);
    expect(body).toMatchObject({
      status: "degraded",
      database: "reachable",
      schema: { expected: newest, applied: null, behind: null },
    });
    expect(text).not.toContain(databaseError);
    expect(text).not.toContain("error");

    // The text was there to leak: the caller with the secret is shown it.
    expect((await health(`Bearer ${secret}`)).text).toContain(databaseError);
  });

  it("names an unreadable table without its name or its code", async () => {
    databaseAnswers(() =>
      Response.json({
        applied: versions,
        tables: { probed: "tenders", readable: false, error: "42501" },
      }),
    );

    const { status, body } = await health();

    expect(status).toBe(503);
    expect(body).toMatchObject({ status: "degraded", database: "reachable" });
    expect(body.tables).toEqual({ readable: false });
  });

  it.each([
    ["SUPABASE_SERVICE_ROLE_KEY", "", 500, { status: "misconfigured" }],
    ["EXPECTED_SCHEMA_MIGRATIONS", "", 500, { status: "misconfigured" }],
    [
      "APP_ORIGIN",
      "http://refused.example.test",
      503,
      { status: "no-app-origin", appOrigin: { configured: false } },
    ],
    [
      "EMAIL_FROM",
      "Awardley refused@example.test",
      503,
      { status: "no-email-config", email: { configured: false } },
    ],
  ])("names a bad %s by its status, not its text", async (variable, value, code, named) => {
    vi.stubEnv(variable, value);

    const { status, text, body } = await health();

    expect(status).toBe(code);
    expect(body).toMatchObject(named);
    expect(text).not.toContain("error");
    expect(text).not.toContain("refused");
    expect(text).not.toContain(variable);

    // Same code either way, and the detail is there for the caller who may read it.
    const full = await health(`Bearer ${secret}`);
    expect(full.status).toBe(code);
    expect(full.text).toContain(variable);
  });

  it("does not repeat a run instant it could not read", async () => {
    vi.stubEnv("ALLOW_RUN_INSTANT_HEADER", "true");

    const response = await GET(
      new Request("http://localhost/api/health", { headers: { "x-run-instant": "gibberish" } }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ status: "error" });
  });
});

describe("GET /api/health, asked with the secret", () => {
  it("gives the detail", async () => {
    const { status, body } = await health(`Bearer ${secret}`);

    expect(status).toBe(200);
    expect(body).toMatchObject({
      tables: { probed: "tenders", readable: true },
      appOrigin: { configured: true, origin },
      email: { configured: true, from: `Awardley <${sender}>` },
      checkedAt: expect.any(String),
    });
  });
});

/** A full answer as production will give it once a deployment says which database it is on. */
const full = {
  status: "ok",
  database: "reachable",
  databaseKind: "live",
  schema: { expected: newest, applied: newest, behind: 0 },
  appliedMigrations: versions,
  tables: { probed: "tenders", readable: true },
  appOrigin: { configured: true, origin },
  email: { configured: true, from: sender },
  checkedAt: "2026-03-01T09:00:00.000Z",
};

describe("publicAnswer", () => {
  it("keeps the database's kind, even unknown, and the whole applied list", () => {
    expect(publicAnswer(full)).toMatchObject({
      databaseKind: "live",
      appliedMigrations: versions,
    });
    expect(publicAnswer({ ...full, databaseKind: null })).toHaveProperty("databaseKind", null);
  });

  it("drops a field nobody has named, at the top and inside a block", () => {
    const answer = publicAnswer({
      ...full,
      added: "later",
      schema: { ...full.schema, added: "later" },
    });

    expect(pathsOf(answer).sort()).toEqual([...allowedPaths].sort());
  });
});

/**
 * The deployment gate asks without a secret, so the public answer has to be enough for it.
 * The real script against a real server, as `.github/scripts/probe-health.test.ts` has it.
 */
describe("probe-health.sh, reading the public answer", () => {
  const script = fileURLToPath(
    new URL("../../../../.github/scripts/probe-health.sh", import.meta.url),
  );

  async function probe(code: number, body: Record<string, unknown>) {
    const server = createServer((_request, response) => {
      response.writeHead(code, { "content-type": "application/json" });
      response.end(JSON.stringify(publicAnswer(body)));
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

    const { port } = server.address() as AddressInfo;

    try {
      return await new Promise<{ passed: boolean; output: string }>((resolve) => {
        execFile(
          script,
          [],
          {
            env: {
              NODE_ENV: "test",
              PATH: process.env.PATH ?? "",
              PROBE_TARGET: "production",
              PROBE_RETRY_DELAY: "0",
              HEALTH_ORIGIN: `http://127.0.0.1:${port}`,
            },
          },
          (error, stdout, stderr) =>
            resolve({ passed: error === null, output: `${stdout}${stderr}` }),
        );
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  it("passes a healthy deployment, naming its migration", async () => {
    const { passed, output } = await probe(200, full);

    expect(output).toMatch(new RegExp(`::notice::.*${newest}`));
    expect(passed).toBe(true);
  });

  it.each([
    [
      "a schema behind the build",
      { status: "degraded", schema: { ...full.schema, behind: 3 } },
      /::error::.*missing 3 of its migration/,
    ],
    [
      "tables it cannot read",
      { status: "degraded", tables: { probed: "tenders", readable: false, error: "42501" } },
      /::error::.*its table grants are missing/,
    ],
    [
      "no origin",
      { status: "no-app-origin", appOrigin: { configured: false, error: "unset" } },
      /::error::.*does not know its own public URL/,
    ],
    [
      "no email transport",
      { status: "no-email-config", email: { configured: false, error: "unset" } },
      /::error::.*cannot send email/,
    ],
  ])("fails %s by its own name", async (_fault, broken, message) => {
    const { passed, output } = await probe(503, { ...full, ...broken });

    expect(passed).toBe(false);
    expect(output).toMatch(message);
  });
});
