// Indicateurs commerciaux conformes SYSCOHADA révisé, partagés par tous les
// tableaux de bord (supervision, direction, accueil, rapports).
//
// Règles :
//  • Chiffre d'affaires = ventes HORS TAXES (compte 70x) — la TVA facturée
//    (443) est une dette envers l'État, jamais un produit.
//  • CA net = factures validées − avoirs validés (les avoirs débitent 70x).
//  • Marge commerciale = CA HT net − coût d'achat des marchandises vendues
//    (quantités × coût moyen unitaire pondéré de l'article).
//  • Achats = débits nets des comptes 60x hors variations de stock (603),
//    lus dans les écritures — donc HT et nets des retours fournisseurs.
//
// Les fonctions de calcul sont PURES (testables sans base) ; les fonctions
// de chargement appliquent toujours le filtre société + périmètre agences.

import { prisma } from "@/lib/prisma";
import { DocStatus, DocType } from "@prisma/client";

/** Statuts d'une facture / d'un avoir ayant produit ses effets comptables. */
export const POSTED_SALES_STATUSES = [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID, DocStatus.PAID] as const;

export interface DateRange { gte: Date; lt: Date }

const num = (v: unknown) => Number(v ?? 0);

// ─── Calculs purs ───────────────────────────────────────────────────────────

/** Ligne de document de vente telle que lue en base (totaux TTC par ligne). */
export interface MetricLine {
  documentId: string;
  agencyId: string;
  isCreditNote: boolean;
  /** Sous-total HT du document, remise globale déduite. */
  docSubtotal: number;
  itemId: string | null;
  quantity: number;
  /** Total TTC de la ligne (HT ligne + TVA ligne). */
  total: number;
  taxRate: number;
  /** Coût unitaire d'achat de l'article (CMUP). */
  unitCost: number;
}

export interface MetricBucket { ca: number; cost: number; marge: number; qty: number }

export interface SalesMetrics extends MetricBucket {
  byAgency: Map<string, MetricBucket>;
  byItem: Map<string, MetricBucket>;
}

/** HT d'une ligne à partir de son total TTC stocké. */
export function lineHt(totalTtc: number, taxRate: number): number {
  return taxRate > 0 ? totalTtc / (1 + taxRate / 100) : totalTtc;
}

/**
 * Agrège des lignes de factures / avoirs en CA HT net, coût des ventes et
 * marge. Chaque ligne est ramenée au HT puis proratisée sur le sous-total HT
 * du document (la remise globale n'est portée que par l'en-tête). Les avoirs
 * viennent en déduction (retour client : CA et coût négatifs).
 */
export function computeSalesMetrics(lines: MetricLine[]): SalesMetrics {
  const htByDoc = new Map<string, number>();
  for (const l of lines) htByDoc.set(l.documentId, (htByDoc.get(l.documentId) ?? 0) + lineHt(l.total, l.taxRate));

  const empty = (): MetricBucket => ({ ca: 0, cost: 0, marge: 0, qty: 0 });
  const out: SalesMetrics = { ...empty(), byAgency: new Map(), byItem: new Map() };
  const add = (b: MetricBucket, ca: number, cost: number, qty: number) => {
    b.ca += ca; b.cost += cost; b.marge += ca - cost; b.qty += qty;
  };

  for (const l of lines) {
    const sumHt = htByDoc.get(l.documentId) ?? 0;
    const factor = sumHt > 0 ? l.docSubtotal / sumHt : 1;
    const sign = l.isCreditNote ? -1 : 1;
    const ca = sign * lineHt(l.total, l.taxRate) * factor;
    const qty = sign * l.quantity;
    const cost = l.itemId ? qty * l.unitCost : 0;

    add(out, ca, cost, qty);
    const ag = out.byAgency.get(l.agencyId) ?? empty();
    add(ag, ca, cost, qty);
    out.byAgency.set(l.agencyId, ag);
    if (l.itemId) {
      const it = out.byItem.get(l.itemId) ?? empty();
      add(it, ca, cost, qty);
      out.byItem.set(l.itemId, it);
    }
  }
  return out;
}

/** Variation en % (1 décimale) ; null si la base de comparaison est nulle. */
export function variationPct(current: number, previous: number): number | null {
  return previous > 0 ? Math.round(((current - previous) / previous) * 1000) / 10 : null;
}

// ─── Chargements ────────────────────────────────────────────────────────────

/** Lignes de factures et d'avoirs validés d'une période, prêtes pour le calcul. */
export async function loadMetricLines(companyId: string, agencyIds: string[], range: DateRange): Promise<MetricLine[]> {
  if (!agencyIds.length) return [];
  const rows = await prisma.documentLine.findMany({
    where: {
      document: {
        companyId,
        type: { in: [DocType.INVOICE, DocType.CREDIT_NOTE] },
        status: { in: [...POSTED_SALES_STATUSES] },
        agencyId: { in: agencyIds },
        issueDate: range,
      },
    },
    select: {
      quantity: true, total: true, taxRate: true, itemId: true,
      item: { select: { purchasePrice: true } },
      document: { select: { id: true, type: true, subtotal: true, agencyId: true } },
    },
  });
  return rows.map((r) => ({
    documentId: r.document.id,
    agencyId: r.document.agencyId,
    isCreditNote: r.document.type === DocType.CREDIT_NOTE,
    docSubtotal: num(r.document.subtotal),
    itemId: r.itemId,
    quantity: num(r.quantity),
    total: num(r.total),
    taxRate: num(r.taxRate),
    unitCost: num(r.item?.purchasePrice),
  }));
}

