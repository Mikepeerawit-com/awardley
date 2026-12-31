"use client";

import { useTranslations } from "next-intl";

import { manageBillingAction, type PortalState } from "@/app/actions/billing";
import { useSettingsAction } from "@/components/admin/use-settings-action";
import { Way } from "@/components/settings/settings-parts";
import { ShownOrgField } from "@/components/shown-org";
import { Button } from "@/components/ui/button";

const initialState: PortalState = {};

/**
 * The way out to Stripe's own billing portal, and the reason this screen is short.
 *
 * **Changing a card, changing how many people the plan pays for, and stopping paying are
 * all Stripe's screens rather than ours.** Rebuilding them here would mean this app
 * holding card details, proration rules and cancellation wording that Stripe already
 * holds correctly in every locale it sells in — and it would mean a second place where
 * what an organisation pays for could be decided. Stripe is the source of truth; a change
 * made over there reaches the org row through the webhook.
 *
 * **It is drawn only when there is a Customer to open a portal for**, which the page
 * decides from `hasStripeCustomer`. The refusal is still worded, because a portal session
 * is minted by a live call to Stripe and the two ways it can fail — no customer after
 * all, or Stripe unreachable — are the two moments somebody is standing in front of a
 * card that has stopped working.
 */
export function BillingPortalForm({
  main,
}: {
  /** Whether this is the one thing the page is for today. */
  main: boolean;
}) {
  const t = useTranslations("billing");
  const { state, formAction, problem, isPending } = useSettingsAction(
    manageBillingAction,
    initialState,
  );

  return (
    <Way title={t("portalForm.title")}>
      <p>{t("portalForm.explain")}</p>
      <form action={formAction} className="mt-2">
        <ShownOrgField />
        <Button type="submit" variant={main ? "default" : "outline"} disabled={isPending}>
          {isPending ? t("portalForm.submitting") : t("portalForm.submit")}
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
