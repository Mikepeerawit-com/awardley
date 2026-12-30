import { useTranslations } from "next-intl";

import { AuthScreen } from "@/components/auth/auth-screen";
import { NothingHere } from "@/components/ui/nothing-here";

/**
 * An address this app has never had. It matches no route, so no layout behind the login is
 * drawn round it and nobody has asked who is looking.
 */
export default function NotFound() {
  const t = useTranslations("app.notFound");

  return (
    <AuthScreen title={t("title")} languageSwitcher={false}>
      <NothingHere />
    </AuthScreen>
  );
}
