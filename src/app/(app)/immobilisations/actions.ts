"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { createAsset, runMonthlyDepreciation, setAssetActive } from "@/lib/immobilisations";

export interface ActionResult {
  ok: boolean;
  error?: string;
}

export async function createAssetAction(input: {
  code?: string;
  label: string;
  category?: string;
  acquisitionDate: string; // ISO date
  acquisitionCost: number;
  usefulLifeMonths: number;
  residualValue?: number;
  agencyId?: string | null;
  funding?: string | null;
}): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!(ctx.can("immobilisations", "create") || ctx.can("accounting", "create"))) return { ok: false, error: "Permission « créer » refusée sur les immobilisations." };
  const agencyIds = scopeAgencyIds(ctx);
  const agencyId = input.agencyId && agencyIds.includes(input.agencyId) ? input.agencyId : (ctx.agency?.id ?? agencyIds[0] ?? null);
  try {
    await createAsset(
      { companyId: ctx.companyId!, userId: ctx.dbUser?.id ?? null },
      { ...input, acquisitionDate: new Date(input.acquisitionDate), agencyId },
    );
    revalidatePath("/immobilisations");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function runDepreciationAction(assetId?: string): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!(ctx.can("immobilisations", "create") || ctx.can("accounting", "create"))) return { ok: false, error: "Permission « créer » refusée sur les immobilisations." };
  try {
    await runMonthlyDepreciation({ companyId: ctx.companyId!, userId: ctx.dbUser?.id ?? null }, assetId);
    revalidatePath("/immobilisations");
    revalidatePath("/comptabilite", "layout");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function toggleAssetAction(assetId: string, isActive: boolean): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!(ctx.can("immobilisations", "edit") || ctx.can("accounting", "edit"))) return { ok: false, error: "Permission « modifier » refusée sur les immobilisations." };
  try {
    await setAssetActive({ companyId: ctx.companyId!, userId: ctx.dbUser?.id ?? null }, assetId, isActive);
    revalidatePath("/immobilisations");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}
