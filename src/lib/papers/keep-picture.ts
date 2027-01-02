import "server-only";

import { currentUser, type SessionUser } from "@/lib/auth/session";
import { shownElsewhere } from "@/lib/org/shown-org";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";

import {
  paperPictureType,
  papersBucket,
  type PictureKind,
  type PictureProblem,
} from "./picture";
import { folderOf, paperPicturePaths } from "./pictures";

type Bucket = ReturnType<ReturnType<typeof createSessionClient>["storage"]["from"]>;

/** Apart from `pictures.ts`, so that only the settings take along what reads an upload. */

/**
 * Put a plain copy of the picture that landed in place of the one before, whose bytes then go. What
 * landed is never on a paper and goes in any case: while it can't be removed, nothing is replaced.
 */
export async function keepPaperPicture(
  {
    kind,
    storagePath,
    shownOrgId,
  }: { kind: PictureKind; storagePath: string; shownOrgId?: string },
  store: SessionCookieStore,
): Promise<{ ok: true } | { ok: false; reason: PictureProblem }> {
  const caller = await currentUser(store);

  if (shownElsewhere(caller, shownOrgId)) return { ok: false, reason: "other_org" };
  if (!caller || (kind !== "signature" && !caller.isOrgAdmin)) {
    return { ok: false, reason: "not_yours" };
  }

  const supabase = createSessionClient(store);
  const bucket = supabase.storage.from(papersBucket);
  const folder = folderOf(kind, caller);

  if (!storagePath.startsWith(folder) || storagePath.slice(folder.length).includes("/")) {
    return { ok: false, reason: "not_yours" };
  }

  // What is there, how big and of what type is asked of Storage and not of the browser.
  const { data: landed } = await bucket.info(storagePath);
  const type = paperPictureType({
    type: landed?.contentType ?? "",
    byteSize: landed?.size ?? 0,
  });

  if (!type.ok || !storagePath.endsWith(`.${type.extension}`)) {
    const isGone = await uploadIsGone(storagePath, bucket);

    return { ok: false, reason: landed && isGone ? "wrong_type" : "failed" };
  }

  const { data: bytes } = await bucket.download(storagePath);
  // Loaded here, because only this needs it.
  const { plainPicture } = await import("./plain-picture");
  const plain = bytes && (await plainPicture(new Uint8Array(await bytes.arrayBuffer())));

  if (!(await uploadIsGone(storagePath, bucket))) return { ok: false, reason: "failed" };
  if (!plain) return { ok: false, reason: bytes === null ? "failed" : "unreadable" };

  const copyType = paperPictureType({ type: "image/png", byteSize: plain.length });

  if (!copyType.ok) return copyType;

  const copyPath = `${folder}${crypto.randomUUID()}.${copyType.extension}`;
  const copy = await bucket.upload(copyPath, plain, { contentType: "image/png" });

  if (copy.error !== null) return { ok: false, reason: "failed" };

  const before = await pathNow(kind, caller, store);
  const { error } = await (kind === "logo"
    ? supabase
        .from("org_paper_details")
        .upsert({ org_id: caller.orgId, logo_path: copyPath }, { onConflict: "org_id" })
    : kind === "stamp"
      ? supabase
          .from("org_stamps")
          .upsert({ org_id: caller.orgId, storage_path: copyPath }, { onConflict: "org_id" })
      : supabase.from("signatures").upsert(
          {
            org_id: caller.orgId,
            user_id: caller.id,
            storage_path: copyPath,
          },
          { onConflict: "org_id,user_id" },
        ));

  if (error !== null) {
    // Tried once. If it stays, it is a plain copy that no paper names.
    await bucket.remove([copyPath]);

    return { ok: false, reason: "failed" };
  }

  // Refused by the database, and rightly, for a logo that a sent quotation has on it. So whether it
  // went is not asked: it is a plain copy as well, and the new one is in its place.
  if (before !== null) await bucket.remove([before]);

  return { ok: true };
}

/**
 * Remove what landed, and be sure of it, because it can say where and when a photograph was taken.
 * Storage answers a removal it did not make with an empty list and no error, and one that an
 * earlier try has made as well, so after an empty list it is asked what is there.
 */
async function uploadIsGone(storagePath: string, bucket: Bucket): Promise<boolean> {
  const at = storagePath.lastIndexOf("/");
  const name = storagePath.slice(at + 1);

  for (const wait of [0, 200, 800]) {
    await new Promise((resolve) => setTimeout(resolve, wait));

    const { data: removed } = await bucket.remove([storagePath]);

    if (removed === null) continue;
    if (removed.length === 1) return true;

    const { data: left } = await bucket.list(storagePath.slice(0, at), { search: name });

    if (left !== null && !left.some((object) => object.name === name)) return true;
  }

  return false;
}

async function pathNow(
  kind: PictureKind,
  caller: SessionUser,
  store: SessionCookieStore,
): Promise<string | null> {
  if (kind !== "logo") return (await paperPicturePaths(caller, store))[kind];

  const { data } = await createSessionClient(store)
    .from("org_paper_details")
    .select("logo_path")
    .eq("org_id", caller.orgId)
    .maybeSingle();

  return data?.logo_path ?? null;
}
