"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { MoreTrigger, Pop } from "@/components/request/pop";

export function MemberMenu({
  name,
  disabled,
  children,
}: {
  name: string;
  disabled: boolean;
  children: ReactNode;
}) {
  const t = useTranslations("people");
  const [openedFor, setOpenedFor] = useState<boolean | null>(null);
  const label = t("more", { name });

  // Restoring somebody later must not reopen the menu that disabled them.
  if (openedFor !== null && openedFor !== disabled) setOpenedFor(null);

  return (
    <Pop
      open={openedFor === disabled}
      onOpenChange={(open) => setOpenedFor(open ? disabled : null)}
      label={label}
      trigger={<MoreTrigger label={label} />}
      className="w-64 break-words"
    >
      {children}
    </Pop>
  );
}
