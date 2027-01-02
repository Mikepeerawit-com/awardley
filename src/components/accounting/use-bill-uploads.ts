"use client";

import { useRef, useState } from "react";

import { addBillFileAction, readBillFileAction } from "@/app/actions/bills";
import { useHeldDrops } from "@/components/papers/use-upload";
import { useShownOrg } from "@/components/shown-org";
import {
  billBucket,
  billKindOf,
  hashOf,
  maxBillFileBytes,
  typeOfBill,
  type BillFileKind,
  type Unread,
} from "@/lib/accounting/bill-file";
import type { BillProblem, OpenedByPage } from "@/lib/accounting/save-bills";
import type { ListProblem } from "@/lib/item-list/lines";
import { workbookGrid } from "@/lib/item-list/workbook-grid";
import { createStorageClient } from "@/lib/supabase/storage-client";

/** One file that was picked, until it stands in the list or for as long as it cannot. */
export type OnItsWay = {
  key: number;
  name: string;
  is: "waiting" | "sending" | "reading" | "known" | BillProblem;
  /** The bill that the same file is on already. */
  billId?: string | null;
};

/** Many files at once, sent one after the other. Each is in the list as soon as it was read. */
export function useBillUploads() {
  const shownOrgId = useShownOrg();
  const [files, setFiles] = useState<OnItsWay[]>([]);
  const next = useRef(0);
  const before = useRef(Promise.resolve());

  useHeldDrops();

  const say = (key: number, now: Partial<OnItsWay>) =>
    setFiles((all) => all.map((file) => (file.key === key ? { ...file, ...now } : file)));

  async function send(key: number, file: File) {
    const sent = await sendBillFile(file, shownOrgId, (is) => say(key, { is }));

    if ("error" in sent) return say(key, { is: sent.error });
    if (sent.isKnown) return say(key, { is: "known", billId: sent.billId });

    setFiles((all) => all.filter((one) => one.key !== key));
  }

  return {
    files,
    add(picked: Iterable<File>) {
      const some = Array.from(picked, (file) => ({ key: (next.current += 1), file }));

      setFiles((all) => [
        // What was said of those before is read by now.
        ...all.filter(({ is }) => isMoving(is)),
        ...some.map(({ key, file }) => ({ key, name: file.name, is: "waiting" as const })),
      ]);
      for (const { key, file } of some) {
        before.current = before.current
          .then(() => send(key, file))
          .catch(() => say(key, { is: "failed" }));
      }
    },
  };
}

/** Sends one to Storage and has it read. What it is goes by what is in it, and not by its name. */
export async function sendBillFile(
  file: File,
  shownOrgId: string,
  say: (is: "sending" | "reading") => void,
): Promise<{ id: string; isKnown: boolean; billId: string | null } | { error: BillProblem }> {
  if (file.size === 0) return { error: "empty" };
  if (file.size > maxBillFileBytes) return { error: "too_large" };

  say("sending");

  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = billKindOf(bytes);

  if (kind === null) return { error: "wrong_type" };

  const added = await addBillFileAction({
    file: { name: file.name, kind, size: file.size, sha256: await hashOf(bytes) },
    shownOrgId,
  });

  if ("error" in added) return { error: added.error };
  if (added.upload === null) return { id: added.id, isKnown: true, billId: added.billId };

  // Under a name of ours, so that Storage never hears the person's.
  const body = new File([bytes], `bill.${kind}`, { type: typeOfBill(kind) });
  const sent = await createStorageClient()
    .storage.from(billBucket)
    .uploadToSignedUrl(added.upload.path, added.upload.token, body);

  if (sent.error) return { error: "failed" };

  say("reading");

  const read = await readBillFileAction({ id: added.id, opened: await openedHere(kind, body) });

  return read.error
    ? { error: read.error }
    : { id: added.id, isKnown: false, billId: null };
}

export const isMoving = (is: OnItsWay["is"]) =>
  is === "waiting" || is === "sending" || is === "reading";

/**
 * Why a workbook cannot be shown beside the boxes, which only a browser here finds out. Nothing is taken
 * from its cells: a sheet may have several bills in it.
 */
async function openedHere(kind: BillFileKind, file: Blob): Promise<OpenedByPage | undefined> {
  if (kind !== "xls" && kind !== "xlsx") return undefined;

  const read = await workbookGrid(file);

  return read.ok ? undefined : { unread: unreadAs[read.problem] };
}

const unreadAs: Record<ListProblem, Unread> = {
  nothing_found: "no_words",
  too_many_lines: "too_long",
  list_too_long: "too_long",
  file_too_big: "too_long",
  locked_file: "locked",
  unreadable_file: "damaged",
};
