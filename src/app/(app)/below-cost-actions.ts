"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/session";
import { belowCostSales, findBelowCost, markSaleSeen, notifyDirection, type BelowCostInput } from "@/lib/below-cost";
import { canEditValidated } from "@/lib/admin-invoice-edit";
import { fixSalePrices } from "@/lib/below-cost-fix";
import { amount } from "@/lib/format";

export async function checkBelowCostAction(input: BelowCostInput): Promise<string[]> {
  const ctx = await getSessionContext();
  return ctx?.companyId ? findBelowCost(ctx.companyId, input) : [];
}

export async function acknowledgeBelowCostAction(documentId: string): Promise<void> {
  const ctx = await getSessionContext();
  if (!ctx?.companyId || !ctx.dbUser || ctx.godMode) return;
  const sale = (await belowCostSales({ companyId: ctx.companyId, userId: ctx.dbUser.id, agencyIds: ctx.agencyIds, all: canEditValidated(ctx) }))
    .find((s) => s.id === documentId);
  if (!sale) return;
  await markSaleSeen(ctx.companyId, ctx.dbUser.id, documentId);
  await notifyDirection(
    ctx.companyId, ctx.dbUser.id, documentId,
    `${ctx.dbUser.name} a confirmé un prix sous le prix d'achat`,
    `${sale.reference} — ${sale.customer} : ${sale.lines.filter((l) => l.flagged).map((l) => `${l.name} à ${amount(l.unitPrice)} FCFA`).join(", ")}.`,
  ).catch((e) => console.error("Alerte prix d'achat : notification", e));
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
