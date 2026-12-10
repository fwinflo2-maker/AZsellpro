import { redirect } from "next/navigation";
import { loadOrders, requirePurchases } from "./data";
import { CommandesWindow } from "./commandes-window";
import { canEditValidated } from "@/lib/admin-invoice-edit";

export const instant = false;

export default async function AchatsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // Anciens liens à onglets → fenêtres dédiées.
  const sp = await searchParams;
  if (sp.tab === "invoices") redirect("/achats/factures");
  if (sp.retour === "1") redirect("/achats/retours");
  const ctx = await requirePurchases();
  return (
    <CommandesWindow
      orders={await loadOrders(ctx)}
      canCreate={ctx.can("purchases", "create")}
      canEdit={ctx.can("purchases", "edit")}
      canValidate={ctx.can("purchases", "validate")}
      isAdmin={canEditValidated(ctx)}
    />
  );
}
