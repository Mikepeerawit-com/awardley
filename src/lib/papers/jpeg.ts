/**
 * A JPEG without what a camera or a program wrote beside the picture: the place, the day, a name.
 * What tells how to draw it stays, which is its tables and Adobe's own colour mark.
 */
export function withoutDetails(jpeg: Buffer): Buffer {
  const kept = [jpeg.subarray(0, 2)];
  let at = 2;

  while (at + 4 <= jpeg.length && jpeg[at] === 0xff) {
    const marker = jpeg[at + 1];

    // Padding before a marker.
    if (marker === 0xff) {
      at += 1;
      continue;
    }

    let end = at + 2 + jpeg.readUInt16BE(at + 2);

    // The picture itself follows its head, up to a marker that is not part of it.
    if (marker === 0xda) {
      while (end < jpeg.length && !(jpeg[end] === 0xff && isMarker(jpeg[end + 1]))) end += 1;
    }

    const details = (marker >= 0xe1 && marker <= 0xef && marker !== 0xee) || marker === 0xfe;

    if (!details) kept.push(jpeg.subarray(at, end));
    at = end;

    // Its end. Some cameras put a second picture after it, with details of its own.
    if (jpeg[at] === 0xff && jpeg[at + 1] === 0xd9) {
      return Buffer.concat([...kept, jpeg.subarray(at, at + 2)]);
    }
  }

  throw new Error("not a whole JPEG");
}

/** Not a byte of the picture, a restart in it, or padding, which may stand before either. */
const isMarker = (byte: number) => byte !== 0 && byte !== 0xff && !(byte >= 0xd0 && byte <= 0xd7);
