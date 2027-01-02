"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";

import { markMonthSentAction, openPackAction } from "@/app/actions/month";
import { useShownOrg } from "@/components/shown-org";
import { Band, column } from "@/components/tax-invoice/invoice-parts";
import { Question, useAsking } from "@/components/ui/ask-first";
import { Button } from "@/components/ui/button";
import type { MonthView } from "@/lib/accounting/load-month";
import type { packLimit } from "@/lib/accounting/make-pack";
import { filesOf, isEmpty, leftToDo, monthName, type MonthPapers } from "@/lib/accounting/month";
import type { PackedFile } from "@/lib/accounting/pack-names";
import type { MonthProblem } from "@/lib/accounting/save-month";
import { cn } from "@/lib/utils";

/** What is done with a month: its pack, where it has papers, and the mark that it was sent. */
export function MonthFoot({ view }: { view: MonthView }) {
  const t = useTranslations("accounting.month.pack");
  const { state, make } = usePack(view);
  const isMaking = state.is === "making";
  const hasPapers = !isEmpty(view.papers);

  return (
    <div className="border-hairline-soft bg-background border-t py-4 lg:sticky lg:bottom-0">
      <div className={cn(column, "flex flex-col gap-3 wrap-anywhere")}>
        <PackState state={state} view={view} />
        <div className="flex flex-col gap-2 lg:flex-row-reverse lg:items-start">
          {hasPapers ? (
            <Button focusableWhenDisabled disabled={isMaking} onClick={make}>
              {t(isMaking ? "making" : "download")}
            </Button>
          ) : null}
          <MarkSent view={view} />
        </div>
        {hasPapers ? (
          <div className="text-muted-foreground text-sm lg:hidden">
            <PackFiles papers={view.papers}>
              {({ invoices, bills }) => t("short", { count: invoices + bills })}
            </PackFiles>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Asked about once, and once more where something is left to do. The app sends nothing to anybody. */
function MarkSent({ view }: { view: MonthView }) {
  const t = useTranslations("accounting.month");
  const shownOrgId = useShownOrg();
  const { month, mark, sent, papers, request } = view;
  const seen = sent[0]?.id ?? null;
  const { gaps, bills } = leftToDo(papers);
  const left = gaps.length + bills.length;
  const { isAsking, ask, keep, opener, back } = useAsking(`${month} ${mark} ${seen}`);
  const [isAskedAgain, setIsAskedAgain] = useState(false);
  const [problem, setProblem] = useState<MonthProblem | "unanswered" | null>(null);
  const [isMarking, startMarking] = useTransition();
  const refusal =
    problem === null ? null : (
      <p role="alert" className="text-destructive">
        {t(`problem.${problem}`)}
      </p>
    );

  const save = (sure: boolean) =>
    startMarking(async () => {
      const answer = await markMonthSentAction({
        request, month, seen, shown: mark, sure, shownOrgId,
      }).catch(() => ({ error: "unanswered" as const }));

      setProblem(answer.error ?? null);
      if (answer.error === undefined) setIsAskedAgain(false);
    });
  const question = {
    variant: "outline" as const, pending: t("mark.marking"), isPending: isMarking,
    keep: t("mark.no"), onKeep: keep, back, problem: refusal,
    // Clear of the bar at the foot of a phone.
    className: "scroll-mb-16 lg:max-w-md lg:scroll-mb-0",
  };

  if (!isAsking) {
    return (
      <div className="flex flex-col gap-2">
        {/* What was asked about has changed, so that the question is gone and the answer is not. */}
        {refusal}
        <Button
          ref={opener}
          variant="outline"
          className="lg:self-end"
          onClick={() => {
            setProblem(null);
            setIsAskedAgain(false);
            ask();
          }}
        >
          {t(seen === null ? "mark.press" : "mark.again")}
        </Button>
      </div>
    );
  }

  return isAskedAgain ? (
    <Question
      key="again"
      {...question}
      ask={t("mark.askLeft", { count: left })}
      says={[t("mark.left")]}
      confirm={t("mark.yesLeft")}
      onConfirm={() => save(true)}
    />
  ) : (
    <Question
      key="first"
      {...question}
      ask={t("mark.ask", { month: monthName(month) })}
      says={[t("mark.keeps"), t("mark.tells")]}
      confirm={t("mark.yes")}
      onConfirm={() => (left > 0 ? setIsAskedAgain(true) : save(false))}
    />
  );
}

// ── The pack, while it is made ──────────────────────────────────────────────────────

type Making =
  | { is: "idle" }
  | { is: "making"; done: number; of: number }
  /** `mark` is of the papers that are in it. */
  | { is: "made"; name: string; address: string; mark: string }
  | { is: "refused"; problem: MonthProblem }
  | { is: "missing"; files: PackedFile[] }
  | { is: "tooBig"; files: number; megabytes: number; limit: typeof packLimit };

function usePack({ month, mark, papers }: MonthView) {
  const shownOrgId = useShownOrg();
  const [state, setState] = useState<Making>({ is: "idle" });
  const running = useRef<AbortController>(null);
  const address = useRef<string>(null);
  /** Of the papers that the page shows by now. */
  const shown = useRef(mark);

  useEffect(() => {
    shown.current = mark;
  }, [mark]);

  // Nothing goes on, and nothing is held in memory, once somebody has left the page.
  useEffect(
    () => () => {
      running.current?.abort();
      if (address.current) URL.revokeObjectURL(address.current);
    },
    [],
  );

  async function make() {
    const stop = new AbortController();
    const { invoices, bills } = filesOf(papers);

    running.current = stop;
    setState({ is: "making", done: 0, of: invoices + bills });

    try {
      // Whoever only looks at the figures downloads nothing of what makes files of them.
      const [maker, { packedFiles }, opened] = await Promise.all([
        import("@/lib/accounting/make-pack"),
        import("@/lib/accounting/pack-names"),
        openPackAction({ month, seen: mark, shownOrgId }),
      ]);

      if (stop.signal.aborted) return;
      if (opened.error !== undefined) return setState({ is: "refused", problem: opened.error });

      const { links } = opened;
      const files = packedFiles(papers, month);
      const tooBig = maker.isTooBig(files, links);

      if (tooBig) return setState({ is: "tooBig", ...tooBig, limit: maker.packLimit });

      const pack = await maker.makePack(
        { papers, month, links },
        {
          signal: stop.signal,
          onFile: (done) => setState({ is: "making", done, of: files.length }),
        },
      );

      if (stop.signal.aborted) return;
      if (!pack.ok) {
        return setState(
          pack.tooBig
            ? { is: "tooBig", ...pack.tooBig, limit: maker.packLimit }
            : { is: "missing", files: pack.missing },
        );
      }
      // The papers or a reason changed while it was made, so that it is not the pack of this page.
      if (shown.current !== mark) return setState({ is: "refused", problem: "changed" });
      if (address.current) URL.revokeObjectURL(address.current);

      address.current = URL.createObjectURL(pack.file);
      setState({ is: "made", name: pack.name, address: address.current, mark });

      const link = document.createElement("a");

      link.href = address.current;
      link.download = pack.name;
      link.click();
    } catch {
      if (!stop.signal.aborted) setState({ is: "refused", problem: "failed" });
    }
  }

  return { state, make };
}

/** How many of the files that could not be had are named one by one. */
const named = 5;

function PackState({ state, view }: { state: Making; view: MonthView }) {
  const t = useTranslations("accounting.month");

  if (state.is === "making") {
    return (
      <p>
        <span role="status">{t("pack.wait")}</span>{" "}
        <span className="text-muted-foreground tabular-nums">
          {t("pack.progress", { done: state.done, count: state.of })}
        </span>
      </p>
    );
  }
  // Of papers that have changed since, it is not the pack of this page any more.
  if (state.is === "made" && state.mark === view.mark) {
    return (
      <p>
        <span role="status">{t("pack.made")}</span>{" "}
        <a href={state.address} download={state.name} className="underline underline-offset-4">
          {t("pack.again", { name: state.name })}
        </a>
      </p>
    );
  }
  if (state.is === "refused") {
    return (
      <p role="alert" className="text-destructive">
        {t(`problem.${state.problem}`)}
      </p>
    );
  }
  if (state.is === "tooBig") {
    return (
      <p role="alert" className="text-destructive">
        {t("pack.tooBig", {
          files: state.files, megabytes: state.megabytes, mostFiles: state.limit.files,
          mostMegabytes: state.limit.megabytes,
        })}
      </p>
    );
  }
  if (state.is === "missing") {
    return (
      <div role="alert" className="text-destructive">
        <p>{t("pack.missing")}</p>
        <ul>
          {state.files.slice(0, named).map(({ fileId, name, party }) => (
            <li key={fileId}>{t("pack.missingFile", { name, party })}</li>
          ))}
          {state.files.length > named ? (
            <li>{t("pack.missingMore", { count: state.files.length - named })}</li>
          ) : null}
        </ul>
      </div>
    );
  }

  return null;
}

// ── What is in it ───────────────────────────────────────────────────────────────────

/** On a phone the foot of the page says it. */
export function InThePack({ papers }: { papers: MonthPapers }) {
  const t = useTranslations("accounting.month.pack");

  return (
    <section aria-labelledby="in-the-pack" className="hidden lg:block">
      <Band id="in-the-pack" title={t("title")} />
      <div className={cn(column, "pt-2")}>
        <p>{t("excel")}</p>
        <PackFiles papers={papers}>
          {({ invoices, bills }) => t("files", { invoices, bills })}
        </PackFiles>
        <p className="text-muted-foreground">{t("accountant")}</p>
      </div>
    </section>
  );
}

/** How many files there are, and the papers that have none to go along. */
function PackFiles({
  papers,
  children,
}: {
  papers: MonthPapers;
  children: (files: ReturnType<typeof filesOf>) => ReactNode;
}) {
  const t = useTranslations("accounting.month.pack");
  const files = filesOf(papers);

  return (
    <>
      <p>{children(files)}</p>
      {files.importsWithout === 0 ? null : (
        <p>{t("importsWithout", { count: files.importsWithout })}</p>
      )}
      {files.billsWithout === 0 ? null : <p>{t("billsWithout", { count: files.billsWithout })}</p>}
    </>
  );
}
