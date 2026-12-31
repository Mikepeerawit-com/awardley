"use client";

import { useTranslations } from "next-intl";

import { setFxBufferAction, type FxBufferState } from "@/app/actions/admin";
import { useSettingsAction } from "@/components/admin/use-settings-action";
import { Way, Ways } from "@/components/settings/settings-parts";
import { ShownOrgField, useTyped } from "@/components/shown-org";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const initialState: FxBufferState = {};

/**
 * Where the org's FX Buffer is set, as the percentage it is talked about in.
 *
 * **The box is filled from the column and posts back in the same unit.** A screen that
 * showed 0.02 and took 2 would be one keystroke from a 200% buffer, so the round trip is
 * the percentage in both directions and the fraction never appears here at all —
 * `parseBufferPercent` and `asPercent` are the two halves of it, and they are tested
 * against each other in `fx-buffer.test.ts`.
 *
 * **A text box rather than `type="number"`**, deliberately. A number input hands back an
 * empty string for anything it cannot parse, so "2o" arrives at the server
 * indistinguishable from a blank field, and the one refusal that could have said what was
 * wrong with what somebody typed never gets the chance. `inputMode="decimal"` is what
 * gets the numeric keypad on a phone, which is the half of `type="number"` worth having.
 *
 * The `%` beside the box is `aria-hidden` because the box's own label says "in percent",
 * which the heading above it leaves to the sign; read aloud it would be said twice.
 */
export function CurrencyConversionForm({ percent }: { percent: number }) {
  const t = useTranslations("currencyConversion");
  const { state, formAction, problem, isPending, form } = useSettingsAction(
    setFxBufferAction,
    initialState,
  );
  const { keep, typed } = useTyped(state.status);

  return (
    <Ways wide>
      <Way title={t("label")}>
        <p id="percent-help">{t("help")}</p>
        <form action={formAction} onSubmit={keep} ref={form} className="mt-2">
          <ShownOrgField />
          <div className="flex items-center gap-2">
            <Label htmlFor="percent" className="sr-only">
              {t("field")}
            </Label>
            <Input
              id="percent"
              aria-describedby="percent-help"
              name="percent"
              type="text"
              inputMode="decimal"
              defaultValue={typed("percent", String(percent))}
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              className="w-16 text-right tabular-nums lg:h-7"
            />
            <span aria-hidden className="text-muted-foreground">
              {t("percentSign")}
            </span>
            <Button type="submit" disabled={isPending}>
              {isPending ? t("saving") : t("save")}
            </Button>
          </div>
          {problem ? (
            <p role="alert" className="text-destructive mt-1 text-xs">{problem}</p>
          ) : state.status ? (
            <p
              role="status"
              className={
                state.status === "saved"
                  ? "text-muted-foreground mt-1"
                  : "text-destructive mt-1"
              }
            >
              {t(`status.${state.status}`)}
            </p>
          ) : null}
        </form>
      </Way>
    </Ways>
  );
}
