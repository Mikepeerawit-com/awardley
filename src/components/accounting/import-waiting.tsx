"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { ClientPicker } from "@/components/tax-invoice/client-card";
import { wordKey } from "@/components/tax-invoice/invoice-parts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { byBeginning, waitingFor, type OldRow, type Waiting } from "@/lib/accounting/old-list";
import type { InvoiceClient } from "@/lib/invoices/po-form";
import { groupedMoney } from "@/lib/papers/figures";
import { paperDate } from "@/lib/papers/paper";
import { cn } from "@/lib/utils";

import type { OldListOnPage } from "./use-old-list";

/** What a person has to say before every row can go in, each thing in one line. */
export function ToLookAt({
  on,
  clients,
  offered,
}: {
  on: OldListOnPage;
  clients: InvoiceClient[];
  /** What goes in front of a short number, as far as anybody knows. */
  offered: string;
}) {
  const t = useTranslations("accounting.old");
  const [open, setOpen] = useState<string | null>(null);
  const all = waitingFor(on.list!.rows);
  const short = all.find(({ is }) => is === "short_number");
  const waiting = all.filter((group) => group !== short);
  const count = new Set(waiting.flatMap(({ rows }) => rows.map(({ at }) => at))).size;
  const { prefix } = on.picked!;

  return (
    <>
      {short ? <Prefix example={short.rows[0].number} offered={offered} on={on} /> : null}
      {prefix === null ? null : (
        <div className="flex flex-wrap items-center gap-x-4">
          <p>{prefix === "" ? t("prefixNone") : t("prefixIs", { prefix })}</p>
          <button type="button" className={wordKey} onClick={() => on.set({ prefix: null })}>
            {t("change")}
          </button>
        </div>
      )}
      {count === 0 ? null : (
        <section aria-labelledby="to-look-at" className="border-hairline rounded-control border px-4 py-3">
          <h2 id="to-look-at" className="font-medium">
            {t("toLookAt", { count })}
          </h2>
          <ul>
            {waiting.map((group) => (
              <li key={group.key}>
                <div className="flex flex-wrap items-center justify-between gap-x-4">
                  <p className="min-w-0">
                    {t(`problem.${group.is}`, {
                      count: group.rows.length,
                      what: group.what,
                      column: t(`column.${group.in}`),
                    })}
                  </p>
                  <button
                    type="button"
                    className={cn(wordKey, "justify-end")}
                    aria-expanded={open === group.key}
                    onClick={() => setOpen(open === group.key ? null : group.key)}
                  >
                    {open === group.key ? t("close") : t(`press.${pressOf(group)}`)}
                  </button>
                </div>
                {open !== group.key ? null : group.is === "no_client" ? (
                  <ChooseClient rows={group.rows} clients={clients} on={on} />
                ) : (
                  <>
                    {group.is === "day_without_amount" ? (
                      <Button
                        variant="outline"
                        className="my-2"
                        onClick={() =>
                          on.fix(
                            group.rows.map(({ at }) => at),
                            { isPaidWhole: true },
                          )
                        }
                      >
                        {t("paidWhole", { count: group.rows.length })}
                      </Button>
                    ) : null}
                    <ul className="flex flex-col gap-4 py-2">
                      {group.rows.map((row) => (
                        <FixRow key={row.at} row={row} group={group} on={on} />
                      ))}
                    </ul>
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

const days = ["invoicedOn", "paidOn", "dueOn"];

const pressOf = (group: Waiting) =>
  group.is === "no_client"
    ? "client"
    : group.is === "twice"
      ? "rows"
      : days.includes(group.in)
        ? "day"
        : "fix";

/** What goes in front of the numbers that are digits alone. It is not added until this is pressed. */
function Prefix({
  example,
  offered,
  on,
}: {
  example: string;
  offered: string;
  on: OldListOnPage;
}) {
  const t = useTranslations("accounting.old");
  const [typed, setTyped] = useState(offered);

  return (
    <form
      className="border-hairline rounded-control flex flex-col gap-2 border px-4 py-3"
      onSubmit={(event) => {
        event.preventDefault();
        on.set({ prefix: typed.trim() });
      }}
    >
      <Label htmlFor="prefix" className="text-foreground text-base">
        {t("prefix", { example })}
      </Label>
      <div className="flex flex-wrap items-center gap-3">
        <Input
          id="prefix"
          value={typed}
          maxLength={20}
          autoComplete="off"
          aria-describedby="prefix-gives"
          className="w-36"
          onChange={(event) => setTyped(event.target.value)}
        />
        <p id="prefix-gives">{t("prefixGives", { number: typed.trim() + example })}</p>
        <Button type="submit" variant="outline">
          {t("usePrefix")}
        </Button>
      </div>
    </form>
  );
}

/** Whose the rows are, for as many at once as belong together. */
function ChooseClient({
  rows,
  clients,
  on,
}: {
  rows: OldRow[];
  clients: InvoiceClient[];
  on: OldListOnPage;
}) {
  const t = useTranslations("accounting.old");
  const [ticked, setTicked] = useState<number[]>([]);
  const [clientId, setClientId] = useState("");
  const now = ticked.filter((at) => rows.some((row) => row.at === at));
  const tick = (these: OldRow[], isTicked: boolean) => {
    const ats = these.map(({ at }) => at);
    const others = now.filter((at) => !ats.includes(at));

    setTicked(isTicked ? [...others, ...ats] : others);
  };

  return (
    <div className="flex flex-col gap-3 py-2">
      <ul>
        {byBeginning(rows).map(({ begins, rows: together }) => (
          <li key={begins}>
            <label className="flex min-h-11 w-fit items-center gap-3 lg:min-h-7">
              <input
                type="checkbox"
                checked={together.every(({ at }) => now.includes(at))}
                onChange={(event) => tick(together, event.target.checked)}
                className="accent-primary size-5 shrink-0 lg:size-4"
              />
              {begins === ""
                ? t("begins.none", { count: together.length })
                : t(together[0].said.client ? "begins.client" : "begins.po", {
                    begins,
                    count: together.length,
                  })}
            </label>
            <details>
              <summary className="ml-8 flex min-h-11 w-fit cursor-default list-none items-center underline underline-offset-4 lg:min-h-7 [&::-webkit-details-marker]:hidden">
                {t("press.rows")}
              </summary>
              <ul className="ml-8">
                {together.map((row) => (
                  <li key={row.at}>
                    <label className="flex min-h-11 w-fit items-center gap-3 lg:min-h-7">
                      <input
                        type="checkbox"
                        checked={now.includes(row.at)}
                        onChange={(event) => tick([row], event.target.checked)}
                        className="accent-primary size-5 shrink-0 lg:size-4"
                      />
                      <About row={row} />
                    </label>
                  </li>
                ))}
              </ul>
            </details>
          </li>
        ))}
      </ul>
      <div className="max-w-md">
        <ClientPicker
          clients={clients}
          chosen={clientId}
          isFound={false}
          isFixed={false}
          isWrong={false}
          onChoose={setClientId}
        />
      </div>
      <div>
        <Button
          variant="outline"
          disabled={now.length === 0 || clientId === ""}
          focusableWhenDisabled
          onClick={() => {
            on.fix(now, { clientId });
            setTicked([]);
          }}
        >
          {t("useClient", { count: now.length })}
        </Button>
      </div>
    </div>
  );
}

/** One row with what is to be put right on it, as a person reads it on the paper. */
function FixRow({ row, group, on }: { row: OldRow; group: Waiting; on: OldListOnPage }) {
  const t = useTranslations("accounting.old");
  const isDay = days.includes(group.in);
  // A box has one line, and would put together what stands on two.
  const [typed, setTyped] = useState(isDay ? "" : row.said[group.in].replaceAll(/\s+/g, " "));
  const id = `fix-${group.in}-${row.at}`;

  return (
    <li>
      <form
        className="flex flex-col gap-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          on.fix([row.at], { [group.in]: typed });
        }}
      >
        <p>
          <About row={row} />
        </p>
        <Label htmlFor={id}>{t(`column.${group.in}`)}</Label>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <Input
            id={id}
            type={isDay ? "date" : "text"}
            value={typed}
            maxLength={60}
            autoComplete="off"
            className="w-48"
            onChange={(event) => setTyped(event.target.value)}
          />
          <Button type="submit" variant="outline">
            {t("use")}
          </Button>
          <button
            type="button"
            className={wordKey}
            onClick={() => on.fix([row.at], { leftOutFor: group.in })}
          >
            {t("leaveOut")}
          </button>
        </div>
      </form>
    </li>
  );
}

/** Enough of a row to find it in the file. */
function About({ row: { at, said, number, invoicedOn, total } }: { row: OldRow }) {
  const t = useTranslations("accounting.old");

  return (
    <span className="tabular-nums">
      {[
        t("row", { at }),
        number,
        invoicedOn === null ? said.invoicedOn : paperDate(invoicedOn),
        said.client,
        said.poNumber ? `PO ${said.poNumber}` : "",
        total === null ? said.total : groupedMoney(total),
      ]
        .filter((text) => text !== "")
        .join(" · ")}
    </span>
  );
}
