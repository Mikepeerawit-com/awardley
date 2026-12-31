"use client";

import { useTranslations } from "next-intl";

import type { NoAnswer } from "@/lib/lost-reply";
import type { TenderProblem } from "@/lib/tenders/tenders";

/**
 * Whatever the server refused, said in the reader's language.
 *
 * Every form on these screens reports through this one component, so a reason added to
 * `TenderProblem` shows up as a missing key in both message files rather than as an
 * unexplained failed save.
 */
export function TenderProblemNotice({
  error,
  id,
}: {
  id?: string;
  error?: TenderProblem | NoAnswer;
}) {
  const t = useTranslations("tenders.error");
  const page = useTranslations("tenders.request.notSaved");

  if (!error) return null;

  return (
    <p
      id={id}
      tabIndex={-1}
      role="alert"
      className={
        id
          ? "text-destructive text-sm"
          : "border-destructive/40 bg-destructive/10 text-destructive rounded-surface border px-3 py-2 text-sm"
      }
    >
      {error === "offline" || error === "unanswered" ? page(error) : t(error)}
    </p>
  );
}
