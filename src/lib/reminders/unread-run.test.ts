import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "@/app/api/cron/daily/route";
import { recordingEmail } from "@/lib/email/email-stub";
import { recordingRobot } from "@/lib/wecom/robot-stub";

import { sendDailyPosts } from "./send";

/**
 * A morning run the database does not answer.
 *
 * Apart from `send.exclusive.test.ts` because it asks no database: a read refused for one Org alone
 * is not something the real one can be made to do, so PostgREST's answers are supplied here.
 */

const runInstant = new Date("2027-03-01T01:00:00.000Z");
const secret = "not-the-real-one";

/** Answers each read with `rows(table, orgId)`, and refuses the ones that come back null. */
function answering(rows: (table: string, orgId: string) => object[] | null) {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const table = url.pathname.split("/").at(-1)!;
    const orgId = url.searchParams.get("org_id")?.replace("eq.", "") ?? "";
    const answer = rows(table, orgId);

    return answer === null
      ? Response.json({ message: "the database said no" }, { status: 500 })
      : Response.json(answer);
  });
}

describe("a morning run that cannot read what it owes", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://database.example.test");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "made-up");
    vi.stubEnv("CRON_SECRET", secret);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("fails rather than reporting a morning with nothing to say", async () => {
    answering(() => null);

    await expect(sendDailyPosts(runInstant)).rejects.toThrow("the database said no");

    // The route lets it through, which Next answers with a 500 and writes to the log.
    await expect(
      GET(
        new Request("http://localhost/api/cron/daily", {
          headers: { authorization: `Bearer ${secret}` },
        }),
      ),
    ).rejects.toThrow("the database said no");
  });

  it("fails over one Org's Reminders only once everything else has gone out", async () => {
    answering((table, orgId) => {
      switch (table) {
        case "orgs":
          return ["org-1", "org-2"].map((id) => ({ id, timezone: "Asia/Bangkok" }));
        case "reminders":
          return orgId === "org-1" ? null : [];
        case "group_robots":
          return [{ webhook_url: `https://robot.example.test/${orgId}` }];
        case "tenders":
          return [
            {
              reference: `T-${orgId}`,
              client_name: "Example Client",
              title: "Example title",
              internal_quote_deadline: "2027-03-08",
              client_submission_deadline: "2027-03-15",
              expected_decision_date: null,
              submitted_at: null,
              items: [{ outcome: null }],
            },
          ];
        default:
          return [];
      }
    });

    const robot = recordingRobot();

    await expect(
      sendDailyPosts(runInstant, { robot, email: recordingEmail() }),
    ).rejects.toThrow("Could not read the due Reminders");

    expect(robot.sent.map((message) => message.url)).toEqual([
      "https://robot.example.test/org-1",
      "https://robot.example.test/org-2",
    ]);
  });
});
