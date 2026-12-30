"use client";

import { ChevronDown } from "lucide-react";
import { useCallback, useState, type ReactNode } from "react";

import { useOpened } from "@/components/request/opened";
import { KeyFace } from "@/components/request/keys";
import { Unfold } from "@/components/ui/unfolds";
import { cn } from "@/lib/utils";

/**
 * **One Item: its row, and what is under it once it is opened** (ADR-0045).
 *
 * The whole row is the press, by the button on its name whose hit area is the row. Whatever
 * else can be pressed in it stands above that area. What the Item holds is drawn once it is
 * opened: 200 Items are 200 rows, not 200 comparisons. Folded again it is hidden and not taken
 * away, because a price typed in it may still be on its way to being saved, or refused.
 */
export function ItemRow({
  itemId,
  number,
  name,
  cells,
  rowKey,
  openKey,
  menu,
  children,
}: {
  itemId: string;
  number: number;
  name: string;
  cells: ReactNode;
  /** A key that does its own thing, open or not. */
  rowKey?: ReactNode;
  /** The words of a key that opens the Item: gone once it is open. */
  openKey?: string;
  menu: ReactNode;
  children: ReactNode;
}) {
  const { isOpen, toggle, open: openItem } = useOpened();
  const open = isOpen(itemId);
  const [drawn, setDrawn] = useState(open);
  const unfold = useCallback(() => openItem(itemId), [openItem, itemId]);
  const panelId = `item-prices-${itemId}`;

  if (open && !drawn) setDrawn(true);

  return (
    <li id={`item-${itemId}`} className="item group/item relative scroll-mt-14 lg:scroll-mt-2">
      <div className="item-row lg:hover:bg-hover relative" data-open={open || undefined}>
        <ChevronDown aria-hidden className={cn("c-arrow text-icon size-4", !open && "-rotate-90")} />
        <span className="c-no text-ink-faint text-xs tabular-nums">{number}</span>
        <h3 className="c-name min-w-0 text-sm leading-5 font-medium break-words lg:py-1 lg:pr-[var(--air)] lg:leading-4">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={drawn ? panelId : undefined}
            className="max-w-full text-left break-words after:absolute after:inset-0"
            onClick={() => toggle(itemId)}
          >
            {name}
          </button>
        </h3>
        {cells}
        {rowKey ??
          (openKey === undefined || open ? null : (
            <span className="c-key pointer-events-none flex justify-end">
              <KeyFace>{openKey}</KeyFace>
            </span>
          ))}
        <div
          className={cn(
            "c-more lg:opacity-0 lg:group-focus-within/item:opacity-100 lg:group-hover/item:opacity-100 lg:has-[[aria-expanded=true]]:opacity-100",
            open ? "lg:opacity-100" : "max-lg:hidden",
          )}
        >
          {menu}
        </div>
      </div>
      {drawn ? (
        <div id={panelId} className="item-prices" hidden={!open}>
          <Unfold value={unfold}>{children}</Unfold>
        </div>
      ) : null}
    </li>
  );
}
