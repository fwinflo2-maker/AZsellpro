import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/session";
import { listBackups } from "@/lib/backups";
import { canResetData, dataCounts } from "@/lib/data-reset";
import { DonneesClient } from "./donnees-client";
import { restorePointLabels } from "@/lib/restore-points";

export const instant = false;

/** Fenêtre « Données de l'entreprise » : sauvegarde, réinitialisation, suppression. */
export default async function DonneesPage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx?.companyId) redirect("/connexion");
  if (ctx.profile.scope === "agency" || !ctx.can("administration", "edit")) redirect("/espace");
  const [backups, counts, labels] = await Promise.all([listBackups(ctx.companyId, 20), dataCounts(ctx.companyId), restorePointLabels(ctx.companyId)]);
  return (
    <DonneesClient
      canReset={canResetData(ctx)}
      counts={counts}
      backups={backups.map((b) => ({
        id: b.id,
        label: labels.get(b.id) ?? "",
        status: b.status,
        kind: b.kind,
        sizeBytes: b.sizeBytes ?? 0,
        startedAt: b.startedAt.toISOString().slice(0, 16).replace("T", " "),
        error: b.error ?? "",
      }))}
    />
  );
}
