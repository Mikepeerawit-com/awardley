"use client";

import { Check } from "lucide-react";
import { useTranslations } from "next-intl";
import { useActionState, useEffect, useRef, useState } from "react";

import {
  addAssigneeAction,
  removeAssigneeAction,
} from "@/app/actions/tenders";
import { menuRow } from "@/components/request/pop";
import { TenderProblemNotice } from "@/components/tenders/tender-problem";
import { whileBusy } from "@/components/ui/keeps-focus";
import { orNoAnswer } from "@/lib/lost-reply";
import type { Member } from "@/lib/org/members";
import { cn } from "@/lib/utils";

/**
 * **The people finding prices for one Item, for the Owner to pick** (ADR-0045): every
 * colleague with a tick, and a press on a name saves at once.
 *
 * Whoever is on the Item and no longer in the company is listed too, or nobody could take
 * them off it.
 */
export function PeopleBox({
  tenderId,
  itemId,
  number,
  assignees,
  members,
  readerId,
}: {
  tenderId: string;
  itemId: string;
  number: number;
  assignees: Member[];
  members: Member[];
  readerId: string;
}) {
  const t = useTranslations("tenders.request.people");
  const [saved, setSaved] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  // Opened from the Item's menu, it takes the place of the line that was pressed, and the
  // keyboard would go with that line.
  useEffect(() => {
    if (document.activeElement === document.body) box.current?.querySelector("button")?.focus();
  }, []);

  const on = new Set(assignees.map((person) => person.id));
  const known = new Set(members.map((person) => person.id));
  const people = [...members, ...assignees.filter((person) => !known.has(person.id))].sort((a, b) =>
    a.name.localeCompare(b.name),
  );

  return (
    <div ref={box} role="group" aria-label={t("title", { number })}>
      <p aria-hidden className="field-label px-3 py-1 lg:px-2">
        {t("title", { number })}
      </p>
      <ul>
        {people.map((person) => (
          <li key={person.id}>
            <Person
              tenderId={tenderId}
              itemId={itemId}
              person={person}
              on={on.has(person.id)}
              you={person.id === readerId ? t("you") : null}
              onSaved={(added) =>
                setSaved(
                  added && person.id !== readerId
                    ? t("savedAdded", { name: person.name })
                    : t("saved"),
                )
              }
            />
          </li>
        ))}
      </ul>
      <p
        role="status"
        className="field-label text-muted-foreground border-hairline-soft mt-1 border-t px-3 pt-2 pb-1 empty:hidden lg:px-2"
      >
        {saved}
      </p>
    </div>
  );
}

const add = orNoAnswer(addAssigneeAction);
const remove = orNoAnswer(removeAssigneeAction);

/** What came of a press, and after a refusal what was chosen with it. */
type Press = Awaited<ReturnType<typeof add>> & {
  chosen?: boolean;
  /** A press got no answer, so that it may be saved all the same. */
  isUnsure?: boolean;
};

function Person({
  tenderId,
  itemId,
  person,
  on,
  you,
  onSaved,
}: {
  tenderId: string;
  itemId: string;
  person: Member;
  on: boolean;
  you: string | null;
  onSaved: (added: boolean) => void;
}) {
  const [state, formAction, isPending] = useActionState(
    async (previous: Press, formData: FormData): Promise<Press> => {
      const chosen = !(previous.chosen ?? on);

      // A refused choice taken back again: that is how it is saved already. Where a press got
      // no answer nobody knows how it is saved, and the choice is sent.
      if (chosen === on && !previous.isUnsure) return {};

      const next = await (chosen ? add : remove)(previous, formData);

      if (next.error !== undefined) {
        return {
          ...next,
          chosen,
          isUnsure: previous.isUnsure || next.error === "unanswered",
        };
      }

      onSaved(chosen);

      return {};
    },
    {},
  );
  // The tick follows the press, and stays as it was chosen beside the sentence that says why
  // it could not be saved.
  const chosen = state.chosen ?? on;
  const ticked = isPending ? !chosen : chosen;

  return (
    <form action={formAction}>
      <input type="hidden" name="tenderId" value={tenderId} />
      <input type="hidden" name="itemId" value={itemId} />
      <input type="hidden" name="userId" value={person.id} />
      <button
        type="submit"
        role="checkbox"
        aria-checked={ticked}
        className={cn(menuRow, "whitespace-normal aria-disabled:text-foreground")}
        {...whileBusy(isPending)}
      >
        <Tick ticked={ticked} />
        <span className="min-w-0 break-words">{person.name}</span>
        {you === null ? null : <span className="text-ink-faint shrink-0 text-xs">{you}</span>}
      </button>
      <TenderProblemNotice error={state.error} />
    </form>
  );
}

/** The box of a tick, beside a name. The button it stands in says what it is and how it stands. */
export function Tick({ ticked }: { ticked: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-5 shrink-0 items-center justify-center rounded-[5px] border lg:size-4 lg:rounded-[4px]",
        ticked
          ? "bg-primary border-primary text-primary-foreground group-aria-readonly/tick:bg-field group-aria-readonly/tick:border-key-line group-aria-readonly/tick:text-ink-faint"
          : "border-input",
      )}
    >
      {ticked ? <Check className="size-3.5 lg:size-3" /> : null}
    </span>
  );
}
