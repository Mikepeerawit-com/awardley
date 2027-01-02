"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";

import type { PackLinks } from "@/lib/accounting/make-pack";
import { openPack, type AskedPack } from "@/lib/accounting/open-pack";
import {
  markMonthSent,
  sayWhyMissing,
  type AskedMark,
  type AskedReason,
  type MonthProblem,
} from "@/lib/accounting/save-month";

/** The request boundary for month end (ADR-0053). */

export async function sayWhyMissingAction(asked: AskedReason): Promise<{ error?: MonthProblem }> {
  const result = await sayWhyMissing(asked, await cookies());

  drawAgain();

  return result.ok ? {} : { error: result.reason };
}

export async function markMonthSentAction(asked: AskedMark): Promise<{ error?: MonthProblem }> {
  const result = await markMonthSent(asked, await cookies());

  drawAgain();

  return result.ok ? {} : { error: result.reason };
}

/** The links that the browser makes the pack from. */
export async function openPackAction(
  asked: AskedPack,
): Promise<{ links: PackLinks; error?: undefined } | { error: MonthProblem }> {
  const result = await openPack(asked, await cookies());

  // What is shown is not what there is any more, and the page says so beside what there is.
  if (!result.ok) drawAgain();

  return result.ok ? { links: result.links } : { error: result.reason };
}

const drawAgain = () => revalidatePath("/accounting", "layout");
