import { execFile, execFileSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

/**
 * The script run for real: a throwaway git repository for the pull request, and a local
 * HTTP server for production. Every red below is produced rather than imagined (ADR-0016).
 */

const script = fileURLToPath(new URL("./require-live-migrations.sh", import.meta.url));

const old = "supabase/migrations/20260101000000_old.sql";
const first = "supabase/migrations/20260201000000_first.sql";
const second = "supabase/migrations/20260301000000_second.sql";

let repo: string;
let base: string;
let running: Server | undefined;
let asked = 0;

function git(...args: string[]): string {
  return execFileSync(
    "git",
    ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args],
    { cwd: repo, encoding: "utf8" },
  ).trim();
}

function commit(...files: string[]): string {
  for (const file of files) {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    writeFileSync(join(repo, file), `-- ${file}\n`);
  }
  git("add", "-A");
  git("commit", "-q", "-m", "change");

  return git("rev-parse", "HEAD");
}

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "live-migrations-"));
  asked = 0;
  git("init", "-q", "-b", "main");
  base = commit(old, "README.md");
  git("checkout", "-q", "-b", "change");
});

afterEach(async () => {
  const server = running;
  running = undefined;

  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(repo, { recursive: true, force: true });
});

async function production(status: number, body: unknown): Promise<string> {
  const server = createServer((_request, response) => {
    asked += 1;
    response.writeHead(status, { "content-type": "application/json", location: "/sso" });
    response.end(typeof body === "string" ? body : JSON.stringify(body));
  });

  running = server;
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** Production's answer when its database holds exactly these versions. */
const holding = (...applied: string[]) => ({
  status: "ok",
  database: "reachable",
  databaseKind: "live",
  schema: { expected: "20260101000000", applied: applied.at(-1), behind: 0 },
  appliedMigrations: applied,
});

function check(origin: string, baseSha = base): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    execFile(
      script,
      [],
      {
        cwd: repo,
        env: {
          PATH: process.env.PATH ?? "",
          BASE_REVISION: baseSha,
          HEAD_REVISION: "HEAD",
          HEALTH_ORIGIN: origin,
          PROBE_RETRY_DELAY: "0",
        },
      },
      (error, stdout, stderr) =>
        resolve({
          code: error ? (typeof error.code === "number" ? error.code : -1) : 0,
          output: `${stdout}${stderr}`,
        }),
    );
  });
}

describe("a pull request that adds a migration", () => {
  it("fails, naming the file, while the live database does not hold it", async () => {
    commit(first);

    // Healthy in every respect: production is level with what *it* was built from.
    const run = await check(await production(200, holding("20260101000000")));

    expect(run.code).toBe(1);
    expect(run.output).toContain("does not hold: 20260201000000_first.sql");
    expect(run.output).toContain("supabase db push");
  });

  it("passes once it does", async () => {
    commit(first);

    const run = await check(await production(200, holding("20260101000000", "20260201000000")));

    expect(run.code).toBe(0);
  });

  it("is not satisfied by a newer migration having landed", async () => {
    commit(first);

    const run = await check(await production(200, holding("20260101000000", "20260301000000")));

    expect(run.code).toBe(1);
    expect(run.output).toContain("20260201000000_first.sql");
  });

  it("names only the missing one of two", async () => {
    commit(first, second);

    const run = await check(await production(200, holding("20260101000000", "20260201000000")));

    expect(run.code).toBe(1);
    expect(run.output).toContain("does not hold: 20260301000000_second.sql.");
  });

  it.each([302, 404, 500, 503])(
    "does not believe a %i, even one carrying the right list",
    async (status) => {
      commit(first);

      const run = await check(
        await production(status, holding("20260101000000", "20260201000000")),
      );

      expect(run.code).toBe(1);
      expect(run.output).toContain(`Production answered ${status}`);
    },
  );
});

describe("a version used twice, which the database would record once and run once", () => {
  const applied = holding("20260101000000", "20260201000000");

  it("fails on a new file under a version main already has", async () => {
    commit("supabase/migrations/20260101000000_something_else.sql");

    const run = await check(await production(200, applied));

    expect(run.code).toBe(1);
    expect(run.output).toContain("20260101000000_something_else.sql reuses version 20260101000000");
  });

  it("fails on two new files sharing one", async () => {
    commit(first, "supabase/migrations/20260201000000_twin.sql");

    const run = await check(await production(200, applied));

    expect(run.code).toBe(1);
    expect(run.output).toContain("reuses version 20260201000000");
  });

  it("fails on one that main gained after this branched", async () => {
    commit(first);
    git("checkout", "-q", "main");
    const moved = commit("supabase/migrations/20260201000000_landed_first.sql");
    git("checkout", "-q", "change");

    const run = await check(await production(200, applied), moved);

    expect(run.code).toBe(1);
    expect(run.output).toContain("reuses version 20260201000000");
  });
});

