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
 * closing leads to the client request, at the item the panel was about. A supplier's leads to the
 * supplier, and a new one's to the list.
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
  const { id, itemId, supplierId } = useParams<Params>();
  const beneath = useBeneath();
  const closing = useRef(false);
  const openedAt = useRef<string | null>(null);

  useEffect(() => {
    // On a direct visit the page already names the panel, even if the address bar
    // is still catching up. Over another page only the address bar names it.
    openedAt.current =
      beneath !== null && panelAt(beneath, { id, itemId, supplierId }) !== null
        ? beneath
        : window.location.pathname;

    return () => {
      openedAt.current = null;
    };
  }, [beneath, id, itemId, supplierId]);

  const close = useCallback(() => {
    // Left with the browser's own Back while something was on its way. Its answer comes to a
    // panel that is gone, and must not close another one, whose address may be the very same.
    if (openedAt.current !== window.location.pathname) return;

    // Closed already, by the reader while the price was being saved: Back would now leave the
    // page beneath as well.
    const panel = panelAt(window.location.pathname, { id, itemId, supplierId });

    if (closing.current || panel === null) return;
    closing.current = true;
    if (beneath?.startsWith(panel.under)) return router.replace(panel.about);

    router.back();
  }, [beneath, id, itemId, supplierId, router]);

  return (
    <PanelClose value={close}>
      {orgId === undefined ? children : <PageOrg orgId={orgId}>{children}</PageOrg>}
    </PanelClose>
  );
}

type Params = { id: string; itemId: string; supplierId: string };

/**
 * The panel at an address, or null where there is none: what its own page is called, which is
 * beneath it on a direct visit, and the page it is about.
 */
function panelAt(
  path: string,
  { id, itemId, supplierId }: Params,
): { under: string; about: string } | null {
  const items = `/tenders/${id}/items`;
  const supplier = `/suppliers/${supplierId}`;

  if (path.startsWith(`${items}/${itemId}/quote`)) {
    return { under: `${items}/${itemId}/quote`, about: itemHref(id, itemId) };
  }
  if (path === `${items}/add` || path === `${items}/${itemId}/edit`) {
    return { under: path, about: `/tenders/${id}` };
  }
  if (path === "/suppliers/new") return { under: path, about: "/suppliers" };
  if (path === `${supplier}/edit`) return { under: path, about: supplier };

  return null;
}
