import type { ReactNode } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { AccountMenu } from "@/components/frame/account-menu";
import type { Account } from "@/components/frame/account-settings";
import { Mark } from "@/components/frame/mark";
import { current, type At, type Place } from "@/components/frame/places";

/**
 * **The frame round every page behind the login** (ADR-0045).
 *
 * On a computer: a menu at the side on the ground, and the page beside it on a panel that
 * scrolls inside its own edges, so the menu and the page's own top line never leave. On a
 * phone: the page, and a bar with the places at the thumb.
 *
 * **It is drawn once, by `(app)/layout.tsx`**, so the way out is there on every screen
 * including the two that stand in for a page, `loading.tsx` and `error.tsx`. What it cannot
 * know is *which record* the reader has open, and that is the page's own to say in its
 * {@link TopLine}.
 *
 * `at` is passed in rather than read from the address here, so that the shared screen record
 * in `@/test/screens` composes the frame a reader gets instead of a copy of it. `AppFrame`
 * is the one place that reads the address.
 */
export function Frame({
  at,
  account,
  children,
}: {
  at: At;
  account: Account;
  children: ReactNode;
}) {
  return (
    <div
      data-app-frame
      className="flex min-w-0 flex-1 flex-col lg:grid lg:h-screen lg:flex-none lg:grid-cols-[var(--spacing-side)_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)] lg:bg-sidebar"
    >
      <SideMenu at={at} account={account} />
      <div className="flex min-w-0 flex-1 flex-col lg:py-2 lg:pr-2">
        <div className="lg:border-hairline lg:rounded-surface flex min-w-0 flex-1 flex-col lg:min-h-0 lg:overflow-hidden lg:border lg:bg-background">
          {children}
        </div>
      </div>
      <BottomBar at={at} account={account} />
    </div>
  );
}

/** The menu at the side. Words only: five rows are read faster than five little pictures. */
function SideMenu({ at, account }: { at: At; account: Account }) {
  const t = useTranslations();
  const company = account.orgs.find((org) => org.id === account.activeOrgId)?.name;
  const { invoices } = account;

  return (
    <div className="hidden min-h-0 flex-col px-3 pt-2 pb-3 lg:flex">
      <Link
        href={invoices?.only ? "/tax-invoices" : "/tenders"}
        prefetch={false}
        className="rounded-control flex h-11 min-w-0 shrink-0 items-center gap-1.5 pr-2 pl-1.5"
      >
        <Mark />
        <span className="flex min-w-0 flex-col">
          <span className="leading-4 font-semibold">{t("app.name")}</span>
          <span className="text-ink-faint truncate text-xs">{company}</span>
        </span>
      </Link>
      {invoices?.only ? null : (
        <Link
          href="/tenders/new"
          prefetch={false}
          aria-current={current(at, "new")}
          className="border-key-line bg-key shadow-key hover:bg-muted aria-[current]:bg-selected rounded-control mt-2 flex min-h-7 shrink-0 items-center border px-2 font-medium aria-[current]:border-transparent aria-[current]:shadow-none"
        >
          {t("tenders.record")}
        </Link>
      )}
      <nav aria-label={t("nav.destinations")} className="mt-4 flex flex-col gap-1">
        {invoices ? (
          <SideLink at={at} place="accounting" href="/accounting">
            <span lang="th">{invoices.label}</span>
          </SideLink>
        ) : null}
        {invoices?.only ? null : (
          <>
            <SideLink at={at} place="requests" href="/tenders">
              {t("tenders.title")}
            </SideLink>
            <SideLink at={at} place="myWork" href="/my-work">
              {t("myWork.title")}
            </SideLink>
            <SideLink at={at} place="suppliers" href="/suppliers">
              {t("suppliers.title")}
            </SideLink>
          </>
        )}
        {/*
          Settings opens on what this person came for. An Administrator's is the company's
          people: their own language, light and dark, and signing out are in the menu under
          their name, one press away on every page. Everybody else has only those.
        */}
        <SideLink
          at={at}
          place="settings"
          href={account.isOrgAdmin ? "/settings/people" : "/settings"}
        >
          {t("nav.settings")}
        </SideLink>
      </nav>
      <div className="mt-auto pt-3">
        <AccountMenu account={account} />
      </div>
    </div>
  );
}

function SideLink({
  at,
  place,
  href,
  children,
}: {
  at: At;
  place: Place;
  href: string;
  children: ReactNode;
}) {
  return (
    // `prefetch={false}`: the menu is drawn on every page, so its prefetches would fire on
    // every page and be thrown away.
    <Link
      href={href}
      prefetch={false}
      aria-current={current(at, place)}
      className="text-muted-foreground hover:bg-hover aria-[current]:bg-selected aria-[current]:text-foreground rounded-control flex min-h-7 items-center px-2 font-medium"
    >
      {children}
    </Link>
  );
}

/**
 * The bar at the thumb. Each tab is as wide as its words and an equal share of what is left, so
 * that five of them stay on one line at 360px. The place the reader is in carries the line at its
 * top edge as well as the darker ink, so it is never told by colour alone.
 *
 * `sticky` rather than `fixed`: it takes its own space in the page, so nothing has to
 * remember to leave room under the last thing on a screen.
 */
function BottomBar({ at, account: { invoices } }: { at: At; account: Account }) {
  const t = useTranslations();
  const tabs: { place: Place; href: string; label: string; lang?: string }[] = [
    ...(invoices
      ? [{ place: "accounting" as const, href: "/accounting", label: invoices.label, lang: "th" }]
      : []),
    ...(invoices?.only
      ? []
      : [
          { place: "requests" as const, href: "/tenders", label: t("tenders.title") },
          { place: "myWork" as const, href: "/my-work", label: t("myWork.title") },
          { place: "suppliers" as const, href: "/suppliers", label: t("suppliers.title") },
        ]),
    { place: "settings", href: "/settings", label: t("nav.settings") },
  ];

  return (
    <nav
      aria-label={t("nav.destinations")}
      className="bg-sidebar border-hairline sticky bottom-0 z-40 grid auto-cols-auto grid-flow-col border-t px-2 pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      {tabs.map((tab) => (
        <Link
          key={tab.place}
          href={tab.href}
          lang={tab.lang}
          prefetch={false}
          aria-current={
            // Starting a client request is something done from Client requests.
            current(at, tab.place) ??
            (tab.place === "requests" && at?.place === "new" ? "true" : undefined)
          }
          className="text-ink-faint aria-[current]:text-foreground flex h-12 min-w-11 items-center justify-center text-center text-xs leading-4 aria-[current]:font-medium aria-[current]:shadow-[inset_0_2px_0_var(--ink)]"
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
