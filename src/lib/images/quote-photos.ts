import "server-only";

import { currentUser } from "@/lib/auth/session";
import type {
  ImageResult,
  PendingImage,
  StoredImageUpload,
} from "@/lib/images/images";
import { inOrg } from "@/lib/org/in-org";
import { orgSettingsOf } from "@/lib/org/org";
import { capReached } from "@/lib/plan/plan";
import {
  confirmUploaded,
  pendingProblem,
  removeObject,
  signUploads,
  signedReadUrls,
} from "@/lib/images/stored-images";
import { everyRowAbout } from "@/lib/supabase/in-batches";
import { writeProblem } from "@/lib/supabase/plan-cap-refusal";
import {
  createSessionClient,
  type SessionCookieStore,
} from "@/lib/supabase/session-client";

/**
 * Quote Photos: the pictures the *supplier* sent, showing what they can actually
 * provide.
 *
 * Load-bearing rather than decorative. On an Alternative they are often the only way to
 * judge how far the substitute really is from what the client asked for — which is the
 * judgement the whole comparison view exists to support, and one no amount of typed
 * description substitutes for.
 *
 * They point the opposite way to a Reference Image and attach to a different thing: a
 * Reference Image arrives per-Tender and is placed on an Item afterwards, because five
 * of them come in one email with nothing saying which is which. A Quote Photo has no
 * such ambiguity — it was taken of the thing being priced, on the call it was priced on
 * — so it attaches straight to the Quote and is never Unassigned.
 *
 * Everything underneath is the path built for #25 and reused unchanged: one private
 * bucket, `{org_id}/quotes/{quote_id}/{uuid}.{ext}`, browser-to-Storage through
 * `createSignedUploadUrl()`, signed URLs for reads, no generated derivatives.
 */

export type QuotePhotoUpload = StoredImageUpload;

/** One Quote Photo as a screen needs it. */
export type QuotePhoto = {
  id: string;
  /** A signed URL, perishable, and empty when the object behind the row has gone. */
  url: string;
  uploadedAt: string;
  uploadedByName: string;
};

/**
 * Sign an upload for each photo against a Quote that already exists.
 *
 * The Quote first, the photos second, and it cannot be the other way round: the path is
 * keyed by the Quote's id, so there is nothing to key against until the price is
 * recorded. That ordering is also the safer one — a call that ends with the price
 * written down and the photos missing is recoverable, and one that ends with photos and
 * no price is not.
 *
 * **The plan's cap is counted per Tender Item, not per Quote** (ADR-0040). The Quote is
 * where a photo attaches, but the Item is what the pictures are *of* — eight competing
 * Quotes on one Item is what compete-not-divide makes ordinary, and a cap of five per
 * Quote would be a cap of forty on the Item nobody wrote down. So the count crosses all
 * of that Item's Quotes, and the batch is refused whole the way {@link pendingProblem}
 * already refuses one.
 *
 * **Signing is where the app asks, and the database asks again as the rows are written**
 * (ADR-0040). So when two people sign the last place at once, the second to record is answered `plan_limit` and none of
 * that batch is recorded.
 */
export async function signQuotePhotoUploads(
  { quoteId, images }: { quoteId: string; images: PendingImage[] },
  store: SessionCookieStore,
): Promise<ImageResult<{ uploads: QuotePhotoUpload[] }>> {
  const caller = await currentUser(store);

  if (!caller) return { ok: false, reason: "forbidden" };

  const problem = pendingProblem(images);

  if (problem) return { ok: false, reason: problem };

  const supabase = createSessionClient(store);

  // RLS turns another org's Quote into no row, which is the same answer as one deleted
  // while the camera was open.
  const { data: quote } = await supabase
    .from("quotes")
    .select("id, tender_item_id")
    .match(inOrg(caller.orgId, quoteId))
    .maybeSingle();

  if (!quote) return { ok: false, reason: "not_found" };

  const { plan } = await orgSettingsOf(caller.orgId);

  // A null cap is no cap, and the cheapest question is the one not asked: counting an
  // Item's photos to hand the answer to a `capReached` that would say no whatever it is
  // would put a round trip on every signing an uncapped organisation ever does.
  if (plan.photosPerItemCap !== null) {
    const onTheItem = await countQuotePhotosOnItem(quote.tender_item_id, store);

    if (onTheItem === null || capReached(plan.photosPerItemCap, onTheItem, images.length)) {
      return { ok: false, reason: "plan_limit" };
    }
  }

  return signUploads(
    { orgId: caller.orgId, owner: "quotes", entityId: quoteId, images },
    supabase,
  );
}

/**
 * Record the objects that made it, after the browser has uploaded them.
 *
 * `storagePaths` is the subset that uploaded, not the batch that was signed: a phone
 * that lost its signal after the second of three photos should keep the two.
 */
export async function recordQuotePhotos(
  { quoteId, storagePaths }: { quoteId: string; storagePaths: string[] },
  store: SessionCookieStore,
): Promise<ImageResult<{ photoIds: string[] }>> {
  const caller = await currentUser(store);

  if (!caller) return { ok: false, reason: "forbidden" };

  const supabase = createSessionClient(store);
  const problem = await confirmUploaded(
    { orgId: caller.orgId, owner: "quotes", entityId: quoteId, storagePaths },
    supabase,
  );

  if (problem) return { ok: false, reason: problem };

  const { data, error } = await supabase
    .from("quote_photos")
    .insert(
      storagePaths.map((storagePath) => ({
        org_id: caller.orgId,
        quote_id: quoteId,
        storage_path: storagePath,
        uploaded_by_user_id: caller.id,
      })),
    )
    .select("id");

  if (error !== null || !data) return { ok: false, reason: writeProblem(error) };

  return { ok: true, photoIds: data.map((row) => row.id) };
}

