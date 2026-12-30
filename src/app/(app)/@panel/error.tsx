"use client";

import { useTranslations } from "next-intl";

import { Panel, PanelBody, PanelFoot, panelMain } from "@/components/panel/panel";
import { PanelRoute } from "@/components/panel/panel-route";
import { Button } from "@/components/ui/button";

/** A panel that could not be read. The page under it is another matter, and is still there. */
export default function PanelError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  const t = useTranslations("app.error");

  return (
    <PanelRoute>
      <Panel title={t("title")}>
        <PanelBody>
          <p role="alert" className="text-muted-foreground text-sm break-words">
            {t("explain")}
          </p>
          {error.digest ? (
            <p className="text-ink-faint mt-1 pb-4 text-xs break-all">
              {t("reference", { digest: error.digest })}
            </p>
          ) : null}
        </PanelBody>
        <PanelFoot>
          <Button className={panelMain} onClick={() => retry()}>
            {t("retry")}
          </Button>
        </PanelFoot>
      </Panel>
    </PanelRoute>
  );
}
