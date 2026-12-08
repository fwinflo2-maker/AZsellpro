// Objectifs de vente par produit : la direction fixe, pour une vendeuse, une
// quantité d'un article à vendre sur une période (un jour, une semaine, un
// mois…). Le réalisé est compté sur la période de l'objectif, avoirs déduits.

import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { dayTargets, ensureSalesRepTables, listSalesReps, loadSaleLines, summarizeReps, type SaleLine } from "@/lib/sales-reps";

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const day = (d: Date) => d.toISOString().slice(0, 10);

export async function saveProductTargets(companyId: string, input: { repId: string | null; itemId: string; from: string; to: string; quantity: number; agencyIds: string[] }): Promise<number> {
  await ensureSalesRepTables();
  if (!ISO.test(input.from) || !ISO.test(input.to) || input.to < input.from) throw new Error("Période invalide.");
  if (!(input.quantity > 0)) throw new Error("La quantité à vendre doit être supérieure à zéro.");
  const item = await prisma.item.findFirst({ where: { id: input.itemId, companyId }, select: { id: true } });
  if (!item) throw new Error("Article inconnu.");
  const reps = (await listSalesReps(companyId, { agencyIds: input.agencyIds })).filter((r) => (input.repId ? r.id === input.repId : r.isActive));
  if (!reps.length) throw new Error("Aucune vendeuse concernée.");
  for (const rep of reps) {
    await prisma.$executeRaw`INSERT INTO sales_rep_product_targets (id, company_id, rep_id, item_id, start_date, end_date, quantity)
      VALUES (${randomUUID()}, ${companyId}, ${rep.id}, ${item.id}, ${input.from}, ${input.to}, ${input.quantity})
      ON DUPLICATE KEY UPDATE quantity = VALUES(quantity)`;
  }
  return reps.length;
}

export async function deleteProductTarget(companyId: string, id: string) {
  await ensureSalesRepTables();
  await prisma.$executeRaw`DELETE FROM sales_rep_product_targets WHERE id = ${id} AND company_id = ${companyId}`;
}

export type TargetStatus = "Atteint" | "En cours" | "Non atteint" | "À venir";

export interface ProductTargetResult {
  id: string;
  repId: string;
  repName: string;
  sku: string;
  label: string;
  from: string;
  to: string;
  target: number;
  sold: number;
  remaining: number;
  pct: number;
  /** CA HT des ventes comptées dans l'objectif. */
  amount: number;
  status: TargetStatus;
}

export const targetStatus = (pct: number, from: string, to: string, today: string): TargetStatus =>
  pct >= 100 ? "Atteint" : from > today ? "À venir" : to >= today ? "En cours" : "Non atteint";

