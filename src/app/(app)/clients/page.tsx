import { renderTiersWindow } from "../tiers/load";

export const instant = false;

export default async function ClientsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return renderTiersWindow("customer", await searchParams);
}
