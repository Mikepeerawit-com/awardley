import { unstable_getResponseFromNextConfig } from "next/experimental/testing/server";
import { describe, expect, it } from "vitest";

import nextConfig from "../next.config";

/**
 * Security headers configured in `landing/next.config.ts` for `awardley.com`.
 *
 * Driven through Next's own config router against the real default export (including both
 * `next-intl` and `withBotId`), so this verifies both our site-wide rule and that BotID's
 * own framing override on its challenge prefix still wins after ours.
 */

const BOTID_PREFIX =
  "/149e9513-01fa-4fb0-aad4-566afd725d1b/2d206a39-8ed7-437e-a3be-862e0f06eea3";

const expectedHeaders = {
  "x-frame-options": "DENY",
  "content-security-policy": "frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
} as const;

async function headersFor(path: string) {
  const response = await unstable_getResponseFromNextConfig({
    url: new URL(path, "https://awardley.com").toString(),
    nextConfig,
  });

  return response.headers;
}

describe("landing security headers", () => {
  it.each(["/", "/confirm"])(
    "sends clickjacking and browser hardening headers on %s",
    async (path) => {
      const headers = await headersFor(path);

      for (const [name, value] of Object.entries(expectedHeaders)) {
        expect(headers.get(name)).toBe(value);
      }
    },
  );

  it.each([`${BOTID_PREFIX}/`, `${BOTID_PREFIX}/a-4-a/c.js`])(
    "lets BotID's SAMEORIGIN framing override win on %s",
    async (path) => {
      const headers = await headersFor(path);

      expect(headers.get("x-frame-options")).toBe("SAMEORIGIN");
      expect(headers.get("content-security-policy")).toBe("frame-ancestors 'self'");
      expect(headers.get("x-content-type-options")).toBe("nosniff");
      expect(headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    },
  );
});
