"use client";

import { createContext, useContext } from "react";

/**
 * The address of the page a panel lies over. The address bar has the panel's own, so whoever
 * needs the page's asks here: the menu, for which place is marked, and the panel, for whether
 * the client request it is about can be seen behind it.
 */
const Beneath = createContext<string | null>(null);

export const BeneathProvider = Beneath.Provider;

export function useBeneath(): string | null {
  return useContext(Beneath);
}
