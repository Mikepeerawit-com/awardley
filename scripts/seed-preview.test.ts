import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LIVE_SUPABASE_PROJECT_REF } from "../src/lib/deploy/live-project.mts";
import { seedPreview } from "./seed-preview.mjs";

/**
 * The real script over the real `supabase-js`, with the network replaced by a few tables
 * in memory. No database: what Postgres itself would refuse is not what is tested here.
 */

const live = "aaaaaaaaaaaaaaaaaaaa";
const preview = "bbbbbbbbbbbbbbbbbbbb";

const env = {
  NEXT_PUBLIC_SUPABASE_URL: `https://${preview}.supabase.co`,
  SUPABASE_SERVICE_ROLE_KEY: "sb_secret_never_shown",
};

const now = new Date("2026-03-01T09:00:00.000Z");

type Row = Record<string, unknown>;

let tables: Record<string, Row[]>;
let requests: string[];
/** Set to a table name to make the next write to it fail, as a dropped connection would. */
let failOn: string | null;

const conflictKeys: Record<string, string[]> = {
  tender_item_assignees: ["tender_item_id", "user_id"],
};

/** Just enough of PostgREST and the auth admin API to hold what the script writes. */
async function fakeSupabase(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const method = init?.method ?? "GET";
  const body = init?.body ? JSON.parse(String(init.body)) : null;

  requests.push(`${method} ${url.hostname}${url.pathname}`);

  const name = url.pathname.split("/").at(-1)!;

  if (url.pathname.startsWith("/auth/v1/admin/users")) {
    const accounts = (tables["auth.users"] ??= []);

    if (method === "POST") {
      accounts.push(body);
      return Response.json(body);
    }

    const account = accounts.find((row) => row.id === name);
    return account
      ? Response.json(account)
      : Response.json({ code: 404, error_code: "user_not_found", msg: "no" }, { status: 404 });
  }

  const rows = (tables[name] ??= []);

  if (method !== "GET" && failOn === name) {
    failOn = null;
    return Response.json({ message: "connection lost" }, { status: 500 });
  }

  if (method === "POST") {
    expect(new Headers(init?.headers).get("prefer")).toContain("resolution=ignore-duplicates");

    const keys = conflictKeys[name] ?? ["id"];
    for (const row of body as Row[]) {
      if (!rows.some((held) => keys.every((key) => held[key] === row[key]))) rows.push({ ...row });
    }
    return new Response(null, { status: 201 });
  }

  const matching = rows.filter((row) =>
    [...url.searchParams].every(([column, filter]) => {
      if (column === "select") return true;
      if (filter.startsWith("in.(")) return filter.slice(4, -1).split(",").includes(String(row[column]));
      if (filter === "is.null") return row[column] == null;
      return filter === `eq.${row[column]}`;
    }),
  );

  if (method === "PATCH") {
    for (const row of matching) Object.assign(row, body);
    return new Response(null, { status: 204 });
  }

  return Response.json(matching);
}

const seed = (overrides: object = {}) => {
  const said: string[] = [];
  return seedPreview({
    env,
    liveRef: live,
    now,
    say: (line: string) => said.push(line),
    ...overrides,
  }).then(() => said);
};

beforeEach(() => {
  tables = {};
  requests = [];
  failOn = null;
  vi.stubGlobal("fetch", fakeSupabase);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("what it refuses, before asking anything of the network", () => {
  const jwt = (ref: string) =>
    `a.${Buffer.from(JSON.stringify({ ref })).toString("base64url")}.c`;

  it.each([
    ["the live project", { env: { ...env, NEXT_PUBLIC_SUPABASE_URL: `https://${live}.supabase.co` } }, /LIVE project/],
    ["an unset live ref", { liveRef: "" }, /LIVE_SUPABASE_PROJECT_REF/],
    ["an address that is no project", { env: { ...env, NEXT_PUBLIC_SUPABASE_URL: "https://db.example.com" } }, /not the https/],
    ["no address", { env: { SUPABASE_SERVICE_ROLE_KEY: "k" } }, /must both be set/],
    ["no key", { env: { ...env, SUPABASE_SERVICE_ROLE_KEY: "" } }, /must both be set/],
    ["the live project's key", { env: { ...env, SUPABASE_SERVICE_ROLE_KEY: jwt(live) } }, /different project/],
  ])("%s", async (_name, overrides, expected) => {
    await expect(seed(overrides)).rejects.toThrow(expected);
    expect(requests).toEqual([]);
  });

  // The command itself, so that the refusal is known to reach the shell as a failure.
  it("exits 1 from the command line when it has nothing to go on", async () => {
    const script = fileURLToPath(new URL("./seed-preview.mjs", import.meta.url));
    const run = await new Promise<{ code: unknown; stderr: string }>((resolve) => {
      execFile(process.execPath, [script], { env: { NODE_ENV: "test", PATH: process.env.PATH ?? "" } }, (error, _out, stderr) =>
        resolve({ code: error?.code ?? 0, stderr }),
      );
    });

    expect(run.code).toBe(1);
    expect(run.stderr).toContain(
      LIVE_SUPABASE_PROJECT_REF === "" ? "LIVE_SUPABASE_PROJECT_REF" : "must both be set",
    );
  });
});

describe("what it writes", () => {
  it("fills the preview project, and talks to no other host", async () => {
    await seed();

    expect(tables.orgs).toHaveLength(1);
    expect(tables.users).toHaveLength(3);
    expect(tables.memberships.filter((row) => row.is_org_admin)).toHaveLength(1);
    expect(tables.tenders).toHaveLength(3);
    expect(tables.tender_items).toHaveLength(6);
    expect(tables.quotes).toHaveLength(7);
    expect(requests.every((request) => request.includes(` ${preview}.supabase.co/`))).toBe(true);
  });

  it("uses addresses at example.com only", async () => {
    await seed();

    const addresses = JSON.stringify(tables).match(/[^"\s]+@[^"\s]+/g) ?? [];

    expect(addresses.length).toBeGreaterThan(0);
    expect(addresses.filter((address) => !address.endsWith("@example.com"))).toEqual([]);
  });

  it("changes nothing on a second run, and creates no account twice", async () => {
    await seed();
    const after = structuredClone(tables);

    const said = await seed({ now: new Date("2026-04-01T09:00:00.000Z") });

    expect(tables).toEqual(after);
    expect(said.join()).not.toMatch(/password [\w-]{16}/);
  });

  it("leaves what a tester changed alone", async () => {
    await seed();
    tables.tenders[0].title = "Renamed by a tester";
    tables.tender_items[4].outcome = "cancelled";

    await seed();

    expect(tables.tenders[0].title).toBe("Renamed by a tester");
    expect(tables.tender_items[4].outcome).toBe("cancelled");
  });

  it.each(["users", "tenders", "quotes", "tender_items"])(
    "finishes a first run that died writing %s",
    async (table) => {
      await seed();
      const whole = structuredClone(tables);

      tables = {};
      failOn = table;
      await expect(seed()).rejects.toThrow(table);
      await seed();

      // The accounts' password differs between runs by design.
      delete whole["auth.users"];
      expect(tables).toMatchObject(whole);
    },
  );
});
