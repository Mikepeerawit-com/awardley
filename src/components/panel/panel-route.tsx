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
  const beneath = useBeneath();
  const closing = useRef(false);
  const openedAt = useRef<string | null>(null);

  useEffect(() => {
    // On a direct visit the page already names the panel, even if the address bar
    // is still catching up. Over another page only the address bar names it.
    openedAt.current = beneath?.startsWith(`/tenders/${id}/items/`)
      ? beneath
      : window.location.pathname;

    return () => {
      openedAt.current = null;
    };
  }, [beneath, id]);

  const close = useCallback(() => {
    // Left with the browser's own Back while something was on its way. Its answer comes to a
    // panel that is gone, and must not close another one, whose address may be the very same.
    if (openedAt.current !== window.location.pathname) return;

    // Closed already, by the reader while the price was being saved: Back would now leave the
    // page beneath as well.
    const path = window.location.pathname;
    const items = `/tenders/${id}/items`;
    const quote = `${items}/${itemId}/quote`;
    const adding = path === `${items}/add`;
    const editing = path === `${items}/${itemId}/edit`;

    if (closing.current || (!adding && !editing && !path.startsWith(quote))) return;
    closing.current = true;
    if (beneath?.startsWith(adding || editing ? path : quote)) {
      return router.replace(adding || editing ? `/tenders/${id}` : itemHref(id, itemId));
    }

    router.back();
  }, [beneath, id, itemId, router]);

  return (
    <PanelClose value={close}>
      {orgId === undefined ? children : <PageOrg orgId={orgId}>{children}</PageOrg>}
    </PanelClose>
  );
}
