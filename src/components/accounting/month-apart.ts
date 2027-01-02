import { useTranslations } from "next-intl";

import { monthName, type Purchase } from "@/lib/accounting/month";

/** Why the VAT of a bill does not count in the month that is shown. */
export function useApartWords() {
  const t = useTranslations("accounting.month.apart");

  return ({ why, usedIn }: Pick<Purchase, "why" | "usedIn">) =>
    why === null ? "" : t(why, { month: usedIn === null ? "" : monthName(usedIn) });
}
