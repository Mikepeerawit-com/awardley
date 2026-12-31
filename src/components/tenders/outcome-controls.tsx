"use client";

import { startTransition, useActionState, useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";

import {
  recordSubmissionAction,
  setItemOutcomeAction,
} from "@/app/actions/tenders";
import { Question } from "@/components/ui/ask-first";
import { useUnfoldsWhenRefused } from "@/components/ui/unfolds";
import { TenderProblemNotice } from "@/components/tenders/tender-problem";
import { Button, buttonVariants } from "@/components/ui/button";
import { useHandsOnFocus, whileBusy } from "@/components/ui/keeps-focus";
import { NativeSelect } from "@/components/ui/native-select";
import { useIsLive } from "@/components/ui/use-is-live";
import { orNoAnswer } from "@/lib/lost-reply";
import type { AnnouncedOutcome } from "@/lib/messaging/messages";
import { isAnnounced, itemOutcomes, type ItemOutcome } from "@/lib/tenders/outcome";
import type { OutcomeNews } from "@/lib/tenders/request-items";

/**
 * The two things a person records about how a Tender ended: that the Bid went out, and
 * what each Item came to.
 *
 * Both are facts rather than plans, and both are revisable: a wrong Outcome is corrected by
 * picking another, and a submission recorded in error is taken back from the page's own menu.
 * What cannot be corrected is the email a win or a loss sends, so those two ask first.
 */

/** "The Bid went out." One button, and the date it stamps comes from the server. */
export function RecordSubmissionButton({
  tenderId,
  variant = "default",
}: {
  tenderId: string;
  /** Outlined where the page's filled button is another one. */
  variant?: "default" | "outline";
}) {
  const t = useTranslations("tenders.outcome");
  const [state, formAction, isPending] = useActionState(
    orNoAnswer(recordSubmissionAction),
    {},
  );
  // Sent, it gives way to the next step's own button, and the keyboard goes on from there.
  const form = useHandsOnFocus<HTMLFormElement>((gone) => {
    const step = gone.closest("section");

    return () => step?.querySelector<HTMLElement>("a, button");
  });

  return (
    <form ref={form} action={formAction} className="flex flex-col items-start gap-1">
      <input type="hidden" name="tenderId" value={tenderId} />

      <Button type="submit" variant={variant} focusableWhenDisabled disabled={isPending}>
        {t(isPending ? "recording" : "record")}
      </Button>

      <TenderProblemNotice error={state.error} />
    </form>
  );
}

/**
 * How one Item ended, as a picker that saves itself, and **asks first where people are told**.
 *
 * The four stored values and "not decided yet", and nothing else: `partial` is a
 * Tender-level reading of these rows and is not on offer here, because there is no row
 * for it to be written to (ADR-0001).
 *
 * Per Item, and that is the whole point — a client awarding the gloves to us and the
 * catheters to a competitor is ordinary, and one control on the Tender could not say so.
 *
 * **A win and a loss are announced the moment they are recorded, and an email cannot be taken
 * back.** So those two say who is told and wait for the answer (ADR-0045). Where nobody would be
 * told they save at once, like the rest.
 *
 * **Going through the choices with the arrow keys saves nothing**, because many browsers report
 * every choice passed on the way. What it stops at has a question or a Save button beside it.
 *
 * **What the question said goes along with the answer** (`news.mark`). Where somebody else would
 * be told by then, nothing is saved, and it is asked anew with the names of now. So does what the
 * picker showed (`shown`): once another tab has decided, nothing is written over that or told twice.
 *
 * **Until its scripts are there it cannot be used** ({@link useIsLive}), because it could not ask
 * yet. A browser that runs none has a form of its own instead, which asks nothing.
 */
export function ItemOutcomePicker(props: PickerProps) {
  return (
    <>
      <AskingPicker {...props} />
      <noscript>
        <PlainPicker {...props} />
      </noscript>
    </>
  );
}

type PickerProps = {
  tenderId: string;
  itemId: string;
  productName: string;
  outcome: ItemOutcome | null;
  news: OutcomeNews;
};

/** For a browser that runs no JavaScript: the choices, and a button that saves the one picked. */
function PlainPicker({ tenderId, itemId, productName, outcome }: PickerProps) {
  const t = useTranslations("tenders.outcome");
  const [state, formAction] = useActionState(setItemOutcomeAction, {});

  return (
    <form action={formAction} className="flex min-w-0 flex-col items-start gap-1.5">
      <input type="hidden" name="tenderId" value={tenderId} />
      <input type="hidden" name="itemId" value={itemId} />
      <input type="hidden" name="shown" value={outcome ?? ""} />
      <NativeSelect
        name="outcome"
        aria-label={t("pick", { item: productName })}
        className="h-11 lg:h-8 w-56"
        defaultValue={outcome ?? ""}
      >
        <OutcomeOptions />
      </NativeSelect>
      <button type="submit" className={buttonVariants({ variant: "outline", size: "sm" })}>
        {t("save")}
      </button>
      <TenderProblemNotice error={state.error} />
    </form>
  );
}

function OutcomeOptions() {
  const t = useTranslations("tenders.outcome");

  return (
    <>
      <option value="">{t("undecided")}</option>
      {itemOutcomes.map((value) => (
        <option key={value} value={value}>
          {t(`value.${value}`)}
        </option>
      ))}
    </>
  );
}

/**
 * What somebody picked, until it is saved or left. **The one thing that the picker, the question,
 * its button and the save are all read from**, so that none of them can name another answer than
 * the rest. Another pick is another one of these, and what was asked or refused about the one
 * before goes with it.
 */
type Pick = {
  value: string;
  /** What the page said when this was asked about. Null once that has changed: asked no longer. */
  about: string | null;
  byKey: boolean;
  /** Sent, so that what the server says is about this one. */
  isSent: boolean;
  /** Asked anew by an answer that came, and not by a press. */
  isLate: boolean;
};

function AskingPicker({ tenderId, itemId, productName, outcome, news }: PickerProps) {
  const t = useTranslations("tenders.outcome");
  const saved = outcome ?? "";
  const says = useNews(news);
  const isLive = useIsLive();
  const [state, send, isPending] = useActionState(orNoAnswer(setItemOutcomeAction), {});
  const [pick, setPick] = useState<Pick | null>(null);
  useUnfoldsWhenRefused(state);
  const form = useRef<HTMLFormElement>(null);
  const isWalking = useRef(false);

  // What the question says. Once a refresh changes that, it is shut and what is saved shows again.
  const about = [saved, productName, news.mark, ...says].join("\n");
  const isAnswered = pick !== null && pick.isSent && !isPending;
  const refusal = isAnswered ? state.error : undefined;

  if (pick !== null && !isPending && pick.about !== null && pick.about !== about) {
    if (refusal === undefined) setPick(null);
    // Others would be told by now, and the page has them: it is asked anew, once for each refusal.
    else if (refusal === "news_changed" && !pick.isLate && pick.value !== saved)
      setPick({ ...pick, about, byKey: false, isLate: true });
    // It stands there with the reason and is asked about again with the next press.
    else setPick({ ...pick, about: null });
  }

  // Decided elsewhere meanwhile: what was picked is dropped, and what is saved shows.
  const value = pick === null || refusal === "outcome_changed" ? saved : pick.value;
  const isStanding =
    pick !== null &&
    pick.about === about &&
    refusal !== "outcome_changed" &&
    !(isAnswered && refusal === undefined);
  const asked = isStanding && asks(value) ? value : null;
  // While an answer is away, or never came, what is saved may not be what the page says.
  const isSure = !isPending && state.error !== "unanswered";
  // One that got no answer is still said after Cancel or another pick: it may have been saved.
  const problem = isPending ? undefined : isSure ? refusal : state.error;

  function asks(value: string): value is AnnouncedOutcome {
    return says.length > 0 && isAnnounced(value);
  }

  function choose(value: string, over: Partial<Pick> = {}) {
    setPick({ value, about, byKey: false, isSent: false, isLate: false, ...over });
  }

  function save(value: string) {
    const formData = new FormData();

    formData.set("tenderId", tenderId);
    formData.set("itemId", itemId);
    formData.set("outcome", value);
    formData.set("shown", saved);
    if (isAnnounced(value)) formData.set("told", news.mark);
    choose(value, { byKey: pick?.value === value && pick.byKey, isSent: true });
    startTransition(() => send(formData));
  }

  return (
    <form
      ref={form}
      className="noscript:hidden flex min-w-0 flex-col items-start gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (isPending) return;

        const { submitter } = event.nativeEvent as SubmitEvent;

        // Whatever happened to the page: nothing is sent but what the picker holds, and that is
        // what the question names.
        if (new FormData(event.currentTarget).get("outcome") !== value) return;

        if (!submitter?.hasAttribute("data-answer")) {
          if (value === saved && isSure) return;
          if (asks(value)) return choose(value);
        } else if (value !== asked) return;

        save(value);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || !isStanding || isPending) return;

        event.preventDefault();
        setPick(null);
      }}
    >
      <NativeSelect
        name="outcome"
        aria-label={t("pick", { item: productName })}
        className="h-11 lg:h-8 w-56"
        disabled={!isLive}
        // Never `disabled` for the beat the write takes: a disabled control loses the focus
        // of somebody working down the Items from the keyboard (#144). It keeps what was sent
        // until the answer is there, so that the answer is about what stands in it.
        aria-disabled={isPending || undefined}
        value={value}
        onKeyDown={({ key }) => {
          if (!/^(Arrow|Page|Home|End|[^ ]$)/.test(key)) return;

          // A choice passed on the way is reported with the key itself. One made in an opened
          // list comes later, and is a choice.
          isWalking.current = true;
          setTimeout(() => (isWalking.current = false));
        }}
        // Two taps rather than three. A Save beside the picker is one more thing to miss
        // on a phone, and an Outcome has no draft state worth keeping — it is either
        // right or corrected by picking again.
        onChange={({ currentTarget }) => {
          const { value: picked } = currentTarget;
          const byKey = isWalking.current;

          if (isPending) return;
          if (picked === saved && isSure) setPick(null);
          else if (asks(picked) || byKey) choose(picked, { byKey });
          else save(picked);
        }}
      >
        <OutcomeOptions />
      </NativeSelect>

      {asked === null ? (
        <>
          {/* Out of the way until a choice is refused or was come to with the arrow keys: it
              stands there and is not saved. */}
          <button
            type="submit"
            disabled={!isLive}
            className={
              problem || (isStanding && (pick.byKey || !pick.isSent))
                ? buttonVariants({ variant: "outline", size: "sm" })
                : "sr-only"
            }
            {...whileBusy(isPending)}
          >
            {isPending ? t("saving") : t("save")}
          </button>
          <TenderProblemNotice error={problem} />
        </>
      ) : (
        <Question
          // Another choice is another question, and is read out as one.
          key={asked}
          ask={t(`ask.${asked}`, { item: productName })}
          says={says}
          confirm={t(`mark.${asked}`)}
          pending={t("saving")}
          isPending={isPending}
          keep={t("cancel")}
          onKeep={() => setPick(null)}
          back={() => form.current?.querySelector("select")}
          problem={<TenderProblemNotice error={problem} />}
          variant="outline"
          takesKeyboard={!pick?.byKey}
          isLate={pick?.isLate}
          className="w-full max-w-100 py-2"
        />
      )}
    </form>
  );
}

/** Who is told, a sentence each. None where nobody is, and then nothing is asked. */
function useNews({ people, you, group, any }: OutcomeNews): string[] {
  const t = useTranslations("tenders.outcome");
  const format = useFormatter();

  if (!any) return [];
  if (people === null) return [t("tellsUnread"), ...(group ? [t("group")] : [])];

  const told = [...people, ...(you ? [t("you")] : [])];

  if (told.length === 0) return group ? [t("groupOnly")] : [];

  return [t("tells", { people: format.list(told) }), ...(group ? [t("group")] : [])];
}
