import { thai } from "@/lib/invoices/thai";

const t = thai("accounting");

/** The five digits of a branch in words, and anything else as it was written. */
export const branchInWords = (branch: string): string =>
  !/^\d{5}$/.test(branch)
    ? branch
    : branch === "00000"
      ? t("bill.headOffice")
      : t("bill.branchNumber", { number: branch });
