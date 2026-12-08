// Chargement serveur commun aux fenêtres du domaine Stock.

import { listItems } from "@/lib/sales";
import { prisma } from "@/lib/prisma";
import { scopeAgencyIds, type SessionContext } from "@/lib/session";
import type { ItemOption, AgencyCol } from "./types";

export function canSeeCost(ctx: SessionContext): boolean {
  return ctx.hasSpecial("VOIR_PRIX_ACHAT") || ctx.hasSpecial("VOIR_MARGES");
}

export async function loadItems(ctx: SessionContext): Promise<ItemOption[]> {
  const cost = canSeeCost(ctx);
  const items = await listItems(ctx.companyId!);
  return items.map((i) => ({
    id: i.id,
    name: `${i.sku} · ${i.name}`,
    rawName: i.name,
    sku: i.sku,
    barcode: i.barcode,
    categoryName: i.category?.name ?? "",
    type: i.type === "SERVICE" ? "SERVICE" : "PRODUCT",
    purchasePrice: cost ? Number(i.purchasePrice) : 0,
    salePrice: Number(i.salePrice),
    minStock: Number(i.minStock),
    taxRateId: i.taxRateId ?? null,
  }));
}

/** Agences du périmètre (stock) et toutes les agences actives (destinations). */
export async function loadAgencies(ctx: SessionContext): Promise<{ mine: AgencyCol[]; all: AgencyCol[] }> {
  const agencyIds = scopeAgencyIds(ctx);
  const [mine, all] = await Promise.all([
    prisma.agency.findMany({ where: { id: { in: agencyIds }, isActive: true }, select: { id: true, name: true, code: true }, orderBy: { code: "asc" } }),
    prisma.agency.findMany({ where: { companyId: ctx.companyId!, isActive: true }, select: { id: true, name: true, code: true }, orderBy: { code: "asc" } }),
  ]);
  return { mine, all };
}

/** Quantité totale par article sur le périmètre de l'utilisateur. */
export async function loadStockTotals(ctx: SessionContext): Promise<Record<string, number>> {
  const rows = await prisma.stockLevel.groupBy({
    by: ["itemId"],
    where: { agencyId: { in: scopeAgencyIds(ctx) } },
    _sum: { quantity: true },
  });
  return Object.fromEntries(rows.map((r) => [r.itemId, Number(r._sum.quantity ?? 0)]));
}
