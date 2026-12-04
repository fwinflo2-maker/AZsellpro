"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/session";
import { upsertTiers, setTiersActive, type TiersInput } from "@/lib/tiers";

export interface ActionResult {
  ok: boolean;
  error?: string;
}

function scope(ctx: NonNullable<Awaited<ReturnType<typeof getSessionContext>>>) {
  return { companyId: ctx.companyId!, userId: ctx.dbUser?.id ?? null };
}

function canTiers(ctx: NonNullable<Awaited<ReturnType<typeof getSessionContext>>>, action: "create" | "edit" | "delete") {
  // Tiers = module dédié « tiers » ou union historique ventes/achats.
  return ctx.can("tiers", action) || ctx.can("sales", action) || ctx.can("purchases", action);
}

export async function saveTiersAction(input: TiersInput & { id?: string }): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  const needed = input.id ? "edit" : "create";
  if (!canTiers(ctx, needed)) return { ok: false, error: "Permission refusée sur les tiers." };
  try {
    await upsertTiers(scope(ctx), input, input.id);
    revalidatePath("/tiers");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function toggleTiersAction(kind: "customer" | "supplier", id: string, isActive: boolean): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!canTiers(ctx, isActive ? "edit" : "delete")) return { ok: false, error: "Permission refusée sur les tiers." };
  try {
    await setTiersActive(scope(ctx), kind, id, isActive);
    revalidatePath("/tiers");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}
