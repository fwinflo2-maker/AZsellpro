import { renderDocWindow } from "../../doc-window";

export const instant = false;

export default async function NouvelleLivraisonPage({ searchParams }: { searchParams: Promise<{ client?: string }> }) {
  return renderDocWindow("DELIVERY", (await searchParams).client);
}
