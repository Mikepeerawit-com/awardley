"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { wordKey } from "@/components/tax-invoice/invoice-parts";
import { buttonVariants } from "@/components/ui/button";
import type { BillFile } from "@/lib/accounting/load-bills";
import type { GridRow } from "@/lib/item-list/read";
import { workbookGrid } from "@/lib/item-list/workbook-grid";
import { cn } from "@/lib/utils";

/** **The file as it came**, beside what was made of it. On a phone it is opened by a button instead. */
export function BillPaper({ files }: { files: BillFile[] }) {
  const t = useTranslations("accounting.bill");
  const [at, setAt] = useState(0);
  const file = files[at] ?? files[0];

  return (
    <section
      aria-labelledby="bill-file"
      className="bg-band border-hairline-soft hidden min-w-0 border-l lg:block"
    >
      <div className="sticky top-0 flex h-[calc(100dvh-4.5rem)] flex-col px-8 py-5">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 id="bill-file" className="text-muted-foreground">
            {t("file")}
          </h2>
          {file.address === null ? null : (
            <a href={file.address} target="_blank" rel="noreferrer" className={wordKey}>
              {t("openFile")}
            </a>
          )}
        </div>
        {files.length < 2 ? null : (
          <ul className="mb-3 flex flex-wrap gap-x-5">
            {files.map(({ id, name }, index) => (
              <li key={id} className="min-w-0">
                <button
                  type="button"
                  aria-pressed={file.id === id}
                  className={`${wordKey} text-left wrap-anywhere aria-pressed:font-medium aria-pressed:no-underline`}
                  onClick={() => setAt(index)}
                >
                  {name}
                </button>
              </li>
            ))}
          </ul>
        )}
        <Page key={file.id} file={file} />
      </div>
    </section>
  );
}

/** On a phone: a button for each file, by its name where there are several. */
export function BillLinks({ files }: { files: BillFile[] }) {
  const t = useTranslations("accounting.bill");

  return files
    .filter(({ address }) => address !== null)
    .map(({ id, address, name }) => (
      <a
        key={id}
        href={address!}
        target="_blank"
        rel="noreferrer"
        aria-label={`${t("seeFile")} ${name}`}
        className={cn(buttonVariants({ variant: "outline" }), "max-w-full lg:hidden")}
      >
        <span className="truncate">{files.length < 2 ? t("seeFile") : name}</span>
      </a>
    ));
}

/** Never as a page of the web, whatever is in it: a picture, the browser's own PDF, or plain cells. */
function Page({ file: { address, kind } }: { file: BillFile }) {
  const t = useTranslations("accounting.bill");

  if (address === null) return <p className="text-muted-foreground">{t("cannotShow")}</p>;
  if (kind === "xls" || kind === "xlsx") return <Cells address={address} />;

  return kind === "pdf" ? (
    // The link over it opens the same file for somebody who goes by the keyboard.
    <iframe
      src={address}
      title={t("file")}
      tabIndex={-1}
      className="border-hairline-soft w-full flex-1 border bg-white"
    />
  ) : (
    <div className="border-hairline-soft min-h-0 flex-1 overflow-auto border bg-white">
      {/* eslint-disable-next-line @next/next/no-img-element -- private, and good for an hour only */}
      <img src={address} alt={t("file")} className="w-full" />
    </div>
  );
}

/** Enough to compare a bill with. The link opens all of it. */
const mostRows = 300;

function Cells({ address }: { address: string }) {
  const t = useTranslations("accounting.bill");
  const words = useTranslations("accounting");
  const [rows, setRows] = useState<GridRow[] | "reading" | "not_shown">("reading");

  useEffect(() => {
    let isHere = true;

    fetch(address)
      .then((answer) => (answer.ok ? answer.blob() : Promise.reject(answer.status)))
      .then(workbookGrid)
      .then(
        (read) =>
          isHere &&
          setRows(read.ok ? read.grid.rows.slice(0, mostRows) : "not_shown"),
        () => isHere && setRows("not_shown"),
      );

    return () => {
      isHere = false;
    };
  }, [address]);

  if (rows === "reading") {
    return <p className="text-muted-foreground">{words("bills.sent.reading")}</p>;
  }
  if (rows === "not_shown") return <p className="text-muted-foreground">{t("cannotShow")}</p>;

  return (
    <div className="border-hairline-soft bg-background min-h-0 flex-1 overflow-auto border">
      <table className="text-sm">
        <tbody>
          {rows.map(({ cells, merged, unsolved = new Set() }, row) => (
            <tr key={row}>
              {Array.from({ length: Math.max(cells.length, ...[...unsolved].map((at) => at + 1)) }, (_, column) => (
                <td
                  key={column}
                  className="border-hairline-soft border px-2 py-1 whitespace-nowrap tabular-nums"
                >
                  {/* One amount over several rows is there once, and a formula without its answer is not nothing. */}
                  {unsolved.has(column) ? t("cellUnread") : merged?.has(column) ? null : cells[column]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
