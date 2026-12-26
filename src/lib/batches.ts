/**
 * How many ids one request may name. PostgREST takes a filter in the URL, and the gateway
 * in front of it answers `414` at about 200 uuids — which every caller reads as "no rows",
 * so an over-long filter is not an error on a screen but Quotes that are not there.
 */
export const idsPerRequest = 100;

/** How many of those requests are in flight at once. */
const atOnce = 5;

/** What `read` answers for a list of ids of any length, asked for a batch at a time. */
export async function inBatches<T>(
  ids: string[],
  read: (batch: string[]) => Promise<Iterable<T>>,
): Promise<T[]> {
  const batches: string[][] = [];
  const all: T[] = [];

  for (let at = 0; at < ids.length; at += idsPerRequest) {
    batches.push(ids.slice(at, at + idsPerRequest));
  }

  for (let at = 0; at < batches.length; at += atOnce) {
    for (const answer of await Promise.all(batches.slice(at, at + atOnce).map(read))) {
      all.push(...answer);
    }
  }

  return all;
}
