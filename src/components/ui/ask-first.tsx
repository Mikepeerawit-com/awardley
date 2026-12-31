"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { useHandsOnFocus } from "@/components/ui/keeps-focus";
import { cn } from "@/lib/utils";

/**
 * Whether something is being asked about, and what it was about when it was asked.
 *
 * **`about` is what the question says.** Once a refresh changes that the question is shut, and
 * nobody agrees to something they have not read.
 *
 * `overtaken` is the refusal that says so, where the server looks again. Once the page has what is
 * so now, the question stands there anew by itself, once for each such refusal.
 */
export function useAsking(about: string, startsOpen = false, overtaken: object | null = null) {
  const [asked, setAsked] = useState<string | null>(startsOpen ? about : null);
  const [askedAnew, setAskedAnew] = useState<object | null>(null);

  if (overtaken !== null && overtaken !== askedAnew && asked !== about) {
    setAskedAnew(overtaken);
    setAsked(about);
  }

  /** The button that asks, which has the keyboard again once the question is gone. */
  const opener = useRef<HTMLButtonElement>(null);

  return {
    isAsking: asked === about,
    /** Asked by an answer that came, and not by a press. */
    isLate: overtaken !== null && overtaken === askedAnew,
    ask: () => setAsked(about),
    keep: () => {
      setAsked(null);
      setAskedAnew(overtaken);
    },
    opener,
    back: () => opener.current,
  };
}

/**
 * **The one way the app asks before something is lost or sent** (ADR-0045): what is about to
 * happen, what it costs, the button that does it and the one that costs nothing. It stands
 * where the press was made, and the refusal is read beside it.
 *
 * Several can stand open at once, so for a screen reader the answers belong to their question.
 *
 * It draws no form. The answer submits the form around it, or calls `onConfirm`.
 */
export function Question({
  ask,
  says = [],
  confirm,
  pending,
  isPending,
  keep,
  onKeep,
  onConfirm,
  back,
  problem,
  variant = "destructive",
  takesKeyboard = true,
  isLate = false,
  className,
}: {
  ask: string;
  /** What goes with it, or who is told: a sentence each. */
  says?: string[];
  confirm: string;
  pending: string;
  isPending: boolean;
  keep: string;
  onKeep: () => void;
  onConfirm?: () => void;
  /** Where the keyboard goes on from once the question is gone. */
  back?: () => HTMLElement | null | undefined;
  problem?: ReactNode;
  variant?: "destructive" | "outline";
  /** Not from somebody who is still going through a list with the arrow keys. */
  takesKeyboard?: boolean;
  /** Opened by an answer that came and not by a press. Somebody may be typing elsewhere by then. */
  isLate?: boolean;
  className?: string;
}) {
  const box = useHandsOnFocus<HTMLDivElement>(() => () => back?.());

  const question = useId();
  const safe = useRef<HTMLButtonElement>(null);
  const before = useRef<boolean>(undefined);

  // The control pressed is often gone, and the keyboard goes on from the answer that costs
  // nothing: when the question opens, and again when it was refused. Never out of another field
  // that somebody went to while they waited.
  useLayoutEffect(() => {
    const was = before.current;

    before.current = isPending;
    if (isPending || was === isPending) return;

    const isOpening = was === undefined;
    const at = document.activeElement;
    const around = isOpening ? box.current?.closest("form") : box.current;
    const isFree = at === null || at === document.body || around?.contains(at);

    if (isOpening ? takesKeyboard && (!isLate || isFree) : isFree) safe.current?.focus();
  }, [box, isPending, isLate, takesKeyboard]);

  // In braces: the newest browsers answer this call with a promise, which an effect may not return.
  useEffect(() => {
    box.current?.scrollIntoView?.({ block: "nearest" });
  }, [box]);

  return (
    <div
      ref={box}
      role="group"
      aria-labelledby={question}
      className={cn("flex min-w-0 flex-col gap-3 text-sm", className)}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || isPending) return;

        // Said to be dealt with, so that a panel around it stays open.
        event.preventDefault();
        onKeep();
      }}
    >
      <p role="alert" className="flex min-w-0 flex-col gap-1 break-words">
        <span id={question} className="font-medium">
          {ask}
        </span>
        {says.map((sentence) => (
          <span key={sentence} className="text-muted-foreground">
            {sentence}
          </span>
        ))}
      </p>
      {problem}
      <div className="flex flex-wrap gap-2">
        <Button
          type={onConfirm ? "button" : "submit"}
          data-answer
          aria-describedby={question}
          variant={variant}
          className="min-w-11 lg:min-w-7"
          focusableWhenDisabled
          disabled={isPending}
          onClick={(event) => {
            if (isSecondHalf(event)) event.preventDefault();
            else onConfirm?.();
          }}
        >
          {isPending ? pending : confirm}
        </Button>
        {isPending ? null : (
          <Button
            ref={safe}
            aria-describedby={question}
            type="button"
            variant="outline"
            className="min-w-11 lg:min-w-7"
            onClick={(event) => {
              if (!isSecondHalf(event)) onKeep();
            }}
          >
            {keep}
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * The second half of a double-click lands on whatever has just been drawn under the pointer.
 * That is still the press that asked, and not an answer.
 */
function isSecondHalf(event: MouseEvent) {
  return event.detail > 1;
}
