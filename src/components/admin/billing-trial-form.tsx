"use client";

import { useTranslations } from "next-intl";

import { beginTrialAction, type TrialState } from "@/app/actions/billing";
import { useSettingsAction } from "@/components/admin/use-settings-action";
import { Way } from "@/components/settings/settings-parts";
import { ShownOrgField } from "@/components/shown-org";
import { Button } from "@/components/ui/button";

const initialState: TrialState = {};

/**
 * The one button that buys the paid plan without a card.
 *
 * **It has no field, and that is the whole design.** A trial is a plan state rather than
 * a purchase — no customer, no card, no number of people to pick — so the form is the
 * button, and the only thing the Administrator supplies is having pressed it. Anything
 * else on it would be a question whose answer the trial does not use.
 *
 * **It is drawn only when a trial is still there to take**, which the page decides; what
 * this holds is the sentence for every way the server can still refuse one. That is not
 * belt and braces over an already-correct screen: the drawn/not-drawn decision is made
 * from a row that was read a moment earlier, and the second Administrator pressing this
 * at the same time as the first is refused `trial_used` by a server that is right.
 *
 * On success there is nothing to say: the action redraws this screen with the trial's end
 * date on it and this form gone.
 */
export function BillingTrialForm() {
  const t = useTranslations("billing");
  const { state, formAction, problem, isPending } = useSettingsAction(
    beginTrialAction,
    initialState,
  );

  return (
    <Way title={t("trialForm.title")}>
      <p>{t("trialForm.explain")}</p>
      <form action={formAction} className="mt-2">
        <ShownOrgField />
        <Button type="submit" disabled={isPending}>
          {isPending ? t("trialForm.starting") : t("trialForm.start")}
        </Button>
        {problem ? (
          <p role="alert" className="text-destructive mt-1 text-xs">{problem}</p>
        ) : state.status ? (
          <p role="status" className="text-destructive mt-1">
            {t(`status.${state.status}`)}
          </p>
        ) : null}
      </form>
    </Way>
  );
}