/**
 * Every photo on one Quote, each with a signed read URL.
 *
 * `uploaded_at` then `id`, for the reason the Reference Image listing gives: a batch is
 * one insert statement and `now()` is transaction-stable, so every photo in it carries
 * the same timestamp to the microsecond and the tiebreak has to be something that does
 * not move.
 */
export async function listQuotePhotos(
  quoteId: string,
  store: SessionCookieStore,
): Promise<QuotePhoto[]> {
  return photosOf([quoteId], store);
}

/**
 * Every photo on every Quote for one Tender Item, keyed by Quote.
 *
 * One query for every hundred Quotes and one signing call, rather than one of each per Quote.
 * The comparison view renders a count badge against every Quote on the Item at once, and
 * eight competing Quotes is what compete-not-divide makes normal.
 */
export async function listQuotePhotosByQuote(
  quoteIds: string[],
  store: SessionCookieStore,
): Promise<Map<string, QuotePhoto[]>> {
  const byQuote = new Map<string, QuotePhoto[]>();

  if (quoteIds.length === 0) return byQuote;

  for (const photo of await photosOf(quoteIds, store)) {
    byQuote.set(photo.quoteId, [...(byQuote.get(photo.quoteId) ?? []), photo]);
  }

  return byQuote;
}

/**
 * Take a photo off its Quote, bytes and all.
 *
 * A supplier photo is the one attachment routinely taken with the wrong thing in frame,
 * on a phone, in a hurry — so it has to be removable. The row goes first and the object
 * second; `removeObject` carries the argument for that order.
 */
export async function removeQuotePhoto(
  photoId: string,
  store: SessionCookieStore,
): Promise<ImageResult> {
  const caller = await currentUser(store);

  if (!caller) return { ok: false, reason: "forbidden" };

  const supabase = createSessionClient(store);
  const { data: photo } = await supabase
    .from("quote_photos")
    .select("id, storage_path")
    .eq("id", photoId)
    .maybeSingle();

  if (!photo) return { ok: false, reason: "not_found" };

  const { data, error } = await supabase
    .from("quote_photos")
    .delete()
    .eq("id", photoId)
    .select("id");

  if (error !== null) return { ok: false, reason: "failed" };
  if (data.length !== 1) return { ok: false, reason: "not_found" };

  await removeObject(photo.storage_path, supabase);

  return { ok: true };
}

/** Which of these Quotes have a photo, as far as the reader may see them (ADR-0044). */
export async function quotesWithPhotos(
  quoteIds: string[],
  store: SessionCookieStore,
): Promise<Set<string>> {
  const supabase = createSessionClient(store);
  const rows = await everyRowAbout<{ quote_id: string }>(quoteIds, (ids, from, to) =>
    supabase.from("quote_photos").select("quote_id").in("quote_id", ids).order("id").range(from, to),
  );

  return new Set(rows.map((row) => row.quote_id));
}

/** The one read both listings are, differing only in whether they ask for one Quote or many. */
async function photosOf(
  quoteIds: string[],
  store: SessionCookieStore,
): Promise<(QuotePhoto & { quoteId: string })[]> {
  const supabase = createSessionClient(store);
  const rows = await everyRowAbout<QuotePhotoDbRow>(quoteIds, (ids, from, to) =>
    supabase
      .from("quote_photos")
      .select(
        "id, quote_id, storage_path, uploaded_at, " +
          "uploader:users!quote_photos_uploaded_by_user_id_fkey(name)",
      )
      .in("quote_id", ids)
      .order("uploaded_at")
      .order("id")
      .range(from, to)
      .overrideTypes<QuotePhotoDbRow[], { merge: false }>(),
  );
  const urls = await signedReadUrls(
    rows.map((row) => row.storage_path),
    supabase,
  );

  return rows.map((row) => ({
    id: row.id,
    quoteId: row.quote_id,
    url: urls.get(row.storage_path) ?? "",
    uploadedAt: row.uploaded_at,
    uploadedByName: row.uploader?.name ?? "",
  }));
}

/**
 * How many photos one Tender Item is already carrying, across every Quote on it.
 *
 * Asked of `quote_photo_count` rather than counted from the photos a reader can see,
 * because a member sees only their own Quotes' (ADR-0044) and the cap is on everybody's.
 * It counts no further than the plan's cap, and answers null on a plan with none.
 *
 * Null with a cap in force is a read that failed or an Item that is not here, and it is
 * answered as the cap being reached rather than as zero: every plan check fails closed
 * (ADR-0040, `noPlan`), because a read that failed open is a cap nobody can tell from a
 * lifted one. The Membership count in `members.ts` makes the same call.
 *
 * **Exported because the picker needs the same number the signing step will use.** The
 * cap is per Item across every Quote on it, so a screen's own list of photos cannot
 * answer it: a non-Owner is handed only their own Quotes (ADR-0020), and counting from
 * what they were shown would report an allowance larger than the one that exists — which
 * is the picker inviting somebody into the refusal it was added to prevent. What crosses
 * to that reader is a count and never a price: how many pictures an Item holds says
 * nothing about who quoted what.
 */
export async function countQuotePhotosOnItem(
  tenderItemId: string,
  store: SessionCookieStore,
): Promise<number | null> {
  const { data } = await createSessionClient(store).rpc("quote_photo_count", {
    item: tenderItemId,
  });

  return data;
}

/** Written out rather than inferred, for the reason `ReferenceImageDbRow` is. */
type QuotePhotoDbRow = {
  id: string;
  quote_id: string;
  storage_path: string;
  uploaded_at: string;
  uploader: { name: string } | null;
};
