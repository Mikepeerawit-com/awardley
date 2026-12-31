"use client";

import { useActionState } from "react";
import { useFormatter, useTranslations } from "next-intl";

import {
  addTenderItemsAction,
  removeTenderItemAction,
  updateTenderItemAction,
  type TenderFormState,
} from "@/app/actions/tenders";
import { AssigneeControls } from "@/components/tenders/assignee-controls";
import { ItemListBox } from "@/components/tenders/item-list-box";
import { SaveLabel } from "@/components/tenders/save-label";
import { TenderItemInputs } from "@/components/tenders/tender-item-fields";
import { TenderProblemNotice } from "@/components/tenders/tender-problem";
import { useItemList } from "@/components/tenders/use-item-list";
import { useListSave } from "@/components/tenders/use-list-save";
import { Question, useAsking } from "@/components/ui/ask-first";
import { Button } from "@/components/ui/button";
import { Fold } from "@/components/ui/fold";
import type { Member } from "@/lib/org/members";
import { orNoAnswer } from "@/lib/lost-reply";
import type { PricesFrom } from "@/lib/tenders/goes-with-item";
import { lossesMark } from "@/lib/tenders/losses";
import { itemAsSubmitted } from "@/lib/tenders/tender-form";
import type { TenderItem } from "@/lib/tenders/tenders";

const initialState: TenderFormState = {};

/**
 * Whether the last submit came back refused.
 *
 * Either half is enough: a refusal always carries a reason, and the update paths also
 * carry the typing back so the inputs can be restored from it. Written once because both
 * forms below ask the question and an Item's own form asks it of two actions.
 */
function wasRefused(state: { error?: unknown; submitted?: unknown }): boolean {
  return state.error !== undefined || state.submitted !== undefined;
}

/**
 * One existing Item, **behind a fold summarised by its product name**: open it, save its
 * edits, or take it off the Tender.
 *
 * **Why it folds at all** is ADR-0031: the act on this surface is correcting one thing
 * you already know is wrong, so three open forms put two forms nobody came for in front
 * of the one they did. The summary *adds* information rather than hiding it — three
 * identical unlabelled bordered boxes become three product names, which is how the
 * Reference Image gallery on this same screen already labels an Item.
 *
 * **The summary carries the product name and nothing else.** Not a completeness mark:
 * `updateTenderItem` gates this path as `addTenderItems` gates the other, so a saved Item
 * always has a name, a unit and a positive quantity and nothing half-finished can hide
 * behind a tidy bar. Not the quantity either — {@link Fold}'s count slot means *how many
 * things are in there*, and a quantity in it would read as the number of things behind
 * the fold.
 *
 * **Openness is derived on every render and never remembered**, the posture {@link Fold}
 * already takes. Two things derive it, and nothing else may: a submit
 * this Item's server refused, which brings it back open with what was typed still in it,
 * and `defaultOpen` for the case the page knows about and this component does not — a
 * Tender with one Item on it. A fold the reader opened by hand survives a save that
 * succeeds untouched, because React writes `open` only when its own value for it changes
 * and that value did not.
 *
 * **A refused *remove* opens it too**, which the save's refusal makes obvious only once
 * you notice the notice is inside the panel: the last Item on a Tender cannot go, and a
 * bar that stayed shut would swallow the sentence saying so.
 *
 * **Two forms, one row of buttons.** Saving an Item and removing it are separate server
 * actions and so are separate `<form>`s — a submit cannot post to two of them — but they
 * were also two stacked rows, 12px apart, with the destructive one directly under the
 * one pressed every time. They share a row now, Save at the leading edge and Remove at
 * the trailing one, which takes 56px off each Item card *and* puts the width of the card
 * between the two targets rather than a finger's width.
 *
 * `form={...}` is what makes that possible: a submit button may sit outside the form it
 * posts, addressed by id. The save's button lives below its form in a row of its own.
 * The ids are built from the Item's, because this screen draws one of these per Item.
 *
 * **Removing asks first** (ADR-0045), under that row and over the width of the card, and says
 * what goes with the Item. The form that removes it is the question's, and sends along what the
 * question said: where something else would go by now nothing is removed, and it is asked anew.
 */
