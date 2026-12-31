"use client";

import { ChevronDown, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useActionState, useId, useMemo, useRef, useState } from "react";

import {
  assignReferenceImageAction,
  recordReferenceImagesAction,
  signReferenceImageUploadsAction,
  type ReferenceImageFormState,
} from "@/app/actions/reference-images";
import { ImageLightbox } from "@/components/images/image-lightbox";
import { ImageProblemNotice } from "@/components/images/image-problem-notice";
import { useRemoval } from "@/components/images/use-removal";
import { useImageUpload } from "@/components/images/use-image-upload";
import { addKey, quietKey } from "@/components/request/looks";
import { PictureKey, type NamedPicture } from "@/components/request/pictures";
import { Question, useAsking } from "@/components/ui/ask-first";
import { buttonVariants } from "@/components/ui/button";
import { KeepingSelect, useKeptChoice } from "@/components/ui/keeping-select";
import { useHandsOnFocus, whileBusy } from "@/components/ui/keeps-focus";
import { useUnfoldsWhenRefused } from "@/components/ui/unfolds";
import { imageAccept, type PendingImage } from "@/lib/images/images";
import { cn } from "@/lib/utils";

export type ClientPicture = NamedPicture & { tenderItemId: string | null };

const initialState: ReferenceImageFormState = {};

/**
 * **The pictures the client sent**, one to a line under "Details": press one to see it large,
 * say which Item it is of, remove it, add more.
 *
 * A picture nobody has linked yet looks like the thing to press, because linking it is the
 * only work left on it. The words on that control are the Item's number, and the list it
 * opens gives every Item its name: a phone has no room for both on the line.
 */
export function ClientPictures({
  tenderId,
  pictures,
  items,
  allowance,
}: {
  tenderId: string;
  pictures: ClientPicture[];
  items: { id: string; number: number; productName: string }[];
  /** How many more the plan leaves room for; null is no limit. */
  allowance: number | null;
}) {
  const t = useTranslations("tenders.referenceImages");
  const [openAt, setOpenAt] = useState<number | null>(null);

  return (
    <>
      {pictures.length === 0 ? <p className="type-quiet">{t("none")}</p> : null}
      <ul>
        {pictures.map((picture, index) => (
          <PictureRow
            key={picture.id}
            tenderId={tenderId}
            picture={picture}
            items={items}
            onOpen={() => setOpenAt(index)}
          />
        ))}
      </ul>
      <AddPictures tenderId={tenderId} allowance={allowance} />
      {openAt === null ? null : (
        <ImageLightbox
          images={pictures}
          at={openAt}
          onMove={setOpenAt}
          onClose={() => setOpenAt(null)}
        />
      )}
    </>
  );
}

/** One picture. Removing it asks first, over the whole of the line. */
function PictureRow({
  tenderId,
  picture,
  items,
  onOpen,
}: {
  tenderId: string;
  picture: ClientPicture;
  items: { id: string; number: number; productName: string }[];
  onOpen: () => void;
}) {
  const t = useTranslations("tenders.referenceImages");
  const words = useTranslations("ask");
  const { state, formAction, isPending } = useRemoval();
  const { isAsking, ask, keep, opener, back } = useAsking(picture.name);
  // On from the picture that takes its place, the one before it, or the way to add another.
  const row = useHandsOnFocus<HTMLLIElement>((gone) => {
    const list = gone.closest("ul");
    const at = [...(list?.children ?? [])].indexOf(gone);

    return () =>
      (list?.children[at] ?? list?.lastElementChild)?.querySelector<HTMLElement>(
        "[data-remove]",
      ) ?? list?.parentElement?.querySelector<HTMLElement>("input[type=file]");
  });

  return (
    <li
      ref={row}
      // Where a phone has no room for all of it, the name keeps its line and the rest goes under it.
      className="flex flex-wrap items-center gap-x-2 lg:grid lg:min-h-8 lg:grid-cols-[minmax(0,1fr)_auto_auto] lg:gap-x-4"
    >
      <PictureKey picture={picture} withName onPress={onOpen} />
      <div className="ml-auto flex min-w-0 items-center gap-x-2 lg:contents">
        <ItemPicker tenderId={tenderId} picture={picture} items={items} />
        {isAsking ? (
          // Its place is kept, or the picker would move to where a second tap lands.
          <span aria-hidden className={cn(quietKey, "invisible")}>
            {t("remove")}
          </span>
        ) : (
          <button
            ref={opener}
            data-remove
            type="button"
            aria-label={`${t(isPending ? "removing" : "remove")}: ${picture.name}`}
            className={quietKey}
            {...whileBusy(isPending)}
            onClick={() => {
              if (!isPending) ask();
            }}
          >
            {t(isPending ? "removing" : "remove")}
          </button>
        )}
      </div>
      {isAsking ? (
        <form action={formAction} className="w-full min-w-0 py-2 lg:col-span-full">
          <input type="hidden" name="tenderId" value={tenderId} />
          <input type="hidden" name="imageId" value={picture.id} />
          <Question
            ask={t("removePrompt", { name: picture.name })}
            says={[words("undone")]}
            confirm={words("remove")}
            pending={t("removing")}
            isPending={isPending}
            keep={words("keep")}
            onKeep={keep}
            back={back}
            problem={<ImageProblemNotice error={state.error} />}
          />
        </form>
      ) : state.error === undefined ? null : (
        <div className="w-full lg:col-span-full">
          <ImageProblemNotice error={state.error} />
        </div>
      )}
    </li>
  );
}

