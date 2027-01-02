"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { InvoiceScreen } from "@/components/tax-invoice/invoice-parts";

/**
 * The parts of the accounting, in the order they stand (ADR-0051). Money out will go between these
 * two and month end after them.
 */
const tabs = [
  { name: "moneyIn", href: "/accounting" },
  { name: "taxInvoices", href: "/tax-invoices" },
] as const;

export type AccountingTab = (typeof tabs)[number]["name"];

/** Under the heading of each part, at the same place on all of them. */
export function AccountingTabs({ at }: { at: AccountingTab }) {
  const t = useTranslations("accounting");

  return (
    <nav aria-label={t("parts")} className="border-hairline-soft flex gap-6 border-b">
      {tabs.map(({ name, href }) => (
        <Link
          key={name}
          href={href}
          prefetch={false}
          aria-current={name === at ? "page" : undefined}
          className="text-muted-foreground hover:text-foreground aria-[current]:text-foreground flex min-h-11 items-center aria-[current]:font-medium aria-[current]:shadow-[inset_0_-2px_0_var(--ink)] lg:min-h-9"
        >
          {t(`tab.${name}`)}
        </Link>
      ))}
    </nav>
  );
}

/** Inside one of its pages: the way back is to who has not paid. */
export function InsideAccounting({ here, children }: { here: string; children: ReactNode }) {
  const t = useTranslations("accounting");

  return (
    <InvoiceScreen
      top={{ kind: "back", href: "/accounting", label: t("title"), here, heading: false }}
    >
      {children}
    </InvoiceScreen>
  );
}

/** A word or two about the row it stands in. Red is for what is late, and for that alone. */
export function Tag({ isLate = false, children }: { isLate?: boolean; children: ReactNode }) {
  return (
    <span
      className={`rounded-[4px] px-1.5 text-xs whitespace-nowrap ${isLate ? "bg-alarm-wash text-alarm-ink" : "bg-field"}`}
    >
      {children}
    </span>
  );
}
