import { afterEach, describe, expect, it, vi } from "vitest";

import {
  InvalidRunInstantError,
  runInstantFrom,
  runInstantFromHeaders,
  runInstantHeader,
} from "./run-instant";

/**
 * The one place the wall clock is read, and the header that may stand in for it.
 *
 * The header is untrusted input, so most of what matters here is when it is *ignored*:
 * a build that honoured it by accident would let traffic choose what day it is. See
 * docs/adr/0010-injected-run-instant.md.
 */

/** Years from any real run, so a pinned instant cannot be mistaken for the clock. */
const pinned = "2020-02-03T04:05:06.000Z";

afterEach(() => {
  vi.unstubAllEnvs();
});

/** Both halves of the rule, always set, so the shell's own environment decides nothing. */
function environment(nodeEnv: "test" | "production", allowed: string | undefined) {
  vi.stubEnv("NODE_ENV", nodeEnv);
  vi.stubEnv("ALLOW_RUN_INSTANT_HEADER", allowed);
}

function requestAt(value?: string): Request {
  return new Request("http://localhost/", {
    headers: value === undefined ? {} : { [runInstantHeader]: value },
  });
}

/**
 * ADR-0010 rules out both a stubbed clock and a bare `Date.now()`, so the clock is
 * checked against the process's own timer. A minute is loose on purpose: the only
 * wrong answer on offer is years away.
 */
function expectWallClock(instant: Date) {
  const now = performance.timeOrigin + performance.now();

  expect(Math.abs(instant.getTime() - now)).toBeLessThan(60_000);
}

describe("a request that pins no instant", () => {
  it("runs at the wall clock, even where a pin would be honoured", () => {
    environment("test", "true");

    expectWallClock(runInstantFrom(requestAt()));
  });
});

describe("a request that pins one where that is allowed", () => {
  it("runs at the pinned instant", () => {
    environment("test", "true");

    expect(runInstantFrom(requestAt(pinned)).toISOString()).toBe(pinned);
  });

  it("resolves the same way from headers alone, which is all a page is given", () => {
    environment("test", "true");

    const headers = new Headers({ [runInstantHeader]: pinned });

    expect(runInstantFromHeaders(headers).toISOString()).toBe(pinned);
  });

  it("refuses a pin it cannot parse rather than falling back to now", () => {
    environment("test", "true");

    const resolve = () => runInstantFrom(requestAt("not-a-date"));

    expect(resolve).toThrow(InvalidRunInstantError);
    expect(resolve).toThrow("not-a-date");
  });
});

describe("a request that pins one where that is not allowed", () => {
  it.each([
    ["unset", undefined],
    ["blank", ""],
    ["false", "false"],
    ["truthy but not `true`", "1"],
  ])("ignores the pin when ALLOW_RUN_INSTANT_HEADER is %s", (_name, allowed) => {
    environment("test", allowed);

    expectWallClock(runInstantFrom(requestAt(pinned)));
  });

  it("ignores the pin in production, whatever the variable says", () => {
    environment("production", "true");

    expectWallClock(runInstantFrom(requestAt(pinned)));
  });

  it("ignores an unparseable pin in production rather than failing the request", () => {
    environment("production", "true");

    expectWallClock(runInstantFrom(requestAt("not-a-date")));
  });
});
