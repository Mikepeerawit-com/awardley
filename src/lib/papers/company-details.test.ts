import { expect, it } from "vitest";

import { quotationOrg } from "@/test/quotation-org";

import { companyBank, companyDetails, setCompanyDetails } from "./company-details";

it("does not take details that could not be read for blank ones, which a save would write over them", async () => {
  const its = await quotationOrg();
  // Nobody's: the database refuses it, as it may fail anybody for a moment.
  const nobody = { getAll: () => [], set: () => undefined };

  try {
    await expect(companyDetails(its.orgId, nobody)).rejects.toMatchObject({ code: "42501" });
    await expect(companyBank(its.orgId, nobody)).rejects.toMatchObject({ code: "42501" });
    // Nobody has filled them in.
    expect(await companyBank(its.orgId, its.owner)).toEqual({ bankTh: "", bankEn: "" });
  } finally {
    await its.clean();
  }
});

it("saves the details and the bank account together or not at all, and not over what has changed since", async () => {
  const its = await quotationOrg();
  const now = async () => {
    const { logoPath, ...details } = await companyDetails(its.orgId, its.owner);

    expect(logoPath).toBeNull();

    return { ...details, ...(await companyBank(its.orgId, its.owner)) };
  };

  try {
    const opened = await now();
    const first = { ...opened, nameTh: "ตัวอย่าง", bankTh: "ธนาคารตัวอย่าง 1", bankEn: "Sample Bank 1" };
    const save = (details: typeof opened, known: typeof opened | null) =>
      setCompanyDetails({ details, known }, its.owner);

    expect(await save(first, opened)).toBe("saved");
    // The same form, open in another tab since before, and a form that does not say what it was given.
    expect(await save({ ...opened, addressTh: "99/1 ถนนตัวอย่าง" }, opened)).toBe("changed");
    expect(await save({ ...opened, addressTh: "99/1 ถนนตัวอย่าง" }, null)).toBe("changed");
    expect(await now()).toEqual(first);

    // The bank account is refused, and the name stays with the account it was saved with.
    expect(await save({ ...first, nameTh: "ชื่อใหม่", bankTh: "0".repeat(501) }, first)).toBe("too_long");
    expect(await now()).toEqual(first);
  } finally {
    await its.clean();
  }
});
