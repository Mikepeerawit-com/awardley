"use client";

import { useTranslations } from "next-intl";

import { startCheckoutAction, type CheckoutState } from "@/app/actions/billing";
import { useSettingsAction } from "@/components/admin/use-settings-action";
import { Way } from "@/components/settings/settings-parts";
import { ShownOrgField, useTyped } from "@/components/shown-org";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const initialState: CheckoutState = {};

/**
 * How many people the plan should pay for, and the button that hands the question to
 * Stripe.
 *
 * **The box starts at the number of people who are in the organisation now**, because
 * that is the answer almost every Administrator wants and the only one that cannot be
 * wrong on the day they press it. A blank box would make everybody do arithmetic they
 * have already done by inviting their colleagues.
 *
 * **`min` is that same number rather than 1.** It is a hint and not a gate — the gate is
 * `startCheckout`, which refuses `too_few` for a quantity below the live count — but it
 * is the hint that stops somebody paying for four people and then wondering why the
 * fifth colleague can no longer be invited. A number input is right here for the reason
 * the FX Buffer's is not: a count has no decimal point to lose and no unit to confuse,
 * so the numeric keypad costs nothing.
 *
 * **Nothing is charged by pressing this.** The action opens a Stripe Checkout and
 * redirects, and the card is entered there — which is why the button says what it is
 * doing while it waits rather than claiming anything has been bought.
 */
export function BillingSubscribeForm({
  live,
  main,
}: {
  live: number;
  /** Whether this is the one thing the page is for today. */
  main: boolean;
}) {
  const t = useTranslations("billing");
  const { state, formAction, problem, isPending, form } = useSettingsAction(
    startCheckoutAction,
    initialState,
  );
  const { keep, typed } = useTyped(state.status);

  return (
    <Way title={t("subscribeForm.title")}>
      <p>{t("subscribeForm.explain")}</p>
      <form action={formAction} onSubmit={keep} ref={form} className="mt-2">
        <ShownOrgField />
        <div className="flex flex-wrap items-center gap-2">
          <Label htmlFor="quantity">{t("subscribeForm.label")}</Label>
          <Input
            id="quantity"
            name="quantity"
            type="number"
            inputMode="numeric"
            min={live}
            max={999}
            step={1}
            defaultValue={typed("quantity", String(live))}
            autoComplete="off"
            className="w-16 text-right tabular-nums lg:h-7"
          />
          <Button type="submit" variant={main ? "default" : "outline"} disabled={isPending}>
            {isPending ? t("subscribeForm.submitting") : t("subscribeForm.submit")}
          </Button>
        </div>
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
