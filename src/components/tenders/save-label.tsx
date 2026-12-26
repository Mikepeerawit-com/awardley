import { useTranslations } from "next-intl";

/**
 * A save button's words, in a box as wide as the wider of the two, so that neither the
 * button nor what stands beside it moves when it changes to "Saving…". The spare copies
 * are drawn from attributes, which keeps them out of the button's text.
 */
export function SaveLabel({ idle, isPending }: { idle: string; isPending: boolean }) {
  const saving = useTranslations("tenders.form")("saving");

  return (
    <span className="inline-grid place-items-center">
      <span className="col-start-1 row-start-1">{isPending ? saving : idle}</span>
      <span
        aria-hidden="true"
        data-idle={idle}
        data-pending={saving}
        className="invisible col-start-1 row-start-1 h-0 overflow-hidden select-none before:block before:content-[attr(data-idle)] after:block after:content-[attr(data-pending)]"
      />
    </span>
  );
}
