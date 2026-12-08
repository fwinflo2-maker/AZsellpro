import { loadDocs, requireSales } from "../data";
import { isPayable } from "../types";
import { ReglementClientWindow } from "./reglements-window";

export const instant = false;

export default async function ReglementsClientsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const ctx = await requireSales();
  const docs = await loadDocs(ctx);
  const id = typeof sp.facture === "string" ? sp.facture : null;
  return <ReglementClientWindow key={id ?? "none"} invoices={docs.filter(isPayable)} initialId={id} canPay={ctx.can("sales", "create")} />;
}
