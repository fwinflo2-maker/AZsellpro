"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import {
  createInventory, setInventoryCounts, validateInventory, cancelInventory,
} from "@/lib/inventory";

export interface ActionResult {
  ok: boolean;
  error?: string;
  id?: string;
}

function invCtx(ctx: NonNullable<Awaited<ReturnType<typeof getSessionContext>>>, agencyId?: string | null) {
  const agencyIds = scopeAgencyIds(ctx);
  const aid = agencyId && agencyIds.includes(agencyId) ? agencyId : (ctx.agency?.id ?? agencyIds[0]);
  if (!aid) return { error: "Aucune agence dans votre périmètre." as const };
  return { companyId: ctx.companyId!, agencyId: aid, agencyIds, userId: ctx.dbUser?.id ?? null };
}

export async function createInventoryAction(input?: { agencyId?: string | null; note?: string }): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("stock", "create")) return { ok: false, error: "Permission « créer » refusée sur les stocks." };
  const s = invCtx(ctx, input?.agencyId);
  if ("error" in s) return { ok: false, error: s.error };
  try {
    const inv = await createInventory(s, { note: input?.note });
    revalidatePath("/inventaires");
    return { ok: true, id: inv.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function saveCountsAction(input: {
  inventoryId: string;
  counts: { lineId: string; countedQty: number }[];
}): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("stock", "edit")) return { ok: false, error: "Permission « modifier » refusée sur les stocks." };
  const s = invCtx(ctx);
  if ("error" in s) return { ok: false, error: s.error };
  try {
    await setInventoryCounts(s, input.inventoryId, input.counts);
    revalidatePath("/inventaires");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function validateInventoryAction(inventoryId: string): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("stock", "validate")) return { ok: false, error: "Permission « valider » refusée sur les stocks." };
  const s = invCtx(ctx);
  if ("error" in s) return { ok: false, error: s.error };
  try {
    await validateInventory(s, inventoryId);
    revalidatePath("/inventaires");
    revalidatePath("/stocks");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function cancelInventoryAction(inventoryId: string): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("stock", "cancel")) return { ok: false, error: "Permission « annuler » refusée sur les stocks." };
  const s = invCtx(ctx);
  if ("error" in s) return { ok: false, error: s.error };
  try {
    await cancelInventory(s, inventoryId);
    revalidatePath("/inventaires");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}
