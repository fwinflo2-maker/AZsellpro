// Rapports de stock (menu Stock → Rapports) : sorties, mouvements par date,
// fiche de stock (grand livre article), ancienneté, état du stock avec / sans
// prix d'achat, liste des prix de vente, fiche de besoins.
//
// Calculs serveur uniquement. Le périmètre est celui de l'utilisateur
// (`scopeAgencyIds`), éventuellement réduit à une agence. Les soldes sont
// reconstitués à partir du stock actuel (stock_levels) moins les mouvements
// postérieurs, pour rester cohérents avec la fenêtre Stock.

import { prisma } from "@/lib/prisma";
import { documentRef, partiesByReference } from "@/lib/movement-party";

export const STOCK_REPORTS = [
  { slug: "sorties", label: "Rapport des sorties de stock", short: "Sorties", help: "Toutes les sorties de marchandises (ventes, transferts, retours fournisseurs, ajustements) sur la période." },
  { slug: "par-date", label: "Rapport des mouvements par date", short: "Par date", help: "Entrées et sorties regroupées jour par jour, avec totaux quotidiens." },
  { slug: "fiche-stock", label: "Fiche de stock (grand livre article)", short: "Fiche de stock", help: "Mouvements d'un article avec stock d'ouverture, solde progressif et stock de clôture." },
  { slug: "anciennete", label: "Ancienneté du stock", short: "Ancienneté", help: "Stock restant réparti par âge d'entrée (méthode PEPS : les plus anciennes entrées sortent en premier)." },
  { slug: "avec-prix-achat", label: "État du stock avec prix d'achat", short: "Avec prix d'achat", help: "Quantités en stock valorisées au prix d'achat, par catégorie." },
  { slug: "sans-prix-achat", label: "État du stock sans prix d'achat", short: "Sans prix d'achat", help: "Quantités en stock et prix de vente, sans aucune information de coût." },
  { slug: "liste-prix-vente", label: "Liste des prix de vente", short: "Prix de vente", help: "Tarif de vente catalogue des articles actifs, par catégorie." },
  { slug: "fiche-besoins", label: "Fiche de besoins (réapprovisionnement)", short: "Fiche de besoins", help: "Articles sous le seuil minimum ou en rupture, avec quantité suggérée à commander." },
] as const;

export type StockReportSlug = (typeof STOCK_REPORTS)[number]["slug"];

export const AGING_BUCKETS = ["0-30 j", "31-60 j", "61-90 j", "91-180 j", "+180 j"] as const;

export interface ReportScope {
  companyId: string;
  agencyIds: string[];
}

const n = (v: unknown) => Number(v ?? 0);

function itemLabel(it: { sku: string; name: string }) {
  return `${it.sku} · ${it.name}`;
}

// ─── Sorties ────────────────────────────────────────────────────────────────

