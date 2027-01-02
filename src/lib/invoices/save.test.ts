import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, expect, it } from "vitest";

import { createServiceClient } from "@/lib/supabase/service-client";
import { clearInvoices, invoiceOrg, lineIds, type InvoiceOrg } from "@/test/invoice-org";
import { namedFontPdf, poOne } from "@/test/sample-po";

import { poBucket } from "./po-file";
import { blankLine, type PoFormLine, type TypedPo } from "./po-form";
import { savePo } from "./save";

/** The server holds the lines against the PO's total itself, whatever the page let through. */

let its: InvoiceOrg;
let fileId: string;

beforeAll(async () => {
  its = await invoiceOrg();
  fileId = randomUUID();

  const { error } = await createServiceClient()
    .storage.from(poBucket)
    .upload(`${its.orgId}/${fileId}.pdf`, namedFontPdf(poOne), { contentType: "application/pdf" });

  if (error) throw error;
});
afterAll(async () => {
  if (its) await clearInvoices(its.orgId);
  await its?.clean();
});

const lamp: PoFormLine = {
  ...blankLine, nameTh: "หลอดไฟ LED 18 วัตต์", quantity: "40", unit: "หลอด", unitPrice: "95",
};
const po = (more: Partial<TypedPo>): TypedPo => ({
  clientId: its.lampWorks, number: `SL-${randomUUID().slice(0, 8)}`, orderedOn: "2027-01-11", vat: "7",
  fileId: null, lines: [lamp], total: "", ...more,
});
const save = (more: Partial<TypedPo>, known: Parameters<typeof savePo>[0]["known"] = null) =>
  savePo({ known, po: po(more) }, its.accountant);

it("saves a PO off a file only with the total that its lines come to", async () => {
  for (const total of ["", " ", "-4066", "4066 or so"]) {
    expect(await save({ fileId, total }), total).toEqual({ ok: false, reason: "no_total" });
  }
  for (const total of ["3800", "4,065.99", "4066.01"]) {
    expect(await save({ fileId, total }), total).toEqual({ ok: false, reason: "total_differs" });
  }
  expect(await save({ fileId, vat: "0", total: "4066" })).toMatchObject({ reason: "total_differs" });
  expect(await save({ fileId, total: "4,066.00" })).toMatchObject({ ok: true, isOld: false });
  // Typed by hand, it is as it was typed.
  expect(await save({})).toMatchObject({ ok: true });
});

it("asks for it again where the figures of a saved PO are changed, and not for a name", async () => {
  const first = await save({ number: "SL-1" });

  if (!first.ok) throw new Error(first.reason);

  const [id] = await lineIds(first.id);
  const known = { id: first.id, version: 1 };
  const more = (line: Partial<PoFormLine>, total = "") => ({
    number: "SL-1", lines: [{ ...lamp, id, ...line }], total,
  });

  expect(await save(more({ quantity: "50" }), known)).toEqual({ ok: false, reason: "no_total" });
  expect(await save(more({ unitPrice: "96" }, "4066"), known)).toEqual({ ok: false, reason: "total_differs" });
  expect(await save(more({ nameTh: "หลอดไฟ", unitPrice: "95.00" }), known)).toMatchObject({ ok: true });
  // What was typed over a PO that somebody has changed since is not asked about.
  expect(await save(more({ quantity: "50" }), known)).toEqual({ ok: false, reason: "changed" });
  expect(await save(more({ quantity: "50" }, "5082.50"), { ...known, version: 2 })).toMatchObject({ ok: true });
});
