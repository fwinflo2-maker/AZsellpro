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
      subtitle="Les pièces sont classées par catégorie, brouillons compris. Une pièce supprimée disparaît des listes et du journal d'audit de l'entreprise. Celles qui ont déjà touché le stock, la caisse ou la comptabilité sont verrouillées, avec la raison. Les devis, même validés, se suppriment : la facture ou la commande qui en est issue est conservée."
      icon={Trash2}
    >
      <PurgeList rows={rows.map((r) => ({ ...r, date: dateFr(r.date), total: amount(r.total) }))} />
    </Window>
  );
}
