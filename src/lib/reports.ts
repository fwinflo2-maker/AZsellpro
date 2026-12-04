import { prisma } from "@/lib/prisma";
import { DocType, DocStatus } from "@prisma/client";
import { resolvePeriod } from "@/lib/supervision";

/**
 * Rapports de pilotage — agrégats réels sur le périmètre autorisé.
 */

const num = (v: unknown) => Number(v ?? 0);

export async function getReportsData(companyId: string, agencyIds: string[], period?: string | null) {
  const p = resolvePeriod(period);
  const inPeriod = { gte: p.from, lt: p.to };
  const today = new Date();

  const [
    caAgg, caCount,
    achatsAgg,
    stockValueAgg,
    topItems,
    receivables,
    salesByMonth,
    docCounts,
    caByAgency,
  ] = await Promise.all([
    prisma.salesDocument.aggregate({
      where: { companyId, type: DocType.INVOICE, status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID, DocStatus.PAID] }, agencyId: { in: agencyIds }, issueDate: inPeriod },
      _sum: { total: true },
    }),
    prisma.salesDocument.count({
      where: { companyId, type: DocType.INVOICE, status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID, DocStatus.PAID] }, agencyId: { in: agencyIds }, issueDate: inPeriod },
    }),
    prisma.supplierInvoice.aggregate({
      where: { companyId, agencyId: { in: agencyIds }, invoiceDate: inPeriod },
      _sum: { total: true },
    }),
    prisma.stockLevel.findMany({
      where: { agencyId: { in: agencyIds } },
      include: { item: { select: { purchasePrice: true } } },
    }),
    prisma.documentLine.groupBy({
      by: ["itemId"],
      where: { document: { companyId, type: DocType.INVOICE, status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID, DocStatus.PAID] }, agencyId: { in: agencyIds }, issueDate: inPeriod }, itemId: { not: null } },
      _sum: { quantity: true, total: true },
      orderBy: { _sum: { quantity: "desc" } },
      take: 8,
    }),
    prisma.salesDocument.findMany({
      where: { companyId, type: DocType.INVOICE, status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID] }, agencyId: { in: agencyIds } },
      select: { total: true, paidAmount: true, dueDate: true },
    }),
    prisma.salesDocument.findMany({
      where: { companyId, type: DocType.INVOICE, status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID, DocStatus.PAID] }, agencyId: { in: agencyIds } },
      select: { issueDate: true, total: true },
      orderBy: { issueDate: "asc" },
      take: 2000,
    }),
    prisma.salesDocument.groupBy({
      by: ["type"],
      where: { companyId, agencyId: { in: agencyIds } },
      _count: true,
    }),
    prisma.salesDocument.groupBy({
      by: ["agencyId"],
      where: { companyId, type: DocType.INVOICE, status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID, DocStatus.PAID] }, agencyId: { in: agencyIds }, issueDate: inPeriod },
      _sum: { total: true },
      _count: true,
    }),
  ]);

  const stockValue = stockValueAgg.reduce((s, l) => s + num(l.quantity) * num(l.item.purchasePrice), 0);

  // Top articles : résoudre les noms
  const topIds = topItems.map((t) => t.itemId!).filter(Boolean);
  const items = topIds.length
    ? await prisma.item.findMany({ where: { id: { in: topIds } }, select: { id: true, sku: true, name: true } })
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

  // CA mensuel (12 derniers mois)
  const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  const byMonth = new Map<string, number>();
  for (const s of salesByMonth) byMonth.set(monthKey(s.issueDate), (byMonth.get(monthKey(s.issueDate)) ?? 0) + num(s.total));
  const monthly = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(today.getFullYear(), today.getMonth() - (11 - i), 1);
    const key = monthKey(d);
    return { label: d.toLocaleDateString("fr-FR", { month: "short" }), value: Math.round(byMonth.get(key) ?? 0) };
  });

  const agencies = await prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, code: true, name: true } });
  const agencyName = new Map(agencies.map((a) => [a.id, a]));

  return {
    period: p.label,
    ca: { value: num(caAgg._sum.total), count: caCount },
    achats: num(achatsAgg._sum.total),
    stockValue: Math.round(stockValue),
    receivable: Math.round(totalReceivable),
    aging: {
      current: Math.round(aging.current), d30: Math.round(aging.d30),
      d60: Math.round(aging.d60), d90: Math.round(aging.d90),
    },
    topItems: topItems.map((t) => ({
      name: itemName.get(t.itemId!) ?? t.itemId!,
      quantity: num(t._sum.quantity),
      total: Math.round(num(t._sum.total)),
    })),
    monthly,
    docCounts: docCounts.map((d) => ({ type: d.type, count: d._count })),
    caByAgency: caByAgency.map((r) => {
      const a = agencyName.get(r.agencyId);
      return { code: a?.code ?? "?", name: a?.name ?? r.agencyId, value: Math.round(num(r._sum.total)), count: r._count };
    }).sort((a, b) => b.value - a.value),
  };
}
