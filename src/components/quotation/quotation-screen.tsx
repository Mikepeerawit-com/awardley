import { useTranslations } from "next-intl";

import { Screen } from "@/components/screen";
import type { QuotationView } from "@/lib/quotation/load";

import { QuotationForm } from "./quotation-form";

/** A request's quotation (ADR-0047). What it reads is the page's. */
export function QuotationScreen({ view, today }: { view: QuotationView; today: string }) {
  const t = useTranslations("quotation");
  const { tender, quotation } = view;

  return (
    <Screen
      flush
      top={{
        kind: "back",
        href: `/tenders/${tender.id}`,
        label: tender.reference,
        here: t("title"),
        heading: false,
      }}
    >
      {/* One draft is one form, from before its first save until it is sent. */}
      <QuotationForm
        key={quotation?.sentOn ? quotation.id : `draft-${tender.id}`}
        view={view}
        today={today}
      />
    </Screen>
  );
}