export async function stockIssues(scope: ReportScope, from: Date, to: Date, reason?: string) {
  const rows = await prisma.stockMovement.findMany({
    where: {
      companyId: scope.companyId,
      agencyId: { in: scope.agencyIds },
      direction: "OUT",
      createdAt: { gte: from, lte: to },
      ...(reason ? { reason } : {}),
    },
    include: { item: { select: { sku: true, name: true, purchasePrice: true, unit: { select: { code: true } } } } },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((m) => {
    const cost = m.unitCost != null ? n(m.unitCost) : n(m.item.purchasePrice);
    return {
      id: m.id,
      date: m.createdAt,
      agencyId: m.agencyId,
      reference: m.reference,
      reason: m.reason ?? "",
      item: itemLabel(m.item),
      unit: m.item.unit?.code ?? "",
      quantity: n(m.quantity),
      unitCost: cost,
      value: cost * n(m.quantity),
    };
  });
}

// ─── Mouvements par date ────────────────────────────────────────────────────

export async function movementsByDate(scope: ReportScope, from: Date, to: Date) {
  const rows = await prisma.stockMovement.findMany({
    where: { companyId: scope.companyId, agencyId: { in: scope.agencyIds }, createdAt: { gte: from, lte: to } },
    include: { item: { select: { sku: true, name: true } } },
    orderBy: { createdAt: "asc" },
  });
  const days = new Map<string, { day: string; in: number; out: number; lines: { id: string; date: Date; agencyId: string; reference: string | null; reason: string; item: string; direction: string; quantity: number }[] }>();
  for (const m of rows) {
    const key = m.createdAt.toISOString().slice(0, 10);
    const d = days.get(key) ?? { day: key, in: 0, out: 0, lines: [] };
    const q = n(m.quantity);
    if (m.direction === "IN") d.in += q;
    else d.out += q;
    d.lines.push({ id: m.id, date: m.createdAt, agencyId: m.agencyId, reference: m.reference, reason: m.reason ?? "", item: itemLabel(m.item), direction: m.direction, quantity: q });
    days.set(key, d);
  }
  return [...days.values()];
}

// ─── Fiche de stock (grand livre article) ───────────────────────────────────

export async function itemLedger(scope: ReportScope, itemId: string, from: Date, to: Date) {
  const where = { companyId: scope.companyId, agencyId: { in: scope.agencyIds }, itemId };
  const [item, level, after, movements] = await Promise.all([
    prisma.item.findFirst({ where: { id: itemId, companyId: scope.companyId }, select: { sku: true, name: true, purchasePrice: true, salePrice: true, minStock: true, unit: { select: { code: true } }, category: { select: { name: true } } } }),
    prisma.stockLevel.aggregate({ where: { agencyId: { in: scope.agencyIds }, itemId }, _sum: { quantity: true } }),
    prisma.stockMovement.findMany({ where: { ...where, createdAt: { gt: to } }, select: { direction: true, quantity: true } }),
    prisma.stockMovement.findMany({ where: { ...where, createdAt: { gte: from, lte: to } }, orderBy: { createdAt: "asc" } }),
  ]);
  if (!item) return null;
  const signed = (d: string, q: unknown) => (d === "IN" ? n(q) : -n(q));
  const current = n(level._sum.quantity);
  const closing = current - after.reduce((s, m) => s + signed(m.direction, m.quantity), 0);
  const opening = closing - movements.reduce((s, m) => s + signed(m.direction, m.quantity), 0);
  const parties = await partiesByReference(scope.companyId, movements.map((m) => m.reference));
  let balance = opening;
  let totalIn = 0;
  let totalOut = 0;
  const lines = movements.map((m) => {
    const q = n(m.quantity);
    if (m.direction === "IN") totalIn += q;
    else totalOut += q;
    balance += signed(m.direction, q);
    return { id: m.id, date: m.createdAt, agencyId: m.agencyId, reference: m.reference, party: parties.get(documentRef(m.reference)) ?? null, reason: m.reason ?? "", in: m.direction === "IN" ? q : 0, out: m.direction === "OUT" ? q : 0, unitCost: m.unitCost != null ? n(m.unitCost) : null, balance };
  });
  return {
    item: { label: itemLabel(item), unit: item.unit?.code ?? "", category: item.category?.name ?? "", purchasePrice: n(item.purchasePrice), salePrice: n(item.salePrice), minStock: n(item.minStock) },
    opening, closing, totalIn, totalOut, lines,
  };
}

// ─── Stock par article (états, besoins, ancienneté) ─────────────────────────

export async function stockPerItem(scope: ReportScope) {
  const [items, levels] = await Promise.all([
    prisma.item.findMany({
      where: { companyId: scope.companyId, type: "PRODUCT", isActive: true },
      select: { id: true, sku: true, name: true, purchasePrice: true, salePrice: true, minStock: true, unit: { select: { code: true } }, category: { select: { name: true } } },
      orderBy: { name: "asc" },
    }),
    prisma.stockLevel.groupBy({ by: ["itemId"], where: { agencyId: { in: scope.agencyIds } }, _sum: { quantity: true } }),
  ]);
  const qty = new Map(levels.map((l) => [l.itemId, n(l._sum.quantity)]));
  return items.map((it) => ({
    id: it.id,
    sku: it.sku,
    name: it.name,
    category: it.category?.name ?? "Sans catégorie",
    unit: it.unit?.code ?? "",
    purchasePrice: n(it.purchasePrice),
    salePrice: n(it.salePrice),
    minStock: n(it.minStock),
    quantity: qty.get(it.id) ?? 0,
  }));
}

export function groupByCategory<T extends { category: string }>(rows: T[]): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const r of rows) groups.set(r.category, [...(groups.get(r.category) ?? []), r]);
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b, "fr"));
}

/** Ancienneté (PEPS) : le stock restant est porté par les entrées les plus récentes. */
export async function stockAging(scope: ReportScope, asOf: Date) {
  const stock = (await stockPerItem(scope)).filter((r) => r.quantity > 0);
  const ins = await prisma.stockMovement.findMany({
    where: { companyId: scope.companyId, agencyId: { in: scope.agencyIds }, direction: "IN", itemId: { in: stock.map((s) => s.id) } },
    select: { itemId: true, quantity: true, createdAt: true },
    orderBy: { createdAt: "desc" },
  });
  const byItem = new Map<string, { quantity: number; createdAt: Date }[]>();
  for (const m of ins) byItem.set(m.itemId, [...(byItem.get(m.itemId) ?? []), { quantity: n(m.quantity), createdAt: m.createdAt }]);
  const bucketOf = (days: number) => (days <= 30 ? 0 : days <= 60 ? 1 : days <= 90 ? 2 : days <= 180 ? 3 : 4);
  return stock.map((s) => {
    const buckets = [0, 0, 0, 0, 0];
    let left = s.quantity;
    let oldest: Date | null = null;
    for (const m of byItem.get(s.id) ?? []) {
      if (left <= 0) break;
      const take = Math.min(left, m.quantity);
      const days = Math.floor((asOf.getTime() - m.createdAt.getTime()) / 86_400_000);
      buckets[bucketOf(days)] += take;
      left -= take;
      oldest = m.createdAt;
    }
    // Stock sans entrée tracée (reprise de données, stock initial ancien) → plus ancienne tranche.
    if (left > 0) buckets[4] += left;
    const lastIn = byItem.get(s.id)?.[0]?.createdAt ?? null;
    return { ...s, buckets, lastIn, oldest };
  });
}

/** Ventes (sorties « sale ») par article sur N jours. */
export async function salesQuantities(scope: ReportScope, since: Date) {
  const rows = await prisma.stockMovement.groupBy({
    by: ["itemId"],
    where: { companyId: scope.companyId, agencyId: { in: scope.agencyIds }, direction: "OUT", reason: { in: ["sale", "pos_sync"] }, createdAt: { gte: since } },
    _sum: { quantity: true },
  });
  return new Map(rows.map((r) => [r.itemId, n(r._sum.quantity)]));
}
