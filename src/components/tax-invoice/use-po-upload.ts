"use client";

import { signPoUploadAction } from "@/app/actions/tax-invoices";
import { useUpload } from "@/components/papers/use-upload";
import { useShownOrg } from "@/components/shown-org";
import { poBucket, poFileProblem } from "@/lib/invoices/po-file";
import type { InvoiceProblem } from "@/lib/invoices/save";
import { createStorageClient } from "@/lib/supabase/storage-client";

/**
 * Sign, then upload straight to Storage, as `useFileUpload` does. Nothing is recorded yet: the file
 * is on a PO once that is saved.
 */
export function usePoUpload(onLanded: (fileId: string) => void) {
  const shownOrgId = useShownOrg();

  return useUpload<InvoiceProblem>(async (file) => {
    const pending = { name: file.name, size: file.size };
    const wrong = poFileProblem(pending);

    if (wrong !== null) return wrong;

    const signed = await signPoUploadAction({ file: pending, shownOrgId });

    if ("error" in signed) return signed.error;

    // Typed by its ending, and under a name of ours, so that Storage never hears the person's.
    const body = new File([file], "po.pdf", { type: "application/pdf" });
    const { error } = await createStorageClient()
      .storage.from(poBucket)
      .uploadToSignedUrl(signed.path, signed.token, body);

    if (error) return "failed";

    onLanded(signed.fileId);

    return null;
  });
}
