"use client";

import { useSyncExternalStore } from "react";

let said = "";
let listeners: (() => void)[] = [];

/**
 * Says something to a screen reader that nothing left on the page would say. Emptied first,
 * because the same words twice running are no change, and a change is what is read out.
 */
export function announce(words: string) {
  put("");
  setTimeout(() => put(words), 100);
}

function put(words: string) {
  said = words;
  for (const listener of listeners) listener();
}

function listen(listener: () => void) {
  listeners.push(listener);

  return () => {
    listeners = listeners.filter((one) => one !== listener);
  };
}

/**
 * Where what was saved is said when the panel it was typed in has closed. `fixed`, so that a
 * line nobody sees does not make the window longer.
 */
export function Announcer() {
  const words = useSyncExternalStore(listen, () => said, () => "");

  return (
    <p role="status" className="sr-only !fixed">
      {words}
    </p>
  );
}
