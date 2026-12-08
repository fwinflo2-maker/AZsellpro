import { renderDocWindow } from "../../doc-window";

export const instant = false;

export default async function NouveauDevisPage({ searchParams }: { searchParams: Promise<{ client?: string }> }) {
  return renderDocWindow("QUOTE", (await searchParams).client);
}
