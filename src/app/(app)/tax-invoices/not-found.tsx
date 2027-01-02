"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";

import { column, InsideInvoices } from "@/components/tax-invoice/invoice-parts";
import { buttonVariants } from "@/components/ui/button";

/** What stands in for a PO or an invoice that is not there, or is another company's. */
export default function NotFound() {
  const t = useTranslations();

  return (
    <InsideInvoices here={t("app.notFound.title")}>
      <div className={`${column} flex flex-col items-start gap-4 py-4 lg:py-5`}>
        <p className="text-muted-foreground">{t("app.notFound.explain")}</p>
        <Link href="/tax-invoices" prefetch={false} className={buttonVariants()}>
          {t("taxInvoices.title")}
        </Link>
      </div>
    </InsideInvoices>
  );
}
