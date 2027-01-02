"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { createQuoteAction } from "@/app/actions/quotes";
import { announce } from "@/components/frame/announcer";
import { useImageUpload } from "@/components/images/use-image-upload";
import {
  PanelBody,
  PanelFoot,
  PanelNotice,
  panelMain,
  usePanelClose,
} from "@/components/panel/panel";
import {
  QuoteFieldInputs,
  showInvalidField,
  useSaveLabel,
} from "@/components/quotes/quote-fields";
import { QuotePhotoPicker, useRemoveHandsOn } from "@/components/quotes/quote-photo-picker";
import { quotePhotoDestination } from "@/components/quotes/quote-photo-uploads";
import { SaveRefusal } from "@/components/quotes/save-refusal";
import { useAnswers } from "@/components/quotes/use-answers";
import { useQuoteSave, type SaveState } from "@/components/quotes/use-quote-save";
import { quietKey } from "@/components/request/looks";
import { WhomToAsk, type Asking } from "@/components/suppliers/whom-to-ask";
import { Button } from "@/components/ui/button";
import { useHandsOnFocus, whileBusy } from "@/components/ui/keeps-focus";
import { useIsLive } from "@/components/ui/use-is-live";
import { maxImagesAtOnce, type ImageProblem, type UploadOutcome } from "@/lib/images/images";
// From `@/lib/quotes/quote-form` rather than from `@/lib/quotes/quotes`, which
// re-exports it: this runs in the browser, and that module is `server-only`.
import { chosenCurrency, type SubmittedQuote } from "@/lib/quotes/quote-form";
import { saveQuoteThenPhotos } from "@/lib/quotes/quote-with-photos";

/** One picked file, before anything has been written down. */
type HeldQuotePhoto = { key: string; file: File };

/**
 * A Quote that *was* written, and the photos of it that did not make it.
 *
 * A list of these rather than one, because they outlive the submit that produced them: a
 * second Quote saving cleanly must not quietly take away the retry offered for the first,
 * whose photographs may exist nowhere else. A picture taken through a `capture` input is not
 * necessarily in the camera roll afterwards.
 */
type OutstandingPhotos = {
  quoteId: string;
  /** Which supplier's Quote, so several of these can be told apart. */
  supplierName: string;
  photos: HeldQuotePhoto[];
  /** Why they did not land, as it was at the time. */
  reason: ImageProblem;
  /** No answer came to writing them down at some point, so that they may be there all the same. */
  isUnsure: boolean;
};

/**
 * What the supplier said, written down before it is forgotten: price and photographs together,
 * in one pass.
 *
 * Somebody is off the phone holding a price **in the currency the supplier quoted, in the unit
 * the supplier quoted**, and the one thing they must not have to do is arithmetic. So currency
 * and unit are fields rather than conversions, the rate is frozen behind the scenes at the
 * moment of saving, and nothing here can fail because a rate service is down.
 *
 * ## The photos are held here until there is a Quote to hang them on
 *
 * Picking a file does not upload it. The files sit in `held` until submit, and then the price
 * is written *first* and the photos are uploaded against the id that comes back, an order
 * enforced in `saveQuoteThenPhotos`, where it can be tested without a screen. A refusal leaves
 * them held, and they go up with the corrected form.
 *
 * ## What a partial run says
 *
 * A saved price closes the panel. A run ending with the price saved and a photo missing does
 * not: the photos that did not make it are named, and there is a button to try those and only
 * those again, aimed at the Quote that exists, so a retry cannot write a second one. The form
 * under it is empty by then, because the price that was in it is saved.
 */
