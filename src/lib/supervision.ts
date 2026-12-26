import { prisma } from "@/lib/prisma";
import { DocStatus, DocType } from "@prisma/client";
import {
  salesMetrics, netRevenueByAgency, purchasesHt, monthlyNetRevenue, monthlyPurchasesHt,
  lastMonths, variationPct,
} from "@/lib/sales-metrics";

export interface SupervisionFilters {
  /** IDs d'agences déjà bornés par les permissions. */
  agencyIds: string[];
  /** Agence sélectionnée dans le filtre (optionnelle). */
  agencyFilter?: string | null;
  /** Période : month | quarter | year | all (défaut month). */
  period?: string | null;
}

export interface PeriodRange {
  from: Date;
  to: Date;
  label: string;
}

export function resolvePeriod(period?: string | null): PeriodRange {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  switch (period) {
    case "quarter":
      return { from: new Date(y, Math.floor(m / 3) * 3, 1), to: new Date(y, m + 1, 1), label: `T${Math.floor(m / 3) + 1} ${y}` };
    case "year":
      return { from: new Date(y, 0, 1), to: new Date(y + 1, 0, 1), label: `${y}` };
    case "all":
      return { from: new Date(2000, 0, 1), to: new Date(2100, 0, 1), label: "Depuis l'origine" };
    case "month":
    default:
      return { from: new Date(y, m, 1), to: new Date(y, m + 1, 1), label: now.toLocaleDateString("fr-FR", { month: "long", year: "numeric" }) };
  }
}

/**
 * Période calendaire précédente : mois M-1, trimestre T-1 ou année N-1.
 * Pour « tout », renvoie une plage vide (pas de comparaison possible).
 */
export function previousPeriod(period: PeriodRange, key?: string | null): PeriodRange {
  const f = period.from;
  switch (key) {
    case "all":
      return { from: period.to, to: period.to, label: "—" };
    case "year":
      return { from: new Date(f.getFullYear() - 1, 0, 1), to: f, label: `${f.getFullYear() - 1}` };
    case "quarter":
      return { from: new Date(f.getFullYear(), f.getMonth() - 3, 1), to: f, label: "trimestre précédent" };
    default:
      return { from: new Date(f.getFullYear(), f.getMonth() - 1, 1), to: f, label: "mois précédent" };
  }
}

const OPEN_INVOICE_STATUSES = [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID] as const;

const DOC_TYPE_LABEL: Record<string, string> = {
  QUOTE: "Devis", ORDER: "Commande", DELIVERY: "Bon de livraison", INVOICE: "Facture", CREDIT_NOTE: "Avoir",
};

