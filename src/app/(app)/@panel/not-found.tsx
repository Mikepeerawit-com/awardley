"use client";

import { useTranslations } from "next-intl";

import { useBeneath } from "@/components/panel/beneath";
import { Panel, PanelBody } from "@/components/panel/panel";
import { PanelRoute } from "@/components/panel/panel-route";

/**
 * The item, the price or the supplier was removed since the page under the panel was read. At an address of
 * its own the page says so, and there is nothing for a panel to add.
 */
export default function PanelNotFound() {
  const t = useTranslations("app.notFound");
  const page = useBeneath() ?? "";

  if (page.includes("/items/") || /^\/suppliers\/[^/]+\/edit$/.test(page)) return null;

  return (
    <PanelRoute>
      <Panel title={t("title")}>
        <PanelBody>
          <p className="text-muted-foreground pb-4 text-sm">{t("explain")}</p>
        </PanelBody>
      </Panel>
    </PanelRoute>
  );
}