export function QuoteForm({
  tenderId,
  tenderItemId,
  defaults,
  reportingCurrency,
  photoAllowance,
  asking,
  about,
  aside,
  onHolding,
}: {
  tenderId: string;
  tenderItemId: string;
  /** A blank form with the Item's unit and today's date already in it. */
  defaults: SubmittedQuote;
  /**
   * The Tender's Reporting Currency (ADR-0036): the first currency offered, and the one
   * `no_rate` tells somebody to fall back to when no rate for theirs can be reached.
   */
  reportingCurrency: string;
  /**
   * How many more Quote Photos this Tender Item may carry, or null on a plan capping
   * none, counted across every Quote on the Item (ADR-0040).
   *
   * Handed down so the picker can refuse at the pick. Without it the only refusal available
   * is the server's, which arrives after the Quote is written, where the only offer is a
   * retry, and a retry against a standing cap is refused every time. It is a number read when
   * the panel was opened, so it can be stale; that is why the server's check stays.
   */
  photoAllowance: number | null;
  /** Whom to ask, under the name of the supplier. */
  asking?: Asking;
  /** What the price is for, at the top of the panel. */
  about?: ReactNode;
  /** The other way out of the panel, beside the button, told whether the price is being saved. */
  aside?: (isSaving: boolean) => ReactNode;
  /** Told whether there are photos here that are nowhere else, so that nothing closes over them. */
  onHolding?: (isHolding: boolean) => void;
}) {
  const t = useTranslations("quotes");
  const reason = useTranslations("images.error");
  const close = usePanelClose();
  const { progress, busy: isUploading, upload } = useImageUpload();
  const { form: formElement, typed, read } = useAnswers(defaults);

  // Picked, not yet uploaded, and belonging to the Quote this form is about to write.
  const [held, setHeld, heldNow] = useLatest<HeldQuotePhoto[]>([]);

  /** The camera or the library was opened, and nothing has come back from it. */
  const isPicking = useRef(false);

  /** Unique within the held list, which is all a React key has to be. */
  const nextKey = useRef(0);

  // Refused at the picker, before anything is held: by the time the uploader could say either
  // `too_many` or `plan_limit`, the Quote is written and the photos are stranded against it.
  // Said at the pick, both are refusals the person can act on.
  const [pickProblem, setPickProblem] = useState<ImageProblem | null>(null);

  // Kept apart from `held` on purpose: these belong to Quotes that already exist, so they
  // must not ride along on the next supplier's submit, and their retry must aim at the
  // Quote it belongs to rather than mint another.
  const [outstanding, setOutstanding, outstandingNow] = useLatest<OutstandingPhotos[]>([]);

  const isHolding = held.length > 0 || outstanding.length > 0;

  useEffect(() => onHolding?.(isHolding), [isHolding, onHolding]);

  /** Which price this is since the panel opened: each one has new fields. */
  const [round, setRound] = useState(0);

  /**
   * Hold what was just picked, unless it would take the batch past what one upload may
   * carry. Additive: the camera hands over one photo at a time, and four calls to it are
   * four photos of the same box.
   */
  function pick(files: File[]) {
    const already = heldNow().length;

    isPicking.current = false;

    if (already + files.length > maxImagesAtOnce) {
      setPickProblem("too_many");
      return;
    }

    // After `too_many`, and the order is the advice rather than the arithmetic. Both can
    // be true of one pick, eleven pictures against an allowance of five, and only one
    // of the two sentences is then worth reading: *add them in smaller batches* is what
    // gets the five in, while *remove one, or upgrade* would send somebody to delete a
    // photograph they did not need to.
    if (photoAllowance !== null && already + files.length > photoAllowance) {
      setPickProblem("plan_limit");
      return;
    }

    setPickProblem(null);
    setHeld([
      ...heldNow(),
      ...files.map((file) => ({ key: `held-${nextKey.current++}`, file })),
    ]);
  }

  function send(quoteId: string, files: File[]): Promise<UploadOutcome> {
    return upload(files, quotePhotoDestination({ quoteId, tenderId }));
  }

  /*
   * What is held and what is outstanding are asked for again after every wait, here and in
   * `retry`: a photo picked, or another run ended, while this one was away is not in what the
   * function started with, and closing over it would lose it.
   */
  async function saveQuote(formData: FormData): Promise<SaveState> {
    formData.set("currency", chosenCurrency(formData));

    const sent = heldNow();
    const { state: written, uploaded } = await saveQuoteThenPhotos({
      photos: sent.map((photo) => photo.file),
      save: () => createQuoteAction({}, formData),
      upload: send,
    });

    // Refused. The photos stay held, unsent, and go up with the corrected resubmit.
    if (uploaded === null) return written;

    setHeld(heldNow().filter((photo) => !sent.includes(photo)));
    setPickProblem(null);
    announce(t("saved"));

    if (
      uploaded.failed.length === 0 &&
      outstandingNow().length === 0 &&
      heldNow().length === 0
    ) {
      close();

      return { ...written, closes: true };
    }

    // The panel stays for the photos, over an empty form: the price in it is written.
    setRound((last) => last + 1);
    isPicking.current = false;

    if (uploaded.failed.length > 0) {
      setOutstanding([
        ...outstandingNow(),
        {
          quoteId: uploaded.quoteId,
          supplierName: String(formData.get("supplierName") ?? "").trim(),
          photos: sent.filter((photo) => uploaded.failed.includes(photo.file)),
          reason: uploaded.error ?? "failed",
          isUnsure: uploaded.error === "unanswered",
        },
      ]);
    }

    return written;
  }

  const { state, isBusy, form } = useQuoteSave("adding", saveQuote);
  const label = useSaveLabel(typed);
  const isLive = useIsLive();

  /** The outstanding photos of one Quote already written, and only those. */
  async function retry(run: OutstandingPhotos) {
    const outcome = await send(
      run.quoteId,
      run.photos.map((photo) => photo.file),
    );

    setOutstanding(
      outstandingNow().flatMap((candidate) => {
        if (candidate.quoteId !== run.quoteId) return [candidate];
        if (outcome.failed.length === 0) return [];

        return [
          {
            ...candidate,
            photos: candidate.photos.filter((photo) => outcome.failed.includes(photo.file)),
            reason: outcome.error ?? "failed",
            // Sticks: a second attempt that is refused says nothing about the first one.
            isUnsure: candidate.isUnsure || outcome.error === "unanswered",
          },
        ];
      }),
    );

    if (outstandingNow().length === 0 && isUntouched()) close();
  }

  /** Whether nobody has begun the next price while the photos of the last one went up. */
  function isUntouched(): boolean {
    const typedIn = new FormData(formElement.current ?? undefined);

    typedIn.set("currency", chosenCurrency(typedIn));

    // Every field: a note or a unit is as much of a beginning as a supplier is.
    return (
      heldNow().length === 0 &&
      !isPicking.current &&
      !typedIn.has("matchType") &&
      Object.entries({ ...defaults, matchType: "" }).every(
        ([name, blank]) => String(typedIn.get(name) ?? "") === blank,
      )
    );
  }

  return (
    <form
      ref={formElement}
      {...form}
      onChange={read}
      onInvalidCapture={showInvalidField}
      className="flex min-h-0 flex-1 flex-col"
    >
      <input type="hidden" name="tenderId" value={tenderId} />
      <input type="hidden" name="tenderItemId" value={tenderItemId} />

      <PanelBody>
        {about}

        {/* The reason sits inside each of these rather than on its own: "that could not be
            saved" is true of the photos, and would be read as the price by anybody who met it
            a line under the price they had just saved. */}
        {outstanding.map((run) => (
          <div key={run.quoteId} className="mb-5 flex flex-col items-start gap-label lg:mb-4">
            <p role="alert" className="max-w-full text-sm break-words">
              {t(run.isUnsure ? "photos.savedUnsure" : "photos.savedWithout", {
                supplier: run.supplierName,
                names: run.photos.map((photo) => photo.file.name).join(", "),
              })}
            </p>
            {run.reason === "unanswered" ? null : (
              <p className="text-destructive text-sm break-words">{reason(run.reason)}</p>
            )}
            {run.isUnsure ? (
              <p className="text-destructive text-sm break-words">{t("photos.mayBeTwice")}</p>
            ) : null}
            <Retry isBusy={isUploading} onClick={() => void retry(run)} />
          </div>
        ))}

        <QuoteFieldInputs
          key={round}
          defaults={defaults}
          typed={typed}
          reportingCurrency={reportingCurrency}
          state={state}
          supplier={
            asking === undefined ? undefined : (
              <WhomToAsk
                {...asking}
                id="supplierName"
                // The next price, over the photos of the first one, is anybody's.
                picked={round === 0 ? asking.picked : null}
                isGone={state.error === "supplier_gone"}
                tenderId={tenderId}
                itemId={tenderItemId}
              />
            )
          }
          photos={
            // The file inputs carry no `name`, so nothing about a photo is posted with the
            // price. They are held here and uploaded afterwards, against the id the submit
            // gives back.
            <div role="group" aria-label={t("photos.title")} className="flex flex-col gap-label">
              <span aria-hidden className="text-muted-foreground text-xs">
                {t("photos.title")}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <QuotePhotoPicker
                  disabled={isBusy}
                  onOpen={() => (isPicking.current = true)}
                  onPicked={pick}
                />
              </div>
              {pickProblem ? (
                <PanelNotice className="text-destructive">{reason(pickProblem)}</PanelNotice>
              ) : null}
              {held.length > 0 ? (
                <>
                  {/* Names rather than thumbnails: these were picked seconds ago by the person
                      looking at them. */}
                  <ul>
                    {held.map((photo) => (
                      <li key={photo.key} className="flex items-center justify-between gap-3">
                        <span className="min-w-0 text-sm break-all">{photo.file.name}</span>
                        <RemoveHeld
                          name={photo.file.name}
                          isBusy={isBusy}
                          onClick={() => {
                            setPickProblem(null);
                            setHeld(heldNow().filter(({ key }) => key !== photo.key));
                          }}
                        />
                      </li>
                    ))}
                  </ul>
                  <p className="type-quiet">{t("photos.waiting", { count: held.length })}</p>
                </>
              ) : null}
            </div>
          }
        />

        {progress ? (
          <p role="status" className="type-quiet mt-auto pt-4">
            {t("photos.uploading", { done: progress.done, total: progress.total })}
          </p>
        ) : null}
        {isBusy ? null : (
          <SaveRefusal
            state={state}
            tenderId={tenderId}
            tenderItemId={tenderItemId}
            reportingCurrency={reportingCurrency}
          />
        )}
      </PanelBody>

      <PanelFoot>
        {/* Not beside photos that are still to be saved: the item has its price by then, and
            the other answer would close the panel over them. */}
        {outstanding.length > 0 ? null : aside?.(isBusy)}
        <Button
          type="submit"
          focusableWhenDisabled={isLive}
          disabled={!isLive || isBusy}
          className={panelMain}
        >
          {isBusy ? t("saving") : label}
        </Button>
      </PanelFoot>
    </form>
  );
}

