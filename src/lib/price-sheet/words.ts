import { createTranslator } from "use-intl/core";

import type { Locale } from "@/i18n/config";
import en from "@/messages/en.json";
import zhHans from "@/messages/zh-Hans.json";

import { vatPercent, type VatRate } from "./price-sheet";

const catalogues = { en, "zh-Hans": zhHans as unknown as typeof en };

/** Every word of the file that is ours and not the Tender's, in the Owner's language. */
export function priceSheetWords(locale: Locale, vatRate: VatRate) {
  const t = createTranslator({
    locale,
    messages: catalogues[locale],
    namespace: "priceSheet.file",
  });

  return {
    sheet: t("sheet"),
    client: t("client"),
    reference: t("reference"),
    date: t("date"),
    currency: t("currency"),
    number: t("number"),
    name: t("name"),
    specification: t("specification"),
    offeredInstead: t("offeredInstead"),
    materialCode: t("materialCode"),
    clientRequestNumber: t("clientRequestNumber"),
    quantity: t("quantity"),
    unit: t("unit"),
    unitPrice: t("unitPrice"),
    net: t("net"),
    vat: t("vat", { rate: vatPercent(vatRate) }),
    gross: t("gross"),
    total: t("total"),
  };
}

export type PriceSheetWords = ReturnType<typeof priceSheetWords>;

/** What a download that is refused says, on a page with nothing else on it. */
export function cannotDownloadPriceSheet(
  locale: Locale,
  why: "cannotDownload" | "changed" = "cannotDownload",
): string {
  return createTranslator({ locale, messages: catalogues[locale], namespace: "priceSheet" })(
    why,
  );
}
