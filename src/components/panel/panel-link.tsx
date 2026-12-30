"use client";

import Link from "next/link";
import type { ComponentProps } from "react";

import { rememberOpener } from "@/components/panel/opener";

/**
 * A link that opens a panel over the page it stands on. The page does not move, and the
 * keyboard comes back to this link when the panel closes, or to `opener` (an id) where the
 * link stands in a menu that is gone by then.
 */
export function PanelLink({
  opener,
  onClick,
  ...link
}: { opener?: string } & Omit<ComponentProps<typeof Link>, "prefetch" | "scroll">) {
  return (
    <Link
      {...link}
      prefetch={false}
      scroll={false}
      onClick={(event) => {
        rememberOpener(opener ?? event.currentTarget);
        onClick?.(event);
      }}
    />
  );
}
