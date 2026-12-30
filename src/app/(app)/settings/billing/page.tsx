import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";

// Next builds only the actions a screen refers to. This refers to all of them: two are there for
// a page left open since an earlier version, and no form of this one names them.
import "@/app/actions/billing";
import { BillingPortalForm } from "@/components/admin/billing-portal-form";
import { BillingSubscribeForm } from "@/components/admin/billing-subscribe-form";
import { BillingTrialForm } from "@/components/admin/billing-trial-form";
import { SettingsHead, Ways } from "@/components/settings/settings-parts";
import { SettingsScreen } from "@/components/settings/settings-screen";
import { currentUser } from "@/lib/auth/session";
import { listHeldOrgs } from "@/lib/org/active-org";
import { instantDayFormat } from "@/lib/calendar-date";
import { isPaying } from "@/lib/billing/subscription";
import { liveMembershipCount } from "@/lib/org/members";
import { orgSettingsOf } from "@/lib/org/org";
import { runInstantFromHeaders } from "@/lib/run-instant";

/**
 * What the organisation pays for, and the three ways an Administrator changes it. The
 * fourth screen in Settings' **Organisation** group (#180).
 *
 * Hidden from non-admins with `notFound()`, for the reason the other three give: a page
 * that says "you are not allowed here" also says that here exists. The real gates are in
 * `startTrial`, `startCheckout` and `openPortal`, which are what a posted form reaches.
 *
 * **It is not withheld by the plan, and it is the only Organisation screen that is not.**
 * Foreign prices belongs to the money layer and goes when the money does (#179); this one
 * is *how the money is bought*, so withholding it from a free organisation would hide the
 * upgrade behind the upgrade. It is the one screen where a sentence about the paid plan is
 * the point of the screen rather than an advertisement where a setting was.
 *
 * **Nothing here is a setting.** Every figure on it is Stripe's answer, read back off the
 * org row the webhook keeps (ADR for #180): which plan, how many people the plan pays for,
 * what Stripe calls the subscription today. The app never writes any of it from this
 * screen — the buttons send somebody to Stripe, and Stripe tells us what happened. That is
 * why the screen states the numbers rather than offering them in boxes.
 *
 * **The live Membership count is drawn beside the paid one** because the gap between them
 * is the only thing on this screen somebody has to act on: paying for four people with
 * five in the organisation is how an invitation starts being refused, and a screen that
 * showed only what is paid for would leave them reading the refusal on the People screen
 * with no idea where the number came from.
 *
 * The trial's end is an *instant* rather than a day column, so it is rendered in the org's
 * timezone with `instantDayFormat` — never the server's, which is UTC on Vercel and would
 * date a trial ending at 6am in Bangkok to the day before.
 */
export default async function BillingPage({
  searchParams,
}: PageProps<"/settings/billing">) {
  const store = await cookies();
  const user = await currentUser(store);

  if (!user?.isOrgAdmin) notFound();

  const t = await getTranslations("billing");
  const format = await getFormatter();
  const at = runInstantFromHeaders(await headers());
  const { checkout } = await searchParams;

  const {
    plan,
    timezone,
    paidMemberships,
    trialEndsAt,
    subscriptionStatus,
    hasStripeCustomer,
  } = await orgSettingsOf(user.orgId);

  // The same count `membershipCapReached` refuses an invitation against, asked here so
  // that what this screen says about the gap and what the People screen enforces cannot
  // be two different numbers.
  const live = (await liveMembershipCount(user.orgId)) ?? 0;

  const day = (instant: string) =>
    format.dateTime(new Date(instant), instantDayFormat(timezone));

  const orgs = await listHeldOrgs(store);
  const mayTry = trialEndsAt === null && subscriptionStatus === null;
  const maySubscribe = !isPaying(subscriptionStatus);

  return (
    <SettingsScreen at="billing" moneyLayer={plan.moneyLayer} orgId={user.orgId}>
      <SettingsHead
        title={plan.id === "paid" ? t("plan.paid") : t("plan.free")}
        company={orgs.find((org) => org.id === user.orgId)?.name ?? ""}
      >
        {paidMemberships !== null ? (
          <dl>
            <dt className="field-label">{t("peopleLabel")}</dt>
            <dd>{t("people", { paid: paidMemberships, live })}</dd>
          </dl>
        ) : null}

        {/*
          Both sides of the trial are said, because both are things somebody acts on: one
          is a date to be ready for, the other explains why the app went back to being the
          free one. Which it is is a comparison against the run instant and not against the
          plan, which the hourly downgrade moves within the hour rather than at the second.
        */}
        {trialEndsAt !== null ? (
          <p className="text-muted-foreground">
            {new Date(trialEndsAt) > at
              ? t("trial.ends", { date: day(trialEndsAt) })
              : t("trial.ended", { date: day(trialEndsAt) })}
          </p>
        ) : null}

        {subscriptionStatus === "past_due" ? (
          <p className="text-destructive">{t("pastDue")}</p>
        ) : null}

        {/*
          Set by Checkout's `success_url`, and it claims nothing about the plan: the
          webhook is what changes that, and it can arrive a few seconds after somebody
          lands back here. A screen that said "you are on the paid plan" from a query
          string would be reading a promise rather than a payment.
        */}
        {checkout === "success" ? (
          <p role="status" className="text-muted-foreground">
            {t("thanks")}
          </p>
        ) : null}
      </SettingsHead>

      {/*
        Offered only to an organisation that has never had one, exactly as `startTrial`
        refuses anything else — and never beside a subscription, because a trial of what is
        already being paid for is an offer of nothing. The portal is a separate condition:
        somebody who has stopped paying still has invoices to read and a card on file.
      */}
      {mayTry || maySubscribe || hasStripeCustomer ? (
        <Ways>
          {mayTry ? <BillingTrialForm /> : null}
          {maySubscribe ? <BillingSubscribeForm live={live} main={!mayTry} /> : null}
          {hasStripeCustomer ? <BillingPortalForm main={!mayTry && !maySubscribe} /> : null}
        </Ways>
      ) : null}
    </SettingsScreen>
  );
}
