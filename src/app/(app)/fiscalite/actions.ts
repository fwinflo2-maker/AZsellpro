"use server";

import { revalidatePath } from "next/cache";
import { logAudit } from "@/lib/audit";
import { CENTIMES_KEY } from "@/lib/centimes";
import { vatRateIdForRate } from "@/lib/inventory";
import { prisma } from "@/lib/prisma";
import { getSessionContext } from "@/lib/session";
import { CENTIMES_DEFAULT_RATE, suggestVat } from "@/lib/vat-congo";

async function requireTaxEditor() {
  const ctx = await getSessionContext();
  if (!ctx) throw new Error("Session expirée.");
  if (!ctx.can("tax", "edit") && !ctx.can("administration", "edit")) throw new Error("Permission refusée sur la fiscalité.");
  return ctx;
}

/** Active ou désactive les centimes additionnels (les pièces déjà enregistrées ne changent pas). */
export async function saveCentimesAction(formData: FormData) {
  const ctx = await requireTaxEditor();
  const companyId = ctx.companyId!;
  const userId = ctx.dbUser?.id ?? null;
  const value = formData.get("enabled") === "on" ? CENTIMES_DEFAULT_RATE : 0;
  const existing = await prisma.companySetting.findFirst({ where: { companyId, key: CENTIMES_KEY }, select: { id: true } });
  if (existing) await prisma.companySetting.update({ where: { id: existing.id }, data: { value, updatedById: userId, version: { increment: 1 } } });
  else await prisma.companySetting.create({ data: { companyId, key: CENTIMES_KEY, value, updatedById: userId } });
  await logAudit({ companyId, userId, action: "update", entity: "company_setting", entityId: CENTIMES_KEY, detail: value ? `Centimes additionnels activés (${value} % de la TVA)` : "Centimes additionnels désactivés" });
  revalidatePath("/", "layout");
}

/** Applique le taux légal proposé aux seuls articles cochés. */
export async function applySuggestedVatAction(formData: FormData) {
  const ctx = await requireTaxEditor();
  const companyId = ctx.companyId!;
  const ids = formData.getAll("item").map(String);
  if (!ids.length) return;
  const items = await prisma.item.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, name: true } });
  await prisma.$transaction(async (tx) => {
    for (const item of items) {
      const suggestion = suggestVat(item.name);
      if (!suggestion) continue;
      const taxRateId = await vatRateIdForRate(tx, companyId, suggestion.rate);
      await tx.item.update({ where: { id: item.id }, data: { taxRateId } });
    }
  });
  await logAudit({ companyId, userId: ctx.dbUser?.id ?? null, action: "update", entity: "item", entityId: "tva", detail: `TVA légale appliquée à ${items.length} article(s)` });
  revalidatePath("/", "layout");
}
