import "server-only";

import { currentUser, type SessionUser } from "@/lib/auth/session";
import { shownElsewhere } from "@/lib/org/shown-org";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";

import type { PaperPictures } from "./paper";
import {
  paperPictureType,
  papersBucket,
  type PictureKind,
  type PictureProblem,
} from "./picture";

/**
 * The logo, the company stamp and a person's signature: sign, let the browser upload, record
 * (`keep-picture.ts`), as a Tender's files are. Who may read or change which is the database's rule.
 */

const readLinkSeconds = 60 * 60;

/** The signature is the caller's own. The stamp answers only an Org Admin. */
export async function paperPicturePaths(
  { id, orgId }: Pick<SessionUser, "id" | "orgId">,
  store: SessionCookieStore,
): Promise<{ signature: string | null; stamp: string | null }> {
  const supabase = createSessionClient(store);
  const [signature, stamp] = await Promise.all([
    supabase
      .from("signatures")
      .select("storage_path")
      .match({ org_id: orgId, user_id: id })
      .maybeSingle(),
    supabase.from("org_stamps").select("storage_path").eq("org_id", orgId).maybeSingle(),
  ]);

  return {
    signature: signature.data?.storage_path ?? null,
    stamp: stamp.data?.storage_path ?? null,
  };
}

export async function pictureAddress(
  path: string | null,
  store: SessionCookieStore,
): Promise<string | null> {
  if (path === null) return null;

  const { data } = await createSessionClient(store)
    .storage.from(papersBucket)
    .createSignedUrl(path, readLinkSeconds);

  return data?.signedUrl ?? null;
}

/**
 * The pictures as the file needs them. The signature and the stamp only when they were asked
 * for. Null when one could not be read: a paper is not sent out without its logo unnoticed.
 */
export async function pictureBytes(
  { logo, signature, stamp }: PaperPictures<string>,
  sign: boolean,
): Promise<PaperPictures<Uint8Array> | null> {
  const read = async (address: string | null) =>
    address === null
      ? null
      : fetch(address).then(async (answer) => {
          if (!answer.ok) throw new Error(`a picture answered ${answer.status}`);

          return new Uint8Array(await answer.arrayBuffer());
        });

  return Promise.all([
    read(logo),
    read(sign ? signature : null),
    read(sign ? stamp : null),
  ]).then(
    ([logo, signature, stamp]) => ({ logo, signature, stamp }),
    () => null,
  );
}

export async function signPaperPicture(
  {
    kind,
    file,
    shownOrgId,
  }: { kind: PictureKind; file: { type: string; byteSize: number }; shownOrgId?: string },
  store: SessionCookieStore,
): Promise<
  { ok: true; storagePath: string; token: string } | { ok: false; reason: PictureProblem }
> {
  const caller = await currentUser(store);

  if (shownElsewhere(caller, shownOrgId)) return { ok: false, reason: "other_org" };
  if (!caller || (kind !== "signature" && !caller.isOrgAdmin)) {
    return { ok: false, reason: "not_yours" };
  }

  const type = paperPictureType(file);

  if (!type.ok) return type;

  const { data, error } = await createSessionClient(store)
    .storage.from(papersBucket)
    .createSignedUploadUrl(`${folderOf(kind, caller)}${crypto.randomUUID()}.${type.extension}`);

  return error === null && data
    ? { ok: true, storagePath: data.path, token: data.token }
    : { ok: false, reason: "failed" };
}

export function folderOf(kind: PictureKind, { id, orgId }: Pick<SessionUser, "id" | "orgId">): string {
  return kind === "signature" ? `${orgId}/signatures/${id}/` : `${orgId}/${kind}/`;
}
