"use client";

import { startTransition, useActionState, useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";

import { removeQuotePhotoAction, type QuotePhotoFormState } from "@/app/actions/quote-photos";
import { ImageLightbox } from "@/components/images/image-lightbox";
import { useImageUpload } from "@/components/images/use-image-upload";
import { PanelNotice } from "@/components/panel/panel";
import { QuotePhotoPicker, useRemoveHandsOn } from "@/components/quotes/quote-photo-picker";
import { quotePhotoDestination } from "@/components/quotes/quote-photo-uploads";
import { quietKey } from "@/components/request/looks";
import { PictureKey } from "@/components/request/pictures";
import { Question, useAsking } from "@/components/ui/ask-first";
import { whileBusy } from "@/components/ui/keeps-focus";
import { useUnfoldsWhenRefused } from "@/components/ui/unfolds";
import type { QuotePhoto } from "@/lib/images/quote-photos";
import { lostReply } from "@/lib/lost-reply";

/**
 * The supplier's own pictures, on the Quote they belong to: the ones stored, each with the way
 * to take it off again, and the way to add more.
 *
 * Load-bearing rather than decorative: on an Alternative these are often the only way to
 * judge how far the substitute really is from what the client asked for.
 *
 * This is the *afterwards* path. Photos are also picked while the price is being added, and
 * they do arrive later as well: by email, from a supplier who rang back. **They are saved as
 * they are picked, and removed once that is confirmed**, not with the correction they stand in,
 * because they are not part of what is being corrected.
 *
 * Neither starts while the price is being saved, which closes the panel: nobody would read that
 * a photo was refused.
 */
export function QuotePhotoControls({
  tenderId,
  quoteId,
  photos,
  photoAllowance,
  isSaving = false,
  onActing,
}: {
  tenderId: string;
  quoteId: string;
  photos: QuotePhoto[];
  /**
   * How many more photos the *Item* may carry under the plan, or null when it caps none.
   *
   * The Item and not this Quote: the cap crosses every Quote on the Item (ADR-0040), so
   * `photos.length` cannot answer it and the number is read on the server and handed down.
   */
  photoAllowance: number | null;
  /** The price they belong to is being saved. */
  isSaving?: boolean;
  /** Told when a photo starts being added or removed (1), and when that has ended (-1). */
  onActing?: (change: 1 | -1) => void;
}) {
  const t = useTranslations("quotes.photos");
  const reason = useTranslations("images.error");
  const { error, progress, busy, upload } = useImageUpload({ allowance: photoAllowance });

  /** Which of them is open, in one viewer for all: they are looked at beside each other. */
  const [openAt, setOpenAt] = useState<number | null>(null);

  useActing(busy, onActing);
  useUnfoldsWhenRefused(useMemo(() => ({ error }), [error]));

  return (
    <div role="group" aria-label={t("title")} className="flex flex-col gap-label">
      <span aria-hidden className="text-muted-foreground text-xs">
        {t("title")}
      </span>

      {photos.length > 0 ? (
        <ul className="flex flex-col gap-1">
          {photos.map((photo, index) => (
            <PhotoRow
              key={photo.id}
              tenderId={tenderId}
              photo={photo}
              position={index + 1}
              isOnly={photos.length === 1}
              isSaving={isSaving}
              onOpen={() => setOpenAt(index)}
              onActing={onActing}
            />
          ))}
        </ul>
      ) : null}

      {openAt === null ? null : (
        <ImageLightbox
          images={photos}
          at={openAt}
          onMove={setOpenAt}
          onClose={() => setOpenAt(null)}
        />
      )}

      <div className="flex flex-wrap items-center gap-2">
        <QuotePhotoPicker
          disabled={busy || isSaving}
          onPicked={(files) => upload(files, quotePhotoDestination({ quoteId, tenderId }))}
        />
      </div>

      {progress ? (
        <p role="status" className="type-quiet">
          {t("uploading", { done: progress.done, total: progress.total })}
        </p>
      ) : null}
      {error === null ? null : (
        <PanelNotice className="text-destructive">{reason(error)}</PanelNotice>
      )}
    </div>
  );
}

/** Says for how long something is on its way. */
function useActing(isActing: boolean, onActing?: (change: 1 | -1) => void) {
  useEffect(() => {
    if (!isActing) return;

    onActing?.(1);

    return () => onActing?.(-1);
  }, [isActing, onActing]);
}

/**
 * One photo, and taking it back off the Quote, which asks first. Buttons that run the action
 * themselves and not a form of their own, because they stand inside the form of the price. The
 * accessible name carries the position, so a screen reader hears four distinct buttons rather
 * than "Remove" four times.
 */
function PhotoRow({
  tenderId,
  photo,
  position,
  isOnly,
  isSaving,
  onOpen,
  onActing,
}: {
  tenderId: string;
  photo: QuotePhoto;
  position: number;
  /** The only photo there is. Of several, each question says which one it is about. */
  isOnly: boolean;
  isSaving: boolean;
  onOpen: () => void;
  onActing?: (change: 1 | -1) => void;
}) {
  const t = useTranslations("quotes.photos");
  const words = useTranslations("ask");
  const reason = useTranslations("images.error");
  const [state, remove, isPending] = useActionState<QuotePhotoFormState, FormData>(
    // Caught here: thrown on, a dropped connection would replace the panel and what is typed in it.
    (previous, formData) =>
      removeQuotePhotoAction(previous, formData).catch((error: unknown) => ({
        error: lostReply(error),
      })),
    {},
  );
  const { isAsking, ask, keep, opener, back } = useAsking(`${photo.id} ${position}`);
  const row = useRemoveHandsOn<HTMLLIElement>();

  useActing(isPending, onActing);
  useUnfoldsWhenRefused(state);

  function confirm() {
    if (isPending || isSaving) return;

    const formData = new FormData();

    formData.set("tenderId", tenderId);
    formData.set("photoId", photo.id);
    startTransition(() => remove(formData));
  }

  const problem =
    state.error === undefined || isPending ? null : (
      <PanelNotice className="text-destructive w-full">{reason(state.error)}</PanelNotice>
    );

  return (
    <li ref={row} className="flex flex-wrap items-center justify-between gap-x-3">
      <PictureKey picture={{ ...photo, name: t("alt", { position }) }} onPress={onOpen} />
      {isAsking ? (
        <Question
          ask={isOnly ? t("removePrompt") : t("removeThisOne", { position })}
          says={[t("removedAtOnce"), words("undone")]}
          confirm={t("removeConfirm")}
          pending={t("removing")}
          isPending={isPending}
          keep={words("keep")}
          onKeep={keep}
          onConfirm={confirm}
          back={back}
          problem={problem}
          className="w-full py-2"
        />
      ) : (
        <>
          <button
            ref={opener}
            data-remove
            type="button"
            className={quietKey}
            {...whileBusy(isPending || isSaving)}
            aria-label={
              isPending ? t("removingNumbered", { position }) : t("removeNumbered", { position })
            }
            onClick={() => {
              if (!isPending && !isSaving) ask();
            }}
          >
            {isPending ? t("removing") : t("remove")}
          </button>
          {problem}
        </>
      )}
    </li>
  );
}
