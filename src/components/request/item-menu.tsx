"use client";

import { PanelLink } from "@/components/panel/panel-link";
import { useTranslations } from "next-intl";
import { useState } from "react";

import {
  addAssigneeAction,
  removeAssigneeAction,
} from "@/app/actions/tenders";
import { useOpened } from "@/components/request/opened";
import { PeopleBox } from "@/components/request/people-box";
import { MoreTrigger, Pop, menuRow, useMenuAction } from "@/components/request/pop";
import { TenderProblemNotice } from "@/components/tenders/tender-problem";
import { whileBusy } from "@/components/ui/keeps-focus";
import type { Member } from "@/lib/org/members";
import { cn } from "@/lib/utils";

/**
 * **What can be done with one Item**, behind its "···": who finds prices for it, and the way
 * to the Item's own form.
 *
 * The Owner picks anybody; a colleague puts themselves on the Item or takes themselves off
 * it, which is all ADR-0020 leaves them. Removing an Item is not a line here: it costs every
 * price found for it and the app does not ask first, so it stays on the Item's form, one
 * step further in.
 */
export function ItemMenu({
  tenderId,
  itemId,
  number,
  assignees,
  members,
  readerId,
  isOwner,
}: {
  tenderId: string;
  itemId: string;
  number: number;
  assignees: Member[];
  members: Member[];
  readerId: string;
  isOwner: boolean;
}) {
  const t = useTranslations("tenders.request");
  const words = useTranslations("tenders.assignees");
  const { people, setPeople } = useOpened();
  const [menu, setMenu] = useState(false);
  const picking = isOwner && people === itemId;
  const isFinder = assignees.some((person) => person.id === readerId);

  return (
    <Pop
      open={menu || picking}
      onOpenChange={(open) => {
        setMenu(open);
        if (!open && picking) setPeople(null);
      }}
      label={t(picking ? "people.title" : "moreItem", { number })}
      trigger={<MoreTrigger id={`item-menu-${itemId}`} label={t("moreItem", { number })} />}
      // Under the names it is about, where the screen is wide enough to show them.
      anchor={picking ? () => document.getElementById(`people-${itemId}`) : undefined}
      align={picking ? "start" : "end"}
      sheet={picking}
      className={picking ? "min-w-62 lg:max-w-90" : undefined}
    >
      {picking ? (
        <PeopleBox
          tenderId={tenderId}
          itemId={itemId}
          number={number}
          assignees={assignees}
          members={members}
          readerId={readerId}
        />
      ) : (
        <>
          {isOwner ? (
            <button
              type="button"
              className={menuRow}
              onClick={() => {
                setPeople(itemId);
                setMenu(false);
              }}
            >
              {words("title")}
            </button>
          ) : (
            <Myself
              tenderId={tenderId}
              itemId={itemId}
              readerId={readerId}
              isFinder={isFinder}
              onSaved={() => setMenu(false)}
            />
          )}
          <PanelLink
            href={`/tenders/${tenderId}/items/${itemId}/edit`}
            opener={`item-menu-${itemId}`}
            onClick={() => setMenu(false)}
            className={menuRow}
          >
            {t("editItem")}
          </PanelLink>
        </>
      )}
    </Pop>
  );
}

function Myself({
  tenderId,
  itemId,
  readerId,
  isFinder,
  onSaved,
}: {
  tenderId: string;
  itemId: string;
  readerId: string;
  isFinder: boolean;
  onSaved: () => void;
}) {
  const t = useTranslations("tenders.assignees");
  const [state, formAction, isPending] = useMenuAction(
    isFinder ? removeAssigneeAction : addAssigneeAction,
    onSaved,
  );

  return (
    <form action={formAction}>
      <input type="hidden" name="tenderId" value={tenderId} />
      <input type="hidden" name="itemId" value={itemId} />
      <input type="hidden" name="userId" value={readerId} />
      <button type="submit" className={menuRow} {...whileBusy(isPending)}>
        {isFinder ? t(isPending ? "removingMe" : "removeMe") : t(isPending ? "addingMe" : "addMe")}
      </button>
      <TenderProblemNotice error={state.error} />
    </form>
  );
}

/**
 * The names in the row, which open the same list for the Owner. On a phone (`phone`) they do
 * once the Item is open, and until then a press on them opens the Item like the rest of its row.
 */
export function PeopleKey({
  itemId,
  title,
  phone = false,
  children,
}: {
  itemId: string;
  title: string;
  phone?: boolean;
  children: React.ReactNode;
}) {
  const { isOpen, setPeople } = useOpened();

  if (phone && !isOpen(itemId)) return children;

  return (
    <button
      type="button"
      id={phone ? undefined : `people-${itemId}`}
      aria-haspopup="dialog"
      className={cn(
        "hover:text-foreground relative max-w-full rounded-[4px] py-1 text-left break-words lg:leading-4",
        // As small as the words to look at, and 44px to press.
        phone &&
          "underline underline-offset-2 after:absolute after:-inset-y-2 after:left-1/2 after:w-[max(100%,44px)] after:-translate-x-1/2",
      )}
      onClick={() => setPeople(itemId)}
    >
      <span className="sr-only">
        {title}
        {": "}
      </span>
      {children}
    </button>
  );
}
