"use client";

import { createContext, useContext, useEffect, useLayoutEffect, type ReactNode } from "react";

const FrameOrg = createContext<string | null>(null);

/** Which organisation the frame was read for: the one the menu names. */
export const FrameOrgProvider = FrameOrg.Provider;

/** The organisation the menu names. Null without a frame, where there is no menu to agree with. */
export function useShownOrgId(): string | null {
  return useContext(FrameOrg);
}

/**
 * **A page is of the organisation that the frame round it names.** Goes round what a page draws,
 * with the organisation it was read for.
 *
 * The frame is read once and stays while the reader goes from page to page; each page is read
 * when it is opened. An organisation switched on another device in between is then in the page
 * and not in the frame, so what is saved would not go where the menu says. The page is loaded
 * whole, and until it is there nothing on it can be pressed or typed in, so nothing typed goes.
 * Nor in what stands outside it in the document, as an open menu or picker does.
 *
 * Once, and never round and round: a whole load reads the frame and the page in one request,
 * and one request has one answer (`currentUser`). Drawn without a frame, it does nothing.
 */
export function PageOrg({ orgId, children }: { orgId: string; children: ReactNode }) {
  const frame = useContext(FrameOrg);
  const isAnother = frame !== null && frame !== orgId;

  useLayoutEffect(() => {
    if (!isAnother) return;

    document.body.toggleAttribute("inert", true);

    return () => {
      document.body.toggleAttribute("inert", false);
    };
  }, [isAnother]);

  useEffect(() => {
    if (isAnother) window.location.reload();
  }, [isAnother]);

  return (
    <div className="contents" inert={isAnother}>
      {children}
    </div>
  );
}
