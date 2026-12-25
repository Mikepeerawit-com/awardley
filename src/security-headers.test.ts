import { unstable_getResponseFromNextConfig } from "next/experimental/testing/server";
import { describe, expect, it } from "vitest";

import nextConfig from "../next.config";

/**
 * Security headers configured in `next.config.ts` for `app.awardley.com`.
 *
 * Driven through Next's own config router against the real default export (including the
 * `next-intl` wrapper), so a typo in `source` or a wrapper dropping `headers()` fails
 * here rather than in production.
 */

const expectedHeaders = {
  "x-frame-options": "DENY",
  "content-security-policy": "frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
} as const;

async function headersFor(path: string) {
  const response = await unstable_getResponseFromNextConfig({
    url: new URL(path, "https://app.awardley.com").toString(),
    nextConfig,
  });

  return response.headers;
}

describe("app security headers", () => {
  it.each(["/", "/login", "/api/health", "/tenders/abc/edit"])(
    "sends clickjacking and browser hardening headers on %s",
    async (path) => {
      const headers = await headersFor(path);

      for (const [name, value] of Object.entries(expectedHeaders)) {
        expect(headers.get(name)).toBe(value);
      }
    },
  );
});
