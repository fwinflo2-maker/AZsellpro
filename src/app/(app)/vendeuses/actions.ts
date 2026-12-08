"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/session";
import { canViewPerformance } from "@/lib/direction";
import { logAudit } from "@/lib/audit";
import { deleteSalesRep, saveSalesRep, setDayTarget } from "@/lib/sales-reps";
import { deleteProductTarget, saveProductTargets } from "@/lib/sales-targets";

export interface RepResult { ok: boolean; error?: string; notice?: string }

async function guard() {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return { error: "Session expirée." } as const;
  if (!canViewPerformance(ctx)) return { error: "Réservé à la direction (administrateur)." } as const;
  return { ctx } as const;
}

export async function saveSalesRepAction(input: { id?: string; name: string; phone?: string; agencyId?: string; dailyTarget: number; isActive?: boolean }): Promise<RepResult> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error };
  const { ctx } = g;
  if (input.agencyId && !ctx.agencyIds.includes(input.agencyId)) return { ok: false, error: "Agence hors de votre périmètre." };
  try {
    const id = await saveSalesRep(ctx.companyId!, input);
    await logAudit({
      companyId: ctx.companyId!, userId: ctx.dbUser?.id ?? null, action: input.id ? "update" : "create", entity: "sales_rep", entityId: id,
      detail: `Vendeuse « ${input.name.trim()} » — objectif ${Math.round(input.dailyTarget).toLocaleString("fr-FR")} FCFA / jour`,
    });
    revalidatePath("/vendeuses");
    return { ok: true, notice: input.id ? "Vendeuse mise à jour." : "Vendeuse ajoutée." };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function deleteSalesRepAction(id: string): Promise<RepResult> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error };
  try {
    const res = await deleteSalesRep(g.ctx.companyId!, id);
    revalidatePath("/vendeuses");
    return { ok: true, notice: res === "deleted" ? "Vendeuse supprimée." : "Vendeuse désactivée (ses ventes restent dans l'historique)." };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function setDayTargetAction(repId: string, date: string, amount: number | null): Promise<RepResult> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error };
  try {
    await setDayTarget(g.ctx.companyId!, repId, date, amount);
    revalidatePath("/vendeuses");
    return { ok: true, notice: amount == null ? "Objectif du jour remis à la valeur par défaut." : "Objectif du jour enregistré." };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function saveProductTargetAction(input: { repId: string | null; itemId: string; from: string; to: string; quantity: number }): Promise<RepResult> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error };
  const { ctx } = g;
  try {
    const n = await saveProductTargets(ctx.companyId!, { ...input, agencyIds: ctx.agencyIds });
    await logAudit({
      companyId: ctx.companyId!, userId: ctx.dbUser?.id ?? null, action: "create", entity: "sales_rep_product_target", entityId: input.itemId,
      detail: `Objectif produit : ${input.quantity} (${input.from} → ${input.to}) pour ${n} vendeuse(s)`,
    });
    revalidatePath("/vendeuses");
    return { ok: true, notice: `Objectif enregistré pour ${n} vendeuse(s).` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function deleteProductTargetAction(id: string): Promise<RepResult> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error };
  try {
    await deleteProductTarget(g.ctx.companyId!, id);
    revalidatePath("/vendeuses");
    return { ok: true, notice: "Objectif supprimé." };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}
