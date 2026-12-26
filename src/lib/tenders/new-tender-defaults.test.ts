import { describe, expect, it } from "vitest";

import { todayIn } from "@/lib/calendar-date";

import { internalQuoteDeadlineFor, titleName } from "./new-tender-defaults";

describe("the Internal Quote Deadline a new Tender is offered", () => {
  const today = "2026-08-10";

  it.each([
    ["two days before", "2026-08-28", "2026-08-26"],
    ["two days before, across a month", "2026-09-01", "2026-08-30"],
    ["today, when it is due in two days", "2026-08-12", "2026-08-10"],
    ["today, when it is due tomorrow", "2026-08-11", "2026-08-10"],
    ["today, when it is due today", "2026-08-10", "2026-08-10"],
    ["the deadline itself, when that has gone", "2026-08-07", "2026-08-07"],
    ["nothing, before there is a deadline", "", ""],
    ["nothing, for a day that does not exist", "2026-02-31", ""],
  ])("is %s", (_rule, due, offered) => {
    expect(internalQuoteDeadlineFor(due, today)).toBe(offered);
  });

  it("counts from the organisation's day and not the server's", () => {
    // Six in the evening in UTC is one in the morning, the next day, in Bangkok.
    const at = new Date("2026-08-09T18:00:00Z");

    expect(internalQuoteDeadlineFor("2026-08-11", todayIn("Asia/Bangkok", at))).toBe("2026-08-10");
    expect(internalQuoteDeadlineFor("2026-08-11", todayIn("UTC", at))).toBe("2026-08-09");
  });
});

describe("the name in a title", () => {
  it("is cut where it stops being one, and never inside a character", () => {
    expect(titleName(" Caps ")).toBe("Caps");
    expect(titleName("𠮷".repeat(90))).toBe(`${"𠮷".repeat(79)}…`);
  });
});
