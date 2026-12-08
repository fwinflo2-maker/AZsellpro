import { loadInvoices, requirePurchases } from "../data";
import { FacturesFournisseursWindow } from "./factures-window";

export const instant = false;

export default async function FacturesFournisseursPage() {
  const ctx = await requirePurchases();
  return <FacturesFournisseursWindow invoices={await loadInvoices(ctx)} canPay={ctx.can("purchases", "create")} />;
}
