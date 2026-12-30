import { ClientRequest } from "../../../../../client-request";

/** Correcting a price, at its own address: the client request under the panel (`@panel`). */
export default async function CorrectQuotePage({
  params,
}: PageProps<"/tenders/[id]/items/[itemId]/quote/[quoteId]/edit">) {
  const { id, itemId, quoteId } = await params;

  return <ClientRequest id={id} item={itemId} mustHaveItem mustHaveQuote={quoteId} />;
}
