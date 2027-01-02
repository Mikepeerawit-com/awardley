import { createTranslator } from "use-intl/core";

import type { Locale } from "@/i18n/config";
import en from "@/messages/en.json";
import zhHans from "@/messages/zh-Hans.json";

const catalogues = { en, "zh-Hans": zhHans as unknown as typeof en };

/** What a download that is refused says, on a page with nothing else on it. */
export function cannotDownloadPaper(
  locale: Locale,
  paper: "quotation" | "purchaseOrder",
  why: "cannotDownload" | "changed" = "cannotDownload",
): string {
  return createTranslator({
    locale,
    messages: catalogues[locale],
    namespace: `${paper}.file`,
  })(why);
}
