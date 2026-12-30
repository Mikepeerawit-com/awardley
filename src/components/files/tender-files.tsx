"use client";

import { useActionState, useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Plus } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import { removeTenderFileAction, type TenderFileFormState } from "@/app/actions/tender-files";
import { useFileUpload, type FileUploadRefusal } from "@/components/files/use-file-upload";
import { Button } from "@/components/ui/button";
import { whileBusy } from "@/components/ui/keeps-focus";
import { useUnfoldsWhenRefused } from "@/components/ui/unfolds";
import { addKey, quietKey } from "@/components/request/looks";
import { useDay } from "@/components/use-day";
import { todayIn } from "@/lib/calendar-date";
import { fileAccept, fileKind, type TenderFile } from "@/lib/files/files";
import { cn } from "@/lib/utils";

/**
 * The Tender's files, one to a line, and "Add files" under them (ADR-0045). The whole list is
 * where a file can be dropped, and it shows that only while a file is held over it.
 */
export function TenderFiles({
  tenderId,
  files,
  timezone,
  today,
  defaultConfirmFileId,
}: {
  tenderId: string;
  /** Null when they could not be read, which is not the same as there being none. */
  files: TenderFile[] | null;
  /** The org's, for the day a file was added. */
  timezone: string;
  /** The org's day, which decides whether a date needs its year. */
  today: string;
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
    <DropArea tenderId={tenderId} addButtonRef={addButtonRef}>
      {files === null ? (
        <p role="alert" className="text-destructive">
          {t("unreadable")}
        </p>
      ) : files.length === 0 ? (
        <p className="type-quiet">{t("none")}</p>
      ) : (
        <ul className="flex min-w-0 flex-col">
          {files.map((file, index) => (
            <FileRow
              key={file.id}
              tenderId={tenderId}
              file={file}
              timezone={timezone}
              today={today}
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
      )}
    </DropArea>
  );
}

function DropArea({
  tenderId,
  addButtonRef,
  children,
}: {
  tenderId: string;
  addButtonRef: RefObject<HTMLButtonElement | null>;
  children: ReactNode;
}) {
  const t = useTranslations("files");
  const hintId = useId();
  const everyoneId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const { refusal, progress, upload } = useFileUpload(tenderId);
  useUnfoldsWhenRefused(useMemo(() => ({ error: refusal }), [refusal]));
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
          "rounded-control flex min-w-0 flex-col",
          over && !busy && "bg-hover outline-ring outline outline-offset-4 outline-dashed",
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
        {children}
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
          <button
            ref={addButtonRef}
            type="button"
            className={addKey}
            aria-describedby={describedBy}
            {...whileBusy(busy)}
            {...(busy ? {} : { onClick: () => input.current?.click() })}
          >
            <Plus aria-hidden="true" className="text-icon size-4" />
            {busy ? t("adding") : t("add")}
          </button>
          {/* Kept mounted beside the button so progress announcements reach screen readers
              reliably and starting or finishing an upload does not shift the list below. */}
          <p role="status" aria-live="polite" aria-atomic="true" className="type-quiet">
            {progress ? t("uploading", progress) : null}
          </p>
        </div>
        <p className="field-label">
          <span id={hintId}>{t("hint")}</span> <span id={everyoneId}>{t("everyone")}</span>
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
  today,
  defaultConfirming,
  registerLink,
  onRemoveStart,
  onRemoveError,
}: {
  tenderId: string;
  file: TenderFile;
  timezone: string;
  today: string;
  defaultConfirming: boolean;
  registerLink: (node: HTMLAnchorElement | null) => void;
  onRemoveStart: () => void;
  onRemoveError: () => void;
}) {
  const t = useTranslations("files");
  const format = useFormatter();
  const day = useDay(today);

  return (
    <li className="relative grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 max-lg:pb-1 lg:min-h-8 lg:grid-cols-[minmax(0,1fr)_fit-content(60%)_auto] lg:gap-x-4">
      {/* A plain link: `next/link` would fetch ahead, and each fetch makes a signed link.
          A PDF gets a tab of its own; the others download and leave this page alone. */}
      <a
        ref={registerLink}
        href={`/tenders/${tenderId}/files/${file.id}`}
        className="hover:decoration-key-line rounded-control flex min-h-11 min-w-0 items-center py-2 underline-offset-3 hover:underline lg:min-h-8 lg:py-1 lg:leading-4"
        {...(fileKind(file.name)?.extension === "pdf"
          ? { target: "_blank", rel: "noopener noreferrer" }
          : {})}
      >
        <span className="min-w-0 wrap-anywhere">{file.name}</span>
      </a>
      <p className="field-label min-w-0 break-words max-lg:col-start-1 max-lg:row-start-2 max-lg:-mt-2 lg:py-1 lg:text-right">
        {t("about", {
          size: format.number(...sizeOf(file.byteSize)),
          name: file.uploadedByName,
          date: day(todayIn(timezone, new Date(file.uploadedAt))),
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
  useUnfoldsWhenRefused(state);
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
      <button
        ref={removeButtonRef}
        type="button"
        className={cn(quietKey, "max-lg:col-start-2 max-lg:row-start-1")}
        aria-label={t("removeNamed", { name: file.name })}
        onClick={() => {
          focusAfterToggleRef.current = "cancel";
          setConfirming(true);
        }}
      >
        {t("remove")}
      </button>
    );
  }

  return (
    <div className="col-span-full flex min-w-0 flex-col gap-label py-2">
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
          className="min-w-11 lg:min-w-7"
          focusableWhenDisabled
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
            className="min-w-11 lg:min-w-7"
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
