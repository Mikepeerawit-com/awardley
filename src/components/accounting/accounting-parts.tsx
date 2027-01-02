"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { InvoiceScreen } from "@/components/tax-invoice/invoice-parts";

/** The parts of the accounting, in the order they stand (ADR-0051). Month end will go after them. */
const tabs = [
  { name: "moneyIn", href: "/accounting" },
  { name: "moneyOut", href: "/accounting/bills" },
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

/** Inside one of its pages: the way back is to the part it is of. */
export function InsideAccounting({
  of = "moneyIn",
  here,
  children,
}: {
  of?: "moneyIn" | "moneyOut";
  here: string;
  children: ReactNode;
}) {
  const t = useTranslations("accounting");
  const { href } = tabs.find(({ name }) => name === of)!;

  return (
    <InvoiceScreen top={{ kind: "back", href, label: t("title"), here, heading: false }}>
      {children}
    </InvoiceScreen>
  );
}

/** A word or two about the row it stands in. Red is for what is late, and for that alone. */
export function Tag({
  isLate = false,
  wraps = false,
  children,
}: {
  isLate?: boolean;
  /** For one that says a little more than a word or two. */
  wraps?: boolean;
  children: ReactNode;
}) {
  return (
    <span
      className={`rounded-[4px] px-1.5 text-xs ${wraps ? "box-decoration-clone" : "whitespace-nowrap"} ${isLate ? "bg-alarm-wash text-alarm-ink" : "bg-field"}`}
    >
      {children}
    </span>
  );
}
