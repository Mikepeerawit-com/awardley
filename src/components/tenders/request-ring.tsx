import { useTranslations } from "next-intl";

import type { RequestState } from "@/lib/tenders/next-step";

const radius = 5.75;
const round = 2 * Math.PI * radius;

/**
 * How far a client request has got, as a ring (ADR-0045): dashed while nobody is asked, filling
 * as its items get a price, closed when all have one, with a dot once a price is chosen for
 * each. An arrow is with the client and a tick is over. Red says late, and never by itself:
 * the row says the word too.
 *
 * Lengths are worked out here rather than by `pathLength`, which an older WebKit ignores on a
 * circle.
 */
export function RequestRing({
  state: { ring, count, due },
  isOwner,
  itemCount,
}: {
  state: RequestState;
  isOwner: boolean;
  itemCount: number;
}) {
  const t = useTranslations("tenders");
  const { priced, total } = count ?? { priced: 0, total: itemCount };
  const late = due.late ? "yes" : "no";
  const label =
    ring === "none"
      ? t("itemCount", { count: itemCount })
      : ring === "open"
        ? priced === total && isOwner && !due.late
          ? t("ring.all", { total })
          : t(isOwner ? "ring.open" : "ring.own", { priced, total, late })
        : t(`ring.${ring}`, { total });
  const arc = due.late ? "stroke-alarm" : "stroke-signal";

  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      strokeWidth="1.5"
      role="img"
      aria-label={label}
      className="size-4 shrink-0"
    >
      {ring === "done" ? (
        <>
          <circle cx="8" cy="8" r="6.5" className="fill-ring-done" />
          <path
            d="M5.2 8.2l1.9 1.9 3.7-3.9"
            className="stroke-background"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      ) : ring === "sent" ? (
        <g className="stroke-ring-rest" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="8" cy="8" r={radius} />
          <path d="M5.5 8h5M8.5 6l2 2-2 2" />
        </g>
      ) : ring === "new" ? (
        <circle
          cx="8"
          cy="8"
          r={radius}
          className={due.late ? "stroke-alarm" : "stroke-ring-rest"}
          strokeDasharray={round / 16}
          strokeDashoffset={round / 32}
        />
      ) : (
        <>
          <circle cx="8" cy="8" r={radius} className="stroke-ring-track" />
          {ring !== "none" && priced > 0 ? (
            <circle
              cx="8"
              cy="8"
              r={radius}
              className={arc}
              strokeDasharray={
                priced < total ? `${(round * priced) / total} ${round}` : undefined
              }
              transform="rotate(-90 8 8)"
            />
          ) : null}
          {ring === "chosen" ? (
            <circle cx="8" cy="8" r="2.25" className={due.late ? "fill-alarm" : "fill-signal"} />
          ) : null}
        </>
      )}
    </svg>
  );
}