/** A state that can also be asked for as it is now, by what began before it last changed. */
function useLatest<T>(initial: T): [T, (next: T) => void, () => T] {
  const [shown, setShown] = useState(initial);
  const latest = useRef(initial);

  return [
    shown,
    (next) => {
      latest.current = next;
      setShown(next);
    },
    () => latest.current,
  ];
}

/**
 * Trying the photos of one price again. The keyboard starts here: the price was saved with the
 * fields it was typed in, and this is what is left of it. After it, the next one or the panel.
 */
function Retry({ isBusy, onClick }: { isBusy: boolean; onClick: () => void }) {
  const t = useTranslations("quotes.photos");
  const button = useHandsOnFocus<HTMLButtonElement>((gone) => {
    const form = gone.form;

    return () =>
      form?.querySelector<HTMLElement>("[data-retry]") ??
      form?.closest<HTMLElement>('[role="dialog"]');
  });

  return (
    <Button
      ref={button}
      data-retry
      autoFocus
      type="button"
      variant="outline"
      focusableWhenDisabled
      disabled={isBusy}
      onClick={onClick}
    >
      {t("retry")}
    </Button>
  );
}

/** Letting go of a photo that was picked and not sent yet. */
function RemoveHeld({
  name,
  isBusy,
  onClick,
}: {
  name: string;
  isBusy: boolean;
  onClick: () => void;
}) {
  const t = useTranslations("quotes.photos");
  const button = useRemoveHandsOn();

  return (
    <button
      ref={button}
      data-remove
      type="button"
      className={`${quietKey} shrink-0`}
      aria-label={t("removeHeld", { name })}
      {...whileBusy(isBusy)}
      onClick={() => (isBusy ? undefined : onClick())}
    >
      {t("remove")}
    </button>
  );
}
