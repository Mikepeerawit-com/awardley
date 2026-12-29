"use client";

import { useState } from "react";

import {
  recordTenderFilesAction,
  signTenderFileUploadsAction,
} from "@/app/actions/tender-files";
import {
  cleanFileName,
  fileKind,
  filesBucket,
  pendingFileProblem,
  type FileProblem,
  type UploadedFile,
} from "@/lib/files/files";
import { createStorageClient } from "@/lib/supabase/storage-client";

/** Why files were not added, and which ones when only some of them were not. */
export type FileUploadRefusal = { reason: FileProblem; names: string[] };

/**
 * Sign, upload straight to Storage, record: `useImageUpload`'s three steps, for files.
 *
 * Its own loop because nothing here is compressed and a file has a name to keep. One at a
 * time, for that hook's reason: a phone has one uplink. What landed is kept when the rest
 * did not, and the rest is named.
 */
export function useFileUpload(tenderId: string) {
  const [refusal, setRefusal] = useState<FileUploadRefusal | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  async function send(files: File[]): Promise<FileUploadRefusal | null> {
    const pending = files.map((file) => ({
      name: file.name,
      byteSize: file.size,
      reportedType: file.type,
    }));
    const problem = pendingFileProblem(pending);

    // Said here so that a phone does not spend the upload finding out. The server asks
    // the same question before it signs, and the bucket asks it again.
    if (problem) return { reason: problem, names: [] };

    setProgress({ done: 0, total: files.length });

    const signed = await signTenderFileUploadsAction({ tenderId, files: pending });

    if (!signed.ok) return { reason: signed.reason, names: [] };

    const bucket = createStorageClient().storage.from(filesBucket);
    const landed: UploadedFile[] = [];
    const missed: string[] = [];

    for (const [index, { storagePath, token }] of signed.uploads.entries()) {
      const file = files[index];
      const { extension, contentType } = fileKind(cleanFileName(file.name))!;
      // Typed by its ending, because the browser's own answer is often blank. One that
      // says something else was refused above. Under a name of ours, so that Storage never hears the person's.
      const body = new File([file], `file.${extension}`, { type: contentType });
      const { error } = await bucket.uploadToSignedUrl(storagePath, token, body);

      if (error) missed.push(cleanFileName(file.name));
      else landed.push({ storagePath, name: file.name });

      setProgress({ done: index + 1, total: files.length });
    }

    if (landed.length > 0) {
      const recorded = await recordTenderFilesAction({ tenderId, files: landed });

      if (recorded.error) return { reason: recorded.error, names: [] };
    }

    return missed.length > 0 ? { reason: "not_uploaded", names: missed } : null;
  }

  async function upload(files: File[]): Promise<void> {
    if (files.length === 0 || progress !== null) return;

    setRefusal(null);

    try {
      setRefusal(await send(files));
    } catch {
      // An action that never reached the server throws, which is a dropped signal.
      setRefusal({ reason: "failed", names: [] });
    } finally {
      setProgress(null);
    }
  }

  return { refusal, progress, upload };
}
