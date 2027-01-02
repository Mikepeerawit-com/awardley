import "server-only";

import { currentUser } from "@/lib/auth/session";
import {
  cleanFileName,
  fileKind,
  filesBucket,
  maxFilesAtOnce,
  pendingFileProblem,
  type FileProblem,
  type FileResult,
  type FileUpload,
  type PendingFile,
  type TenderFile,
  type UploadedFile,
} from "@/lib/files/files";
import { inOrg } from "@/lib/org/in-org";
import {
  createSessionClient,
  type SessionCookieStore,
} from "@/lib/supabase/session-client";
import { ownsTender } from "@/lib/tenders/viewer";

/**
 * The PDF, Excel and Word files on a Tender.
 *
 * The road is the images' one: sign, let the browser upload straight to Storage, then
 * record what landed. Everything goes through the caller's *session* client, so the
 * policies in 20261229000000_a_tender_keeps_its_files.sql are what keep one organisation
 * out of another's files, and what decide who may remove one.
 *
 * Everybody in the organisation may open every file, prices or not. The screen says so.
 */

type Client = ReturnType<typeof createSessionClient>;

/** A read link is made at the tap, so it only has to live long enough to be followed. */
const readLinkSeconds = 60;

/** A signed upload per file, in the order given, or the reason there is none. */
export async function signTenderFileUploads(
  { tenderId, files }: { tenderId: string; files: PendingFile[] },
  store: SessionCookieStore,
): Promise<FileResult<{ uploads: FileUpload[] }>> {
  const caller = await currentUser(store);

  if (!caller) return { ok: false, reason: "forbidden" };

  const problem = pendingFileProblem(files);

  if (problem) return { ok: false, reason: problem };

  const supabase = createSessionClient(store);

  // Another organisation's Tender and a deleted one are the same answer through RLS.
  const { data: tender } = await supabase
    .from("tenders")
    .select("id")
    .match(inOrg(caller.orgId, tenderId))
    .maybeSingle();

  if (!tender) return { ok: false, reason: "not_found" };

  const uploads: FileUpload[] = [];

  // All asked for at once: none depends on another, and the answers keep the order given.
  const signed = await Promise.all(
    files.map((file) => {
      // A name of our own. What the person called it is kept on the row and nowhere else.
      const extension = fileKind(cleanFileName(file.name))!.extension;

      return supabase.storage
        .from(filesBucket)
        .createSignedUploadUrl(
          `${folderOf(caller.orgId, tender.id)}${crypto.randomUUID()}.${extension}`,
        );
    }),
  );

  for (const { data, error } of signed) {
    if (error !== null || !data) return { ok: false, reason: "failed" };

    uploads.push({ storagePath: data.path, token: data.token });
  }

  return { ok: true, uploads };
}

/**
 * Write down what landed.
 *
 * The browser only says where its files went. What is there, how big it is and what type
 * it is are asked of Storage, so a row never repeats a claim.
 */
export async function recordTenderFiles(
  { tenderId, files }: { tenderId: string; files: UploadedFile[] },
  store: SessionCookieStore,
): Promise<FileResult> {
  const caller = await currentUser(store);

  const supabase = createSessionClient(store);

  if (!caller) return abandon("forbidden", files, supabase);
  if (files.length === 0) return { ok: false, reason: "no_files" };
  if (files.length > maxFilesAtOnce) return abandon("too_many", files, supabase);

  const folder = folderOf(caller.orgId, tenderId);

  if (
    !files.every(
      ({ storagePath }) =>
        storagePath.startsWith(folder) && !storagePath.slice(folder.length).includes("/"),
    )
  ) {
    return abandon("not_found", files, supabase);
  }

  const looked = await Promise.all(files.map((file) => lookAt(file, supabase)));
  const refused = looked.find((file) => "problem" in file);

  if (refused && "problem" in refused) {
    return abandon(refused.problem, files, supabase);
  }

  const { error } = await supabase.from("tender_files").insert(
    looked.flatMap((file) =>
      "problem" in file
        ? []
        : [{ org_id: caller.orgId, tender_id: tenderId, uploaded_by_user_id: caller.id, ...file }],
    ),
  );

  return error === null ? { ok: true } : abandon("failed", files, supabase);
}

/** The Tender's files, newest first, or null when they could not be read. */
export async function listTenderFiles(
  tenderId: string,
  callerId: string,
  store: SessionCookieStore,
): Promise<TenderFile[] | null> {
  const { data, error } = await createSessionClient(store)
    .from("tender_files")
    .select(
      "id, file_name, byte_size, uploaded_at, uploaded_by_user_id, " +
        "uploader:users!tender_files_uploaded_by_user_id_fkey(name), " +
        "tender:tenders!tender_files_tender_id_fkey(owner_user_id)",
    )
    .eq("tender_id", tenderId)
    .order("uploaded_at", { ascending: false })
    // One drop is one insert and so one instant. The id only keeps the order still.
    .order("id")
    .overrideTypes<TenderFileDbRow[], { merge: false }>();

  if (error !== null) return null;

  return data.map((row) => ({
    id: row.id,
    name: row.file_name,
    byteSize: row.byte_size,
    uploadedAt: row.uploaded_at,
    uploadedByName: row.uploader?.name ?? "",
    mayRemove: mayRemove(row, callerId),
  }));
}

/**
 * A link to one file, good for a minute.
 *
 * A PDF opens where it is, on Storage's address. Excel and Word come down as downloads
 * under the name the person knows. The name is put on the link here and not through the
 * client's `download` option, which encodes it a second time: a Chinese name would arrive
 * as a row of per-cent signs.
 */
