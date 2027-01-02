"use server";

import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

import {
  deleteDraftOrder,
  saveOrder,
  sendOrder,
  type AskedOrder,
  type OrderProblem,
} from "@/lib/orders/save";
import type { KnownDraft } from "@/lib/papers/draft";
import { runInstantFromHeaders } from "@/lib/run-instant";
import { saveSupplierDetails, type SupplierDetailsStatus } from "@/lib/suppliers/details";

/** The request boundary for a Purchase Order and the supplier it goes to. */

export type OrderState = { error?: OrderProblem };

/** Keep what was typed, and answer which draft it is now. */
export async function saveOrderAction(
  asked: AskedOrder,
): Promise<NonNullable<KnownDraft> | { error: OrderProblem }> {
  const at = runInstantFromHeaders(await headers());
  const result = await saveOrder({ ...asked, at }, await cookies());

  revalidatePath(`/tenders/${asked.tenderId}`, "layout");

  return result.ok ? { id: result.id, version: result.version } : { error: result.reason };
}

/** Kept and marked in one press, so what is recorded is what was on the screen. */
export async function sendOrderAction(
  asked: AskedOrder,
): Promise<OrderState & { draft?: KnownDraft }> {
  const at = runInstantFromHeaders(await headers());
  const result = await sendOrder({ ...asked, at }, await cookies());

  revalidatePath(`/tenders/${asked.tenderId}`, "layout");

  if (result.ok) return {};

  return { error: result.reason, ...("draft" in result ? { draft: result.draft } : {}) };
}

/** Back to the request, where what was on it is to be ordered again. */
export async function deleteDraftOrderAction(asked: {
  tenderId: string;
  draft: KnownDraft;
}): Promise<OrderState> {
  const result = await deleteDraftOrder(asked, await cookies());

  revalidatePath(`/tenders/${asked.tenderId}`, "layout");
  if (result.ok) redirect(`/tenders/${asked.tenderId}`);

  return { error: result.reason };
}

export type SupplierDetailsState = { status?: SupplierDetailsStatus };

export async function saveSupplierDetailsAction(
  _previous: SupplierDetailsState,
  formData: FormData,
): Promise<SupplierDetailsState> {
  const status = await saveSupplierDetails(
    {
      supplierId: text(formData, "supplierId"),
      version: Number(text(formData, "knownVersion")) || null,
      details: {
        legalName: text(formData, "legalName"),
        address: text(formData, "address"),
        taxNumber: text(formData, "taxNumber"),
        branch: text(formData, "branch"),
        contactPerson: text(formData, "contactPerson"),
        phone: text(formData, "phone"),
        email: text(formData, "email"),
      },
    },
    await cookies(),
  );

  // Refused as well, so that what had changed is there to be looked at.
  revalidatePath("/tenders", "layout");

  return { status };
}

function text(formData: FormData, name: string): string {
  return String(formData.get(name) ?? "").trim();
}
