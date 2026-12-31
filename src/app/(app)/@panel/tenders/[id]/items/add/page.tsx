import { ItemPanel } from "../../../../item-panel";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <ItemPanel {...await params} />;
}