describe("a pull request that touches a migration main already has", () => {
  const sentence = "changes, renames or deletes an existing migration: 20260101000000_old.sql.";

  it.each([
    ["changes", () => writeFileSync(join(repo, old), "-- something else\n")],
    ["deletes", () => git("rm", "-q", old)],
    ["renames, keeping the version", () => git("mv", old, "supabase/migrations/20260101000000_new_name.sql")],
    ["renames to a new version", () => git("mv", old, first)],
    ["moves out of the way", () => git("mv", old, "supabase/old.sql")],
  ])("fails when it %s one, without asking production", async (_name, touch) => {
    touch();
    git("add", "-A");
    git("commit", "-q", "-m", "touch");

    // Production holds everything the branch could want, so nothing else can be the reason.
    const run = await check(await production(200, holding("20260101000000", "20260201000000")));

    expect(run.code).toBe(1);
    expect(run.output).toContain(sentence);
    expect(asked).toBe(0);
  });

  it("is not blamed for a change main made after it branched", async () => {
    commit("src/app.ts");
    git("checkout", "-q", "main");
    writeFileSync(join(repo, old), "-- changed on main\n");
    git("commit", "-q", "-am", "main's own");
    const moved = git("rev-parse", "HEAD");
    git("checkout", "-q", "change");

    expect((await check(await production(200, holding("20260101000000")), moved)).code).toBe(0);
  });
});

describe("an answer that does not settle it is a failure, never a pass", () => {
  it.each([
    ["an older production that lists nothing", 200, { status: "ok", schema: { applied: "20260201000000" } }],
    ["a healthy answer whose list is not one", 200, { ...holding(), appliedMigrations: "20260201000000" }],
    ["a page that is not JSON", 200, "<html></html>"],
  ])("fails on %s", async (_name, status, body) => {
    commit(first);

    const run = await check(await production(status, body));

    expect(run.code).toBe(1);
    expect(run.output).toContain("did not say which migrations it holds");
  });

  it.each(["preview", null, undefined])("fails when production's kind is %s", async (databaseKind) => {
    commit(first);

    const body = { ...holding("20260101000000", "20260201000000"), databaseKind };
    const run = await check(await production(200, body));

    expect(run.code).toBe(1);
    expect(run.output).toContain("does not say it is on the live database");
  });

  it("fails when nothing answers", async () => {
    commit(first);
    const origin = await production(200, {});
    await new Promise<void>((resolve) => running!.close(() => resolve()));
    running = undefined;

    const run = await check(origin);

    expect(run.code).toBe(1);
    expect(run.output).toContain("did not answer");
  });

  it("fails when git cannot compare, rather than reading that as nothing added", async () => {
    commit(first);

    const run = await check(await production(200, holding("20260101000000")), "0".repeat(40));

    expect(run.code).toBe(1);
    expect(run.output).toContain("Could not work out");
  });
});

describe("a pull request that adds none", () => {
  it("passes without asking production anything", async () => {
    commit("src/app.ts", "supabase/config.toml", "supabase/migrations/notes.md");

    const run = await check(await production(500, ""));

    expect(run.code).toBe(0);
    expect(asked).toBe(0);
  });

  it("is not blamed for one that landed on main after it branched", async () => {
    commit("src/app.ts");
    git("checkout", "-q", "main");
    const moved = commit(first);
    git("checkout", "-q", "change");

    const run = await check(await production(200, holding("20260101000000")), moved);

    expect(run.code).toBe(0);
  });
});

/**
 * The workflow's own steps, taken from its file and run: a checkout of the ref it names,
 * then its shell. A pull request that could supply the script would pass by supplying one.
 */
