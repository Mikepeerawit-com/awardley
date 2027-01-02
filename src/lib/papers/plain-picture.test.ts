import { deflateSync } from "node:zlib";

import PDFDocument from "pdfkit";
import { expect, it } from "vitest";

import {
  chunk,
  damaged,
  jpeg,
  noRow,
  pictureInPdf,
  png,
  progressive,
  white,
} from "@/test/pictures";

import { plainPicture } from "./plain-picture";
import { putPicture } from "./put-picture";

/** What is kept of an upload is a plain copy, and a paper shows that as the upload looks. */

const red = [255, 0, 0];
const blue = [0, 0, 255];
const clearRed = [...red, 0];
const packed = (...bytes: number[]) => deflateSync(Buffer.from(bytes));
/** A table of two colours, blue and red. */
const table = chunk("PLTE", Buffer.from([...blue, ...red]));
const firstIsClear = chunk("tRNS", Buffer.from([0]));
/** Colours that a picture suggests and does not use. */
const spare = [chunk("PLTE", Buffer.from([255, 255, 255]))];
/** Two by two points: each of the first two on its own, and then a row. */
const interlaced = packed(0, ...red, 0, 0, 255, 0, 0, ...blue, 255, 255, 255);
const twoByTwo = { width: 2, height: 2, interlace: 1 };

/** On a paper, as `file.ts` puts it there. */
async function drawn(upload: Buffer) {
  const copy = await plainPicture(upload);
  const doc = new PDFDocument();
  const parts: Buffer[] = [];

  expect(copy).not.toBeNull();
  // Its bits, its kind of colour, and that it is not interlaced.
  expect([copy![24], [2, 6].includes(copy![25]), copy![28]]).toEqual([8, true, 0]);

  const done = new Promise((resolve) => doc.on("end", resolve));

  doc.on("data", (part: Buffer) => parts.push(part));
  putPicture(doc, copy!, 0, 0, 100, 100);
  doc.end();
  await done;

  return pictureInPdf(Buffer.concat(parts));
}

it.each([
  ["a PNG", png(white), [[255, 255, 255, 255]]],
  ["an alpha channel", png(packed(0, ...red, 128), { colour: 6 }), [[...red, 128]]],
  ["colours it doesn't use", png(packed(0, ...red), {}, spare), [[...red, 255]]],
  [
    "colours it doesn't use, and an alpha channel",
    png(packed(0, ...red, 128), { colour: 6 }, spare),
    [[...red, 128]],
  ],
  [
    "an interlaced PNG",
    png(interlaced, twoByTwo),
    [
      [...red, 255],
      [0, 255, 0, 255],
      [...blue, 255],
      [255, 255, 255, 255],
    ],
  ],
  [
    "an interlaced PNG with a clear colour",
    png(interlaced, twoByTwo, [chunk("tRNS", Buffer.from([0, 255, 0, 0, 0, 0]))]),
    [clearRed, [0, 255, 0, 255], [...blue, 255], [255, 255, 255, 255]],
  ],
  [
    "a small table with a clear colour",
    png(packed(0, 0b00010000), { width: 2, bits: 4, colour: 3 }, [table, firstIsClear]),
    [
      [...red, 255],
      [...blue, 0],
    ],
  ],
])("shows %s as it is", async (_, upload, points) => {
  expect((await drawn(upload)).points).toEqual(points);
});

it.each([
  ["a JPEG", jpeg],
  ["a progressive JPEG", progressive],
])("shows %s as it is", async (_, upload) => {
  const { width, height, points } = await drawn(upload);

  expect([width, height]).toEqual([24, 16]);
  for (const [r, g, b] of points) expect(r).toBeGreaterThan(Math.max(g, b) + 40);
});

it("turns a photograph the way it was held, and leaves out what the camera wrote", async () => {
  const says = Buffer.concat([
    Buffer.from("Exif\0\0MM\0*\0\0\0\x08\0\x02", "latin1"),
    // What it shows, in 13 letters that follow, and then that its top is at the right.
    Buffer.from("010e00020000000d00000026" + "011200030000000100060000" + "00000000", "hex"),
    Buffer.from("Secret place\0"),
  ]);
  const head = Buffer.from([0xff, 0xe1, 0, says.length + 2]);
  const photograph = Buffer.concat([jpeg.subarray(0, 2), head, says, jpeg.subarray(2)]);
  const { width, height, points } = await drawn(photograph);

  expect([width, height]).toEqual([16, 24]);
  // It has more green to its right, which is now below.
  expect(points.at(-8)![1]).toBeGreaterThan(points[8][1] + 60);
  expect(photograph.includes("Secret place")).toBe(true);
  expect((await plainPicture(photograph))!.includes("Secret place")).toBe(false);
});

it("makes a picture smaller that has far more points than a paper shows", async () => {
  const upload = png(deflateSync(Buffer.alloc(1500 * 4001)), {
    width: 4000,
    height: 1500,
    colour: 0,
  });
  const { width, height, points } = await drawn(upload);

  expect([width, height]).toEqual([1600, 600]);
  expect(points[0]).toEqual([0, 0, 0, 255]);
});

it.each([
  ["a PNG without a row", noRow],
  ["a PNG that lacks its last row", png(white, { height: 2 })],
  ["a PNG that was cut off", png(white).subarray(0, -20)],
  ["a JPEG for a colour it doesn't have", damaged.otherColour],
  ["a JPEG with two colours swapped", damaged.swapped],
  ["a JPEG with a wrong first part", damaged.otherPart],
  ["a JPEG that was cut off", jpeg.subarray(0, -12)],
  [
    "a JPEG that was cut off and closed",
    Buffer.concat([jpeg.subarray(0, -12), Buffer.from("ffd9", "hex")]),
  ],
  [
    "another kind of picture",
    Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'),
  ],
  // 36 million points in a few kilobytes.
  [
    "a small file with a huge picture",
    png(deflateSync(Buffer.alloc(6000 * 6001)), { width: 6000, height: 6000, colour: 0 }),
  ],
])("refuses %s", async (_, upload) => {
  expect(await plainPicture(upload)).toBeNull();
});
