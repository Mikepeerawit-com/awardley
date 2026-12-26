import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

import { refuseMixedDeployment } from "./src/lib/deploy/live-project.mts";
import { migrationsOnDiskEnv } from "./src/lib/schema/migrations-on-disk.mts";

const nextConfig: NextConfig = {
  env: {
    // Read from `supabase/migrations/` here, at build time, because `supabase/` is not
    // part of a deployed bundle and `/api/health` has to know what this build expects in
    // order to notice a database that is behind it. See src/lib/schema/.
    EXPECTED_SCHEMA_MIGRATIONS: migrationsOnDiskEnv(),
  },
  async headers() {
    return [
      {
        // Refuse being framed on every route (clickjacking protection) alongside safe
        // browser defaults. Deliberately not shared with `landing/` (ADR-0035).
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ];
  },
};

export default async function config(): Promise<NextConfig> {
  // Before anything is built: a preview holding a live key, or production pointed anywhere
  // but the live database, must not become a deployment at all (ADR-0043). A function
  // rather than a bare object because a preview's keys are asked about over the network.
  await refuseMixedDeployment(process.env);

  return createNextIntlPlugin()(nextConfig);
}
