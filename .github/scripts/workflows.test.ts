import { readdirSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

/**
 * When the workflows start. A condition that matches nothing, or an event GitHub will not
 * start, leaves no red behind, so the real conditions are run here against made-up events.
 */

const folder = new URL("../workflows/", import.meta.url);
const files = readdirSync(folder).filter((name) => /\.ya?ml$/.test(name));

/** A workflow without its comments, which may name what the file must not use. */
function read(name: string): string {
  return readFileSync(new URL(name, folder), "utf8").replace(/^ *#.*\n/gm, "");
}

function triggersOf(name: string): string[] {
  const block = /^on:\n((?: .*\n|\n)+)/m.exec(read(name))![1];

  return [...block.matchAll(/^ {2}(\w+):/gm)].map((match) => match[1]);
}

type Deployment = { state: string; environment: string; environment_url: string };

/**
 * The job's own `if`, evaluated. The operators used mean the same in JavaScript, except
 * that GitHub ignores case when it compares strings, so both sides are lowered first.
 */
function starts(name: string, event: string, deployment?: Deployment): boolean {
  const condition = /^ {4}if: >-\n((?: {6}.*\n)+)/m.exec(read(name))![1];
  const github = JSON.parse(
    JSON.stringify({ event_name: event, event: { deployment_status: deployment } }).replace(
      /:"[^"]*"/g,
      (value) => value.toLowerCase(),
    ),
  );
  const evaluate = new Function(
    "github",
    "startsWith",
    `return (${condition.replace(/'[^']*'/g, (literal) => literal.toLowerCase())});`,
  );

  return evaluate(github, (text: string, prefix: string) => text.startsWith(prefix)) === true;
}

const app = "https://awardley-abc123-mikepeerawits-projects.vercel.app";
const landing = "https://awardley-landing-abc123-mikepeerawits-projects.vercel.app";

const deployments = [
  { environment: "Preview", environment_url: app, is: "app preview" },
  { environment: "Preview – awardley", environment_url: app, is: "app preview" },
  { environment: "Production", environment_url: app, is: "app production" },
  { environment: "Production – awardley", environment_url: app, is: "app production" },
  { environment: "Preview", environment_url: landing, is: "landing" },
  { environment: "Preview – awardley-landing", environment_url: landing, is: "landing" },
  { environment: "Production", environment_url: landing, is: "landing" },
  { environment: "Production – awardley-landing", environment_url: landing, is: "landing" },
  // Each half has to hold without the other: the name alone, and the hostname alone.
  { environment: "Preview – awardley-landing", environment_url: app, is: "landing" },
  { environment: "Production – awardley-landing", environment_url: app, is: "landing" },
  { environment: "Preview – awardley", environment_url: landing, is: "landing" },
  { environment: "Production – awardley", environment_url: landing, is: "landing" },
  { environment: "Something new", environment_url: app, is: "unknown" },
];

describe("what starts a workflow", () => {
  it.each(files)("%s does not use the event GitHub refuses to start", (name) => {
    expect(read(name)).not.toContain("pull_request_target");
  });

  it.each([
    ["live-migrations.yml", ["deployment_status"]],
    ["preview-schema.yml", ["deployment_status", "workflow_dispatch"]],
    ["deployment-health.yml", ["deployment_status", "workflow_dispatch", "schedule"]],
  ])("%s starts on %j", (name, events) => {
    expect(triggersOf(name)).toEqual(events);
  });
});

describe.each([
  ["live-migrations.yml", "app preview"],
  ["preview-schema.yml", "app preview"],
  ["deployment-health.yml", "app production"],
])("%s", (name, wanted) => {
  it.each(deployments)("on $environment at $environment_url ($is)", ({ is, ...deployment }) => {
    expect(starts(name, "deployment_status", { state: "success", ...deployment })).toBe(is === wanted);
  });

  it.each(["pending", "in_progress", "failure", "error"])("never on a deployment that is %s", (state) => {
    for (const { environment, environment_url } of deployments) {
      expect(starts(name, "deployment_status", { state, environment, environment_url })).toBe(false);
    }
  });
});

it("still runs by hand and on the schedule", () => {
  expect(starts("preview-schema.yml", "workflow_dispatch")).toBe(true);
  expect(starts("deployment-health.yml", "workflow_dispatch")).toBe(true);
  expect(starts("deployment-health.yml", "schedule")).toBe(true);
});

it("queues the live check by commit, on the job, where a skipped run cannot displace it", () => {
  const workflow = read("live-migrations.yml");

  expect(workflow).not.toMatch(/^concurrency:/m);
  expect(workflow).toContain(
    "    concurrency:\n      group: live-migrations-${{ github.event.deployment.sha }}\n      cancel-in-progress: false\n",
  );
});
