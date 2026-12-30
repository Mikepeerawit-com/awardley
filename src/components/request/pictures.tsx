"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { ImageLightbox, type ViewableImage } from "@/components/images/image-lightbox";
import { cn } from "@/lib/utils";

export type NamedPicture = ViewableImage & { id: string; name: string };

/** Pictures in a line: each a small one that opens large, with the others beside it. */
export function PictureLine({ pictures, small = false }: { pictures: NamedPicture[]; small?: boolean }) {
  const [openAt, setOpenAt] = useState<number | null>(null);

  return (
    <>
      <ul className="flex flex-wrap gap-x-2 gap-y-0.5 lg:gap-1.5">
        {pictures.map((picture, index) => (
          <li key={picture.id} className="flex">
            <PictureKey picture={picture} small={small} onPress={() => setOpenAt(index)} />
          </li>
        ))}
      </ul>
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

/** One picture to press: 40 × 30 on a phone inside 44 px of tapping room, 32 × 24 on a computer. */
export function PictureKey({
  picture,
  small = false,
  withName = false,
  onPress,
}: {
  picture: NamedPicture;
  small?: boolean;
  withName?: boolean;
  onPress: () => void;
}) {
  const t = useTranslations("images");

  return (
    <button
      type="button"
      aria-label={picture.name}
      className="hover:decoration-key-line flex min-h-11 min-w-11 items-center gap-2 text-left underline-offset-3 hover:underline lg:min-h-0 lg:min-w-0"
      onClick={onPress}
    >
      {picture.url === "" ? (
        <span title={t("unavailable")} className={cn("bg-muted", thumb(small))} />
      ) : (
        // Signed for this reader and gone within the hour: nothing an image optimiser could
        // keep, so the plain element, as in the lightbox.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={picture.url}
          alt=""
          loading="lazy"
          className={cn("bg-muted object-cover", thumb(small))}
        />
      )}
      {withName ? <span className="min-w-0 break-words">{picture.name}</span> : null}
    </button>
  );
}

function thumb(small: boolean) {
  return cn("h-7.5 w-10 shrink-0 rounded-[3px]", small ? "lg:h-4.5 lg:w-6" : "lg:h-6 lg:w-8");
}
