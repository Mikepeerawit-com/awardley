"use client";

import { useState } from "react";
import Link from "next/link";
import { Popover } from "@base-ui/react/popover";
import { Ellipsis } from "lucide-react";
import { useTranslations } from "next-intl";

import { AccountSettings, menuRow, type Account } from "@/components/frame/account-settings";

/**
 * The signed-in person's name at the foot of the side menu, and what opens from it.
 *
 * A popover rather than a `menu`: a menu's children may only be commands, and two of the
 * four things in here are sets of choices that a reader changes without it closing.
 *
 * Somebody who has WeChat in Settings has the way to it here too: an Administrator's Settings
 * opens on the company's people, and this is the reader's own.
 */
export function AccountMenu({ account }: { account: Account }) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger className="hover:bg-hover aria-expanded:bg-selected rounded-control flex min-h-7 w-full min-w-0 items-center justify-between gap-2 pr-1.5 pl-2 text-left font-medium">
        <span className="min-w-0 truncate">{account.name}</span>
        <Ellipsis aria-hidden className="text-icon size-4 shrink-0" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="top" align="start" sideOffset={4} className="z-50">
          <Popover.Popup
            aria-label={t("nav.account", { name: account.name })}
            className="bg-popover text-popover-foreground shadow-raised rounded-surface max-h-[var(--available-height)] w-66 overflow-y-auto p-1"
          >
            <AccountSettings account={account} variant="menu">
              {account.hasWechat ? (
                <Link
                  href="/settings"
                  prefetch={false}
                  className={menuRow}
                  // The frame stays when the page changes, and the menu would stay open with it.
                  onClick={() => setOpen(false)}
                >
                  {t("wechat.title")}
                </Link>
              ) : null}
            </AccountSettings>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
