"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";

import { InsideAccounting } from "@/components/accounting/accounting-parts";
import { column } from "@/components/tax-invoice/invoice-parts";
import { buttonVariants } from "@/components/ui/button";

/** What stands in for a client or a payment that is not there, or is another company's. */
export default function NotFound() {
  const t = useTranslations();

  return (
    <InsideAccounting here={t("app.notFound.title")}>
      <div className={`${column} flex flex-col items-start gap-4 py-4 lg:py-5`}>
        <p className="text-muted-foreground">{t("app.notFound.explain")}</p>
        <Link href="/accounting" prefetch={false} className={buttonVariants()}>
          {t("accounting.title")}
        </Link>
      </div>
    </InsideAccounting>
  );
}
