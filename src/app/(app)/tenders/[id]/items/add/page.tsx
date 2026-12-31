import { ClientRequest } from "../../client-request";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  return <ClientRequest id={id} item={null} />;
}
