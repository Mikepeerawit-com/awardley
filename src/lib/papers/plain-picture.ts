import "server-only";

import sharp from "sharp";

/** A PNG and a JPEG begin with these. Nothing else is opened. */
const beginnings = [Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from("ffd8ff", "hex")];

/** More points than any picture for a paper has. A small file can hold a huge picture. */
const mostPoints = 25_000_000;

/**
 * At least 500 points to the inch where a paper shows a picture largest: a logo 9.4 cm wide, or a
 * stamp 2.1 cm high. At four bytes a point it is under the 5 MB of the bucket, whatever it shows.
 */
const largest = { width: 2000, height: 600 };

/**
 * The same picture as a plain PNG, which is what is kept: 8 bits in red, green and blue, with an
 * alpha channel if it had anything to see through, the way up it is looked at, and without what a
 * camera wrote beside it. PDFKit puts some other kinds on a paper wrongly. Null when a part of it
 * can't be read.
 */
export async function plainPicture(bytes: Uint8Array): Promise<Buffer<ArrayBuffer> | null> {
  const picture = Buffer.from(bytes);

  if (!beginnings.some((start) => picture.subarray(0, start.length).equals(start))) return null;

  try {
    return await sharp(picture, { failOn: "warning", limitInputPixels: mostPoints })
      .autoOrient()
      .resize({ ...largest, fit: "inside", withoutEnlargement: true })
      .toColourspace("srgb")
      .png({ palette: false, progressive: false })
      .toBuffer();
  } catch {
    return null;
  }
}
