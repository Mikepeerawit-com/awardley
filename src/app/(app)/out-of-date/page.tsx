import { useTranslations } from "next-intl";

import { Screen } from "@/components/screen";
import { NothingHere } from "@/components/ui/nothing-here";

/** Where a save ends that came from a page of an earlier version (`postedShownOrg`). */
export default function OutOfDatePage() {
  const t = useTranslations("app.outOfDate");

  return (
    <Screen top={{ kind: "title", title: t("title"), mark: true }}>
      <NothingHere explain={t("explain")} />
    </Screen>
  );
}
