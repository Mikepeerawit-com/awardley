"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useTransition } from "react";

import { Button } from "@/components/ui/button";

/** Said where the orders of a request could not all be read, so that none seems to be missing. */
export function ReadAgain() {
  const t = useTranslations();
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  return (
    <div className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm lg:px-12">
      <p role="alert" className="text-destructive">
        {t("purchaseOrder.unread")}
      </p>
      <Button
        variant="outline"
        focusableWhenDisabled
        disabled={isPending}
        onClick={() => startTransition(() => router.refresh())}
      >
        {t("app.error.retry")}
      </Button>
    </div>
  );
}
