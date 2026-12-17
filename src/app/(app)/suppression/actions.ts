"use server";

import { revalidatePath } from "next/cache";
import { canPurge, purgeRecords, type PurgeKind } from "@/lib/purge";
import { getSessionContext } from "@/lib/session";

export async function purgeAction(targets: { kind: PurgeKind; id: string }[]): Promise<{ ok: boolean; message: string }> {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return { ok: false, message: "Session expirée." };
  if (!canPurge(ctx)) return { ok: false, message: "Réservé à l'administrateur principal." };
  try {
    const { done, errors } = await purgeRecords(ctx, targets);
    revalidatePath("/", "layout");
    const message = [done.length ? `${done.length} pièce(s) supprimée(s) : ${done.join(", ")}.` : "Aucune pièce supprimée.", ...errors].join(" ");
    return { ok: errors.length === 0, message };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Suppression impossible." };
  }
}
