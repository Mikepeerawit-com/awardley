import { useTranslations } from "next-intl";

import { dayParts } from "@/lib/calendar-date";

/**
 * How a screen writes a day: "26 Dec", 12月26日 (ADR-0045).
 *
 * From the message files rather than from `Intl`, whose month names differ between the server
 * and an older browser: the same day would be written twice in one page load.
 */
export function useDay(today: string): (value: string) => string {
  const t = useTranslations("day");

  return (value) => {
    const { form, values } = dayParts(value, today);

    return t(form, values);
  };
}

/** With its year always, in a list of days from long ago and from this week. */
export function useFullDay(): (value: string) => string {
  const t = useTranslations("day");

  return (value) => t("full", dayParts(value, value).values);
}
