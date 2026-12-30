import "server-only";

import { noPlan, type Plan } from "@/lib/plan/plan";
import { createServiceClient } from "@/lib/supabase/service-client";

/**
 * The org's three settings that are not deployment config.
 *
 * All three are columns rather than constants for the same reason: they are answers the
 * business owns and will change without anybody shipping code.
 *
 * `timezone` is where every date boundary computes. Never server-local — Vercel runs UTC,
 * which rolls the day seven hours early for everyone in Bangkok, so a deadline would go
 * red the previous afternoon. Org-level rather than per-user, because a deadline belongs
 * to the Tender and not to whoever is looking at it.
 *
 * `fxBufferPct` is the conservative margin over ECB mid-market that every Quote's applied
 * rate carries. 2% is a placeholder (buildspec_2.md A3) standing in for the real spread
 * Taihue's bank charges, and it is a column precisely so the real figure can replace it
 * without a deploy.
 *
 * `reportingCurrency` is what this organisation's comparisons and dashboard figures are
 * displayed in. It is read here and written nowhere: the value that matters to a figure is
 * the one **stamped onto its Tender** when the Tender opened (ADR-0036), and this is only
 * what the next Tender will be stamped with. An Org Admin changing it changes what opens
 * next and nothing about what is already open, which is the sentence the FX Buffer above
 * it already lives by.
 *
 * `plan` is the fourth, and the one that is a row of its own rather than a column: the
 * organisation points at a `plans` row, and what that row allows is read here so that
 * every enforcement point — opening a Tender, inviting, uploading, drawing money — reads
 * one answer from one place (ADR-0040). It is settings in the same sense the other three
 * are: the business's answer, changed by data and not by a deploy.
 *
 * The last four are the plan's *billing* side (#180), and they are not settings at all:
 * nobody in this app decides any of them. They are the read model of what Stripe has
 * already decided, kept on the org row by the webhook, and they are read here because
 * this is where a screen already comes to ask what the organisation's plan is — the
 * Billing screen needs the same answer with the money showing.
 *
 * **`hasStripeCustomer` is a boolean and not the id.** Everything the app does with a
 * customer id happens server-side with a key the browser has never seen, and the only
 * question a screen has is whether there is a billing portal to open. Handing the
 * identifier to a component that needs a yes or no is how it ends up in markup for no
 * reason anybody reading either end could later reconstruct.
 */
export type OrgSettings = {
  timezone: string;
  fxBufferPct: number;
  reportingCurrency: string;
  plan: Plan;
  /** How many people the subscription pays for. Null when none does (#180). */
  paidMemberships: number | null;
  /** When the free trial ends, or ended — non-null means it has been used. */
  trialEndsAt: string | null;
  /** Stripe's own word for the subscription, verbatim. Null when there is none. */
  subscriptionStatus: string | null;
  /** Whether there is a Stripe Customer, and so a billing portal to open. */
  hasStripeCustomer: boolean;
};

/**
 * The documented defaults, used when the row cannot be read.
 *
 * That cannot happen for a caller RLS let this far, and it is written down anyway
 * because the failure is silent in both directions: a zero buffer understates every cost
 * on every Tender, which is the direction that loses money, and a UTC fallback moves
 * every deadline by a day.
 *
 * `THB` matches the column default, which exists to have backfilled Taihue's row. It is
 * not an answer for a new organisation — signup asks (ADR-0039) — but a fallback that
 * disagreed with the column would be worse than one that repeats it: the figure on screen
 * would then be labelled in a currency the Tender was not stamped with.
 *
 * The plan falls to `noPlan`, which allows nothing — the one setting whose fallback must
 * fail closed, because a fallback that allowed everything would turn an unreadable row
 * into a free upgrade. The other three fail in the direction that costs money; this one
 * fails in the direction that costs a refusal somebody will report.
 */
const fallback: OrgSettings = {
  timezone: "Asia/Bangkok",
  fxBufferPct: 0.02,
  reportingCurrency: "THB",
  plan: noPlan,
  // Nothing bought, no trial taken, no customer — which is both the honest reading of an
  // unreadable row and the closed direction, since `paidMemberships` is the half of the
  // cap that can only ever loosen it.
  paidMemberships: null,
  trialEndsAt: null,
  subscriptionStatus: null,
  hasStripeCustomer: false,
};

// One literal rather than two joined: supabase-js infers the row shape from the string, and a
// concatenation is `string` to it, which types every column away.
const settingsColumns =
  "timezone, fx_buffer_pct, reporting_currency, paid_memberships, trial_ends_at, stripe_subscription_status, stripe_customer_id, plan:plans(id, open_tender_cap, membership_cap, photos_per_item_cap, money_layer)";

/**
 * The settings of one organisation, named by whoever asks.
 *
 * `orgId` is the caller's own from `currentUser`, or that of a Tender, an Item or a Quote they
 * have just been found to hold, and never a value that was posted: the service client reads past
 * RLS, and this filter is the boundary.
 *
 * There is no read of "the Active Org's settings" beside it. A person can change organisation
 * between any two reads of a request (ADR-0037), so a page that names one organisation, or a
 * save that writes to one, would now and then have been answered for the other.
 */
export async function orgSettingsOf(orgId: string): Promise<OrgSettings> {
  const { data } = await createServiceClient()
    .from("orgs")
    .select(settingsColumns)
    .eq("id", orgId)
    .maybeSingle();

  return asSettings(data);
}

type SettingsRow = {
  timezone: string;
  fx_buffer_pct: number;
  reporting_currency: string;
  paid_memberships: number | null;
  trial_ends_at: string | null;
  stripe_subscription_status: string | null;
  stripe_customer_id: string | null;
  plan: unknown;
};

function asSettings(data: SettingsRow | null): OrgSettings {
  if (!data) return fallback;

  // Embedded through the FK, so PostgREST answers one object and not an array — but
  // without generated database types supabase-js cannot tell a to-one embed from a
  // to-many and infers a list, which is why the cast goes through `unknown`. `null` only
  // if the row points at a plan the caller cannot read, which the policy on `plans` makes
  // impossible for anybody who could read `orgs` — and which falls closed anyway.
  const plan = data.plan as PlanRow | null;

  return {
    timezone: data.timezone,
    // `numeric` crosses the wire as a JSON number in a type wider than this column holds.
    fxBufferPct: Number(data.fx_buffer_pct),
    reportingCurrency: data.reporting_currency,
    plan: plan === null ? noPlan : asPlan(plan),
    paidMemberships: data.paid_memberships,
    trialEndsAt: data.trial_ends_at,
    subscriptionStatus: data.stripe_subscription_status,
    // The id is read and then thrown away deliberately: the question every reader of this
    // has is whether there is a portal to open, and the answer to that is a boolean.
    hasStripeCustomer: data.stripe_customer_id !== null,
  };
}

type PlanRow = {
  id: string;
  open_tender_cap: number | null;
  membership_cap: number | null;
  photos_per_item_cap: number | null;
  money_layer: boolean;
};

function asPlan(row: PlanRow): Plan {
  return {
    id: row.id,
    openTenderCap: row.open_tender_cap,
    membershipCap: row.membership_cap,
    photosPerItemCap: row.photos_per_item_cap,
    moneyLayer: row.money_layer,
  };
}
