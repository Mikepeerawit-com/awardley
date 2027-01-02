"use client";

import { useActionState, useEffect } from "react";
import { useFormatter, useTranslations } from "next-intl";

import {
  addTenderItemsAction,
  removeTenderItemAction,
  updateTenderItemAction,
} from "@/app/actions/tenders";
import { announce } from "@/components/frame/announcer";
import { AssigneeControls } from "@/components/tenders/assignee-controls";
import {
  Panel,
  PanelBody,
  PanelFoot,
  panelMain,
  panelAside,
  usePanelClose,
} from "@/components/panel/panel";
import { useEditSave } from "@/components/tenders/use-edit-save";
import { ItemListBox, WaitingForLine } from "@/components/tenders/item-list-box";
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

type RequestBrief = { reference: string; client: string; number: number };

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

/** The same Item behind its name on the edit page and in a panel from the request.
 * Removing it asks the same question in both places, with only the prices this reader
 * may know about. The edit page also holds the Assignees, as before (ADR-0033). */
export function EditTenderItemForm({
  tenderId,
  item,
  members,
  callerId,
  isOwner,
  prices = [],
  pictureCount = 0,
  removable,
  panel,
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
  panel?: RequestBrief;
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
  const close = usePanelClose();
  const {
    state,
    submit,
    pending: isPending,
    live,
  } = useEditSave(updateTenderItemAction, panel ? close : undefined);
  const remove = orNoAnswer(removeTenderItemAction);
  const [removeState, removeAction, isRemoving] = useActionState(
    async (previous: Awaited<ReturnType<typeof remove>>, data: FormData) => {
      const answer = await remove(previous, data);
      if (!answer.error && panel) close();
      return answer;
    },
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

  const fields = (
    <form
      id={saveId}
      onSubmit={isRemoving || (panel && isAsking) ? (event) => event.preventDefault() : submit}
      className="flex min-w-0 flex-col gap-field"
    >
      <input type="hidden" name="tenderId" value={tenderId} />
      <input type="hidden" name="itemId" value={item.id} />
      <TenderItemInputs
        domId={`item-${item.id}`}
        defaults={itemAsSubmitted(item)}
        state={state}
        pending={isPending || isRemoving}
      />
    </form>
  );

  const save = (
    <Button
      type="submit"
      form={saveId}
      variant={panel ? "default" : "outline"}
      className={panel ? panelMain : undefined}
      focusableWhenDisabled={live}
      disabled={!live || isPending || isRemoving}
    >
      <SaveLabel idle={t("form.save")} isPending={isPending} />
    </Button>
  );
  const askToRemove =
    removable && !isAsking ? (
      <Button
        ref={opener}
        data-remove
        type="button"
        variant={panel ? "ghost" : "destructive"}
        className={panel ? panelAside : undefined}
        focusableWhenDisabled
        disabled={isRemoving || isPending}
        onClick={ask}
      >
        {isRemoving ? t("item.removing") : t("item.remove")}
      </Button>
    ) : null;
  const question = !removable ? null : isAsking ? (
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
  );

  if (panel) {
    return (
      <Panel title={t("request.editItem")} row={`item-${item.id}`}>
        <PanelBody>
          <div className="type-quiet mb-4 flex min-w-0 justify-between gap-3">
            <span className="shrink-0">{t("request.itemNumber", { number: panel.number })}</span>
            <span className="min-w-0 text-right break-words">
              {panel.reference} · {panel.client}
            </span>
          </div>
          {fields}
          {question}
        </PanelBody>
        {!isAsking && (
          <PanelFoot>
            {askToRemove}
            {save}
          </PanelFoot>
        )}
      </Panel>
    );
  }

  return (
    <Fold
      id={`edit-item-${item.id}`}
      level={3}
      title={item.productName}
      defaultOpen={defaultOpen || wasRefused(state) || wasRefused(removeState)}
    >
      <div className="flex flex-col gap-field">
        {fields}
        <div className="flex flex-wrap items-center justify-between gap-3">
          {save}
          {askToRemove}
        </div>
        {question}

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
  panel,
  offset = panel?.number ?? 0,
  defaultOpen = false,
  initialText,
}: {
  tenderId: string;
  /** The Tender's Material Codes, so that a line repeating one is marked before saving. */
  takenCodes: string[];
  offset?: number;
  panel?: RequestBrief;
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

  const close = usePanelClose();
  useEffect(() => {
    if (panel && state.added !== undefined) {
      announce(t("list.added", { count: state.added }));
      close();
    }
  }, [panel, state, close, t]);

  const domId = `add-items-${tenderId}`;
  useEffect(() => {
    if (state.error && !state.takenCodes?.length)
      document.getElementById(`${domId}-error`)?.focus();
  }, [domId, state]);
  const fields = (
    <form
      id={domId}
      className="flex min-w-0 flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!list.showBox && waiting === null && !isPending) save({ tenderId });
      }}
    >
      <ItemListBox
        list={list}
        domId={domId}
        offset={offset}
        inPanel={!!panel}
        saving={isPending}
        focusedAtSave={focusedAtSave}
      />
      <TenderProblemNotice id={`${domId}-error`} error={state.error} />
      {!list.showBox && waiting !== null && (
        <div id={waitingId} className="type-quiet">
          {waiting === "lines" ? (
            <WaitingForLine list={list} domId={domId} offset={offset} />
          ) : waiting === "too_long" ? (
            t("list.unread.list_too_long")
          ) : (
            t("list.waiting.empty")
          )}
        </div>
      )}
    </form>
  );
  const add = !list.showBox && (
    <Button
      type="submit"
      form={domId}
      variant={panel ? "default" : "outline"}
      className={panel ? panelMain : undefined}
      focusableWhenDisabled={!!panel && isPending}
      disabled={isPending || waiting !== null}
      aria-describedby={waiting === null ? undefined : waitingId}
    >
      <SaveLabel idle={addLabel} isPending={isPending} />
    </Button>
  );

  if (panel) {
    return (
      <Panel title={t("item.add")}>
        <PanelBody>
          <div className="type-quiet mb-4 flex min-w-0 flex-wrap items-baseline gap-x-2">
            <span>{panel.reference}</span>
            <strong className="text-foreground min-w-0 break-words">{panel.client}</strong>
            <span className="ml-auto">{t("list.soFar", { count: panel.number })}</span>
          </div>
          {fields}
        </PanelBody>
        {!list.showBox && (
          <PanelFoot>
            <button
              className={panelAside}
              type="button"
              disabled={isPending}
              onClick={list.openBox}
            >
              {t("list.change")}
            </button>
            {add}
          </PanelFoot>
        )}
      </Panel>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-label">
      <Fold level={3} title={t("item.add")} defaultOpen={defaultOpen || wasRefused(state)}>
        <div className="flex min-w-0 flex-col items-start gap-field">
          <div className="w-full">{fields}</div>
          {add}
        </div>
      </Fold>
      <p role="status" className="type-quiet empty:hidden">
        {state.added !== undefined && !list.hasList
          ? t("list.added", { count: state.added })
          : null}
      </p>
    </div>
  );
}