/** Agrégats du tableau de bord central de supervision (PROMPT 9 §12). */
export async function getSupervision(companyId: string, filters: SupervisionFilters) {
  const period = resolvePeriod(filters.period);
  const scopeIds = filters.agencyFilter && filters.agencyIds.includes(filters.agencyFilter)
    ? [filters.agencyFilter]
    : filters.agencyIds;

  const inPeriod = { gte: period.from, lt: period.to };
  // Période calendaire précédente (mois, trimestre ou année) — vide si « tout »
  const prev = previousPeriod(period, filters.period);
  const prevRange = { gte: prev.from, lt: prev.to };

  const months = lastMonths(6);
  const seriesRange = { gte: months[0].from, lt: new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1) };

  const [
    agencies,
    revenue,
    purchasesCount,
    purchasesValue,
    receivablesAgg,
    payablesAgg,
    stockLevels,
    pendingDocs,
    pendingTransfers,
    pendingOrders,
    openSessions,
    bankAccounts,
    salesByMonth,
    purchByMonth,
    recentDocs,
    alertsStock,
    overdueInvoices,
    transitTransfers,
    paymentsAgg,
    metrics,
    prevMetrics,
    prevRevenue,
  ] = await Promise.all([
    prisma.agency.findMany({ where: { id: { in: scopeIds } }, select: { id: true, name: true, code: true, type: true } }),
    // CA HT net (factures − avoirs) de la période — SYSCOHADA : comptes 70x
    netRevenueByAgency(companyId, scopeIds, inPeriod),
    prisma.supplierInvoice.count({ where: { companyId, agencyId: { in: scopeIds }, invoiceDate: inPeriod } }),
    // Achats HT nets (comptes 60x) de la période
    purchasesHt(companyId, scopeIds, inPeriod),
    // Créances clients (encours, toutes dates)
    prisma.salesDocument.aggregate({
      where: { companyId, type: DocType.INVOICE, status: { in: [...OPEN_INVOICE_STATUSES] }, agencyId: { in: scopeIds } },
      _sum: { total: true, paidAmount: true },
    }),
    prisma.supplierInvoice.aggregate({
      where: { companyId, agencyId: { in: scopeIds }, status: { in: ["UNPAID", "PARTIAL"] } },
      _sum: { total: true, paidAmount: true },
    }),
    prisma.stockLevel.findMany({
      where: { agencyId: { in: scopeIds }, item: { type: "PRODUCT" } },
      include: { item: { select: { id: true, name: true, sku: true, purchasePrice: true, minStock: true } }, agency: { select: { id: true, code: true } } },
    }),
    prisma.salesDocument.count({ where: { companyId, status: DocStatus.DRAFT, agencyId: { in: scopeIds } } }),
    prisma.stockTransfer.count({ where: { companyId, status: { in: ["REQUESTED", "SHIPPED"] }, OR: [{ sourceId: { in: scopeIds } }, { targetId: { in: scopeIds } }] } }),
    prisma.purchaseOrder.count({ where: { companyId, status: { in: ["DRAFT", "ORDERED", "PARTIALLY_RECEIVED"] }, agencyId: { in: scopeIds } } }),
    prisma.cashSession.count({ where: { status: "OPEN", register: { agencyId: { in: scopeIds } } } }),
    prisma.bankAccount.findMany({ where: { companyId, isActive: true, OR: [{ agencyId: null }, { agencyId: { in: scopeIds } }] }, select: { balance: true, name: true } }),
    // 6 derniers mois : ventes HT nettes / achats HT nets
    monthlyNetRevenue(companyId, scopeIds, seriesRange),
    monthlyPurchasesHt(companyId, scopeIds, seriesRange),
    // Flux récent multi-modules
    Promise.all([
      prisma.salesDocument.findMany({
        where: { companyId, agencyId: { in: scopeIds } },
        include: { customer: { select: { name: true } }, agency: { select: { code: true } } },
        orderBy: { createdAt: "desc" }, take: 8,
      }),
      prisma.stockTransfer.findMany({
        where: { companyId, OR: [{ sourceId: { in: scopeIds } }, { targetId: { in: scopeIds } }] },
        include: { source: { select: { code: true } }, target: { select: { code: true } }, _count: { select: { lines: true } } },
        orderBy: { createdAt: "desc" }, take: 6,
      }),
      prisma.purchaseOrder.findMany({
        where: { companyId, agencyId: { in: scopeIds } },
        include: { supplier: { select: { name: true } } },
        orderBy: { createdAt: "desc" }, take: 6,
      }),
      prisma.supplierInvoice.findMany({
        where: { companyId, agencyId: { in: scopeIds } },
        include: { supplier: { select: { name: true } } },
        orderBy: { createdAt: "desc" }, take: 6,
      }),
    ]),
    prisma.stockLevel.findMany({
      where: { agencyId: { in: scopeIds }, item: { type: "PRODUCT" } },
      include: { item: { select: { name: true, sku: true, minStock: true } }, agency: { select: { code: true } } },
    }),
    prisma.salesDocument.findMany({
      where: {
        companyId, type: DocType.INVOICE,
        status: { in: [...OPEN_INVOICE_STATUSES] },
        agencyId: { in: scopeIds },
        dueDate: { lt: new Date() },
      },
      include: { customer: { select: { name: true } }, agency: { select: { code: true } } },
      orderBy: { dueDate: "asc" }, take: 10,
    }),
    prisma.stockTransfer.findMany({
      where: { companyId, status: "SHIPPED", OR: [{ sourceId: { in: scopeIds } }, { targetId: { in: scopeIds } }] },
      include: { source: { select: { code: true } }, target: { select: { code: true } }, lines: true },
      take: 10,
    }),
    prisma.customerPayment.aggregate({
      where: { companyId, agencyId: { in: scopeIds }, paidAt: inPeriod },
      _sum: { amount: true }, _count: true,
    }),
    // Marge commerciale HT (période et période précédente de même durée)
    salesMetrics(companyId, scopeIds, inPeriod),
    salesMetrics(companyId, scopeIds, prevRange),
    netRevenueByAgency(companyId, scopeIds, prevRange),
  ]);

  // ─── Série 6 mois (ventes vs achats, HT) ──────────────────────────────────
  const monthlySeries = months.map((m) => ({
    label: m.label,
    ventes: Math.round((salesByMonth.get(m.key) ?? 0) / 1_000_000 * 10) / 10,
    achats: Math.round((purchByMonth.get(m.key) ?? 0) / 1_000_000 * 10) / 10,
  }));

  // ─── Flux récent unifié ────────────────────────────────────────────────────
  const [docs, transfers, orders, invs] = recentDocs;
  const flux = [
    ...docs.map((d) => ({
      kind: "Vente", ref: d.reference, label: `${DOC_TYPE_LABEL[d.type] ?? d.type} — ${d.customer.name}`,
      agency: d.agency.code, date: d.createdAt, amount: Number(d.total), status: d.status,
      href: "/ventes",
    })),
    ...transfers.map((t) => ({
      kind: "Transfert", ref: t.reference, label: `${t.source.code} → ${t.target.code} (${t._count.lines} lig.)`,
      agency: `${t.source.code}→${t.target.code}`, date: t.createdAt, amount: null as number | null, status: t.status,
      href: "/transferts",
    })),
    ...orders.map((o) => ({
      kind: "Achat", ref: o.reference, label: `Commande — ${o.supplier.name}`,
      agency: "", date: o.createdAt, amount: Number(o.total), status: o.status,
      href: "/achats",
    })),
    ...invs.map((i) => ({
      kind: "Facture fournisseur", ref: i.reference, label: i.supplier.name,
      agency: "", date: i.createdAt, amount: Number(i.total), status: i.status,
      href: "/achats",
    })),
  ].sort((a, b) => b.date.getTime() - a.date.getTime()).slice(0, 14);

  // ─── KPIs ─────────────────────────────────────────────────────────────────
  const receivable = Number(receivablesAgg._sum.total ?? 0) - Number(receivablesAgg._sum.paidAmount ?? 0);
  const payable = Number(payablesAgg._sum.total ?? 0) - Number(payablesAgg._sum.paidAmount ?? 0);
  const stockValue = stockLevels.reduce((s, l) => s + Number(l.quantity) * Number(l.item.purchasePrice), 0);
  const treasury = bankAccounts.reduce((s, b) => s + Number(b.balance), 0);
  const pendingTotal = pendingDocs + pendingTransfers + pendingOrders + openSessions;

  const agencyName = new Map(agencies.map((a) => [a.id, a]));
  const caByAgency = [...revenue.byAgency.entries()]
    .map(([agencyId, r]) => ({
      name: agencyName.get(agencyId)?.name ?? agencyId,
      code: agencyName.get(agencyId)?.code ?? "",
      value: Math.round(r.ca),
      count: r.invoices,
    }))
    .filter((a) => a.value !== 0 || a.count > 0)
    .sort((a, b) => b.value - a.value);
  const caTotal = caByAgency.reduce((s, a) => s + Math.max(0, a.value), 0);

  const ruptures = alertsStock.filter((l) => Number(l.quantity) <= 0);
  const sousSeuil = alertsStock.filter((l) => Number(l.quantity) > 0 && Number(l.quantity) <= Number(l.item.minStock));

  // ─── Marge commerciale HT : CA HT net − coût d'achat des quantités vendues ─
  const topIds = [...metrics.byItem.entries()].sort((a, b) => b[1].ca - a[1].ca).slice(0, 8).map(([id]) => id);
  const topRows = topIds.length
    ? await prisma.item.findMany({ where: { id: { in: topIds }, companyId }, select: { id: true, sku: true, name: true } })
    : [];
  const itemLabel = new Map(topRows.map((i) => [i.id, `${i.sku} — ${i.name}`]));
  const topItems = topIds.map((id) => {
    const t = metrics.byItem.get(id)!;
    return {
      name: itemLabel.get(id) ?? id,
      quantity: Math.round(t.qty * 100) / 100,
      total: Math.round(t.ca),
      marge: Math.round(t.marge),
    };
  });

  const resultByAgency = [...metrics.byAgency.entries()]
    .map(([agencyId, v]) => ({
      code: agencyName.get(agencyId)?.code ?? "?",
      name: agencyName.get(agencyId)?.name ?? agencyId,
      ca: Math.round(v.ca),
      marge: Math.round(v.marge),
    }))
    .sort((a, b) => b.marge - a.marge);

  return {
    period: period.label,
    agencies,
    kpis: {
      ca: { value: Math.round(revenue.total), count: revenue.invoiceCount },
      achats: { value: Math.round(purchasesValue), count: purchasesCount },
      encaissements: { value: Number(paymentsAgg._sum.amount ?? 0), count: paymentsAgg._count },
      receivable,
      payable,
      stockValue,
      treasury,
      pending: pendingTotal,
      marge: Math.round(metrics.marge),
      margeRate: revenue.total > 0 ? Math.round((metrics.marge / revenue.total) * 1000) / 10 : null,
    },
    variations: {
      ca: variationPct(revenue.total, prevRevenue.total),
      marge: variationPct(metrics.marge, prevMetrics.marge),
    },
    monthlySeries,
    caByAgency: caByAgency.map((a) => ({ ...a, share: caTotal > 0 ? Math.round((Math.max(0, a.value) / caTotal) * 100) : 0 })),
    resultByAgency,
    topItems,
    flux,
    alerts: {
      ruptures: ruptures.map((l) => ({ item: l.item.name, sku: l.item.sku, agency: l.agency.code })),
      sousSeuilCount: sousSeuil.length,
      overdue: overdueInvoices.map((d) => ({
        ref: d.reference, customer: d.customer.name, agency: d.agency.code,
        total: Number(d.total), paid: Number(d.paidAmount), due: d.dueDate!,
      })),
      transit: transitTransfers.map((t) => ({
        ref: t.reference, route: `${t.source.code}→${t.target.code}`, lines: t.lines.length,
      })),
    },
    counts: { pendingDocs, pendingTransfers, pendingOrders, openSessions },
  };
}
