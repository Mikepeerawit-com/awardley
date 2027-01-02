import { crc32, deflateSync, inflateSync } from "node:zlib";

import sharp from "sharp";

/** Made-up pictures for the papers, whole and damaged. */

type Kind = { width: number; height: number; bits: number; colour: number; interlace: number };

/** A PNG, of one point unless told. `inside` is its packed points, `before` more of its chunks. */
export function png(inside: Buffer, kind: Partial<Kind> = {}, before: Buffer[] = []): Buffer {
  const { width = 1, height = 1, bits = 8, colour = 2, interlace = 0 } = kind;
  const head = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, bits, colour, 0, 0, interlace]);

  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);

  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", head),
    ...before,
    chunk("IDAT", inside),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export function chunk(type: string, data: Buffer): Buffer {
  const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
  const named = Buffer.concat([Buffer.from(type), data]);

  length.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc32(named));

  return Buffer.concat([length, named, sum]);
}

/** One white point, packed. It has nothing to see through. */
export const white = deflateSync(Buffer.from([0, 255, 255, 255]));

/** Points that can be unpacked, and not one row of them. */
export const noRow = png(deflateSync(Buffer.alloc(0)));

/** Red, 24 by 16 points. */
export const jpeg = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERX" +
    "RTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2Nj" +
    "Y2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAAQABgDASIAAhEBAxEB/8QAFwABAQEBAAAAAAAAAAAAAAAA" +
    "BAACBf/EABYQAQEBAAAAAAAAAAAAAAAAAAABA//EABYBAQEBAAAAAAAAAAAAAAAAAAQFBv/EABgRAAIDAAAAAAAA" +
    "AAAAAAAAAAADAQIh/9oADAMBAAIRAxEAPwDj4w7GCYw7GAsSalsi8Ym8YgrJ0n2nT//Z",
  "base64",
);

/** The same, written in passes that each make it sharper. */
export const progressive = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERX" +
    "RTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2Nj" +
    "Y2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wgARCAAQABgDASIAAhEBAxEB/8QAFwABAQEBAAAAAAAAAAAAAAAA" +
    "AwABBP/EABYBAQEBAAAAAAAAAAAAAAAAAAMEBf/aAAwDAQACEAMQAAAB43Fw1Gtgn//EABUQAQEAAAAAAAAAAAAA" +
    "AAAAAAAB/9oACAEBAAEFAoiIiP/EABYRAQEBAAAAAAAAAAAAAAAAAAABAv/aAAgBAwEBPwHSv//EABYRAQEBAAAA" +
    "AAAAAAAAAAAAAAIAAf/aAAgBAgEBPwFC0X//xAAUEAEAAAAAAAAAAAAAAAAAAAAg/9oACAEBAAY/Al//xAAUEAEA" +
    "AAAAAAAAAAAAAAAAAAAg/9oACAEBAAE/IV//AP/aAAwDAQACAAMAAAAQNP8A/8QAFhEBAQEAAAAAAAAAAAAAAAAA" +
    "AAEh/9oACAEDAQE/ELVr/8QAFREBAQAAAAAAAAAAAAAAAAAAACH/2gAIAQIBAT8QFH//xAAVEAEBAAAAAAAAAAAA" +
    "AAAAAAAAAf/aAAgBAQABPxCEIQhD/9k=",
  "base64",
);

const scan = jpeg.indexOf(Buffer.from("ffda", "hex"));

/** The same, with one or two bytes of it changed. */
function changed(bytes: Record<number, number>): Buffer {
  const copy = Buffer.from(jpeg);

  for (const [at, byte] of Object.entries(bytes)) copy[Number(at)] = byte;

  return copy;
}

/** Each can be opened, and would be a blank on a paper. */
export const damaged = {
  /** Its points are there, for a colour that the picture doesn't have. */
  otherColour: changed({ [scan + 5]: 9 }),
  /** Two of its colours are in each other's place. */
  swapped: changed({ [scan + 7]: jpeg[scan + 9], [scan + 9]: jpeg[scan + 7] }),
  /** Its first part says to be another than it is. */
  otherPart: changed({ 3: 0xdd }),
};

/**
 * The one picture in a PDF, as a reader of it has to draw it: red, green, blue and alpha of each
 * point, from the file's own words about how they are written.
 */
export async function pictureInPdf(pdf: Uint8Array) {
  const parts = new Map(
    [
      ...Buffer.from(pdf)
        .toString("latin1")
        .matchAll(/(\d+) 0 obj\n((?:(?!endobj)[\s\S])*?)\nendobj/g),
    ].map(([, id, body]) => [id, body]),
  );
  const ofPart = (body: string, name: string) =>
    parts.get(new RegExp(`/${name} (\\d+) 0 R`).exec(body)?.[1] ?? "");
  const inside = (body: string) =>
    Buffer.from(
      body.slice(body.indexOf("stream\n") + 7, body.lastIndexOf("\nendstream")),
      "latin1",
    );
  const number = (body: string, name: string) =>
    Number(new RegExp(`/${name} (\\d+)`).exec(body)![1]);

  const picture = [...parts.values()].find((body) => body.includes("/ColorSpace /DeviceRGB"));

  if (!picture || number(picture, "BitsPerComponent") !== 8) {
    throw new Error("no picture in plain red, green and blue");
  }

  const [width, height] = [number(picture, "Width"), number(picture, "Height")];
  const how = ofPart(picture, "DecodeParms");
  const mask = ofPart(picture, "SMask");
  // Written as in a PNG, or point after point.
  const colours =
    how && number(how, "Predictor") === 15
      ? await sharp(png(inside(picture), { width, height }))
          .raw()
          .toBuffer()
      : inflateSync(inside(picture));
  const alpha = mask && inflateSync(inside(mask));
  const points = Array.from({ length: width * height }, (_, i) => [
    ...colours.subarray(3 * i, 3 * i + 3),
    alpha ? alpha[i] : 255,
  ]);

  return { width, height, points };
}
