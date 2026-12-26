import type { MetadataRoute } from "next";

import { publicOrigin } from "@/lib/env";

/**
 * The pages worth finding in a search. `/confirm` is left out because it says nothing
 * without the token in an emailed link. There is one address per page and no language
 * alternates, because the locale is not in the URL (ADR-0011).
 *
 * No `lastModified`: the only date to hand is the build's, and it would claim every page
 * changed on every deploy.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: `${publicOrigin}/` }, { url: `${publicOrigin}/privacy` }];
}
