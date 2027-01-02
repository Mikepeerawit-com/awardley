"use client";

import { useTranslations } from "next-intl";
import { useRef } from "react";

import { signPaymentFileAction } from "@/app/actions/accounting";
import { useUpload } from "@/components/papers/use-upload";
import { useShownOrg } from "@/components/shown-org";
import { Button } from "@/components/ui/button";
import {
  endingOf,
  maxPaymentFileBytes,
  paymentBucket,
  typeOfEnding,
  type PaymentFileKind,
} from "@/lib/accounting/payment-file";
import type { AccountingProblem, PaymentFile } from "@/lib/accounting/save";
import { createStorageClient } from "@/lib/supabase/storage-client";

/** One kind of paper of a payment, to be picked and sent. What it is goes by what is in it. */
export function AttachButton({
  kind,
  onLanded,
  onSending,
  isOff = false,
}: {
  kind: PaymentFileKind;
  /** What is wrong with it where it stands now, or null. */
  onLanded: (file: PaymentFile) => void | Promise<AccountingProblem | null>;
  /** One file more on its way, and one less when it has landed or failed. */
  onSending?: (by: 1 | -1) => void;
  isOff?: boolean;
}) {
  const t = useTranslations("accounting");
  const shownOrgId = useShownOrg();
  const picker = useRef<HTMLInputElement>(null);

  async function send(file: File) {
    if (file.size === 0) return "empty";
    if (file.size > maxPaymentFileBytes) return "too_large";

    const ending = endingOf(new Uint8Array(await file.slice(0, 8).arrayBuffer()));

    if (ending === null) return "not_pdf_or_picture";

    const signed = await signPaymentFileAction({ file: { ending, size: file.size }, shownOrgId });

    if ("error" in signed) return signed.error;

    // Under a name of ours, so that Storage never hears the person's.
    const body = new File([file], `paper.${ending}`, { type: typeOfEnding(ending) });
    const { error } = await createStorageClient()
      .storage.from(paymentBucket)
      .uploadToSignedUrl(signed.path, signed.token, body);

    return error ? "failed" : ((await onLanded({ kind, path: signed.path })) ?? null);
  }

  const { upload, isSending, problem } = useUpload<AccountingProblem>((file) => {
    onSending?.(1);

    return send(file).finally(() => onSending?.(-1));
  });

  return (
    <div className="flex flex-col items-start gap-1">
      <input
        ref={picker}
        type="file"
        accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
        aria-label={t(`file.attach.${kind}`)}
        className="sr-only"
        tabIndex={-1}
        onChange={(event) => {
          const file = event.target.files?.[0];

          event.target.value = "";
          upload(file);
        }}
      />
      <Button
        variant="outline"
        focusableWhenDisabled
        disabled={isSending || isOff}
        onClick={() => picker.current?.click()}
      >
        {isSending ? t("file.sending") : t(`file.attach.${kind}`)}
      </Button>
      {problem === null ? null : (
        <p role="alert" className="text-destructive text-sm">
          {t(`problem.${problem}`)}
        </p>
      )}
    </div>
  );
}
