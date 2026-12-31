"use client";

import { useTranslations } from "next-intl";
import { useActionState, useEffect, useRef, useState, type ReactNode } from "react";

import { addAssigneesToUnpricedAction } from "@/app/actions/tenders";
import { Tick } from "@/components/request/people-box";
import { menuRow } from "@/components/request/pop";
import { TenderProblemNotice } from "@/components/tenders/tender-problem";
import { Button } from "@/components/ui/button";
import { useHandsOnFocus } from "@/components/ui/keeps-focus";
import { orNoAnswer, type NoAnswer } from "@/lib/lost-reply";
import type { Member } from "@/lib/org/members";
import type { TenderProblem } from "@/lib/tenders/tenders";
import { cn } from "@/lib/utils";

/**
 * **The people for every Item with no price yet, picked once** (ADR-0045). A tick only picks,
 * and the one button saves. It adds people and takes nobody off: that is in the Item's own box,
 * and so whoever is on all of these Items already is ticked here and stays so.
 *
 * The Items themselves are not posted. The server reads which they are when it saves, and the
 * sentence afterwards says what was new.
 */
export function PeopleForAll({
  tenderId,
  finders,
  members,
  readerId,
}: {
  tenderId: string;
  /** For each Item with no price yet, the ids of the people on it. */
  finders: string[][];
  members: Member[];
  readerId: string;
}) {
  const t = useTranslations("tenders.request.askAll");
  const you = useTranslations("tenders.request.people")("you");
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [saved, setSaved] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const total = finders.length;
  const people = members
    .map((person) => ({
      ...person,
      on: finders.filter((ids) => ids.includes(person.id)).length,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const picked = people.filter(({ id, on }) => on < total && ticked.has(id)).map(({ id }) => id);
  // What the press would change: an Item that has every one of them already is not asked for.
  const missing = finders.filter((ids) => picked.some((id) => !ids.includes(id))).length;
  // With nobody else in the company there is nobody to ask, as the next step says too.
  const isAlone = members.length === 1;
  const isSelf = isAlone || (picked.length === 1 && picked[0] === readerId);
  // The reader is always one of them: a list without them was not read, and says nothing about
  // who is asked already.
  const isUnread = !members.some(({ id }) => id === readerId);
  const title = t(isAlone ? "titleSelf" : "title", { count: total });

  const [state, formAction, isPending] = useActionState(
    async (previous: { error?: TenderProblem | NoAnswer }, formData: FormData) => {
      let added = { people: 0, items: 0 };
      const ask = orNoAnswer(async (before: { error?: TenderProblem }, posted: FormData) => {
        const answer = await addAssigneesToUnpricedAction(before, posted);
        added = answer.added ?? added;

        return answer;
      });

      setSaved(null);

      const next = await ask(previous, formData);

      if (next.error === undefined) {
        const sent = formData.getAll("userId").map(String);

        setTicked((before) => new Set([...before].filter((id) => !sent.includes(id))));
        setSaved(
          added.items === 0
            ? t(isAlone ? "savedNoneSelf" : "savedNone")
            : sent.length === 1 && sent[0] === readerId
              ? t("savedSelf", { items: added.items })
              : t("saved", added),
        );
      }

      return next;
    },
    {},
  );

  // Opened from the menu, it takes the place of the line that was pressed, and the keyboard
  // would go with that line.
  useEffect(() => {
    if (document.activeElement === document.body) {
      box.current?.querySelector<HTMLElement>("button, [role=alert]")?.focus();
    }
  }, []);

  // While it saves the button stays, so that what was saved is there to take the keyboard over.
  const isFull = !isPending && people.every(({ on }) => on === total);

  function toggle(id: string) {
    setSaved(null);
    setTicked((before) => {
      const after = new Set(before);
      if (!after.delete(id)) after.add(id);

      return after;
    });
  }

  return (
    <div ref={box} role="group" aria-label={title}>
      <p aria-hidden className="field-label px-3 py-1 lg:px-2">
        {title}
      </p>
      <ul>
        {people.map(({ id, name, on }) => {
          const isOnAll = on === total;

          return (
            <li key={id}>
              <button
                type="button"
                role="checkbox"
                aria-checked={isOnAll || ticked.has(id)}
                // The keyboard still reaches it, to hear it. Not `aria-disabled`, which a box
                // that is closing takes for a save on its way.
                aria-readonly={isOnAll || undefined}
                className={cn(
                  menuRow,
                  "group/tick scroll-mb-50 py-1.5 whitespace-normal aria-readonly:text-ink-faint aria-readonly:hover:bg-transparent lg:py-1",
                )}
                onClick={isOnAll ? undefined : () => toggle(id)}
              >
                <Tick ticked={isOnAll || ticked.has(id)} />
                <span className="min-w-0 flex-1 break-words">
                  {name}
                  {id === readerId ? (
                    <span className="text-ink-faint text-xs"> {you}</span>
                  ) : null}
                </span>
                <span className="text-muted-foreground group-aria-readonly/tick:text-ink-faint max-w-1/2 shrink-0 text-right text-xs">
                  {on === 0
                    ? t("onNone")
                    : isOnAll
                      ? t("onAll", { total })
                      : t("onSome", { on, total })}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <form
        action={formAction}
        // In sight under any number of people, and so is what it says of a press.
        className="border-hairline-soft bg-popover sticky bottom-0 mt-1 flex flex-col items-start gap-2 border-t px-3 pt-3 pb-2 lg:px-2 lg:pt-2 lg:pb-1"
      >
        <input type="hidden" name="tenderId" value={tenderId} />
        {picked.map((id) => (
          <input key={id} type="hidden" name="userId" value={id} />
        ))}
        {isUnread ? (
          <p role="alert" tabIndex={-1} className="text-sm">
            {t("unread")}
          </p>
        ) : isFull ? (
          <p className="text-sm">{t(isAlone ? "fullSelf" : "full", { total })}</p>
        ) : (
          <UntilFull
            next={() =>
              box.current?.querySelector<HTMLElement>("[role=status]:not(:empty)") ??
              box.current?.querySelector<HTMLElement>("button, [role=alert]")
            }
          >
            <Button
              type="submit"
              focusableWhenDisabled
              disabled={isPending}
              // The look of a button that can do nothing yet. It is not disabled: it says what
              // is missing, and the box would wait for it before it closes.
              className={
                picked.length === 0
                  ? "bg-field text-ink-faint hover:bg-field shadow-none"
                  : undefined
              }
            >
              {isPending
                ? t("asking")
                : isSelf
                  ? t("askSelf", { items: missing || total })
                  : picked.length === 0
                    ? t("askNobody", { items: total })
                    : t("ask", { people: picked.length, items: missing })}
            </Button>
          </UntilFull>
        )}
        <TenderProblemNotice
          error={
            isPending || (state.error === "nobody_picked" && picked.length > 0)
              ? undefined
              : state.error
          }
        />
        {isUnread || isFull ? null : (
          <p className="field-label">{t(isAlone ? "noteSelf" : "note")}</p>
        )}
        <p role="status" tabIndex={-1} className="field-label text-foreground empty:hidden">
          {saved}
        </p>
      </form>
    </div>
  );
}

/**
 * What stands around the button. Once everybody is on every Item the button has nothing left to
 * do and goes, and the keyboard goes on to `next`. Its own component, because the box stays.
 */
function UntilFull({
  next,
  children,
}: {
  next: () => HTMLElement | null | undefined;
  children: ReactNode;
}) {
  const ref = useHandsOnFocus<HTMLDivElement>(() => next);

  return (
    <div ref={ref} className="contents">
      {children}
    </div>
  );
}
