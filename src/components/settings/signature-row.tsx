import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { pageRow } from "@/components/frame/account-settings";

/** The way to one's own signature, for somebody who has none of the company's pages. */
export function SignatureRow() {
  const t = useTranslations("papers");

  return (
    <Link
      href="/settings/papers"
      prefetch={false}
      className={`${pageRow} border-hairline-soft border-t`}
    >
      {t("picture.signature")}
      <ChevronRight aria-hidden strokeWidth={1.25} className="text-icon size-5 shrink-0" />
    </Link>
  );
}
