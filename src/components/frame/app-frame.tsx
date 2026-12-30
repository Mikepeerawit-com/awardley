"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";

import type { Account } from "@/components/frame/account-settings";
import { Frame } from "@/components/frame/frame";
import { placeOf } from "@/components/frame/places";

/** {@link Frame}, told by the address bar where the reader is. */
export function AppFrame({ account, children }: { account: Account; children: ReactNode }) {
  return (
    <Frame at={placeOf(usePathname())} account={account}>
      {children}
    </Frame>
  );
}
