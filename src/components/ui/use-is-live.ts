"use client";

import { useSyncExternalStore } from "react";

/**
 * **Whether the page can answer yet.** On a slow line a form is there before its scripts are, and
 * a press in it would reach nobody. What needs them is sent by the server switched off, and this
 * says when to switch it on. In a page that is already running it is true from the first drawing.
 *
 * Switched off with `disabled` and not `aria-disabled`: only the browser is there to refuse the
 * press by then, and Enter in a field with it.
 */
export function useIsLive(): boolean {
  return useSyncExternalStore(neverChanges, () => true, () => false);
}

const neverChanges = () => () => {};
