import "server-only";

import { withoutDetails } from "./jpeg";

type Doc = PDFKit.PDFDocument;

/** What PDFKit makes of a picture's bytes. It has `data` for a JPEG only. */
type Opened = { data?: Buffer };

/** Whole, inside the box, on its floor. Throws for what is no picture inside. */
export function putPicture(
  doc: Doc,
  bytes: Uint8Array,
  x: number,
  y: number,
  width: number,
  height: number,
  align?: "right",
) {
  const image = opened(doc, bytes);

  // The way up that a photograph says it is was read before that is taken off it with the rest.
  if (image.data) image.data = withoutDetails(image.data);

  doc.image(image as unknown as Buffer, x, y, {
    fit: [width, height],
    valign: "bottom",
    align,
  });
}

function opened(doc: Doc, bytes: Uint8Array): Opened {
  const { openImage } = doc as unknown as { openImage(bytes: Buffer): Opened };

  return openImage.call(doc, Buffer.from(bytes));
}