export function EditTenderItemForm({
  tenderId,
  item,
  members,
  callerId,
  isOwner,
  prices = [],
  pictureCount = 0,
  removable,
  defaultOpen = false,
}: {
  tenderId: string;
  item: TenderItem;
  /** The org's members, for this Item's assignee picker — see the block below. */
  members: Member[];
  callerId: string;
  isOwner: boolean;
  /**
   * The prices on it that this reader may know of: every one for the Owner, their own for
   * anybody else. Null when they could not be read.
   */
  prices?: PricesFrom[] | null;
  /** How many of the client's pictures are of it. They stay. */
  pictureCount?: number;
  removable: boolean;
  /**
   * **The one Item of a one-Item Tender**, which is the case the page can see and this
   * component cannot: a fold over a list of one is a bar with nothing to choose between,
   * and it puts a tap in front of the only editable thing on the screen. Derived from the
   * Item count rather than remembered, exactly as `removable` is derived from the same
   * count for the same reason.
   *
   * It is also the shared screen record's way in, for the reason
   * {@link AddTenderItemsForm}'s own `defaultOpen` states in full. A refused submit opens
   * the fold regardless of it.
   */
  defaultOpen?: boolean;
}) {
  const t = useTranslations("tenders");
  const [state, formAction, isPending] = useActionState(
    updateTenderItemAction,
    initialState,
  );
  const [removeState, removeAction, isRemoving] = useActionState(
    orNoAnswer(removeTenderItemAction),
    {},
  );
  const words = useTranslations("ask");
  const losses = [
    ...usePricesGoing(prices, { callerId, isOwner }),
    ...(pictureCount > 0 ? [t("item.picturesStay", { count: pictureCount })] : []),
    words("undone"),
  ];
  const { isAsking, isLate, ask, keep, opener, back } = useAsking(
    [item.productName, ...losses].join("\n"),
    false,
    removeState.error === "losses_changed" ? removeState : null,
  );

  const saveId = `save-item-${item.id}`;

  // Either action having been refused. Both say so inside the panel, so both have to
  // open it — the sentence explaining that the last Item on a Tender cannot go is no use
  // behind a shut bar.
  const refused = wasRefused(state) || wasRefused(removeState);

  return (
    // No surface of its own: `Fold` already draws the card this form used to draw for
    // itself, and its panel already spends the padding.
    <Fold
      // What "Edit item" on the client request's page leads to.
      id={`edit-item-${item.id}`}
      level={3}
      title={item.productName}
      defaultOpen={defaultOpen || refused}
    >
      <div className="flex flex-col gap-field">
        <form id={saveId} action={formAction} className="flex flex-col gap-field">
          <input type="hidden" name="tenderId" value={tenderId} />
          <input type="hidden" name="itemId" value={item.id} />

          <TenderProblemNotice error={state.error} />
          {/* What the last submit was refused for, if it was — otherwise the Item as it
              is saved. React restores the inputs from these on every submit. */}
          <TenderItemInputs
            domId={`item-${item.id}`}
            defaults={state.submitted?.items?.[0] ?? itemAsSubmitted(item)}
          />
        </form>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button
            type="submit"
            form={saveId}
            variant="outline"
            disabled={isPending}
          >
            {isPending ? t("form.saving") : t("form.save")}
          </Button>

          {removable && !isAsking ? (
            <Button
              ref={opener}
              data-remove
              type="button"
              variant="destructive"
              focusableWhenDisabled
              disabled={isRemoving}
              onClick={ask}
            >
              {isRemoving ? t("item.removing") : t("item.remove")}
            </Button>
          ) : null}
        </div>

        {!removable ? null : isAsking ? (
          <form action={removeAction}>
            <input type="hidden" name="tenderId" value={tenderId} />
            <input type="hidden" name="itemId" value={item.id} />
            <input
              type="hidden"
              name="named"
              value={lossesMark(item.productName, prices, pictureCount)}
            />
            <Question
              ask={t("item.removePrompt", { item: item.productName })}
              says={losses}
              confirm={words("remove")}
              pending={t("item.removing")}
              isPending={isRemoving}
              keep={words("keep")}
              onKeep={keep}
              back={back}
              isLate={isLate}
              problem={<TenderProblemNotice error={removeState.error} />}
            />
          </form>
        ) : (
          <TenderProblemNotice error={removeState.error} />
        )}

        {/* This Item's Assignees, inside its own panel (ADR-0033, ADR-0031): the
            per-Item control lands where the reader already is when editing the Item.
            `AssigneeControls` brings its own `<form>`s, so it sits beside the two
            above rather than inside either — a nested form is not HTML. */}
        <div className="flex flex-col gap-label">
          <h4 className="type-subhead min-w-0 break-words">{t("assignees.title")}</h4>
          <AssigneeControls
            tenderId={tenderId}
            itemId={item.id}
            itemName={item.productName}
            assignees={item.assignees}
            members={members}
            callerId={callerId}
            isOwner={isOwner}
          />
        </div>
      </div>
    </Fold>
  );
}

