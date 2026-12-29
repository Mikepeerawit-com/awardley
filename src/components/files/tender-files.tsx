"use client";

import { useActionState, useEffect, useId, useRef, useState, type RefObject } from "react";
import { FilePlus } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import { removeTenderFileAction, type TenderFileFormState } from "@/app/actions/tender-files";
import { useFileUpload, type FileUploadRefusal } from "@/components/files/use-file-upload";
import { Button } from "@/components/ui/button";
import { instantDayFormat } from "@/lib/calendar-date";
import { fileAccept, fileKind, type TenderFile } from "@/lib/files/files";
import { cn } from "@/lib/utils";

/** One box to drop or pick files into, and the Tender's files under it. */
export function TenderFiles({
  tenderId,
  files,
  timezone,
  defaultConfirmFileId,
}: {
  tenderId: string;
  /** Null when they could not be read, which is not the same as there being none. */
  files: TenderFile[] | null;
  /** The org's, for the day a file was added. */
  timezone: string;
  /** A file whose remove confirmation starts open — for layout guards and the contact sheet. */
  defaultConfirmFileId?: string;
}) {
  const t = useTranslations("files");
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const linkRefs = useRef(new Map<string, HTMLAnchorElement>());
  const pendingRemovalRef = useRef<{ fileId: string; index: number } | null>(null);

  // When a file row disappears after the user confirmed removing it, place focus on the
  // next remaining file (or the previous one if it was last, or the Add files button when
  // the list is now empty) rather than dropping focus to document.body.
  useEffect(() => {
    const removed = pendingRemovalRef.current;

    if (!removed || files === null) return;
    if (files.some((file) => file.id === removed.fileId)) return;

    pendingRemovalRef.current = null;

    if (files.length === 0) {
      addButtonRef.current?.focus();
      return;
    }

    const nextFile = files[Math.min(removed.index, files.length - 1)];

    linkRefs.current.get(nextFile.id)?.focus();
  }, [files]);

  return (
    <div className="flex min-w-0 flex-col gap-field">
      <DropArea tenderId={tenderId} addButtonRef={addButtonRef} />

      {files === null ? (
        <p role="alert" className="text-destructive text-sm">
          {t("unreadable")}
        </p>
      ) : files.length === 0 ? (
        <p className="type-quiet">{t("none")}</p>
      ) : (
        <div className="flex min-w-0 flex-col gap-label">
          <p className="type-quiet">{t("count", { count: files.length })}</p>
          <ul className="bg-card rounded-surface shadow-surface flex min-w-0 flex-col divide-y px-4">
            {files.map((file, index) => (
              <FileRow
                key={file.id}
                tenderId={tenderId}
                file={file}
                timezone={timezone}
                defaultConfirming={defaultConfirmFileId === file.id}
                registerLink={(node) => {
                  if (node) linkRefs.current.set(file.id, node);
                  else linkRefs.current.delete(file.id);
                }}
                onRemoveStart={() => {
                  pendingRemovalRef.current = { fileId: file.id, index };
                }}
                onRemoveError={() => {
                  if (pendingRemovalRef.current?.fileId === file.id) {
                    pendingRemovalRef.current = null;
                  }
                }}
              />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function DropArea({
  tenderId,
  addButtonRef,
}: {
  tenderId: string;
  addButtonRef: RefObject<HTMLButtonElement | null>;
}) {
  const t = useTranslations("files");
  const hintId = useId();
  const everyoneId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const { refusal, progress, upload } = useFileUpload(tenderId);
  const busy = progress !== null;
  const describedBy = `${hintId} ${everyoneId}`;

  // A file let go beside the box would otherwise open in place of the app.
  useEffect(() => {
    function hold(event: DragEvent) {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
    }

    window.addEventListener("dragover", hold);
    window.addEventListener("drop", hold);

    return () => {
      window.removeEventListener("dragover", hold);
      window.removeEventListener("drop", hold);
    };
  }, []);

  return (
    <div className="flex min-w-0 flex-col gap-label">
      <div
        data-testid="file-drop-area"
        role="group"
        aria-label={t("dropArea")}
        aria-describedby={describedBy}
        aria-busy={busy || undefined}
        className={cn(
          "rounded-surface flex min-w-0 flex-col items-start gap-2 border border-dashed p-4",
          over && !busy && "border-ring bg-muted",
          busy && "bg-muted/40",
        )}
        onDragOver={(event) => {
          event.preventDefault();
          if (!busy) setOver(true);
        }}
        onDragLeave={(event) => {
          // Moving onto the button inside the box is not leaving it.
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          if (!busy) void upload([...event.dataTransfer.files]);
        }}
      >
        {/* Off-screen and pressed by the button, as in `quote-photo-picker.tsx`. */}
        <input
          ref={input}
          type="file"
          multiple
          accept={fileAccept}
          className="sr-only"
          tabIndex={-1}
          aria-label={t("add")}
          onChange={(event) => {
            const picked = [...(event.currentTarget.files ?? [])];

            // Cleared at once, or picking the same file again after a refusal does nothing.
            event.currentTarget.value = "";
            void upload(picked);
          }}
        />
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <Button
            ref={addButtonRef}
            type="button"
            variant="outline"
            className="h-11 min-w-11"
            aria-describedby={describedBy}
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            <FilePlus aria-hidden="true" />
            {busy ? t("adding") : t("add")}
          </Button>
          {/* Kept mounted beside the button so progress announcements reach screen readers
              reliably and starting or finishing an upload does not shift the list below. */}
          <p role="status" aria-live="polite" aria-atomic="true" className="type-quiet">
            {progress ? t("uploading", progress) : null}
          </p>
        </div>
        <p id={hintId} className="type-quiet">
          {t("hint")}
        </p>
        <p id={everyoneId} className="type-quiet">
          {t("everyone")}
        </p>
      </div>

      <Refusal refusal={refusal} />
    </div>
  );
}

function FileRow({
  tenderId,
  file,
  timezone,
  defaultConfirming,
  registerLink,
  onRemoveStart,
  onRemoveError,
}: {
  tenderId: string;
  file: TenderFile;
  timezone: string;
  defaultConfirming: boolean;
  registerLink: (node: HTMLAnchorElement | null) => void;
  onRemoveStart: () => void;
  onRemoveError: () => void;
}) {
  const t = useTranslations("files");
  const format = useFormatter();

  return (
    <li className="flex min-w-0 flex-col py-2">
      {/* A plain link: `next/link` would fetch ahead, and each fetch makes a signed link.
          A PDF gets a tab of its own; the others download and leave this page alone. */}
      <a
        ref={registerLink}
        href={`/tenders/${tenderId}/files/${file.id}`}
        className="focus-visible:ring-ring flex min-h-11 min-w-0 items-center rounded-control py-2 text-sm font-medium underline underline-offset-4 focus-visible:ring-3 focus-visible:outline-none"
        {...(fileKind(file.name)?.extension === "pdf"
          ? { target: "_blank", rel: "noopener noreferrer" }
          : {})}
      >
        <span className="min-w-0 break-words">{file.name}</span>
      </a>
      <p className="type-quiet min-w-0 break-words">
        {t("about", {
          size: format.number(...sizeOf(file.byteSize)),
          name: file.uploadedByName,
          date: format.dateTime(new Date(file.uploadedAt), instantDayFormat(timezone)),
        })}
      </p>
      {file.mayRemove ? (
        <Remove
          tenderId={tenderId}
          file={file}
          defaultConfirming={defaultConfirming}
          onRemoveStart={onRemoveStart}
          onRemoveError={onRemoveError}
        />
      ) : null}
    </li>
  );
}

function Remove({
  tenderId,
  file,
  defaultConfirming,
  onRemoveStart,
  onRemoveError,
}: {
  tenderId: string;
  file: TenderFile;
  defaultConfirming: boolean;
  onRemoveStart: () => void;
  onRemoveError: () => void;
}) {
  const t = useTranslations("files");
  const [state, formAction, isPending] = useActionState<TenderFileFormState, FormData>(
    removeTenderFileAction,
    {},
  );
  const [confirming, setConfirming] = useState(defaultConfirming);
  const removeButtonRef = useRef<HTMLButtonElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const focusAfterToggleRef = useRef<"cancel" | "remove" | null>(null);

  useEffect(() => {
    const target = focusAfterToggleRef.current;

    if (!target) return;

    focusAfterToggleRef.current = null;

    if (target === "cancel" && confirming) {
      cancelButtonRef.current?.focus();
    } else if (target === "remove" && !confirming) {
      removeButtonRef.current?.focus();
    }
  }, [confirming]);

  useEffect(() => {
    if (state.error) onRemoveError();
  }, [state.error, onRemoveError]);

  if (!confirming) {
    return (
      <Button
        ref={removeButtonRef}
        type="button"
        variant="ghost"
        size="sm"
        className="h-11 min-w-11 self-start"
        aria-label={t("removeNamed", { name: file.name })}
        onClick={() => {
          focusAfterToggleRef.current = "cancel";
          setConfirming(true);
        }}
      >
        {t("remove")}
      </Button>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-label pt-2">
      <p role="alert" className="min-w-0 text-sm font-medium break-words">
        {t("removePrompt", { name: file.name })}
      </p>
      <form
        action={formAction}
        onSubmit={onRemoveStart}
        className="flex flex-wrap items-center gap-2"
      >
        <input type="hidden" name="tenderId" value={tenderId} />
        <input type="hidden" name="fileId" value={file.id} />
        <Button
          type="submit"
          variant="destructive"
          size="sm"
          className="h-11 min-w-11"
          disabled={isPending}
        >
          {isPending ? t("removing") : t("removeConfirm")}
        </Button>
        {isPending ? null : (
          <Button
            ref={cancelButtonRef}
            type="button"
            variant="ghost"
            size="sm"
            className="h-11 min-w-11"
            onClick={() => {
              focusAfterToggleRef.current = "remove";
              setConfirming(false);
            }}
          >
            {t("removeCancel")}
          </Button>
        )}
      </form>
      <Refusal refusal={state.error ? { reason: state.error, names: [] } : null} />
    </div>
  );
}

function Refusal({ refusal }: { refusal: FileUploadRefusal | null }) {
  const t = useTranslations("files");

  if (!refusal) return null;

  const heading =
    refusal.reason === "not_uploaded" && refusal.names.length > 0
      ? t("notUploaded", { count: refusal.names.length })
      : t(`error.${refusal.reason}`);

  return (
    <div
      role="alert"
      className="border-destructive/40 bg-destructive/10 text-destructive rounded-surface min-w-0 border px-3 py-2 text-sm"
    >
      <p className="break-words">{heading}</p>
      {refusal.names.map((name, index) => (
        <p key={index} className="font-medium break-words">
          {name}
        </p>
      ))}
    </div>
  );
}

/** KB under a megabyte and MB from there, never "0 KB". */
function sizeOf(bytes: number) {
  const inMegabytes = bytes >= 1024 * 1024;

  return [
    inMegabytes ? bytes / (1024 * 1024) : Math.max(1, Math.round(bytes / 1024)),
    {
      style: "unit",
      unit: inMegabytes ? "megabyte" : "kilobyte",
      maximumFractionDigits: 1,
    },
  ] as const;
}