/** Objectifs produits dont la période recoupe [du, au], avec leur taux d'atteinte. */
export async function productTargetResults(
  companyId: string, agencyIds: string[], du: string, au: string, today: string,
  filter: { repId?: string | null; itemId?: string | null } = {},
): Promise<ProductTargetResult[]> {
  await ensureSalesRepTables();
  const reps = new Map((await listSalesReps(companyId, { agencyIds })).map((r) => [r.id, r.name]));
  const rows = (await prisma.$queryRaw<{ id: string; rep_id: string; item_id: string; start_date: Date; end_date: Date; quantity: unknown }[]>`
    SELECT id, rep_id, item_id, start_date, end_date, quantity FROM sales_rep_product_targets
    WHERE company_id = ${companyId} AND start_date <= ${au} AND end_date >= ${du}`)
    .map((r) => ({ id: r.id, repId: r.rep_id, itemId: r.item_id, from: day(new Date(r.start_date)), to: day(new Date(r.end_date)), target: Number(r.quantity) }))
    .filter((r) => reps.has(r.repId) && (!filter.repId || r.repId === filter.repId) && (!filter.itemId || r.itemId === filter.itemId));
  if (!rows.length) return [];

  const first = rows.reduce((m, r) => (r.from < m ? r.from : m), rows[0].from);
  const last = rows.reduce((m, r) => (r.to > m ? r.to : m), rows[0].to);
  const end = new Date(`${last}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 1);
  const [lines, items] = await Promise.all([
    loadSaleLines(companyId, agencyIds, { gte: new Date(`${first}T00:00:00Z`), lt: end }),
    prisma.item.findMany({ where: { companyId, id: { in: rows.map((r) => r.itemId) } }, select: { id: true, sku: true, name: true } }),
  ]);
  const itemOf = new Map(items.map((i) => [i.id, i]));
  const byPair = new Map<string, SaleLine[]>();
  for (const l of lines) {
    if (!l.repId || !l.itemId) continue;
    const k = `${l.repId}:${l.itemId}`;
    const list = byPair.get(k);
    if (list) list.push(l);
    else byPair.set(k, [l]);
  }

  return rows
    .map((r) => {
      const mine = (byPair.get(`${r.repId}:${r.itemId}`) ?? []).filter((l) => l.date >= r.from && l.date <= r.to);
      const sold = mine.reduce((s, l) => s + l.quantity, 0);
      const pct = Math.round((sold / r.target) * 1000) / 10;
      return {
        id: r.id, repId: r.repId, repName: reps.get(r.repId)!, sku: itemOf.get(r.itemId)?.sku ?? "—", label: itemOf.get(r.itemId)?.name ?? "Article supprimé",
        from: r.from, to: r.to, target: r.target, sold, remaining: Math.max(0, r.target - sold), pct,
        amount: mine.reduce((s, l) => s + l.amount, 0), status: targetStatus(pct, r.from, r.to, today),
      };
    })
    .sort((a, b) => b.from.localeCompare(a.from) || a.repName.localeCompare(b.repName) || a.label.localeCompare(b.label));
}

export interface RepScore {
  repId: string;
  name: string;
  /** Objectif en montant (FCFA HT), arrêté à aujourd'hui. */
  ca: number;
  target: number;
  pct: number | null;
  /** Jours travaillés vers un objectif et jours où il a été atteint. */
  days: number;
  daysReached: number;
  products: number;
  productsReached: number;
  productPct: number | null;
}

/** Tableau de bord des objectifs : montant journalier et produits, par vendeuse. */
export async function repScoreboard(companyId: string, agencyIds: string[], du: string, au: string, today: string, repId?: string | null) {
  // Les jours à venir ne comptent pas dans l'objectif à atteindre.
  const last = au < today ? au : today;
  const end = new Date(`${last}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 1);
  const reps = (await listSalesReps(companyId, { agencyIds })).filter((r) => !repId || r.id === repId);
  const started = du <= last;
  const [lines, targets, products] = await Promise.all([
    started ? loadSaleLines(companyId, agencyIds, { gte: new Date(`${du}T00:00:00Z`), lt: end }) : Promise.resolve([]),
    started ? dayTargets(reps.map((r) => r.id), du, last) : Promise.resolve(new Map<string, number>()),
    productTargetResults(companyId, agencyIds, du, au, today, { repId }),
  ]);
  const summaries = started ? summarizeReps(reps, lines, targets, du, last, today) : [];
  const scores: RepScore[] = summaries
    .map((s) => {
      const mine = products.filter((p) => p.repId === s.rep.id);
      const withTarget = s.days.filter((d) => d.target > 0);
      return {
        repId: s.rep.id, name: s.rep.name, ca: s.ca, target: s.target, pct: s.pct,
        days: withTarget.length, daysReached: withTarget.filter((d) => d.ca >= d.target).length,
        products: mine.length, productsReached: mine.filter((p) => p.status === "Atteint").length,
        productPct: mine.length ? Math.round((mine.reduce((t, p) => t + Math.min(p.pct, 100), 0) / mine.length) * 10) / 10 : null,
        active: s.rep.isActive,
      };
    })
    .filter((s) => s.active || s.ca !== 0 || s.products > 0)
    .sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1));
  return { scores, products };
}
