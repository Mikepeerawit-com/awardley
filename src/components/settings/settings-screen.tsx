import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  AccountSettings,
  pageRow,
  type Account,
} from "@/components/frame/account-settings";
import { PageOrg } from "@/components/frame/page-org";
import { TopLine } from "@/components/frame/top-line";
import { ShownOrg } from "@/components/shown-org";
import { ScreenBody } from "@/components/ui/screen-body";

/**
 * **The pages of Settings an Org Admin runs the organisation from**, and the one place they
 * are written down (#132). Everything else in Settings belongs to one person and every
 * member has it: which company they are looking at, their language, light or dark.
 */
const pages = [
  { at: "people", href: "/settings/people", label: "people" },
  { at: "group-robot", href: "/settings/group-robot", label: "groupRobot" },
  {
    at: "currency-conversion",
    href: "/settings/currency-conversion",
    label: "currencyConversion",
    // The one page the plan decides on rather than the role (#179, ADR-0040): it exists to
    // turn a supplier's foreign price into a Landed Cost, so an organisation without the
    // money layer has nothing to set here, and the page itself refuses with `notFound()`.
    moneyLayerOnly: true,
  },
  { at: "papers", href: "/settings/papers", label: "papers" },
  // Deliberately **not** `moneyLayerOnly` (#180). It is where the plan is bought, and
  // withholding it from a free organisation would hide the upgrade behind the upgrade.
  { at: "billing", href: "/settings/billing", label: "billing" },
] as const satisfies readonly {
  at: string;
  href: string;
  label: string;
  moneyLayerOnly?: boolean;
}[];

export type SettingsPageName = (typeof pages)[number]["at"];

/**
 * The pages this reader has. **One they do not have is not drawn at all**, never greyed: a
 * row leading to a `notFound()` is an advertisement for a page nobody here can open. This
 * decides what is *drawn* and never what is *allowed*; each page refuses on its own account.
 */
function pagesFor(isOrgAdmin: boolean, moneyLayer: boolean) {
  if (!isOrgAdmin) return [];

  return pages.filter((page) => moneyLayer || !("moneyLayerOnly" in page));
}

/**
 * **The top line of Settings.** On a computer the pages stand beside its name as tabs, as
 * the drawings have them; on a phone they are the list on Settings itself, and a page says
 * the way back to it. So two lines are written and exactly one of them is ever drawn.
 */
function SettingsTop({
  at,
  moneyLayer,
  isOrgAdmin,
}: {
  at: SettingsPageName | null;
  moneyLayer: boolean;
  isOrgAdmin: boolean;
}) {
  const t = useTranslations("nav");
  const drawn = pagesFor(isOrgAdmin, moneyLayer);
  const here = pages.find((page) => page.at === at);
  const title = (
    <TopLine
      top={{
        kind: "title",
        title: t("settings"),
        // A page of Settings has a heading of its own.
        heading: here === undefined,
        tabs:
          drawn.length === 0 ? null : (
            <nav aria-label={t("settingsPages")} className="ml-1 hidden gap-1 lg:flex">
              {drawn.map((page) => (
                <Link
                  key={page.at}
                  href={page.href}
                  prefetch={false}
                  aria-current={page.at === at ? "page" : undefined}
                  className="text-ink-faint hover:bg-hover aria-[current]:bg-selected aria-[current]:text-foreground rounded-control flex h-6 items-center px-2 text-xs whitespace-nowrap aria-[current]:font-medium"
                >
                  {t(page.label)}
                </Link>
              ))}
            </nav>
          ),
      }}
    />
  );

  if (here === undefined) return title;

  return (
    <>
      <div className="sticky top-0 z-30 lg:hidden">
        <TopLine
          top={{
            kind: "back",
            href: "/settings",
            label: t("settings"),
            here: t(here.label),
          }}
        />
      </div>
      <div className="hidden lg:block">{title}</div>
    </>
  );
}

/** One of an Org Admin's pages. `measure` is the tighter one: each is a short form. */
export function SettingsScreen({
  at,
  moneyLayer,
  orgId,
  isOrgAdmin = true,
  children,
}: {
  at: SettingsPageName;
  moneyLayer: boolean;
  /** False only on Papers, where everybody has a signature of their own. */
  isOrgAdmin?: boolean;
  /** Whose page this is, for the forms on it to say. */
  orgId: string;
  children: ReactNode;
}) {
  return (
    <PageOrg orgId={orgId}>
      <SettingsTop at={at} isOrgAdmin={isOrgAdmin} moneyLayer={moneyLayer} />
      <ScreenBody measure="42rem" flush>
        <ShownOrg orgId={orgId}>{children}</ShownOrg>
      </ScreenBody>
    </PageOrg>
  );
}

/**
 * **Settings itself**: what this app is set to for one person, under their name, and for an
 * Org Admin on a phone the company's pages under the company's.
 */
export function SettingsIndex({
  account,
  moneyLayer,
  children,
}: {
  account: Account;
  moneyLayer: boolean;
  /** A setting only some people have, as a row under the ones everybody has. */
  children?: ReactNode;
}) {
  const t = useTranslations("nav");
  const drawn = pagesFor(account.isOrgAdmin, moneyLayer);
  const company = account.orgs.find((org) => org.id === account.activeOrgId)?.name;

  return (
    <>
      <SettingsTop at={null} isOrgAdmin={account.isOrgAdmin} moneyLayer={moneyLayer} />
      <ScreenBody flush>
        <div>
          <section aria-labelledby="settings-account">
            <Band id="settings-account">{account.name}</Band>
            <div className="lg:max-w-3xl">
              <AccountSettings account={account} variant="page">
                {children}
              </AccountSettings>
            </div>
          </section>
          {drawn.length === 0 ? null : (
            <section aria-labelledby="settings-company" className="lg:hidden">
              <Band id="settings-company">{company}</Band>
              <ul>
                {drawn.map((page, index) => (
                  <li
                    key={page.at}
                    className={index > 0 ? "border-hairline-soft border-t" : undefined}
                  >
                    <Link href={page.href} prefetch={false} className={pageRow}>
                      {t(page.label)}
                      <ChevronRight aria-hidden strokeWidth={1.25} className="text-icon size-5 shrink-0" />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </ScreenBody>
    </>
  );
}

function Band({ id, children }: { id: string; children: ReactNode }) {
  return (
    <h2
      id={id}
      className="bg-band flex min-h-9 items-center px-4 text-xs font-medium break-words lg:min-h-8 lg:px-12 lg:text-sm"
    >
      {/* A flex item, so that a name with nowhere to break can be broken: bare text in a
          flex box is as wide as its longest word and takes the phone with it. */}
      <span className="min-w-0">{children}</span>
    </h2>
  );
}
