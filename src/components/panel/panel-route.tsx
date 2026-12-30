"use client";

import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, type ReactNode } from "react";

import { PageOrg } from "@/components/frame/page-org";
import { useBeneath } from "@/components/panel/beneath";
import { PanelClose } from "@/components/panel/panel";
import { itemHref } from "@/components/request/opened";

/**
 * Closing a panel that has an address of its own.
 *
 * Opened from a page of the app, that page is still there underneath: closing is then Back, and
 * the reader is where they were. Opened from a reminder there is nothing to go back to, so
 * closing leads to the client request, at the item the panel was about.
 */
export function PanelRoute({
  orgId,
  children,
}: {
  /** The organisation the panel was read for. One that is loading or not there has none. */
  orgId?: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const { id, itemId } = useParams<{ id: string; itemId: string }>();
  const address = `/tenders/${id}/items/${itemId}/quote`;
  const isOver = !useBeneath()?.startsWith(address);
  const closing = useRef(false);
  const isHere = useRef(false);

  useEffect(() => {
    isHere.current = true;

    return () => {
      isHere.current = false;
    };
  }, []);

  const close = useCallback(() => {
    // Left with the browser's own Back while something was on its way. Its answer comes to a
    // panel that is gone, and must not close another one, whose address may be the very same.
    if (!isHere.current) return;

    // Closed already, by the reader while the price was being saved: Back would now leave the
    // page beneath as well.
    if (closing.current || !window.location.pathname.startsWith(address)) return;
    if (!isOver) return router.replace(itemHref(id, itemId));

    closing.current = true;
    router.back();
  }, [address, id, isOver, itemId, router]);

  return (
    <PanelClose value={close}>
      {orgId === undefined ? children : <PageOrg orgId={orgId}>{children}</PageOrg>}
    </PanelClose>
  );
}