function ItemPicker({
  tenderId,
  picture,
  items,
}: {
  tenderId: string;
  picture: ClientPicture;
  items: { id: string; number: number; productName: string }[];
}) {
  const t = useTranslations("tenders.request");
  const words = useTranslations("tenders.referenceImages");
  const [state, formAction, isPending] = useActionState(assignReferenceImageAction, initialState);
  useUnfoldsWhenRefused(state);
  const choice = useKeptChoice(picture.tenderItemId ?? "", state);
  const linked = items.find((item) => item.id === choice.value);

  return (
    <form action={formAction} className="min-w-0">
      <input type="hidden" name="tenderId" value={tenderId} />
      <input type="hidden" name="imageId" value={picture.id} />
      <div className="flex items-center gap-2">
        <span
          className={cn(
            "rounded-control has-focus-visible:outline-ring relative flex h-7 items-center gap-0.5 border border-transparent pr-1 pl-2 text-xs whitespace-nowrap has-focus-visible:outline-2 lg:h-6",
            linked ? "text-muted-foreground hover:bg-hover" : "border-key-line bg-key shadow-key font-medium",
            isPending && "text-ink-faint",
          )}
        >
          <span aria-hidden>{linked ? t("itemNumber", { number: linked.number }) : words("unassigned")}</span>
          <ChevronDown aria-hidden className="text-icon size-4" />
          <KeepingSelect
            // A saved choice comes back as a new default, and this is what makes it show.
            key={choice.value}
            name="tenderItemId"
            aria-label={t("pictureOf", { name: picture.name })}
            defaultValue={choice.value}
            className="absolute -inset-y-[9px] inset-x-0 w-full cursor-default appearance-none text-base opacity-0 lg:inset-y-0"
            onChange={choice.pick}
          >
            <option value="">{words("unassignedOption")}</option>
            {items.map((item) => (
              <option key={item.id} value={item.id}>
                {t("itemOption", { number: item.number, name: item.productName })}
              </option>
            ))}
          </KeepingSelect>
        </span>
        {/* Refused, the choice still stands there, and picking what is picked saves nothing. */}
        {state.error === undefined ? null : <SaveChoice isPending={isPending} />}
      </div>
      <ImageProblemNotice error={state.error} />
    </form>
  );
}

function SaveChoice({ isPending }: { isPending: boolean }) {
  const t = useTranslations("tenders.outcome");
  // Saved, it goes, and the keyboard goes on from the choice.
  const button = useHandsOnFocus<HTMLButtonElement>(({ form }) => () => form?.querySelector("select"));

  return (
    <button
      ref={button}
      type="submit"
      className={buttonVariants({ variant: "outline", size: "sm" })}
      {...whileBusy(isPending)}
    >
      {t(isPending ? "saving" : "save")}
    </button>
  );
}

function AddPictures({ tenderId, allowance }: { tenderId: string; allowance: number | null }) {
  const t = useTranslations("tenders.referenceImages");
  const input = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const { error, progress, busy, upload } = useImageUpload({ allowance });
  useUnfoldsWhenRefused(useMemo(() => ({ error }), [error]));

  return (
    <div className="flex min-w-0 flex-col gap-label">
      <label className={cn(addKey, "has-focus-visible:outline-ring relative has-focus-visible:outline-2", busy && "text-ink-faint")}>
        <Plus aria-hidden className="text-icon size-4" />
        {t("add")}
        <input
          ref={input}
          type="file"
          multiple
          accept={imageAccept}
          aria-describedby={hintId}
          {...whileBusy(busy)}
          className="absolute inset-0 size-full cursor-default opacity-0"
          onChange={async (event) => {
            const files = [...(event.target.files ?? [])];
            if (busy || files.length === 0) return;

            try {
              await upload(files, {
                sign: (images: PendingImage[]) =>
                  signReferenceImageUploadsAction({ tenderId, images }),
                record: (storagePaths: string[]) =>
                  recordReferenceImagesAction({ tenderId, storagePaths }),
              });
            } finally {
              if (input.current) input.current.value = "";
            }
          }}
        />
      </label>
      <span id={hintId} hidden>
        {t("hint")}
      </span>
      {progress ? (
        <p role="status" className="type-quiet">
          {t("uploading", { done: progress.done, total: progress.total })}
        </p>
      ) : null}
      <ImageProblemNotice error={error ?? undefined} />
    </div>
  );
}
