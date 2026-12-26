"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/session";
import { findBelowCost, markSaleSeen, type BelowCostInput } from "@/lib/below-cost";
import { fixSalePrices } from "@/lib/below-cost-fix";

export async function checkBelowCostAction(input: BelowCostInput): Promise<string[]> {
  const ctx = await getSessionContext();
  return ctx?.companyId ? findBelowCost(ctx.companyId, input) : [];
}

export async function acknowledgeBelowCostAction(documentId: string): Promise<void> {
  const ctx = await getSessionContext();
  if (!ctx?.companyId || !ctx.dbUser || ctx.godMode) return;
  await markSaleSeen(ctx.companyId, ctx.dbUser.id, documentId);
  revalidatePath("/", "layout");
}

export async function fixSalePricesAction(documentId: string, prices: { lineId: string; unitPrice: number }[]): Promise<{ ok: boolean; message: string }> {
  const ctx = await getSessionContext();
  if (!ctx?.companyId || !ctx.dbUser || ctx.godMode) return { ok: false, message: "Session expirée." };
  try {
    const message = await fixSalePrices(ctx, documentId, prices);
    revalidatePath("/", "layout");
    return { ok: true, message };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Erreur." };
  }
}
