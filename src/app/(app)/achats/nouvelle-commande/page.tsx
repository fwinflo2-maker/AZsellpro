import { redirect } from "next/navigation";
import { loadOrderFormData, loadOrders, requirePurchases } from "../data";
import { NouvelleCommandeWindow } from "./nouvelle-commande-window";

export const instant = false;

export default async function NouvelleCommandePage() {
  const ctx = await requirePurchases();
  if (!ctx.can("purchases", "create")) redirect("/achats");
  const [form, orders] = await Promise.all([loadOrderFormData(ctx), loadOrders(ctx)]);
  return <NouvelleCommandeWindow {...form} recent={orders.slice(0, 8)} />;
}
