import "server-only";

import { createServiceClient } from "@/lib/supabase/service-client";

import { paymentBucket } from "./payment-file";

/**
 * Clears the files that were sent for a payment and that no payment has: taken off again, or left
 * on a page that was closed. The database says which, a day after none of them can be saved any
 * more, so no save can meet it. One that could not be removed is named again the next day.
 *
 * `cleared: null` is a run that could not ask or remove, like the trials' `lapsed`.
 */
export async function clearUnlinkedFiles(): Promise<{ cleared: number | null }> {
  try {
    const service = createServiceClient();
    const { data: paths, error } = await service.rpc("unlinked_payment_files");

    if (error !== null) return { cleared: null };
    if (paths.length === 0) return { cleared: 0 };

    const removed = await service.storage.from(paymentBucket).remove(paths);

    return { cleared: removed.error === null ? removed.data.length : null };
  } catch {
    return { cleared: null };
  }
}
