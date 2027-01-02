"use client";

import { useTranslations } from "next-intl";
import { useId, useState, useTransition, type FormEvent } from "react";

import { sayWhyMissingAction } from "@/app/actions/month";
import { Field } from "@/components/papers/form-parts";
import { useShownOrg } from "@/components/shown-org";
import { wordKey } from "@/components/tax-invoice/invoice-parts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { numbersOf, type Gap } from "@/lib/accounting/month";
import type { MonthProblem } from "@/lib/accounting/save-month";
import { cn } from "@/lib/utils";

/** What to call the numbers that are missing, in a sentence. */
export function useGapWords() {
  const t = useTranslations("accounting.month.gap");

  return ({ first, last, from, to }: Gap) =>
    first === last ? t("one", { from }) : t("many", { from, to, count: last - first + 1 });
}

/** **Numbers that are missing**, and a place for a person to say why, or to put right what was said. */
export function GapRow({ gap, month, children }: { gap: Gap; month: string; children: string }) {
  const t = useTranslations("accounting.month");
  const shownOrgId = useShownOrg();
  const id = useId();
  const [isOpen, setIsOpen] = useState(false);
  /** Null until somebody types, so that the box has what is said by now and not what was said before. */
  const [typed, setTyped] = useState<string | null>(null);
  const why = typed ?? gap.why ?? "";
  const [problem, setProblem] = useState<MonthProblem | "unanswered" | null>(null);
  const [isSaving, startSaving] = useTransition();
  // The same one until it is saved, so that a second press is the same save.
  const [request, setRequest] = useState(() => crypto.randomUUID());

  function save(event: FormEvent) {
    event.preventDefault();
    startSaving(async () => {
      const { series, first, last } = gap;
      const answer = await sayWhyMissingAction({
        request, month, series, first, last, why, shownOrgId,
      }).catch(() => ({ error: "unanswered" as const }));

      setProblem(answer.error ?? null);
      if (answer.error === undefined) {
        setIsOpen(false);
        setTyped(null);
        setRequest(crypto.randomUUID());
      }
    });
  }

  return (
    <>
      <div className="flex items-baseline justify-between gap-x-4">
        <p className="min-w-0">{children}</p>
        <button
          type="button"
          className={cn(wordKey, "shrink-0 justify-end")}
          aria-label={isOpen ? undefined : `${t(gap.why === null ? "gap.say" : "gap.change")} ${numbersOf(gap)}`}
          aria-expanded={isOpen}
          onClick={() => setIsOpen(!isOpen)}
        >
          {t(isOpen ? "gap.close" : gap.why === null ? "gap.say" : "gap.change")}
        </button>
      </div>
      {isOpen ? (
        <form className="flex max-w-lg flex-col gap-3 pt-1 pb-3" onSubmit={save}>
          <Field id={id} label={t("gap.label")}>
            <Input
              id={id}
              value={why}
              required
              autoFocus
              maxLength={500}
              autoComplete="off"
              aria-describedby={`${id}-help`}
              onChange={(event) => setTyped(event.target.value)}
            />
          </Field>
          <p id={`${id}-help`} className="text-muted-foreground text-sm">
            {t("gap.help")}
          </p>
          {problem === null ? null : (
            <p role="alert" className="text-destructive text-sm">
              {t(`problem.${problem}`)}
            </p>
          )}
          <div>
            <Button type="submit" variant="outline" focusableWhenDisabled disabled={isSaving}>
              {t(isSaving ? "gap.saving" : "gap.save")}
            </Button>
          </div>
        </form>
      ) : null}
    </>
  );
}
