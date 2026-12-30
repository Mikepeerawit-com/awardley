import { useTranslations } from "next-intl";

import { Screen } from "@/components/screen";
import { NothingHere } from "@/components/ui/nothing-here";

/**
 * What stands in for a page that is not there, inside the frame: a client request that was
 * removed, or a page of Settings this reader does not have. It never says which, because a
 * page saying "you may not see this" also says that this exists.
 */
export default function NotFound() {
  const t = useTranslations("app.notFound");

  return (
    <Screen top={{ kind: "title", title: t("title"), mark: true }}>
      <NothingHere />
    </Screen>
  );
}
