import type { PricesFrom } from "./goes-with-item";

/**
 * **What the question before an Item is removed says goes with it, in short.** The page sends it
 * back with the answer, and the server removes the Item only if it still holds. Made of nothing
 * but what this reader was told. A null for the prices is a page that could not read them, and
 * never what the server finds.
 */
export function lossesMark(
  productName: string,
  prices: Omit<PricesFrom, "name">[] | null,
  pictureCount: number,
): string {
  return JSON.stringify([
    productName,
    prices
      ?.map(({ userId, count, hasPhotos }) => [userId, count, hasPhotos])
      .toSorted(([a], [b]) => (a < b ? -1 : 1)) ?? null,
    pictureCount,
  ]);
}
