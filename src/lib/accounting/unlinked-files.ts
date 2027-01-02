import "server-only";

import { createServiceClient } from "@/lib/supabase/service-client";

import { billBucket } from "./bill-file";
import { paymentBucket } from "./payment-file";

/** Where files are kept, and what the database says of each that nothing there has. */
const stores = [
  { bucket: paymentBucket, unlinked: "unlinked_payment_files" },
  { bucket: billBucket, unlinked: "unlinked_bill_files" },
] as const;

/**
 * Clears the files that were sent for a payment and that no payment has: taken off again, or left
 * on a page that was closed. The database says which, a day after none of them can be saved any
 * more, so no save can meet it. One that could not be removed is named again the next day.
 *
 * So are the files of suppliers' bills that landed after they were taken off the list (ADR-0052).
 *
 * `cleared: null` is a run that could not ask or remove, like the trials' `lapsed`.
 */
export async function clearUnlinkedFiles(): Promise<{ cleared: number | null }> {
  const cleared = await Promise.all(stores.map(clearedIn));

  return { cleared: cleared.reduce((all, some) => (all === null || some === null ? null : all + some)) };
}

async function clearedIn({ bucket, unlinked }: (typeof stores)[number]): Promise<number | null> {
  try {
    const service = createServiceClient();
    const { data: paths, error } = await service.rpc(unlinked);

    if (error !== null) return null;
    if (paths.length === 0) return 0;

    const removed = await service.storage.from(bucket).remove(paths);

    return removed.error === null ? removed.data.length : null;
  } catch {
    return null;
  }
}
