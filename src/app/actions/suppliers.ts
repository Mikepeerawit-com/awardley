"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect, RedirectType } from "next/navigation";

import { postedShownOrg } from "@/lib/org/posted-shown-org";
import { askSupplier, takeBackAsk, type AskProblem } from "@/lib/suppliers/asks";
import {
  deleteSupplier,
  saveSupplier,
  type DeletionProblem,
  type SupplierAnswer,
} from "@/lib/suppliers/details";

/** The request boundary for suppliers, and for who has been asked. */

export async function saveSupplierAction(formData: FormData): Promise<SupplierAnswer> {
  const id = text(formData, "knownId");
  const chatIs = text(formData, "chatIs");
  const answer = await saveSupplier(
    {
      known: id === "" ? null : { id, version: Number(text(formData, "knownVersion")) },
      typed: {
        name: text(formData, "name"),
        otherName: text(formData, "otherName"),
        sells: text(formData, "sells"),
        contactPerson: text(formData, "contactPerson"),
        phone: text(formData, "phone"),
        chat: text(formData, "chat"),
        chatIs: chatIs === "line" || chatIs === "wechat" ? chatIs : null,
        chatBefore: { lineId: text(formData, "knownLineId"), wechatId: text(formData, "knownWechatId") },
        email: text(formData, "email"),
        goodToKnow: text(formData, "goodToKnow"),
        legalName: text(formData, "legalName"),
        address: text(formData, "address"),
        taxNumber: text(formData, "taxNumber"),
        branch: text(formData, "branch"),
        country: text(formData, "country"),
      },
      sure: text(formData, "sure") === "true",
      shownOrgId: postedShownOrg(formData),
    },
    await cookies(),
  );

  // Refused as well, so that what had changed is there to be looked at.
  drawAgain();

  return answer;
}

/** To the list, and from here: the page it was pressed on would be drawn again without a supplier. */
export async function deleteSupplierAction(
  _previous: { error?: DeletionProblem },
  formData: FormData,
): Promise<{ error?: DeletionProblem }> {
  const answer = await deleteSupplier(
    { id: text(formData, "supplierId"), version: Number(text(formData, "knownVersion")) },
    await cookies(),
  );

  drawAgain();

  // In place of that page, so that Back does not lead to it.
  if (answer === "deleted") redirect("/suppliers", RedirectType.replace);

  return { error: answer };
}

export async function askSupplierAction(asked: {
  itemId: string;
  supplierId: string;
  isTakenBack: boolean;
}): Promise<{ error?: AskProblem }> {
  const problem = await (asked.isTakenBack ? takeBackAsk : askSupplier)(asked, await cookies());

  drawAgain();

  return problem === null ? {} : { error: problem };
}

/** Its name stands on the requests and orders as well. */
function drawAgain() {
  revalidatePath("/suppliers", "layout");
  revalidatePath("/tenders", "layout");
}

function text(formData: FormData, name: string): string {
  return String(formData.get(name) ?? "").trim();
}
