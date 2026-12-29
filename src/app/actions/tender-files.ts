"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";

import type {
  FileProblem,
  FileResult,
  FileUpload,
  PendingFile,
  UploadedFile,
} from "@/lib/files/files";
import {
  recordTenderFiles,
  removeTenderFile,
  signTenderFileUploads,
} from "@/lib/files/tender-files";

/**
 * The request boundary for a Tender's files. The upload itself passes between the first
 * two of these and never through the app, as with Reference Images.
 */

export type TenderFileFormState = { error?: FileProblem };

export async function signTenderFileUploadsAction(input: {
  tenderId: string;
  files: PendingFile[];
}): Promise<FileResult<{ uploads: FileUpload[] }>> {
  return signTenderFileUploads(input, await cookies());
}

export async function recordTenderFilesAction(input: {
  tenderId: string;
  files: UploadedFile[];
}): Promise<TenderFileFormState> {
  return afterFileWrite(await recordTenderFiles(input, await cookies()), input.tenderId);
}

export async function removeTenderFileAction(
  _previous: TenderFileFormState,
  formData: FormData,
): Promise<TenderFileFormState> {
  const result = await removeTenderFile(String(formData.get("fileId") ?? ""), await cookies());

  return afterFileWrite(result, String(formData.get("tenderId") ?? ""));
}

function afterFileWrite(result: FileResult, tenderId: string): TenderFileFormState {
  if (!result.ok) return { error: result.reason };

  revalidatePath(`/tenders/${tenderId}`, "layout");

  return {};
}
