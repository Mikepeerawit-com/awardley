import Link from "next/link";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Measure } from "@/components/ui/screen-body";

/** What a missing page says, or another sentence in its place, and the one way on from it. */
export function NothingHere({ explain }: { explain?: string }) {
  const t = useTranslations();

  return (
    <Measure className="flex flex-col items-start gap-4">
      <p className="text-muted-foreground">{explain ?? t("app.notFound.explain")}</p>
      <Button nativeButton={false} render={<Link href="/tenders" prefetch={false} />}>
        {t("tenders.title")}
      </Button>
    </Measure>
  );
}
