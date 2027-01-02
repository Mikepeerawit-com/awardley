"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";

import type { UsedNumber } from "@/lib/accounting/old-list";
import type { PaymentFileEnding } from "@/lib/accounting/payment-file";
import {
  addPaymentFile,
  offeredReceiptNumber,
  saveImport,
  savePayment,
  signPaymentFile,
  undoImport,
  undoPayment,
  usedNumbers,
  type AccountingProblem,
  type AskedImport,
  type AskedPayment,
  type PaymentFile,
} from "@/lib/accounting/save";

/** The request boundary for money received (ADR-0051). */

type Refused = { error: AccountingProblem };

/** Answers which payment it is, and whether it was there before with the same mark. */
export async function savePaymentAction(
  asked: AskedPayment,
): Promise<{ id: string; wasSaved: boolean } | Refused> {
  const result = await savePayment(asked, await cookies());

  // Not after a save: the page goes on to the payment, and this one would first begin again.
  if (result.ok) return { id: result.id, wasSaved: result.wasSaved };

  drawAgain();

  return { error: result.reason };
}

export async function undoPaymentAction(
  _previous: { error?: AccountingProblem },
  formData: FormData,
): Promise<{ error?: AccountingProblem }> {
  const result = await undoPayment(
    { id: String(formData.get("payment") ?? ""), why: String(formData.get("why") ?? "") },
    await cookies(),
  );

  drawAgain();

  return result.ok ? {} : { error: result.reason };
}

export async function signPaymentFileAction(asked: {
  file: { ending: PaymentFileEnding; size: number };
  shownOrgId: string;
}): Promise<{ path: string; token: string } | Refused> {
  const result = await signPaymentFile(asked, await cookies());

  return result.ok ? { path: result.path, token: result.token } : { error: result.reason };
}

export async function addPaymentFileAction(asked: {
  paymentId: string;
  file: PaymentFile;
}): Promise<{ error?: AccountingProblem }> {
  const result = await addPaymentFile(asked, await cookies());

  drawAgain();

  return result.ok ? {} : { error: result.reason };
}

export async function offeredReceiptNumberAction(day: string): Promise<string> {
  return offeredReceiptNumber(day, await cookies());
}

/** Answers how many went in, and whose the numbers are now. What waited is still on the page. */
export async function importInvoicesAction(asked: {
  asked: AskedImport;
  shownOrgId: string;
}): Promise<{ added: number; used: UsedNumber[] } | Refused> {
  const result = await saveImport(asked, await cookies());

  drawAgain();

  return result.ok ? { added: result.added, used: result.used } : { error: result.reason };
}

export async function undoImportAction(
  _previous: { error?: AccountingProblem },
  formData: FormData,
): Promise<{ error?: AccountingProblem }> {
  const result = await undoImport(
    { id: String(formData.get("batch") ?? ""), why: String(formData.get("why") ?? "") },
    await cookies(),
  );

  drawAgain();

  return result.ok ? {} : { error: result.reason };
}

export async function usedNumbersAction(numbers: string[]): Promise<UsedNumber[]> {
  return usedNumbers(numbers, await cookies());
}

const drawAgain = () => revalidatePath("/accounting", "layout");
