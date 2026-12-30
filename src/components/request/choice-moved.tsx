"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { SelectionProblemNotice } from "@/components/comparison/selection-problem";

const Moved = createContext<() => void>(() => {});

/** For the menu of a price: says on the Item that its choice was changed meanwhile. */
export const useChoiceMoved = () => useContext(Moved);

/**
 * **What an Item says above its prices when the choice to be taken back was no longer the one.**
 * Kept here because the price it was pressed on may be gone by then, and its menu with it. The
 * next press on any of the prices takes it away.
 */
export function ChoiceMoved({ children }: { children: ReactNode }) {
  const [moved, setMoved] = useState(false);
  const say = useCallback(() => setMoved(true), []);

  return (
    <Moved value={say}>
      {moved ? <Sentence /> : null}
      <div className="contents" onSubmit={() => setMoved(false)}>
        {children}
      </div>
    </Moved>
  );
}

/** Brings itself into sight: under a long list of prices the press was further down. */
function Sentence() {
  const line = useRef<HTMLDivElement>(null);

  useEffect(() => {
    line.current?.scrollIntoView?.({ block: "nearest" });
  }, []);

  return (
    <div
      ref={line}
      className="item-block scroll-mt-[calc(var(--spacing-top)+0.5rem)] scroll-mb-24 lg:scroll-my-2"
    >
      <SelectionProblemNotice error="changed" />
    </div>
  );
}