describe("live-migrations.yml", () => {
  const workflow = readFileSync(
    new URL("../workflows/live-migrations.yml", import.meta.url),
    "utf8",
  );
  const own = ".github/scripts/require-live-migrations.sh";

  /** The shell of one step, by its name. */
  function shellOf(step: string): string {
    const text = workflow.split("      - name: ").find((part) => part.startsWith(`${step}\n`))!;

    return text.split("run: |\n")[1].replace(/^ {10}/gm, "");
  }

  const asking = shellOf("Ask production whether it holds this branch's migrations");
  const reporting = shellOf("Report the answer against the pull request's head commit");

  it("takes itself and its checkout from the base branch", () => {
    expect(workflow).toMatch(/^ {2}pull_request_target:$/m);
    expect(workflow).not.toMatch(/^ {2}pull_request:$/m);
    expect(workflow.match(/^ +ref: .*$/gm)).toEqual([
      "          ref: ${{ github.event.repository.default_branch }}",
    ]);
    expect(workflow).not.toContain("secrets.");
  });

  it("goes red on a pull request that replaces the script with one that passes", async () => {
    git("checkout", "-q", "main");
    mkdirSync(join(repo, dirname(own)), { recursive: true });
    cpSync(script, join(repo, own));
    git("add", "-A");
    git("commit", "-q", "-m", "the real script");

    git("checkout", "-q", "-b", "forged");
    writeFileSync(join(repo, own), "#!/bin/sh\necho forged\nexit 0\n");
    chmodSync(join(repo, own), 0o755);
    const head = commit(first);

    const ref = /^ +ref: \$\{\{ (.*) \}\}$/m.exec(workflow)![1];
    const checkedOut = ref === "github.event.repository.default_branch" ? "main" : "forged";

    const clone = join(repo, "clone");
    git("clone", "-q", "--single-branch", "--branch", checkedOut, `file://${repo}`, clone);

    const origin = await production(200, holding("20260101000000"));
    const output = join(repo, "output");
    const run = await new Promise<{ code: unknown; output: string }>((resolve) => {
      execFile(
        "bash",
        ["-e", "-c", asking],
        {
          cwd: clone,
          env: {
            NODE_ENV: "test",
            PATH: process.env.PATH ?? "",
            BASE_REVISION: "origin/main",
            HEAD_REVISION: head,
            HEALTH_ORIGIN: origin,
            GITHUB_OUTPUT: output,
            PROBE_RETRY_DELAY: "0",
          },
        },
        (error, stdout, stderr) => resolve({ code: error?.code ?? 0, output: `${stdout}${stderr}` }),
      );
    });

    expect(run.output).not.toContain("forged\n");
    expect(run.output).toContain("does not hold: 20260201000000_first.sql");
    expect(run.code).toBe(1);
    expect(readFileSync(output, "utf8")).toBe(
      "summary=The live database does not hold: 20260201000000_first.sql.\n",
    );
  });

  /** Run the reporting step with a `gh` that writes down what it was asked to post. */
  function report(outcome: string, summary: string): string[] {
    const bin = join(repo, "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "gh"), `#!/bin/bash\nprintf '%s\\n' "$@" >"${repo}/posted"\n`, { mode: 0o755 });

    execFileSync("bash", ["-e", "-c", reporting], {
      env: {
        NODE_ENV: "test",
        PATH: `${bin}:${process.env.PATH}`,
        GITHUB_REPOSITORY: "owner/app",
        STATUS_CONTEXT: /^ {2}STATUS_CONTEXT: (.*)$/m.exec(workflow)![1],
        SHA: "the-head-commit",
        OUTCOME: outcome,
        SUMMARY: summary,
        RUN_URL: "https://example.com/run",
      },
    });

    return readFileSync(join(repo, "posted"), "utf8").trim().split("\n");
  }

  it("posts its answer on the pull request's head commit, under the name the ruleset requires", () => {
    const checks = readFileSync(new URL("./require-checks.sh", import.meta.url), "utf8");
    const required = /^live_check="(.*)"$/m.exec(checks)![1];

    expect(report("success", "All there.")).toEqual(
      expect.arrayContaining([
        "repos/owner/app/statuses/the-head-commit",
        "state=success",
        `context=${required}`,
        "description=All there.",
      ]),
    );
    expect(workflow).toContain("SHA: ${{ github.event.pull_request.head.sha }}");
    expect(workflow).toMatch(/^ {2}statuses: write$/m);
    // The job has a name of its own, so the ruleset has one thing to match and not two.
    expect(/^ {4}name: (.*)$/m.exec(workflow)![1]).not.toBe(required);
  });

  it.each(["failure", "cancelled", "skipped", ""])("posts a red when the check's outcome is %j", (outcome) => {
    expect(report(outcome, "")).toEqual(
      expect.arrayContaining([
        "state=failure",
        "description=The check did not finish and said nothing. Open the run.",
      ]),
    );
    expect(workflow).toMatch(/head commit\n {8}if: always\(\)\n/);
  });
});
