import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { TenderFiles } from "@/components/files/tender-files";
import { ClientPictures, type ClientPicture } from "@/components/request/client-pictures";
import { UnfoldingDetails } from "@/components/ui/unfolds";
import { useDay } from "@/components/use-day";
import type { TenderFile } from "@/lib/files/files";
import type { RequestItem } from "@/lib/tenders/request-items";
import type { Tender } from "@/lib/tenders/tenders";

/**
 * **What is looked up now and then**: when the request came in, when the client decides, the
 * files and the client's pictures. Closed, it is one line that says what is in it (ADR-0045).
 *
 * A `<details>`, so it opens before the page has finished loading its scripts. Closed over
 * something that is then refused, it opens again.
 */
export function RequestDetails({
  tender,
  files,
  pictures,
  items,
  pictureAllowance,
  today,
  timezone,
}: {
  tender: Tender;
  /** `null` where they could not be read. */
  files: TenderFile[] | null;
  pictures: ClientPicture[];
  items: Pick<RequestItem, "id" | "number" | "productName">[];
  /** How many more client pictures the plan has room for. `null` is no limit. */
  pictureAllowance: number | null;
  today: string;
  timezone: string;
}) {
  const t = useTranslations("tenders");
  const fileWords = useTranslations("files");
  const say = useDay(today);
  const { dateReceived, expectedDecisionDate } = tender;
  const loose = pictures.filter((picture) => picture.tenderItemId === null).length;
  const inside = [
    t("request.about.received", { day: say(dateReceived) }),
    expectedDecisionDate && t("request.about.expected", { day: say(expectedDecisionDate) }),
    files && files.length > 0 && t("request.about.files", { count: files.length }),
    pictures.length > 0 && t("request.about.pictures", { count: pictures.length, loose }),
  ].filter(Boolean);

  return (
    <UnfoldingDetails className="group/about border-hairline-soft border-b">
      <summary className="bg-band flex min-h-11 cursor-default list-none flex-wrap items-center px-4 py-2 lg:min-h-8 lg:flex-nowrap lg:py-1 lg:pr-11 lg:pl-5 [&::-webkit-details-marker]:hidden">
        <ChevronDown
          aria-hidden
          className="text-icon mr-2 size-4 shrink-0 -rotate-90 group-open/about:rotate-0 lg:mr-3"
        />
        <h2 className="type-group mr-2 shrink-0">{t("sections.facts")}</h2>
        <span className="text-ink-faint min-w-0 text-xs group-open/about:hidden max-lg:basis-full max-lg:pl-6">
          {inside.join(" · ")}
        </span>
      </summary>
      <div className="flex flex-col gap-5 pt-3 pr-4 pb-2 pl-10 text-sm lg:grid lg:grid-cols-[136px_minmax(0,1fr)] lg:gap-x-12 min-[1241px]:grid-cols-[136px_minmax(0,1.3fr)_minmax(0,1fr)] lg:pr-5 lg:pb-4 lg:pl-12">
        <dl className="grid content-start gap-2 lg:row-span-2 lg:gap-3 min-[1241px]:row-span-1">
          <Day label={t("dateReceived")}>{say(dateReceived)}</Day>
          <Day label={t("expectedDecisionDate")}>
            {expectedDecisionDate ? say(expectedDecisionDate) : t("notSet")}
          </Day>
        </dl>
        <section aria-labelledby="files-title" className="min-w-0">
          <h3 id="files-title" className="field-label mb-1">
            {fileWords("title")}
          </h3>
          <TenderFiles tenderId={tender.id} files={files} timezone={timezone} today={today} />
        </section>
        <section aria-labelledby="pictures-title" className="min-w-0">
          <h3 id="pictures-title" className="field-label mb-1">
            {t("referenceImages.title")}
          </h3>
          <ClientPictures
            tenderId={tender.id}
            pictures={pictures}
            items={items}
            allowance={pictureAllowance}
          />
        </section>
      </div>
    </UnfoldingDetails>
  );
}

function Day({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[128px_minmax(0,1fr)] lg:block">
      <dt className="text-ink-faint text-[13px] leading-5 lg:text-xs lg:leading-4">{label}</dt>
      <dd className="leading-5 lg:mt-1">{children}</dd>
    </div>
  );
}
