"use client";

import { useTranslations } from "next-intl";

import type { NoAnswer } from "@/lib/lost-reply";
import type { SelectionProblem } from "@/lib/comparison/sheet";

/**
 * Whatever the server refused a selection for, said in the reader's language.
 *
 * There is very little that can go wrong here — the list is four reasons long — but a
 * Select button that silently does nothing is worse on this screen than anywhere else:
 * the row already looks pressed, and the person moves on believing the Item is decided.
 */
export function SelectionProblemNotice({ error }: { error?: SelectionProblem | NoAnswer }) {
  const t = useTranslations("comparison.error");
  const page = useTranslations("tenders.request.notSaved");

  if (!error) return null;

  return (
    <p
      role="alert"
      className="border-destructive/40 bg-destructive/10 text-destructive rounded-surface border px-3 py-2 text-sm"
    >
      {error === "offline" || error === "unanswered" ? page(error) : t(error)}
    </p>
  );
}
