import { createServiceClient } from "@/lib/supabase/service-client";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";
import { clearPapers, quotationOrg, type QuotationOrg } from "@/test/quotation-org";

/**
 * A made-up company with two clients and their POs, straight in the local database. Mali Chen is
 * its Administrator, and its client request has a supplier and costs that no invoice may say.
 */

/** PO line, name in the PO, Thai, English, unit, ordered, price before VAT. */
export const cutting = [
  ["10", "切割片_Φ120mm_厚1.2mm", "ใบตัด 120 มม. หนา 1.2 มม.", "Cutting disc, 120 mm", "ชิ้น", 200, 260],
  ["20", "橡胶传动带_宽50mm", "สายพานยาง กว้าง 50 มม.", "Rubber drive belt, 50 mm", "เส้น", 12, 560],
  ["30", "压力辊_Φ42mm_包胶", "ลูกกลิ้งกด 42 มม. หุ้มยาง", "Pressure roller, 42 mm", "ชิ้น", 8, 1050],
  ["40", "光电传感器_M18_24V", "เซนเซอร์แสง M18 24 โวลต์", "Photoelectric sensor, M18", "ตัว", 30, 680],
  ["50", "减速电机_90W_220V", "มอเตอร์เกียร์ 90 วัตต์ 220 โวลต์", "Gear motor, 90 W", "เครื่อง", 2, 5200],
] as const;

export const lamps = [
  ["", "", "หลอดไฟ LED 18 วัตต์", "", "หลอด", 40, 95],
  ["", "", "ขั้วหลอดไฟ E27", "", "อัน", 40, 22],
  ["", "", "สายไฟ 2 x 1.5 ตร.มม.", "", "เมตร", 100, 18],
] as const;

type PoLine = readonly [string, string, string, string, string, number, number];

export type InvoiceOrg = QuotationOrg & {
  packaging: string;
  lampWorks: string;
  /** The PO of five lines, with 100 of the first and all of the second invoiced before. */
  po: string;
  /** Its lines, in order. */
  lines: string[];
  accountant: SessionCookieStore;
  accountantId: string;
};

export const poLines = (lines: readonly PoLine[]) =>
  lines.map(([label, po_name, name_th, name_en, unit, quantity, unit_price]) => ({
    label, po_name, name_th, name_en, unit, quantity, unit_price,
  }));

export async function invoiceOrg(): Promise<InvoiceOrg> {
  const its = await quotationOrg();

  await sampleCompany(its.orgId);

  const packaging = await sampleClient(its.orgId, "Laem Chabang Packaging", 30);
  const lampWorks = await sampleClient(its.orgId, "Siam Lamp Works", 15);
  const po = (await savePo(its.owner, packaging, "8800001234", cutting)).data.id as string;
  const lines = await lineIds(po);
  const before = await issue(its.owner, po, { [lines[0]]: 100, [lines[1]]: 12 }, { invoiced_on: "2027-01-08" });

  if (before.data?.answer !== "issued") throw new Error(`Not invoiced: ${JSON.stringify(before)}`);

  const accountant = await its.join("Somsri Dee");
  const given = await createSessionClient(its.owner).rpc("set_accountant", {
    person: accountant.id, accountant: true,
  });

  if (given.data?.answer !== "saved") throw new Error(`No accountant: ${JSON.stringify(given)}`);

  return { ...its, packaging, lampWorks, po, lines, accountant: accountant.store, accountantId: accountant.id };
}

/** What an invoice says of the company itself. */
export async function sampleCompany(org_id: string) {
  const service = createServiceClient();
  const details = await service.from("org_paper_details").insert({
    org_id, name_th: "บริษัท ตัวอย่างการค้า จำกัด", name_en: "Sample Trading Co., Ltd.",
    address_th: "99/1 ถนนตัวอย่าง กรุงเทพมหานคร 10000", address_en: "99/1 Sample Road, Bangkok 10000",
    tax_number: "0-0000-00000-00-0", branch: "สำนักงานใหญ่",
  });
  const bank = await service.from("org_bank_details").insert({
    org_id, bank_th: "ธนาคารตัวอย่าง 000-0-00000-0", bank_en: "Sample Bank 000-0-00000-0",
  });

  if (details.error ?? bank.error) throw details.error ?? bank.error;
}

export async function sampleClient(org_id: string, name: string, payment_days: number) {
  const { data, error } = await createServiceClient()
    .from("clients")
    .insert({
      org_id, name, legal_name: `${name} Co., Ltd.`, address: "99/1 Sample Road, Bangkok 10000",
      tax_number: "0-0000-00000-00-0", branch: "สำนักงานใหญ่", payment_days,
    })
    .select("id")
    .single();

  if (error) throw error;

  return data.id as string;
}

export function savePo(
  store: SessionCookieStore,
  client_id: string,
  number: string,
  lines: readonly PoLine[],
  more: object = {},
) {
  return createSessionClient(store).rpc("save_client_po", {
    client_po: null, known: null, lines: poLines(lines),
    says: { client_id, number, ordered_on: "2027-01-05", vat_rate: 700, ...more },
  });
}

export async function lineIds(po: string): Promise<string[]> {
  const { data } = await createServiceClient()
    .from("client_po_lines")
    .select("id")
    .eq("client_po_id", po)
    .order("line");

  return data!.map(({ id }) => id);
}

/** What the page would send: over the draft that is there, and for the PO as it is now. */
export async function issue(
  store: SessionCookieStore,
  po: string,
  quantities: Record<string, number>,
  more: object = {},
) {
  const supabase = createSessionClient(store);
  const { data: now } = await supabase.rpc("client_po_now", { client_po: po });

  return supabase.rpc("issue_tax_invoice", {
    client_po: po, tax_invoice: now?.draft?.id ?? null, known: now?.draft?.version ?? null,
    shown: now?.mark ?? "", says: { ...terms, ...more, quantities },
  });
}

export const terms = {
  number: null, invoiced_on: "2027-01-12", due_on: "2027-02-11", language: "th", with_po_names: true,
};

/** Nothing in the app removes an issued invoice, a PO's file or a bill's, so a journey's are removed past it. */
export async function clearInvoices(orgId: string) {
  await clearPapers([orgId]);

  for (const bucket of ["client-pos", "bill-files"]) {
    const files = createServiceClient().storage.from(bucket);
    const { data, error } = await files.list(orgId);

    if (error) throw error;
    if (data.length > 0) await files.remove(data.map(({ name }) => `${orgId}/${name}`));
  }
}
