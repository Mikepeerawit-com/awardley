import { execFile } from "node:child_process";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

/**
 * The probe script, run for real against a real HTTP server.
 *
 * ADR-0016 is the reason this file exists rather than a reading of the script. Both
 * faults it records survived review by being read; what caught them was breaking the
 * thing they watched. So every branch below is *produced* — a server that answers `302`,
 * a body with `behind: 3`, a port with nothing behind it — and the assertion is on what
 * the script then says, because the message is the whole product. A probe that exits 1
 * with the wrong sentence sends somebody to the wrong fix, which is the failure mode the
 * five-way diagnosis exists to prevent.
 */

const script = fileURLToPath(new URL("./probe-health.sh", import.meta.url));

let running: Server | undefined;

afterEach(async () => {
  const server = running;
  running = undefined;

  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

/** `text` is sent as it is, for an answer that is not this endpoint's JSON. */
type Answer = { status: number; body?: unknown; text?: string; headers?: Record<string, string> };

/** A server that answers every request the same way, and remembers what it was asked. */
async function serving(
  answer: Answer | ((request: IncomingMessage) => Answer),
): Promise<{ origin: string; requests: IncomingMessage[] }> {
  const requests: IncomingMessage[] = [];

  const server = createServer((request, response) => {
    requests.push(request);

    const { status, body, text, headers } = typeof answer === "function" ? answer(request) : answer;

    response.writeHead(status, { "content-type": "application/json", ...headers });
    response.end(text ?? (body === undefined ? "" : JSON.stringify(body)));
  });

  running = server;

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests };
}

type Run = { code: number; output: string; summary: string };

/** The only kind of address a preview probe will send its secret to. */
const previewOrigin = "https://awardley-abc123def-mikepeerawits-projects.vercel.app";

/**
 * Stand a local server in for a preview. The script refuses any address that is not a
 * preview's own, so it is given a real one, and the `curl` it finds first on its path is
 * this: the real `curl`, with that one origin swapped for the server's. The script has no
 * way in for tests, because that would be a way in.
 */
function curlReaching(origin: string): string {
  const directory = mkdtempSync(join(tmpdir(), "curl-"));

  writeFileSync(
    join(directory, "curl"),
    `#!/bin/bash
args=()
for arg in "$@"; do args+=("\${arg/#${previewOrigin.replaceAll("/", "\\/")}/${origin}}"); done
PATH="\${PATH#*:}" exec curl "\${args[@]}"
`,
    { mode: 0o755 },
  );

  return directory;
}

function probe(given: Record<string, string>): Promise<Run> {
  const env = { ...given };
  let path = process.env.PATH ?? "";

  if (env.PROBE_TARGET === "preview" && env.HEALTH_ORIGIN.startsWith("http://127.0.0.1")) {
    path = `${curlReaching(env.HEALTH_ORIGIN)}:${path}`;
    env.HEALTH_ORIGIN = previewOrigin;
  }

  // Written where GitHub writes it, so the summary the commit status is built from is
  // exercised rather than assumed.
  const githubOutput = join(mkdtempSync(join(tmpdir(), "probe-")), "output");

  return new Promise((resolve) => {
    execFile(
      script,
      [],
      {
        env: {
          PATH: path,
          GITHUB_OUTPUT: githubOutput,
          // The retry loop exists for a connection that never opened. At the shipped
          // five seconds a test of it costs ten, so the delay is a knob — the branch
          // has to be reachable in a test to be a branch anyone has seen work.
          PROBE_RETRY_DELAY: "0",
          ...env,
        },
      },
      (error, stdout, stderr) => {
        const summary = readFileSync(githubOutput, "utf8");

        resolve({
          code: error && typeof error.code === "number" ? error.code : 0,
          output: `${stdout}${stderr}`,
          summary,
        });
      },
    );
  });
}

const healthy = {
  status: "ok",
  database: "reachable",
  databaseKind: "live",
  schema: { expected: "20260825010000", applied: "20260825010000", behind: 0 },
  tables: { probed: "tenders", readable: true },
  appOrigin: { configured: true, origin: "https://tenders.example.com" },
};

/** The same answer from a preview, which has a database of its own (ADR-0043). */
const healthyPreview = { ...healthy, databaseKind: "preview" };

describe("a production probe", () => {
  it("passes, and names the migration production is level at", async () => {
    const { origin } = await serving({ status: 200, body: healthy });

    const run = await probe({ PROBE_TARGET: "production", HEALTH_ORIGIN: origin });

    expect(run.code).toBe(0);
    expect(run.output).toContain("::notice::");
    expect(run.output).toContain("20260825010000");
  });

  it("fails on the preview database, however healthy it is", async () => {
    const { origin } = await serving({ status: 200, body: healthyPreview });

    const run = await probe({ PROBE_TARGET: "production", HEALTH_ORIGIN: origin });

    expect(run.code).toBe(1);
    expect(run.summary).toContain("PREVIEW database");
  });

  it.each([undefined, null, "staging"])("fails when its database kind is %s", async (databaseKind) => {
    const { origin } = await serving({ status: 200, body: { ...healthy, databaseKind } });

    const run = await probe({ PROBE_TARGET: "production", HEALTH_ORIGIN: origin });

    expect(run.code).toBe(1);
    expect(run.summary).toMatch(/does not say it is on the live database/);
  });

  it("reads a redirect as protection switched on, never as a preview to step around", async () => {
    const { origin } = await serving({ status: 302, headers: { location: "/sso" } });

    const run = await probe({ PROBE_TARGET: "production", HEALTH_ORIGIN: origin });

    expect(run.code).toBe(1);
    expect(run.output).toMatch(/Deployment Protection/i);
  });

  it("does not ask for a bypass secret it should not need", async () => {
    const { origin, requests } = await serving({ status: 200, body: healthy });

    const run = await probe({ PROBE_TARGET: "production", HEALTH_ORIGIN: origin });

    expect(run.code).toBe(0);
    expect(requests[0].headers["x-vercel-protection-bypass"]).toBeUndefined();
  });
});

describe("a preview probe", () => {
  const secret = "bypass-secret-value";

  /** Deployment Protection, as far as this test is concerned: the header or the door. */
  const protectedPreview = (answer: Answer) => (request: IncomingMessage) =>
    request.headers["x-vercel-protection-bypass"] === secret
      ? answer
      : ({ status: 302, headers: { location: "/sso" } } satisfies Answer);

  const ask = (origin: string) =>
    probe({
      PROBE_TARGET: "preview",
      HEALTH_ORIGIN: origin,
      VERCEL_AUTOMATION_BYPASS_SECRET: secret,
    });

  it("passes when the branch's migrations are on the preview database", async () => {
    const { origin } = await serving(protectedPreview({ status: 200, body: healthyPreview }));

    const run = await probe({
      PROBE_TARGET: "preview",
      HEALTH_ORIGIN: origin,
      VERCEL_AUTOMATION_BYPASS_SECRET: secret,
    });

    expect(run.code).toBe(0);
  });

  it("fails on the live database however healthy it is", async () => {
    // Exactly the body production gives. Green here is what ADR-0016 warned of: a check
    // passing about the wrong database.
    const { origin } = await serving(protectedPreview({ status: 200, body: healthy }));

    const run = await ask(origin);

    expect(run.code).toBe(1);
    expect(run.summary).toContain("LIVE database");
  });

  it("does not tell anybody to push migrations at the live database it found", async () => {
    const { origin } = await serving(
      protectedPreview({
        status: 503,
        body: {
          ...healthy,
          status: "degraded",
          schema: { expected: "20260901120000", applied: "20260825010000", behind: 2 },
        },
      }),
    );

    const run = await ask(origin);

    expect(run.code).toBe(1);
    expect(run.summary).toContain("LIVE database");
    expect(run.output).not.toContain("supabase db push");
  });

  it.each([
    ["missing", undefined],
    ["null", null],
    ["a word nobody defined", "staging"],
  ])("fails when the kind is %s, on an otherwise healthy answer", async (_name, databaseKind) => {
    const { origin } = await serving(
      protectedPreview({ status: 200, body: { ...healthy, databaseKind } }),
    );

    const run = await ask(origin);

    expect(run.code).toBe(1);
    expect(run.summary).toMatch(/does not say it is on the preview database/);
  });

  it.each([
    "http://awardley-abc123def-mikepeerawits-projects.vercel.app",
    "https://awardley-abc123def-mikepeerawits-projects.vercel.app.example.com",
    "https://awardley-abc-mikepeerawits-projects.vercel.app@example.com",
    "https://awardley-abc-mikepeerawits-projects.vercel.app:8443",
    "https://awardley-abc-mikepeerawits-projects.vercel.app/elsewhere",
    "https://example.com/awardley-abc-mikepeerawits-projects.vercel.app",
    "https://example.com",
    "https://somebody-else-abc123-mikepeerawits-projects.vercel.app",
    "https://awardley-landing-abc123-mikepeerawits-projects.vercel.app",
    "https://awardley-abc123def.vercel.app",
    "https://awardley-abc123def-somebody-else.vercel.app",
    "https://awardley-mikepeerawits-projects.vercel.app",
    "https://awardley-abc-mikepeerawits-projects.vercel.app\nhttps://example.com",
  ])("does not send the secret to %j", async (address) => {
    // Whatever address it is, this `curl` writes down that it was run at all.
    const directory = mkdtempSync(join(tmpdir(), "no-curl-"));
    const ran = join(directory, "ran");
    writeFileSync(ran, "");
    writeFileSync(join(directory, "curl"), `#!/bin/bash\necho "$@" >>"${ran}"\nexit 7\n`, { mode: 0o755 });

    const before = process.env.PATH;
    process.env.PATH = `${directory}:${before}`;
    const run = await ask(address).finally(() => {
      process.env.PATH = before;
    });

    expect(run.code).toBe(1);
    expect(run.summary).toContain("not one of this app's previews");
    expect(readFileSync(ran, "utf8")).toBe("");
  });

  it.each([
    ["the applied version", { schema: { expected: "2", behind: 0 } }],
    ["the expected version", { schema: { applied: "2", behind: 0 } }],
    ["reachability", { database: undefined }],
    ["the table read", { tables: undefined }],
    ["a table read that is really `true`", { tables: { readable: "true" } }],
  ])("does not take `ok` for an answer without %s", async (_name, change) => {
    const preview = await serving(
      protectedPreview({ status: 200, body: { ...healthyPreview, ...change } }),
    );
    expect((await ask(preview.origin)).code).toBe(1);
    await new Promise<void>((resolve) => running!.close(() => resolve()));

    // Production's own `ok` is held to the same.
    const production = await serving({ status: 200, body: { ...healthy, ...change } });
    const run = await probe({ PROBE_TARGET: "production", HEALTH_ORIGIN: production.origin });
    expect(run.code).toBe(1);
  });

  it.each([
    ["a migration missing", { expected: "2", applied: "1", behind: 1 }],
    ["nothing said about it", { expected: "2", applied: "2" }],
  ])("does not take `ok` for an answer about the schema, with %s", async (_name, schema) => {
    const { origin } = await serving(
      protectedPreview({ status: 200, body: { ...healthyPreview, schema } }),
    );

    expect((await ask(origin)).code).toBe(1);
  });

  it("fails, naming the versions, when the branch expects more than the database holds", async () => {
    const { origin } = await serving(
      protectedPreview({
        status: 503,
        body: {
          status: "degraded",
          database: "reachable",
          databaseKind: "preview",
          schema: { expected: "20260901120000", applied: "20260825010000", behind: 2 },
          tables: { probed: "tenders", readable: true },
        },
      }),
    );

    const run = await probe({
      PROBE_TARGET: "preview",
      HEALTH_ORIGIN: origin,
      VERCEL_AUTOMATION_BYPASS_SECRET: secret,
    });

    expect(run.code).toBe(1);
    expect(run.output).toContain("20260901120000");
    expect(run.output).toContain("20260825010000");
    expect(run.output).toContain("supabase db push");
    expect(run.output).toContain("preview project, not the live one");
  });

  it("fails naming the secret when the secret is not set at all, without asking", async () => {
    const { origin, requests } = await serving({ status: 200, body: healthyPreview });

    const run = await probe({ PROBE_TARGET: "preview", HEALTH_ORIGIN: origin });

    expect(run.code).toBe(1);
    expect(run.output).toContain("VERCEL_AUTOMATION_BYPASS_SECRET");
    expect(requests).toHaveLength(0);
  });

  it("fails on a redirect rather than concluding it cannot check and is therefore fine", async () => {
    const { origin } = await serving(protectedPreview({ status: 200, body: healthyPreview }));

    const run = await probe({
      PROBE_TARGET: "preview",
      HEALTH_ORIGIN: origin,
      VERCEL_AUTOMATION_BYPASS_SECRET: "the-rotated-one",
    });

    expect(run.code).toBe(1);
    expect(run.output).toContain("VERCEL_AUTOMATION_BYPASS_SECRET");
    expect(run.output).not.toMatch(/skip/i);
  });

  // Every code that means "you are looking at the door, not the app". Vercel answers 302
  // today; the rest are here so a change of platform behaviour lands on the sentence that
  // names the secret rather than on the catch-all, which would still go red but would
  // send the reader somewhere useless.
  it.each([301, 302, 303, 307, 308, 401, 403])(
    "fails on %i with the diagnosis, not the catch-all",
    async (status) => {
      const { origin } = await serving({ status, headers: { location: "/sso" } });

      const run = await probe({
        PROBE_TARGET: "preview",
        HEALTH_ORIGIN: origin,
        VERCEL_AUTOMATION_BYPASS_SECRET: secret,
      });

      expect(run.code).toBe(1);
      expect(run.output).toContain("VERCEL_AUTOMATION_BYPASS_SECRET");
      expect(run.output).not.toMatch(/with status/);
    },
  );
});

describe("the six faults stay apart", () => {
  it.each([
    [
      "misconfigured",
      { status: 500, body: { status: "misconfigured", error: "no url", schema: { expected: "1", applied: null, behind: null } } },
      /Supabase credentials/i,
    ],
    [
      "a database that does not answer",
      { status: 503, body: { status: "degraded", database: "unreachable", schema: { expected: "1", applied: null, behind: null } } },
      /paused/i,
    ],
    [
      "a database no migration ever reached",
      { status: 503, body: { status: "degraded", database: "reachable", schema: { expected: "20260825010000", applied: null, behind: null } } },
      /no migration ever reached/i,
    ],
    [
      "a schema behind the build",
      { status: 503, body: { status: "degraded", database: "reachable", schema: { expected: "20260825010000", applied: "20260101000000", behind: 3 }, tables: { probed: "tenders", readable: true } } },
      /missing 3 of its migration/i,
    ],
    [
      "a schema it cannot read",
      { status: 503, body: { status: "degraded", database: "reachable", schema: { expected: "1", applied: "1", behind: 0 }, tables: { probed: "tenders", readable: false, error: "42501" } } },
      /grants/i,
    ],
    [
      "a deployment that does not know its own public URL",
      { status: 503, body: { status: "no-app-origin", database: "reachable", schema: { expected: "1", applied: "1", behind: 0 }, tables: { probed: "tenders", readable: true }, appOrigin: { configured: false, error: "APP_ORIGIN is not set, so group messages carry no link into the app." } } },
      // Deliberately not /APP_ORIGIN/: the script echoes the body it read, so that string
      // is in the output whatever the script concludes, and the assertion would pass on
      // the catch-all. `redeploy` appears only in the sentence this fault writes.
      /redeploy/i,
    ],
    [
      "a deployment that cannot send email",
      { status: 503, body: { status: "no-email-config", database: "reachable", schema: { expected: "1", applied: "1", behind: 0 }, tables: { probed: "tenders", readable: true }, appOrigin: { configured: true, origin: "https://tenders.example.com" }, email: { configured: false, error: "RESEND_API_KEY is not set, so no reminder email can be sent." } } },
      // Not /RESEND/: the echoed body already says that. EMAIL_FROM appears only in the
      // fix sentence this fault writes.
      /EMAIL_FROM/,
    ],
  ])("names %s", async (_name, answer, expected) => {
    const { origin } = await serving({
      ...answer,
      body: { databaseKind: "live", ...answer.body },
    });

    const run = await probe({ PROBE_TARGET: "production", HEALTH_ORIGIN: origin });

    expect(run.code).toBe(1);
    expect(run.output).toMatch(expected);
  });

  it("reports `readable: false` as unreadable rather than as unknown", async () => {
    // `jq`'s `//` treats `false` as absent, so the one value this branch exists to catch
    // is the one a `// "unknown"` would swallow. Produced, because it has bitten here.
    const { origin } = await serving({
      status: 503,
      body: {
        status: "degraded",
        database: "reachable",
        databaseKind: "live",
        schema: { expected: "1", applied: "1", behind: 0 },
        tables: { probed: "tenders", readable: false, error: "42501" },
      },
    });

    const run = await probe({ PROBE_TARGET: "production", HEALTH_ORIGIN: origin });

    expect(run.output).not.toMatch(/unknown/i);
  });

  it("asks once, so a considered 503 is not retried into three concatenated bodies", async () => {
    const { origin, requests } = await serving({
      status: 503,
      body: { status: "degraded", database: "unreachable", schema: { expected: "1", applied: null, behind: null } },
    });

    await probe({ PROBE_TARGET: "production", HEALTH_ORIGIN: origin });

    expect(requests).toHaveLength(1);
  });
});

describe("an answer that is not a health report", () => {
  // The first is what a deployment without its Supabase variables says: `src/proxy.ts`
  // throws before the route is reached. It was reported as "missing  of its migration(s)".
  it.each([
    ["the app falling over", 500, "Internal Server Error"],
    ["a page", 200, "<!DOCTYPE html><title>Hello</title>"],
    ["nothing", 500, ""],
    ["JSON that is not an object", 200, "[]"],
  ])("says so for %s, and never blames a migration", async (_answer, status, text) => {
    const { origin } = await serving({ status, text });

    for (const target of [
      { PROBE_TARGET: "production" },
      { PROBE_TARGET: "preview", VERCEL_AUTOMATION_BYPASS_SECRET: "a-secret" },
    ]) {
      const run = await probe({ ...target, HEALTH_ORIGIN: origin });

      expect(run.code).toBe(1);
      expect(run.summary).toContain(`answered ${status} with something that is not a health report`);
      expect(run.output).not.toMatch(/migration|db push|jq:/);
    }
  });
});

describe("when nothing answers at all", () => {
  it("says so, and says it is a different fault from a database being down", async () => {
    // Bound and closed: a port nothing is listening on, so the connection is refused
    // rather than hanging.
    const { origin } = await serving({ status: 200, body: healthy });
    await new Promise<void>((resolve) => running!.close(() => resolve()));
    running = undefined;

    const run = await probe({ PROBE_TARGET: "production", HEALTH_ORIGIN: origin });

    expect(run.code).toBe(1);
    expect(run.output).toMatch(/did not answer at all/i);
    expect(run.output).toMatch(/unreachable/i);
  });
});

describe("the summary the commit status carries", () => {
  it("is written for a pass and for a failure, and fits a status description", async () => {
    const { origin } = await serving({ status: 200, body: healthy });
    const pass = await probe({ PROBE_TARGET: "production", HEALTH_ORIGIN: origin });

    expect(pass.summary).toMatch(/^summary=.+/m);

    const { origin: other } = await serving({
      status: 503,
      body: {
        status: "degraded",
        database: "reachable",
        databaseKind: "preview",
        schema: { expected: "20260901120000", applied: "20260825010000", behind: 2 },
        tables: { probed: "tenders", readable: true },
      },
    });
    const fail = await probe({ PROBE_TARGET: "preview", HEALTH_ORIGIN: other, VERCEL_AUTOMATION_BYPASS_SECRET: "s" });

    const line = /^summary=(.+)$/m.exec(fail.summary)?.[1] ?? "";

    expect(line).toContain("2");
    // GitHub truncates a commit status description at 140 characters, and a truncated
    // diagnosis loses the version numbers at the end of the sentence.
    expect(line.length).toBeLessThanOrEqual(140);
  });
});

/**
 * The app not knowing its own public URL (#59).
 *
 * The newest of the faults and the easiest to let through, because everything else about
 * such a deployment is fine: the app serves, the schema is level, the tables read. What
 * is broken is the reminders, which are the product — they go out telling people to go
 * into the system and give them no way in. ADR-0016's test applies unchanged: name the
 * condition under which this goes red, and produce it.
 */
describe("a deployment with no APP_ORIGIN", () => {
  const linkless = {
    status: "no-app-origin",
    database: "reachable",
    databaseKind: "live",
    schema: { expected: "20260825010000", applied: "20260825010000", behind: 0 },
    tables: { probed: "tenders", readable: true },
    appOrigin: {
      configured: false,
      error: "APP_ORIGIN is not set, so group messages carry no link into the app.",
    },
  };

  it("goes red rather than passing on an otherwise healthy body", async () => {
    // Everything the older checks look at is fine here. A gate reading only `schema` and
    // `tables` would call this green, which is the shape ADR-0016 is about.
    const { origin } = await serving({ status: 503, body: linkless });

    const run = await probe({ PROBE_TARGET: "production", HEALTH_ORIGIN: origin });

    expect(run.code).toBe(1);
  });

  it("names the variable and the redeploy, which is the whole fix", async () => {
    const { origin } = await serving({ status: 503, body: linkless });

    const run = await probe({ PROBE_TARGET: "production", HEALTH_ORIGIN: origin });

    expect(run.output).toContain("APP_ORIGIN");
    expect(run.output).toMatch(/redeploy/i);
    // Not the catch-all, which would go red for the right reason with the wrong sentence
    // and send the reader to read a JSON body instead of setting a variable.
    expect(run.output).not.toMatch(/with status/);
  });

  it("says the reminders are what is broken, not the deployment", async () => {
    const { origin } = await serving({ status: 503, body: linkless });

    const run = await probe({ PROBE_TARGET: "production", HEALTH_ORIGIN: origin });

    expect(run.summary).toMatch(/link into the app/i);
    // Emphatically not the Supabase sentence: this deployment's credentials are fine, and
    // sending somebody to the Supabase dashboard for it wastes the one thing a named
    // fault buys.
    expect(run.output).not.toMatch(/Supabase credentials/i);
  });

  it("reports it as unconfigured rather than as unknown", async () => {
    // `jq`'s `//` treats `false` as absent, exactly as it does for `tables.readable`. The
    // trap has bitten in this file once already, so the second field to meet it is
    // produced too rather than assumed to have learned the lesson.
    const { origin } = await serving({ status: 503, body: linkless });

    const run = await probe({ PROBE_TARGET: "production", HEALTH_ORIGIN: origin });

    expect(run.output).not.toMatch(/unknown/i);
  });

  it("stays quiet about it when the schema is the bigger fault", async () => {
    // Both wrong at once. The schema is the worse morning and is what the reader should
    // be sent to; the origin is still reported in the body and goes red on the next probe
    // once the migrations land.
    const { origin } = await serving({
      status: 503,
      body: {
        ...linkless,
        status: "degraded",
        schema: { expected: "20260901120000", applied: "20260825010000", behind: 2 },
      },
    });

    const run = await probe({ PROBE_TARGET: "production", HEALTH_ORIGIN: origin });

    expect(run.code).toBe(1);
    expect(run.output).toContain("supabase db push");
    expect(run.summary).not.toMatch(/APP_ORIGIN/);
  });

  it("passes a deployment that does know its URL", async () => {
    // The other half of a check that can fail: it has to be able to pass, and on the
    // shape production actually answers with.
    const { origin } = await serving({ status: 200, body: healthy });

    const run = await probe({ PROBE_TARGET: "production", HEALTH_ORIGIN: origin });

    expect(run.code).toBe(0);
  });
});
