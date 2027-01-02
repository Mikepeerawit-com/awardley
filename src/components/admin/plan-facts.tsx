import type { useTranslations } from "next-intl";

import { Fact } from "@/components/settings/settings-parts";
import type { Plan } from "@/lib/plan/plan";

/** The limits already on this page. Only People has a count here. */
export function PlanFacts({
  t,
  plan,
  paid,
  live,
}: {
  t: ReturnType<typeof useTranslations<"billing">>;
  plan: Plan;
  paid: number | null;
  live: number;
}) {
  const limit = (count: number | null) => count === null ? t("unlimited") : t("limit", { count });
  const known = plan.id !== "none";

  return (
    <>
      <dl className="flex flex-col gap-1 lg:flex-row lg:flex-wrap lg:gap-8">
        {paid !== null ? (
          <Fact label={t("peopleLabel")}>{t("people", { paid, live })}</Fact>
        ) : null}
        {known ? <Fact label={t("requests")}>{limit(plan.openTenderCap)}</Fact> : null}
        {known && (paid === null || plan.membershipCap !== null) ? (
          <Fact label={t("peopleLabel")}>{limit(plan.membershipCap)}</Fact>
        ) : null}
        {known && plan.photosPerItemCap !== null ? (
          <Fact label={t("pictures")}>{limit(plan.photosPerItemCap)}</Fact>
        ) : null}
      </dl>
      {known && !plan.moneyLayer ? (
        <p className="text-muted-foreground">{t("excluded")}</p>
      ) : null}
    </>
  );
}
