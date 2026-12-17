import { loadInvoices, loadOrders, requirePurchases } from "../data";
import { FacturesFournisseursWindow } from "./factures-window";
import { canEditValidated } from "@/lib/admin-invoice-edit";

export const instant = false;

export default async function FacturesFournisseursPage() {
  const ctx = await requirePurchases();
  const [invoices, orders] = await Promise.all([loadInvoices(ctx), loadOrders(ctx)]);
  const toInvoice = orders.filter((o) => o.status === "RECEIVED" || o.status === "PARTIALLY_RECEIVED");
  return <FacturesFournisseursWindow invoices={invoices} toInvoice={toInvoice} canPay={ctx.can("purchases", "create")} isAdmin={canEditValidated(ctx)} />;
}
