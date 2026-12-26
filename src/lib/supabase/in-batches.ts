/**
 * How many ids one request may name.
 *
 * PostgREST takes a filter in the URL, and a uuid is 37 characters of it. The gateway in
 * front of it answers `414` somewhere between 210 and 400 ids — and every caller reads a
 * failed query as "no rows", so an over-long filter is not an error on a screen, it is
 * Quotes that quietly are not there. A Tender may hold 500 Items from one list.
 */
export const idsPerRequest = 100;

/** How many of those requests are in flight at once. */
const atOnce = 5;

/**
 * The rows of a query filtered by a list of ids, asked for a batch at a time.
 *
 * Rows come back batch by batch, so an `order` in the query holds **within** one id's own
 * rows and not across the whole answer. Every caller groups by that id.
 */
export async function inBatches<T>(
  ids: string[],
  query: (batch: string[]) => PromiseLike<{ data: T[] | null }>,
): Promise<T[]> {
  const batches: string[][] = [];

  for (let start = 0; start < ids.length; start += idsPerRequest) {
    batches.push(ids.slice(start, start + idsPerRequest));
  }

  const rows: T[] = [];

  for (let start = 0; start < batches.length; start += atOnce) {
    const answers = await Promise.all(batches.slice(start, start + atOnce).map(query));

    for (const { data } of answers) rows.push(...(data ?? []));
  }

  return rows;
}