export async function openTenderFile(
  { tenderId, fileId }: { tenderId: string; fileId: string },
  store: SessionCookieStore,
): Promise<FileResult<{ url: string }>> {
  const caller = await currentUser(store);

  if (!caller) return { ok: false, reason: "forbidden" };

  const supabase = createSessionClient(store);
  const { data: file } = await supabase
    .from("tender_files")
    .select("storage_path, file_name, content_type")
    .match(inOrg(caller.orgId, fileId))
    .eq("tender_id", tenderId)
    .maybeSingle();

  if (!file) return { ok: false, reason: "not_found" };

  const { data, error } = await supabase.storage
    .from(filesBucket)
    .createSignedUrl(file.storage_path, readLinkSeconds);

  if (error !== null || !data) return { ok: false, reason: "not_found" };

  const url = new URL(data.signedUrl);

  if (file.content_type !== "application/pdf") {
    url.searchParams.set("download", file.file_name);
  }

  return { ok: true, url: url.toString() };
}

/**
 * Take a file off its Tender: mark the row, remove the bytes, then delete the row.
 *
 * The row goes last, so whatever fails leaves the file listed and this can be asked again.
 * The mark is what lets the bytes go first: the database refuses to remove an object whose
 * row does not carry it.
 */
export async function removeTenderFile(
  fileId: string,
  store: SessionCookieStore,
): Promise<FileResult> {
  const caller = await currentUser(store);

  if (!caller) return { ok: false, reason: "forbidden" };

  const supabase = createSessionClient(store);
  const { data: file } = await supabase
    .from("tender_files")
    .select(
      "storage_path, uploaded_by_user_id, " +
        "tender:tenders!tender_files_tender_id_fkey(owner_user_id)",
    )
    .match(inOrg(caller.orgId, fileId))
    .maybeSingle()
    .overrideTypes<
      Pick<TenderFileDbRow, "uploaded_by_user_id" | "tender"> & { storage_path: string },
      { merge: false }
    >();

  if (!file) return { ok: false, reason: "not_found" };
  // The delete policy refuses this too, but by matching nothing, which says no reason.
  if (!mayRemove(file, caller.id)) return { ok: false, reason: "not_yours" };

  const marked = await supabase
    .from("tender_files")
    .update({ being_removed: true })
    .eq("id", fileId)
    .select("id");

  if (marked.error !== null) return { ok: false, reason: "not_removed" };
  if (marked.data.length !== 1) return { ok: false, reason: "not_found" };

  if (!(await bytesAreGone(file.storage_path, supabase))) {
    return { ok: false, reason: "not_removed" };
  }

  const { data, error } = await supabase
    .from("tender_files")
    .delete()
    .eq("id", fileId)
    .select("id");

  if (error !== null) return { ok: false, reason: "not_removed" };

  return data.length === 1 ? { ok: true } : { ok: false, reason: "not_found" };
}

/**
 * Remove one object, and be sure of it.
 *
 * Storage answers a removal it did not make with an empty list and no error. That is also
 * its answer when an earlier attempt already took the bytes, so an empty list is looked
 * into rather than believed either way.
 */
async function bytesAreGone(storagePath: string, supabase: Client): Promise<boolean> {
  const bucket = supabase.storage.from(filesBucket);
  const { data: removed, error } = await bucket.remove([storagePath]);

  if (error !== null) return false;
  if (removed.length === 1) return true;

  const at = storagePath.lastIndexOf("/");
  const name = storagePath.slice(at + 1);
  const { data: left, error: unread } = await bucket.list(storagePath.slice(0, at), {
    search: name,
  });

  return unread === null && !left.some((object) => object.name === name);
}

function folderOf(orgId: string, tenderId: string): string {
  return `${orgId}/tenders/${tenderId}/`;
}

function mayRemove(
  row: Pick<TenderFileDbRow, "uploaded_by_user_id" | "tender">,
  callerId: string,
): boolean {
  return (
    row.uploaded_by_user_id === callerId ||
    ownsTender({ ownerUserId: row.tender?.owner_user_id ?? null, callerId })
  );
}

/** One stored object as its row, from what Storage says it is. */
async function lookAt(
  { storagePath, name }: UploadedFile,
  supabase: Client,
): Promise<
  | { storage_path: string; file_name: string; content_type: string; byte_size: number }
  | { problem: FileProblem }
> {
  const { data } = await supabase.storage.from(filesBucket).info(storagePath);

  if (!data) return { problem: "not_uploaded" };

  const fileName = cleanFileName(name);
  const byteSize = data.size ?? 0;
  const problem = pendingFileProblem([
    { name: fileName, byteSize, reportedType: data.contentType ?? "" },
  ]);

  if (problem) return { problem };

  const { contentType } = fileKind(fileName)!;

  // Its name, the path it was signed for and what was sent have to say one thing.
  if (contentType !== fileKind(storagePath)?.contentType || contentType !== data.contentType) {
    return { problem: "wrong_type" };
  }

  return {
    storage_path: storagePath,
    file_name: fileName,
    content_type: contentType,
    byte_size: byteSize,
  };
}

/**
 * Refuse, and take back the bytes nothing will ever point at. Safe on a path that is
 * already on a Tender: the storage policy will not remove one unless it is being removed.
 */
async function abandon(
  reason: FileProblem,
  files: UploadedFile[],
  supabase: Client,
): Promise<{ ok: false; reason: FileProblem }> {
  await supabase.storage.from(filesBucket).remove(files.map((file) => file.storagePath));

  return { ok: false, reason };
}

type TenderFileDbRow = {
  id: string;
  file_name: string;
  byte_size: number;
  uploaded_at: string;
  uploaded_by_user_id: string;
  uploader: { name: string } | null;
  tender: { owner_user_id: string } | null;
};
