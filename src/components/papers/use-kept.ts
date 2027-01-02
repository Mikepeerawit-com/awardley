"use client";

import { unstable_rethrow } from "next/navigation";
import { useLayoutEffect, useRef, useState } from "react";

import type { KnownDraft } from "@/lib/papers/draft";

/**
 * **Keeps what is typed on a draft**: on the way out of a field, and again before a download or
 * "Mark as sent". Every paper's form is kept this way.
 *
 * A draft counts its changes, and each save is made over the one that this form knows. Where the
 * page comes back with anything else, that is shown in place of what was typed. A page that is
 * read while a save is on its way waits for the answer, which alone tells whose draft is on it.
 */
export function useKept<T, P extends string>({
  view,
  draft,
  isSent,
  begun,
  isToBeSaved = false,
  refilled,
  typed,
  asKept,
  save,
  onKept,
  onShow,
}: {
  /** What the page was read as. Another one means that it was read again. */
  view: object;
  /** The paper on the page, or null where nobody has saved it. */
  draft: KnownDraft;
  /** It is no longer a draft, and there is nothing to keep. */
  isSent: boolean;
  /** What the page would have the form begin with. */
  begun: T;
  /** The draft is not stored as it stands here, and is saved before it goes. */
  isToBeSaved?: boolean;
  /** Asked when the page was read again: what the form is to have in place of what is typed `now`,
      if anything, where the draft is still the one it knows. */
  refilled: (now: T) => T | null;
  typed: T;
  /** What is typed, as it will be stored. */
  asKept: (typed: T) => unknown;
  save: (
    draft: KnownDraft,
    typed: T,
  ) => Promise<NonNullable<KnownDraft> | { error: P }>;
  /** What was typed is stored. */
  onKept?: () => void;
  /** Something else is on the page than was typed, and the form is to have it. */
  onShow: (terms: T, before: T) => void;
}) {
  const [problem, setProblem] = useState<P | "changed" | "failed" | null>(null);
  const asText = (terms: T) => JSON.stringify(asKept(terms));
  const stored: Kept =
    draft === null || isSent
      ? null
      : { id: draft.id, version: draft.version, terms: isToBeSaved ? "" : asText(begun) };
  // The draft as this form last knew it.
  const kept = useRef(stored);
  // The last one asked for, which may still wait for the one before it.
  const queued = useRef<{ terms: string } | null>(null);
  // Counts how often the page had other terms than the form, which then took them. A press on
  // what stood there before is not carried out on what stands there now.
  const [shownAs, setShownAs] = useState(0);
  const standsAt = useRef(0);
  // One save at a time, or the first two would each ask for a number.
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const isSaving = useRef(false);
  // A page that was read while a save had no answer yet.
  const waiting = useRef<(() => void) | null>(null);
  const typedNow = useRef(typed);

  useLayoutEffect(() => {
    typedNow.current = typed;
  }, [typed]);

  // The page was read again. What this form saved itself is on it already, with perhaps more
  // typed since. Anything else is shown as it is now: another tab's terms, or a new paper where
  // the draft is gone.
  useLayoutEffect(() => {
    if (isSent) return;
    if (isSaving.current) waiting.current = take;
    else take();

    function take() {
      const before = kept.current;
      const now = typedNow.current;
      const instead = refilled(now);
      const isAsKnown =
        stored?.id === before?.id && (stored?.version ?? 0) <= (before?.version ?? 0);

      if (isAsKnown && instead === null) return;

      const terms = isAsKnown && instead !== null ? instead : begun;

      kept.current = isAsKnown ? before && { ...before, terms: "" } : stored;
      queued.current = null;
      typedNow.current = terms;
      standsAt.current += 1;
      setShownAs(standsAt.current);
      onShow(terms, now);
    }
    // All of it is of the view, or read when it is used.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  /** Whether what was pressed for is no longer on the page, which then says so. */
  function hasMoved() {
    if (standsAt.current === shownAs) return false;

    setProblem("changed");

    return true;
  }

  /** After the save before it, `save` what is typed. Null when other terms have come before it. */
  function inTurn<R>(typed: T, save: (terms: string) => Promise<R>): Promise<R | null> {
    const turn = { terms: asText(typed) };
    const next = saving.current.then(async () => {
      try {
        if (hasMoved()) return null;

        isSaving.current = true;

        return await save(turn.terms).finally(() => {
          isSaving.current = false;
          waiting.current?.();
          waiting.current = null;
        });
      } finally {
        if (queued.current === turn) queued.current = null;
      }
    });

    queued.current = turn;
    // One that failed altogether does not hold up the ones after it.
    saving.current = next.catch(() => null);

    return next;
  }

  function keptAs({ id, version }: NonNullable<KnownDraft>, terms: string): Kept {
    kept.current = { id, version, terms };
    onKept?.();

    return kept.current;
  }

  /** The draft it is kept as, or null when it could not be. */
  async function keep(next: T = typed): Promise<KnownDraft> {
    const answer = await inTurn(next, async (terms) => {
      if (kept.current?.terms === terms) return kept.current;

      const answer = await save(known(kept.current), next).catch(() => ({
        error: "failed" as const,
      }));

      if ("error" in answer) {
        setProblem(answer.error);

        return null;
      }

      setProblem(null);

      return keptAs(answer, terms);
    });

    // Or other terms came while it was saved.
    return hasMoved() ? null : answer;
  }

  return {
    problem,
    keep,
    keepIfChanged() {
      const last = queued.current?.terms ?? (kept.current?.terms || asText(begun));

      if (last !== asText(typed)) void keep();
    },
    /** Deletes the draft that this form knows, after a save on its way. */
    async discard(
      remove: (draft: KnownDraft) => Promise<{ error?: P | "failed" }>,
    ): Promise<{ error?: P | "failed" }> {
      const answer = await inTurn(typed, () =>
        remove(known(kept.current)).catch((error: unknown) => {
          // One that leads to another page is no failure.
          unstable_rethrow(error);

          return { error: "failed" as const };
        }),
      );

      // The page may well have moved by now: what was on it is deleted.
      return answer ?? {};
    },
    /** Kept and marked as sent in one press. One that was only kept answers with its draft. */
    async send(mark: (draft: KnownDraft) => Promise<{ error?: P; draft?: KnownDraft }>) {
      await inTurn(typed, async (terms) => {
        const answer = await mark(known(kept.current)).catch(() => ({
          error: "failed" as const,
          draft: null,
        }));

        if (answer.draft) keptAs(answer.draft, terms);
        setProblem(answer.error ?? null);
      });
      hasMoved();
    },
  };
}

/** A draft as it is kept: which one, as of when, and with what on it. */
type Kept = { id: string; version: number; terms: string } | null;

const known = (kept: Kept): KnownDraft => kept && { id: kept.id, version: kept.version };
