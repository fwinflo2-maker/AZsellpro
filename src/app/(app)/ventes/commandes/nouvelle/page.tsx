import { renderDocWindow } from "../../doc-window";

export const instant = false;

export default async function NouvelleCommandeClientPage({ searchParams }: { searchParams: Promise<{ client?: string }> }) {
  return renderDocWindow("ORDER", (await searchParams).client);
}
