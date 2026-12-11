"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/session";
import { runBackup } from "@/lib/backups";
import { canResetData, resetCompanyData, type ResetMode } from "@/lib/data-reset";

type Result = { ok: boolean; error?: string; message?: string; backupId?: string };

export async function backupNowAction(label?: string): Promise<Result> {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return { ok: false, error: "Session expirée, reconnectez-vous." };
  if (ctx.profile.scope === "agency" || !ctx.can("administration", "edit")) return { ok: false, error: "Accès refusé." };
  const res = await runBackup({ companyId: ctx.companyId, dbUser: ctx.dbUser }, "MANUAL", typeof label === "string" ? label : undefined);
  revalidatePath("/administration/donnees");
  if (!res.ok) return { ok: false, error: res.error };
  return { ok: true, message: "Point de restauration créé. Téléchargez-le pour en garder une copie chez vous.", backupId: res.run.id };
}

export async function resetDataAction(input: { mode: ResetMode; password: string; confirm: string }): Promise<Result> {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return { ok: false, error: "Session expirée, reconnectez-vous." };
  if (!canResetData(ctx)) return { ok: false, error: "Réservé à l'administrateur de l'entreprise." };
  try {
    const res = await resetCompanyData(ctx, input);
    if (!res.ok) return { ok: false, error: res.error };
    revalidatePath("/", "layout");
    return {
      ok: true,
      backupId: res.backupId,
      message: input.mode === "all"
        ? "Toutes les données ont été supprimées. Une sauvegarde a été faite juste avant."
        : "Les opérations ont été réinitialisées. Une sauvegarde a été faite juste avant.",
    };
  } catch (e) {
    return { ok: false, error: `Effacement annulé, aucune donnée modifiée : ${e instanceof Error ? e.message : "erreur inconnue"}` };
  }
}
