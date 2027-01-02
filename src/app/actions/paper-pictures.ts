"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";

import { keepPaperPicture } from "@/lib/papers/keep-picture";
import type { PictureKind } from "@/lib/papers/picture";
import { signPaperPicture } from "@/lib/papers/pictures";

/** The request boundary for the pictures on the company's papers, which the settings alone use. */

export async function signPaperPictureAction(asked: {
  kind: PictureKind;
  file: { type: string; byteSize: number };
  shownOrgId: string;
}) {
  return signPaperPicture(asked, await cookies());
}

export async function keepPaperPictureAction(asked: {
  kind: PictureKind;
  storagePath: string;
  shownOrgId: string;
}) {
  const result = await keepPaperPicture(asked, await cookies());

  if (result.ok) revalidatePath("/settings/papers");

  return result;
}
