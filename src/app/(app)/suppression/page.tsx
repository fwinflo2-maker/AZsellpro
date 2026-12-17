import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Trash2 } from "lucide-react";
import { Window } from "@/components/window";
import { amount, dateFr } from "@/lib/format";
import { canPurge, listPurgeable } from "@/lib/purge";
import { getSessionContext } from "@/lib/session";
import { PurgeList } from "./purge-list";

export const instant = false;

export default async function PurgePage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx?.companyId) redirect("/connexion");
  if (!canPurge(ctx)) redirect("/espace");
  const rows = await listPurgeable(ctx);

  return (
    <Window
      domain="ventes"
      eyebrow="Administrateur principal"
      title="Suppression sans trace"
      subtitle="Devis, commandes clients, bons de livraison, factures en brouillon et commandes fournisseurs non réceptionnées. La pièce et son historique disparaissent des listes et du journal d'audit de l'entreprise. Une pièce qui a touché le stock, la caisse ou la comptabilité n'apparaît pas ou sera refusée."
      icon={Trash2}
    >
      <PurgeList rows={rows.map((r) => ({ ...r, date: dateFr(r.date), total: amount(r.total) }))} />
    </Window>
  );
}
