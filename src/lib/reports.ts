import { prisma } from "@/lib/prisma";
import { DocType, DocStatus } from "@prisma/client";
import { resolvePeriod } from "@/lib/supervision";
import { netRevenueByAgency, purchasesHt, salesMetrics, monthlyNetRevenue, lastMonths } from "@/lib/sales-metrics";

/**
 * Rapports de pilotage — agrégats réels sur le périmètre autorisé.
 */

const num = (v: unknown) => Number(v ?? 0);

export async function getReportsData(companyId: string, agencyIds: string[], period?: string | null) {
  const p = resolvePeriod(period);
  const inPeriod = { gte: p.from, lt: p.to };
  const today = new Date();
  const months = lastMonths(12, today);
  const yearWindow = { gte: months[0].from, lt: new Date(today.getFullYear(), today.getMonth() + 1, 1) };

  const [
    revenue,
    achats,
    stockValueAgg,
    metrics,
    receivables,
    salesByMonth,
    docCounts,
  ] = await Promise.all([
    // SYSCOHADA : CA = ventes HT nettes des avoirs (70x).
    netRevenueByAgency(companyId, agencyIds, inPeriod),
    // Achats HT nets (60x hors 603) lus en comptabilité.
    purchasesHt(companyId, agencyIds, inPeriod),
    prisma.stockLevel.findMany({
      where: { agencyId: { in: agencyIds } },
      include: { item: { select: { purchasePrice: true } } },
    }),
    salesMetrics(companyId, agencyIds, inPeriod),
    prisma.salesDocument.findMany({
      where: { companyId, type: DocType.INVOICE, status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID] }, agencyId: { in: agencyIds } },
      select: { total: true, paidAmount: true, dueDate: true },
    }),
    // CA HT mensuel sur les 12 derniers mois (fenêtre bornée, sans troncature).
    monthlyNetRevenue(companyId, agencyIds, yearWindow),
    prisma.salesDocument.groupBy({
      by: ["type"],
      where: { companyId, agencyId: { in: agencyIds } },
      _count: true,
    }),
  ]);

  const stockValue = stockValueAgg.reduce((s, l) => s + num(l.quantity) * num(l.item.purchasePrice), 0);

  // Top articles (quantités nettes des retours) : résoudre les noms
  const top = [...metrics.byItem.entries()].sort((a, b) => b[1].qty - a[1].qty).slice(0, 8);
  const topIds = top.map(([id]) => id);
  const items = topIds.length
    ? await prisma.item.findMany({ where: { id: { in: topIds }, companyId }, select: { id: true, sku: true, name: true } })
    : [];
  const itemName = new Map(items.map((i) => [i.id, `${i.sku} — ${i.name}`]));

  // Ancienneté des créances (jours de retard sur échéance)
  const aging = { current: 0, d30: 0, d60: 0, d90: 0 };
  let totalReceivable = 0;
  for (const r of receivables) {
    const reste = num(r.total) - num(r.paidAmount);
    if (reste <= 0) continue;
    totalReceivable += reste;
    const due = r.dueDate ? new Date(r.dueDate).getTime() : today.getTime();
    const daysLate = Math.floor((today.getTime() - due) / 86400000);
    if (daysLate <= 0) aging.current += reste;
    else if (daysLate <= 30) aging.d30 += reste;
    else if (daysLate <= 60) aging.d60 += reste;
    else aging.d90 += reste;
  }

  const monthly = months.map((m) => ({ label: m.label, value: Math.round(salesByMonth.get(m.key) ?? 0) }));

  const agencies = await prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, code: true, name: true } });
  const agencyName = new Map(agencies.map((a) => [a.id, a]));

  return {
    period: p.label,
    ca: { value: Math.round(revenue.total), count: revenue.invoiceCount },
    achats: Math.round(achats),
    marge: Math.round(metrics.marge),
    stockValue: Math.round(stockValue),
    receivable: Math.round(totalReceivable),
    aging: {
      current: Math.round(aging.current), d30: Math.round(aging.d30),
      d60: Math.round(aging.d60), d90: Math.round(aging.d90),
    },
    topItems: top.map(([id, t]) => ({
      name: itemName.get(id) ?? id,
      quantity: Math.round(t.qty * 100) / 100,
      total: Math.round(t.ca),
    })),
    monthly,
    docCounts: docCounts.map((d) => ({ type: d.type, count: d._count })),
    caByAgency: [...revenue.byAgency.entries()].map(([agencyId, r]) => {
      const a = agencyName.get(agencyId);
      return { code: a?.code ?? "?", name: a?.name ?? agencyId, value: Math.round(r.ca), count: r.invoices };
    }).sort((a, b) => b.value - a.value),
  };
}
