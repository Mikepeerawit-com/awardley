import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { CurrencyConversionForm } from "@/components/admin/currency-conversion-form";
import { SettingsHead } from "@/components/settings/settings-parts";
import { SettingsScreen } from "@/components/settings/settings-screen";
import { currentUser } from "@/lib/auth/session";
import { listHeldOrgs } from "@/lib/org/active-org";
import { asPercent } from "@/lib/org/fx-buffer";
import { getOrgSettings } from "@/lib/org/org";

/**
 * Where the org says how much is added to the market exchange rate when a supplier's
 * foreign price is turned into the organisation's Reporting Currency — the FX Buffer,
 * which until this screen could only be changed with SQL against production. The third
 * screen in Settings' **Organisation** group.
 *
 * Hidden from non-admins with `notFound()` rather than a redirect, for the reason the
 * other two do it: a page that says "you are not allowed here" also says that here
 * exists. The real gate is in the server action, because that is the public endpoint.
 *
 * The setting is read through `getOrgSettings`, which is the same read every Quote's
 * `freezeRate` goes through — so what this screen shows and what the next Quote freezes
 * cannot come from two different places.
 */
export default async function CurrencyConversionPage() {
  const store = await cookies();
  const user = await currentUser(store);
  const { fxBufferPct, reportingCurrency, plan } = await getOrgSettings(store);

  // Two refusals with one shape, because they are the same sentence said about two
  // different things: this screen is not this reader's, and this screen is not this
  // organisation's (#179). `notFound()` for both, for the reason the admin check already
  // gives — a page that says "you are not allowed here" also says that here exists, and
  // an upgrade prompt on a settings screen is an advertisement where a setting was. The
  // real gate is `setFxBuffer`, which refuses the same two ways on the public endpoint.
  if (!user?.isOrgAdmin || !plan.moneyLayer) notFound();

  const t = await getTranslations("currencyConversion");

  const orgs = await listHeldOrgs(store);

  return (
    <SettingsScreen at="currency-conversion" moneyLayer={plan.moneyLayer}>
      <SettingsHead
        title={t("title")}
        company={orgs.find((org) => org.id === user.orgId)?.name ?? ""}
      >
        <p className="text-muted-foreground">
          {t("description", { currency: reportingCurrency })}
        </p>
      </SettingsHead>
      <CurrencyConversionForm percent={asPercent(fxBufferPct)} />
    </SettingsScreen>
  );
}
