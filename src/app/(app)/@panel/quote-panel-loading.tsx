import { useTranslations } from "next-intl";

import { PanelRoute } from "@/components/panel/panel-route";
import { QuotePanelSkeleton } from "@/components/quotes/quote-panel-skeleton";

/** The panel at once, and the form in it when it has come. */
export function QuotePanelLoading({ title }: { title: "addTitle" | "editTitle" }) {
  const t = useTranslations("quotes");

  return (
    <PanelRoute>
      <QuotePanelSkeleton title={t(title)} />
    </PanelRoute>
  );
}