/** Indicateurs commerciaux HT d'une période (CA net, coût, marge, ventilations). */
export async function salesMetrics(companyId: string, agencyIds: string[], range: DateRange): Promise<SalesMetrics> {
  return computeSalesMetrics(await loadMetricLines(companyId, agencyIds, range));
}

/**
 * Chiffre d'affaires HT net (factures − avoirs) par agence, calculé sur les
 * en-têtes de documents (exact, sans limite de volume), + nombre de factures.
 */
export async function netRevenueByAgency(companyId: string, agencyIds: string[], range: DateRange) {
  if (!agencyIds.length) return { total: 0, invoiceCount: 0, byAgency: new Map<string, { ca: number; invoices: number }>() };
  const rows = await prisma.salesDocument.groupBy({
    by: ["agencyId", "type"],
    where: {
      companyId,
      type: { in: [DocType.INVOICE, DocType.CREDIT_NOTE] },
      status: { in: [...POSTED_SALES_STATUSES] },
      agencyId: { in: agencyIds },
      issueDate: range,
    },
    _sum: { subtotal: true },
    _count: true,
  });
  const byAgency = new Map<string, { ca: number; invoices: number }>();
  let total = 0, invoiceCount = 0;
  for (const r of rows) {
    const isCredit = r.type === DocType.CREDIT_NOTE;
    const v = (isCredit ? -1 : 1) * num(r._sum.subtotal);
    const e = byAgency.get(r.agencyId) ?? { ca: 0, invoices: 0 };
    e.ca += v;
    if (!isCredit) { e.invoices += r._count; invoiceCount += r._count; }
    byAgency.set(r.agencyId, e);
    total += v;
  }
  return { total, invoiceCount, byAgency };
}

/** Série mensuelle du CA HT net (factures − avoirs) sur une fenêtre donnée. */
export async function monthlyNetRevenue(companyId: string, agencyIds: string[], range: DateRange): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!agencyIds.length) return out;
  const docs = await prisma.salesDocument.findMany({
    where: {
      companyId,
      type: { in: [DocType.INVOICE, DocType.CREDIT_NOTE] },
      status: { in: [...POSTED_SALES_STATUSES] },
      agencyId: { in: agencyIds },
      issueDate: range,
    },
    select: { issueDate: true, subtotal: true, type: true },
  });
  for (const d of docs) {
    const k = monthKey(d.issueDate);
    out.set(k, (out.get(k) ?? 0) + (d.type === DocType.CREDIT_NOTE ? -1 : 1) * num(d.subtotal));
  }
  return out;
}

/**
 * Achats HT nets par mois, lus dans la comptabilité : débits − crédits des
 * comptes 60x (hors 603 variations de stocks) sur les lignes du périmètre.
 */
export async function monthlyPurchasesHt(companyId: string, agencyIds: string[], range: DateRange): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!agencyIds.length) return out;
  const lines = await prisma.journalEntryLine.findMany({
    where: {
      entry: { companyId, entryDate: range },
      agencyId: { in: agencyIds },
      account: { code: { startsWith: "60" }, NOT: { code: { startsWith: "603" } } },
    },
    select: { debit: true, credit: true, entry: { select: { entryDate: true } } },
  });
  for (const l of lines) {
    const k = monthKey(l.entry.entryDate);
    out.set(k, (out.get(k) ?? 0) + num(l.debit) - num(l.credit));
  }
  return out;
}

/** Total des achats HT nets d'une période (voir monthlyPurchasesHt). */
export async function purchasesHt(companyId: string, agencyIds: string[], range: DateRange): Promise<number> {
  if (!agencyIds.length) return 0;
  const agg = await prisma.journalEntryLine.aggregate({
    where: {
      entry: { companyId, entryDate: range },
      agencyId: { in: agencyIds },
      account: { code: { startsWith: "60" }, NOT: { code: { startsWith: "603" } } },
    },
    _sum: { debit: true, credit: true },
  });
  return num(agg._sum.debit) - num(agg._sum.credit);
}

export function monthKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** Les n derniers mois (le mois courant inclus), du plus ancien au plus récent. */
export function lastMonths(n: number, now = new Date()): { key: string; label: string; from: Date }[] {
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (n - 1 - i), 1);
    return { key: monthKey(d), label: d.toLocaleDateString("fr-FR", { month: "short" }), from: d };
  });
}

/**
 * Coût moyen unitaire pondéré (SYSCOHADA — art. 44 AUDCIF) après une entrée
 * en stock : (stock × CMUP actuel + entrée × coût d'entrée) / stock total.
 * Si le stock existant est nul ou négatif, le coût d'entrée s'impose.
 */
export function weightedAverageCost(stockQty: number, currentCost: number, inQty: number, inCost: number): number {
  if (!(inQty > 0)) return currentCost;
  if (!(stockQty > 0)) return Math.round(inCost * 100) / 100;
  return Math.round(((stockQty * currentCost + inQty * inCost) / (stockQty + inQty)) * 100) / 100;
}
