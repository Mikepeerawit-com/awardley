import { ClientRequest } from "../../../client-request";

/**
 * Adding a price, at its own address: where a reminder leads, and what a page loaded again
 * shows. The form is a panel (`@panel`), and what lies under it is the client request, open at
 * the item. Pressed anywhere in the app, the panel opens over the page it was pressed on.
 */
export default async function AddQuotePage({
  params,
}: PageProps<"/tenders/[id]/items/[itemId]/quote">) {
  const { id, itemId } = await params;

  return <ClientRequest id={id} item={itemId} mustHaveItem />;
}
