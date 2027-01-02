"use client";

import { useEffect, useRef, useState } from "react";

/**
 * **What is typed on a PO or a payment is not lost** by a reload, the way back or a dropped connection. It is
 * held in this tab, under a name that says whose it is and for what, until it is saved.
 */
export function useHeld<T extends object>(name: string, begun: T) {
  const [typed, setTyped] = useState(begun);
  /** What stands there now, also for an answer that was asked for some typing ago. */
  const latest = useRef(begun);
  const [isBack, setIsBack] = useState(false);

  // After the first drawing, which the server made without knowing of any of it.
  useEffect(() => {
    const held = read<T>(name);

    if (held === null) return;

    latest.current = held;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTyped(held);
    setIsBack(true);
  }, [name]);

  return {
    typed,
    /** It is from before this page was opened. */
    isBack,
    /** Given a function, it is of what is typed by then: for an answer that took a while. */
    change(fields: Partial<T> | ((now: T) => Partial<T>)) {
      const changed = fields instanceof Function ? fields(latest.current) : fields;
      const next = { ...latest.current, ...changed };

      latest.current = next;
      setTyped(next);
      attempt(() => sessionStorage.setItem(name, JSON.stringify(next)));
    },
    forget() {
      attempt(() => sessionStorage.removeItem(name));
    },
    startAgain(from: T) {
      attempt(() => sessionStorage.removeItem(name));
      latest.current = from;
      setTyped(from);
      setIsBack(false);
    },
  };
}

function read<T>(name: string): T | null {
  let held: T | null = null;

  attempt(() => {
    held = JSON.parse(sessionStorage.getItem(name) ?? "null") as T | null;
  });

  return held;
}

/** A browser may refuse to hold anything. Then the page works, and holds nothing. */
function attempt(what: () => void) {
  try {
    what();
  } catch {
    // Nothing to do about it.
  }
}
