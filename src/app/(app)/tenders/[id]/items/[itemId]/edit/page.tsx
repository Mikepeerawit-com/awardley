import { ClientRequest } from "../../../client-request";

export default async function Page({ params }: { params: Promise<{ id: string; itemId: string }> }) {
  const { id, itemId } = await params;

  return <ClientRequest id={id} item={itemId} />;
}
