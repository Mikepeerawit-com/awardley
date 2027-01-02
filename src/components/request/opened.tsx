"use client";

import Link from "next/link";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ComponentProps,
  type MouseEvent,
  type ReactNode,
} from "react";

import { everyItem } from "@/components/tenders/request-step";
import { Button } from "@/components/ui/button";

/**
 * **Which Items stand open, and whose people are being picked**, in one place for the whole
 * page, because the next step's button is in the head and what it opens is further down, or in the
 * top line.
 *
 * The address says where to start (`?item=`, `?people=`), so a link from the work list
 * arrives at the open Item with nothing to press. From there on it is the reader's: nothing
 * opens or folds by itself when a choice is saved. Only a refusal opens the Item it is about.
 */
type Opened = {
  isOpen: (itemId: string) => boolean;
  toggle: (itemId: string) => void;
  open: (itemId: string) => void;
  /** The Item whose people are being picked, or {@link everyItem} for all with no price yet. */
  people: string | null;
  setPeople: (itemId: string | null) => void;
};

const Context = createContext<Opened | null>(null);

export function OpenedItems({
  item,
  people: asked,
  children,
}: {
  item: string | null;
  people: string | null;
  children: ReactNode;
}) {
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set(item ? [item] : []));
  const [people, setPeople] = useState(asked);
  const open = useCallback(
    (itemId: string) => setOpened((before) => new Set(before).add(itemId)),
    [],
  );

  // The page is streamed, so a browser looks for the row the address names before that row has
  // arrived, and gives up. It is looked for again once it has.
  useEffect(() => {
    const row = asked ?? item;

    if (row !== null && window.location.hash === `#item-${row}`) show(row, asked !== null);
  }, [asked, item]);

  const value = useMemo<Opened>(
    () => ({
      isOpen: (itemId) => opened.has(itemId),
      toggle: (itemId) =>
        setOpened((before) => {
          const after = new Set(before);
          if (!after.delete(itemId)) after.add(itemId);

          return after;
        }),
      open,
      people,
      setPeople,
    }),
    [opened, open, people],
  );

  return <Context value={value}>{children}</Context>;
}

export function useOpened(): Opened {
  const opened = useContext(Context);

  if (opened === null) throw new Error("useOpened outside OpenedItems");

  return opened;
}

/** The address that opens an Item, or its people, on arrival. */
export function itemHref(tenderId: string, itemId: string, what: "item" | "people" = "item") {
  return `/tenders/${tenderId}?${what}=${itemId}#item-${itemId}`;
}

/**
 * The next step's button when the step is done further down this same page: it opens the Item
 * there and brings it into view. A link all the same, so it also works opened in a new tab,
 * and before the page can answer a press.
 */
export function GoToItem({
  tenderId,
  itemId,
  what = "item",
  children,
  ...button
}: {
  tenderId: string;
  itemId: string;
  what?: "item" | "people";
  children: ReactNode;
} & Pick<ComponentProps<typeof Button>, "variant" | "size" | "className" | "aria-label">) {
  const { open, setPeople } = useOpened();

  function go(event: MouseEvent) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;

    event.preventDefault();
    if (what === "people") setPeople(itemId);
    else open(itemId);

    // After the Item has been drawn open, so the page stops where the prices are.
    requestAnimationFrame(() => {
      const row = show(itemId, what === "people");

      if (what === "item") row?.querySelector<HTMLElement>("[aria-expanded]")?.focus();
    });
  }

  return (
    <Button
      nativeButton={false}
      render={<Link href={itemHref(tenderId, itemId, what)} prefetch={false} onClick={go} />}
      {...button}
    >
      {children}
    </Button>
  );
}

/**
 * The next step's button where several Items have no price: it opens the one box for all of
 * them, which stands under the next step and belongs to the page's "···". A link for the same
 * reasons as {@link GoToItem}, and it steps back while the box has the filled button.
 */
export function AskForEveryItem({ tenderId, children }: { tenderId: string; children: ReactNode }) {
  const { people, setPeople } = useOpened();

  function open(event: MouseEvent) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;

    event.preventDefault();
    setPeople(everyItem);
  }

  return (
    <Button
      nativeButton={false}
      variant={people === everyItem ? "outline" : "default"}
      render={
        <Link href={`/tenders/${tenderId}?people=${everyItem}`} prefetch={false} onClick={open} />
      }
    >
      {children}
    </Button>
  );
}

/** The row at the top of the page, or half-way down it where a box opens beside it. */
function show(itemId: string, beside: boolean): HTMLElement | null {
  const row = document.getElementById(`item-${itemId}`);

  row?.scrollIntoView({ block: beside ? "center" : "start" });

  return row;
}
