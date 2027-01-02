"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";

import type { BillOrder } from "@/lib/accounting/money-out";
import {
  addBillFile,
  addBillSupplier,
  addTaxInvoice,
  billOrders,
  billWithNumber,
  cancelBill,
  payBills,
  readBillFile,
  removeBillFile,
  saveBill,
  undoBillPayment,
  type AskedBill,
  type AskedBillPayment,
  type AskedTaxInvoice,
  type BillProblem,
  type BillRefusal,
  type NewSupplier,
  type OpenedByPage,
  type SentFile,
} from "@/lib/accounting/save-bills";

/** The request boundary for suppliers' bills and what is paid for them (ADR-0052). */

/** `other` is the bill that is in the way. */
type Refused = { error: BillProblem; other?: string };

const refusal = ({ reason, other }: BillRefusal): Refused => ({ error: reason, other });

export async function addBillFileAction(asked: {
  file: SentFile;
  shownOrgId: string;
}): Promise<{ id: string; upload: { path: string; token: string } | null; billId: string | null } | Refused> {
  const result = await addBillFile(asked, await cookies());

  return result.ok
    ? { id: result.id, upload: result.upload, billId: result.billId }
    : refusal(result);
}

export async function readBillFileAction(asked: {
  id: string;
  opened?: OpenedByPage;
}): Promise<{ error?: BillProblem }> {
  const result = await readBillFile(asked, await cookies());

  drawAgain();

  return result.ok ? {} : refusal(result);
}

export async function removeBillFileAction(id: string): Promise<{ error?: BillProblem; other?: string }> {
  const result = await removeBillFile(id, await cookies());

  // Not after it has gone: the page of the file would first be told that there is none.
  if (!result.ok) drawAgain();

  return result.ok ? {} : refusal(result);
}

/** Answers which bill it is, and whether it was there before with the same mark. */
export async function saveBillAction(
  asked: AskedBill,
): Promise<{ id: string; wasSaved: boolean } | Refused> {
  const result = await saveBill(asked, await cookies());

  // Not after a save, as below. A saved bill that was refused is shown as it is by now.
  if (!result.ok && asked.known !== null) drawAgain();

  return result.ok ? { id: result.id, wasSaved: result.wasSaved } : refusal(result);
}

/** A tax invoice that came after its bill. */
export async function addTaxInvoiceAction(
  asked: AskedTaxInvoice,
): Promise<{ error?: undefined } | Refused> {
  const result = await addTaxInvoice(asked, await cookies());

  // Not after a save, as above. The bill may be another by now where it was refused.
  if (!result.ok) drawAgain();

  return result.ok ? {} : refusal(result);
}

export async function cancelBillAction(
  _previous: { error?: BillProblem },
  formData: FormData,
): Promise<{ error?: BillProblem }> {
  const result = await cancelBill(
    {
      id: String(formData.get("bill") ?? ""),
      version: Number(formData.get("version")),
      why: String(formData.get("why") ?? ""),
    },
    await cookies(),
  );

  drawAgain();

  return result.ok ? {} : { error: result.reason };
}

export async function billWithNumberAction(asked: {
  supplierId: string;
  number: string;
}): Promise<string | null> {
  return billWithNumber(asked, await cookies());
}

export async function billOrdersAction(supplierId: string): Promise<BillOrder[]> {
  return billOrders(supplierId, await cookies());
}

export async function addBillSupplierAction(asked: {
  says: NewSupplier;
  sure: boolean;
  shownOrgId: string;
}): Promise<{ id: string } | { alike: { id: string; name: string }[] } | Refused> {
  const result = await addBillSupplier(asked, await cookies());

  if (!result.ok) return refusal(result);
  if ("alike" in result) return { alike: result.alike };

  drawAgain();

  return { id: result.id };
}

/** Answers which payment it is, and whether it was there before with the same mark. */
export async function payBillsAction(
  asked: AskedBillPayment,
): Promise<{ id: string; wasSaved: boolean } | Refused> {
  const result = await payBills(asked, await cookies());

  // Not after a save: the page goes on to the payment, and this one would first begin again.
  if (result.ok) return { id: result.id, wasSaved: result.wasSaved };

  drawAgain();

  return refusal(result);
}

export async function undoBillPaymentAction(
  _previous: { error?: BillProblem },
  formData: FormData,
): Promise<{ error?: BillProblem }> {
  const result = await undoBillPayment(
    { id: String(formData.get("payment") ?? ""), why: String(formData.get("why") ?? "") },
    await cookies(),
  );

  drawAgain();

  return result.ok ? {} : { error: result.reason };
}

const drawAgain = () => revalidatePath("/accounting", "layout");
