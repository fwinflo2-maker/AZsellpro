import { renderTiersWindow } from "../tiers/load";

export const instant = false;

export default async function FournisseursPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return renderTiersWindow("supplier", await searchParams);
}
