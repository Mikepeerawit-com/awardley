import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  InvalidRunInstantError,
  runInstantFrom,
  runInstantHeader,
} from "./run-instant";

/**
 * The request boundary, where the wall clock is read once (ADR-0010).
 *
 * The clock is faked here and should be nowhere else: ADR-0010 rejects a stubbed clock
 * for business logic, which takes the instant as an argument. This is the one function
 * that reads the clock, so faking it is the only way to say which instant it read.
 */

const wallClock = "2026-08-20T03:00:00.000Z";
const pinned = "2026-01-15T09:30:00.000Z";

function requestPinnedTo(value?: string): Request {
  return new Request("http://localhost/api/health", {
    headers: value === undefined ? {} : { [runInstantHeader]: value },
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(wallClock));
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("ALLOW_RUN_INSTANT_HEADER", "true");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("resolving the run instant where the header is allowed", () => {
  it("reads the wall clock when no header is sent", () => {
    expect(runInstantFrom(requestPinnedTo())).toEqual(new Date(wallClock));
  });

  it("takes the instant the header pins", () => {
    expect(runInstantFrom(requestPinnedTo(pinned))).toEqual(new Date(pinned));
  });

  it("refuses a header it cannot parse rather than falling back to now", () => {
    expect(() => runInstantFrom(requestPinnedTo("not-an-instant"))).toThrow(
      InvalidRunInstantError,
    );
  });
});

describe("resolving the run instant where the header is not allowed", () => {
  it.each(["", "false", "1", "TRUE"])(
    "disregards the header when ALLOW_RUN_INSTANT_HEADER is %j",
    (flag) => {
      vi.stubEnv("ALLOW_RUN_INSTANT_HEADER", flag);

      expect(runInstantFrom(requestPinnedTo(pinned))).toEqual(new Date(wallClock));
    },
  );

  it("disregards the header in production, even with the flag set", () => {
    vi.stubEnv("NODE_ENV", "production");

    expect(runInstantFrom(requestPinnedTo(pinned))).toEqual(new Date(wallClock));
  });
});
