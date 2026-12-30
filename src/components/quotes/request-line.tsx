import { useTranslations } from "next-intl";

/**
 * Whose request a price is being given on: the client, and the number of their request.
 *
 * Both of the screens that take a price draw it under the product's name, in a line that
 * wraps. The same product is asked for by more than one client, so its name alone does not
 * say which request the price will be saved on.
 */
export function RequestLine({ client, reference }: { client: string; reference: string }) {
  const t = useTranslations("tenders.item");

  return (
    <p className="text-muted-foreground min-w-0 break-words">
      {t("requestLine", { client, reference })}
    </p>
  );
}
