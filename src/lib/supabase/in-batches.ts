import type { PostgrestError } from "@supabase/supabase-js";

/** `max_rows` in supabase/config.toml: the API cuts a longer answer off and does not say so. */
export const batchSize = 1_000;

type Page<T> = PromiseLike<{ data: T[] | null; error: PostgrestError | null }>;

/**
 * Every row of an answer that may be longer than one call returns.
 *
 * `page` must sort by something unique, or a row can fall between two batches. A batch that
 * fails throws, because half an answer is not told apart from a whole one: a screen drawn
 * from it would rank a Quote that is Ruled Out, or show a price somebody saved as empty.
 */
export async function everyRow<T>(page: (from: number, to: number) => Page<T>): Promise<T[]> {
  const rows: T[] = [];

  for (;;) {
    const { data, error } = await page(rows.length, rows.length + batchSize - 1);

    if (error !== null) {
      throw new Error(`Could not read every row: ${error.message}`, { cause: error });
    }

    rows.push(...(data ?? []));

    if ((data ?? []).length < batchSize) return rows;
  }
}

/**
 * How many ids one `.in()` may name. PostgREST takes a filter in the URL, and the gateway
 * in front of it answers `414` at about 200 uuids — which a caller that does not look at the
 * error reads as "no rows": not an error on a screen but Quotes that are not there.
 */
const idsPerFilter = 100;

/** How many of those requests are in flight at once. */
const atOnce = 5;

/**
 * What `read` answers for a list of ids of any length, asked for a batch at a time. `size` is
 * for a read that sends its ids in the body, where only the length of the answer limits it.
 */
export async function inBatches<T>(
  ids: string[],
  read: (batch: string[]) => Promise<Iterable<T>>,
  size = idsPerFilter,
): Promise<T[]> {
  const batches: string[][] = [];
  const all: T[] = [];

  for (let at = 0; at < ids.length; at += size) batches.push(ids.slice(at, at + size));

  for (let at = 0; at < batches.length; at += atOnce) {
    for (const answer of await Promise.all(batches.slice(at, at + atOnce).map(read))) {
      all.push(...answer);
    }
  }

  return all;
}

/**
 * Every row about any of these ids, however many of either there are.
 *
 * `page` sorts as it does for {@link everyRow}. That order holds within one id's rows and not
 * across the whole answer, which is what a caller that groups by the id needs.
 */
export function everyRowAbout<T>(
  ids: string[],
  page: (ids: string[], from: number, to: number) => Page<T>,
): Promise<T[]> {
  return inBatches(ids, (some) => everyRow<T>((from, to) => page(some, from, to)));
}