/** What is said of the prices that go with an Item, a sentence each. */
function usePricesGoing(
  prices: PricesFrom[] | null,
  { callerId, isOwner }: { callerId: string; isOwner: boolean },
): string[] {
  const t = useTranslations("tenders.item");
  const format = useFormatter();

  // Only the Owner is told that there may be some: from anybody else it would be a hint.
  if (prices === null) return isOwner ? [t("pricesUnread")] : [];

  const [first] = prices;

  if (first === undefined) return [];

  const yours = prices.filter(({ userId }) => userId === callerId);
  const others = prices.filter(({ userId }) => userId !== callerId);
  const going =
    prices.length > 1
      ? t("pricesGo", {
          count: prices.reduce((sum, { count }) => sum + count, 0),
          list: format.list([
            ...others.map(({ name, count }) => t("pricesFrom", { name, count })),
            ...yours.map(({ count }) => t("pricesFromYou", { count })),
          ]),
        })
      : yours.length > 0
        ? t("yourPricesGo", { count: first.count })
        : t("pricesOfOneGo", { name: first.name, count: first.count });

  return prices.some(({ hasPhotos }) => hasPhotos) ? [going, t("photosGo")] : [going];
}

/**
 * More Items for a Tender that already exists, from the same box a new one is recorded
 * with, shut until it is asked for (ADR-0031). A refused add reopens the fold, and the save
 * that follows shuts it, so how many were added is said outside it.
 */
export function AddTenderItemsForm({
  tenderId,
  takenCodes,
  defaultOpen = false,
  initialText,
}: {
  tenderId: string;
  /** The Tender's Material Codes, so that a line repeating one is marked before saving. */
  takenCodes: string[];
  /** For the shared screen record: the `layout` guards cannot see into a shut fold. */
  defaultOpen?: boolean;
  /** Likewise, a list already read. */
  initialText?: string;
}) {
  const t = useTranslations("tenders");
  const list = useItemList({ takenCodes, initialText });
  const { state, save, isPending, focusedAtSave } = useListSave(
    addTenderItemsAction,
    list,
    "connection_lost_adding",
  );
  const waiting =
    list.lines.length === 0
      ? "empty"
      : list.markedCount > 0
        ? "lines"
        : list.tooLong
          ? "too_long"
          : null;
  const waitingId = `add-items-waiting-${tenderId}`;
  const addLabel =
    list.lines.length === 0 ? t("item.add") : t("list.add", { count: list.lines.length });

  return (
    <div className="flex min-w-0 flex-col gap-label">
      <Fold level={3} title={t("item.add")} defaultOpen={defaultOpen || wasRefused(state)}>
        <form
          className="flex min-w-0 flex-col gap-field"
          onSubmit={(event) => {
            event.preventDefault();

            if (waiting === null && !isPending) save({ tenderId });
          }}
        >
          <ItemListBox
            list={list}
            domId={`add-items-${tenderId}`}
            saving={isPending}
            focusedAtSave={focusedAtSave}
          />
          <TenderProblemNotice error={state.error} />

          {list.showBox ? null : (
            <div className="flex min-w-0 flex-col items-start gap-label">
              {waiting !== null ? (
                <p id={waitingId} className="type-quiet">
                  {waiting === "too_long"
                    ? t("list.unread.list_too_long")
                    : t(`list.waiting.${waiting}`)}
                </p>
              ) : null}
              <Button
                type="submit"
                disabled={isPending || waiting !== null}
                aria-describedby={waiting === null ? undefined : waitingId}
              >
                <SaveLabel idle={addLabel} isPending={isPending} />
              </Button>
            </div>
          )}
        </form>
      </Fold>
      <p role="status" className="type-quiet empty:hidden">
        {state.added !== undefined && !list.hasList
          ? t("list.added", { count: state.added })
          : null}
      </p>
    </div>
  );
}
