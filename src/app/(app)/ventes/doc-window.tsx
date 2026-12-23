// Fenêtres de saisie « Nouvelle commande / Nouveau devis / Nouvelle livraison ».

import { redirect } from "next/navigation";
import { loadDocFormData, loadDocs, requireSales } from "./data";
import { isCashier } from "@/lib/classic-home";
import { DocFormWindow } from "./doc-form-window";
import { FreshOnReturn } from "@/components/fresh-on-return";

export async function renderDocWindow(docType: "QUOTE" | "ORDER" | "DELIVERY", clientId?: string) {
  const ctx = await requireSales();
  if (!ctx.can("sales", "create")) redirect(`/ventes?tab=${docType}`);
  const [form, docs] = await Promise.all([loadDocFormData(ctx), loadDocs(ctx)]);
  return <FreshOnReturn key={docType}><DocFormWindow direct={isCashier(ctx)} docType={docType} {...form} initialCustomerId={form.customers.some((c) => c.id === clientId) ? clientId : undefined} recent={docs.filter((d) => d.type === docType).slice(0, 8)} invoices={docs.filter((d) => d.type === "INVOICE")} /></FreshOnReturn>;
}
