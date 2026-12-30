import { useTranslations } from "next-intl";

import { Panel, PanelBody } from "@/components/panel/panel";
import { Bar } from "@/components/ui/screen-skeleton";

/** The panel of a price while its form is on the way: the title, the cross, and grey bars. */
export function QuotePanelSkeleton({ title }: { title: string }) {
  const t = useTranslations("app");

  return (
    <Panel title={title}>
      <PanelBody>
        <span role="status" className="sr-only">
          {t("loading")}
        </span>
        <div aria-hidden className="flex flex-col gap-5 pb-6 lg:gap-4 lg:pb-4">
          <Bar className="h-5 w-56 max-w-full" />
          <Bar className="h-11 w-full lg:h-8" />
          <Bar className="h-11 w-full lg:h-8" />
          <Bar className="h-5 w-24" />
        </div>
      </PanelBody>
    </Panel>
  );
}
