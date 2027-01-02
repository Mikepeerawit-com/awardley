import path from "node:path";

import PDFDocument from "pdfkit";

import { cutting } from "@/test/invoice-org";

/**
 * Made-up POs as a client would send them, in the layouts of two different makers, each marked as a
 * sample. The first names a Chinese font and does not include it. The second includes its font, puts
 * its words down in no order at all, and has "100%" in its terms.
 */

/** Words, and where they stand: from the left, and down from the top, in points. */
export type Word = readonly [text: string, left: number, top: number, size?: number];

const printed: Record<string, string> = {
  "200": "55,640.00", "12": "7,190.40", "8": "8,988.00", "30": "21,828.00", "2": "11,128.00",
};
const grouped = (amount: number) => amount.toLocaleString("en-US", { minimumFractionDigits: 2 });

/** The lines of {@link cutting}, their name over two rows where the maker's column is narrow. */
function rows(top: number, apart: number, at: number[], narrow: boolean): Word[] {
  return cutting.flatMap(([label, name, , , , quantity, price], index): Word[] => {
    const y = top + index * apart;
    const split = name.lastIndexOf("_") + 1;

    return [
      [label, at[0], y],
      [`AB-${label}00-7`, at[1], y],
      ...(narrow
        ? ([[name.slice(0, split), at[2], y - 5], [name.slice(split), at[2], y + 5]] as Word[])
        : [[name, at[2], y] as Word]),
      ["个", at[3], y],
      [String(quantity), at[4], y],
      [grouped(price), at[5], y],
      ["7%", at[6], y],
      [printed[quantity], at[7], y],
      ["2027.01.20", at[8], y],
    ];
  });
}

export const poOne: Word[] = [
  ["SAMPLE 样本", 220, 20, 16],
  ["采购订单", 250, 50, 14],
  ["订单号: 8800001234", 40, 80],
  ["日期: 2027.01.05", 300, 80],
  ["采购方: Laem Chabang Packaging Co., Ltd.", 40, 96],
  ["99/1 Sample Road", 40, 110],
  ["币种: THB", 300, 110],
  ["行号", 40, 140], ["物料号", 70, 140], ["物料名称", 130, 140], ["单位", 262, 140],
  ["数量", 290, 140], ["未税单价", 330, 140], ["税率", 385, 140], ["含税总价", 420, 140],
  ["交货日期", 490, 140],
  ...rows(162, 24, [40, 70, 130, 262, 290, 330, 385, 420, 490], true),
  ["未税金额合计: 97,920.00", 330, 300],
  ["税额: 6,854.40", 330, 314],
  ["含税金额合计: 104,774.40", 330, 328],
];

export const poTwo: Word[] = [
  ["SAMPLE", 260, 20, 16],
  ["Purchase order", 40, 50, 14],
  ["PO No. 8800001234", 40, 80],
  ["Date 2027-01-05", 300, 80],
  ["Buyer Laem Chabang Packaging Co., Ltd. 99/1 Sample Road", 40, 96],
  ["Currency THB", 300, 110],
  ["Line", 40, 136], ["Part no.", 62, 136], ["Description", 120, 136], ["Unit", 268, 136],
  ["Qty", 300, 136], ["Price", 340, 136], ["excl. tax", 340, 147], ["Tax", 395, 136],
  ["rate", 395, 147], ["Total", 430, 136], ["prices", 430, 147], ["Delivery", 500, 136],
  ["date", 500, 147],
  ...rows(162, 16, [40, 62, 120, 268, 300, 340, 395, 430, 500], false),
  ["Subtotal", 330, 260], ["97,920.00", 430, 260],
  ["VAT 7%", 330, 274], ["6,854.40", 430, 274],
  ["Grand total", 330, 288], ["104,774.40", 430, 288],
  ["Payment: 100% within 30 days of delivery, 0% in advance.", 40, 330],
  ["Delivery date 2027.01.20", 40, 344],
];

/** A file of the first maker: its letters are of a font that is only named. */
export function namedFontPdf(words: readonly Word[]): Uint8Array<ArrayBuffer> {
  const text = words
    .map(([said, left, top, size = 9]) => {
      const codes = [...said]
        .map((letter) => letter.charCodeAt(0).toString(16).padStart(4, "0"))
        .join("");

      return `BT /F1 ${size} Tf 1 0 0 1 ${left} ${842 - top - size} Tm <${codes}> Tj ET`;
    })
    .join("\n");

  return pdfOf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    "<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [6 0 R] >>",
    "<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> /DW 1000 /W [1 94 500] /FontDescriptor 7 0 R >>",
    "<< /Type /FontDescriptor /FontName /STSong-Light /Flags 6 /FontBBox [-25 -254 1000 880] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 880 /StemV 93 >>",
  ]);
}

function pdfOf(objects: string[]): Uint8Array<ArrayBuffer> {
  let file = "%PDF-1.4\n";
  const starts = objects.map((body, index) => {
    const start = file.length;

    file += `${index + 1} 0 obj\n${body}\nendobj\n`;

    return start;
  });
  const table = file.length;

  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  file += starts.map((start) => `${String(start).padStart(10, "0")} 00000 n \n`).join("");
  file += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`;

  return new Uint8Array(Buffer.from(file, "latin1"));
}

/** A file of the second maker: the words come in no order, as some makers leave them. */
export async function jumbledPdf(
  words: readonly Word[],
  {
    password, pages = 1, inside = [],
  }: { password?: string; pages?: number; inside?: { name: string; text: string }[] } = {},
): Promise<Uint8Array<ArrayBuffer>> {
  const doc = new PDFDocument({ size: [595, 842], margin: 0, autoFirstPage: false, userPassword: password });
  const parts: Buffer[] = [];
  const done = new Promise<Uint8Array<ArrayBuffer>>((resolve) => {
    doc.on("data", (part: Buffer) => parts.push(part));
    doc.on("end", () => resolve(new Uint8Array(Buffer.concat(parts))));
  });
  // The same order every time, and not one that a person would read in.
  const jumbled = words
    .map((word, index) => ({ word, at: (index * 37) % 101 }))
    .sort((a, b) => a.at - b.at);

  doc.registerFont("all", path.join(process.cwd(), "src/lib/papers/fonts/NotoSansSC-Regular.otf"));

  for (let page = 0; page < pages; page += 1) {
    doc.addPage();

    for (const { word: [text, left, top, size = 9] } of page === 0 ? jumbled : []) {
      doc.font("all").fontSize(size).text(text, left, top + size, { lineBreak: false, baseline: "alphabetic" });
    }
  }

  for (const { name, text } of inside) doc.file(Buffer.from(text), { name });

  doc.end();

  return done;
}
