"use client";

import type { ReactNode } from "react";
import { useSelectedLayoutSegments } from "next/navigation";

import type { Account } from "@/components/frame/account-settings";
import { Announcer } from "@/components/frame/announcer";
import { Frame } from "@/components/frame/frame";
import { FrameOrgProvider } from "@/components/frame/page-org";
import { placeOf } from "@/components/frame/places";
import { BeneathProvider } from "@/components/panel/beneath";

/**
 * {@link Frame}, told where the reader is, and beside it the panel that lies over it.
 *
 * Told by the page that is drawn and not by the address bar: a panel has an address of its
 * own, and adding a price from My work leaves the reader in My work.
 */
export function AppFrame({
  account,
  panel,
  children,
}: {
  account: Account;
  panel: ReactNode;
  children: ReactNode;
}) {
  const page = `/${useSelectedLayoutSegments().join("/")}`;

  return (
    <BeneathProvider value={page}>
      <FrameOrgProvider value={account.activeOrgId}>
        <Frame at={placeOf(page)} account={account}>
          {children}
        </Frame>
        {panel}
      </FrameOrgProvider>
      <Announcer />
    </BeneathProvider>
  );
}
