import { prisma } from "@/lib/prisma";
import { BankTxType, DocStatus, DocType } from "@prisma/client";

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

const OPEN_INVOICE_STATUSES = [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID] as const;

/** Agrégats du tableau de bord central de supervision (PROMPT 9 §12). */
export async function getSupervision(companyId: string, filters: SupervisionFilters) {
  const period = resolvePeriod(filters.period);
  const scopeIds = filters.agencyFilter && filters.agencyIds.includes(filters.agencyFilter)
    ? [filters.agencyFilter]
    : filters.agencyIds;

  const inPeriod = { gte: period.from, lt: period.to };
  // Période précédente de même durée (vide si « tout »)
  const periodLen = period.to.getTime() - period.from.getTime();
  const prevFrom = filters.period === "all" ? period.to : new Date(period.from.getTime() - periodLen);

  const [
    agencies,
    caAgg,
    purchasesAgg,
    receivablesAgg,
    payablesAgg,
    stockLevels,
    pendingDocs,
    pendingTransfers,
    pendingOrders,
    openSessions,
    bankAccounts,
    expensesAgg,
    monthlySales,
    monthlyPurchases,
    recentDocs,
    alertsStock,
    overdueInvoices,
    transitTransfers,
    caByAgencyRows,
    paymentsAgg,
    invoiceLines,
    prevInvoiceLines,
  ] = await Promise.all([
    prisma.agency.findMany({ where: { id: { in: scopeIds } }, select: { id: true, name: true, code: true, type: true } }),
    // CA factures validées+ de la période
    prisma.salesDocument.aggregate({
      where: { companyId, type: DocType.INVOICE, status: { in: [...OPEN_INVOICE_STATUSES, DocStatus.PAID] }, agencyId: { in: scopeIds }, issueDate: inPeriod },
      _sum: { total: true }, _count: true,
    }),
    prisma.supplierInvoice.aggregate({
      where: { companyId, agencyId: { in: scopeIds }, invoiceDate: inPeriod },
      _sum: { total: true }, _count: true,
    }),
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
      where: { agencyId: { in: scopeIds } },
      include: { item: { select: { id: true, name: true, sku: true, purchasePrice: true, minStock: true } }, agency: { select: { id: true, code: true } } },
    }),
    prisma.salesDocument.count({ where: { companyId, status: DocStatus.DRAFT, agencyId: { in: scopeIds } } }),
    prisma.stockTransfer.count({ where: { companyId, status: { in: ["REQUESTED", "SHIPPED"] }, OR: [{ sourceId: { in: scopeIds } }, { targetId: { in: scopeIds } }] } }),
    prisma.purchaseOrder.count({ where: { companyId, status: { in: ["DRAFT", "ORDERED", "PARTIALLY_RECEIVED"] }, agencyId: { in: scopeIds } } }),
    prisma.cashSession.count({ where: { status: "OPEN", register: { agencyId: { in: scopeIds } } } }),
    prisma.bankAccount.findMany({ where: { companyId, isActive: true, OR: [{ agencyId: null }, { agencyId: { in: scopeIds } }] }, select: { balance: true, name: true } }),
    // Charges de la période : sorties de caisse + retraits bancaires
    Promise.all([
      prisma.cashMovement.aggregate({
        where: { direction: "OUT", session: { register: { agencyId: { in: scopeIds } } } },
        _sum: { amount: true }, _count: true,
      }),
      prisma.bankTransaction.aggregate({
        where: {
          type: { in: [BankTxType.WITHDRAWAL, BankTxType.FEE] },
          transactionDate: inPeriod,
          account: { companyId, OR: [{ agencyId: null }, { agencyId: { in: scopeIds } }] },
        },
        _sum: { amount: true }, _count: true,
      }),
    ]),
    // 6 derniers mois : ventes
    prisma.salesDocument.groupBy({
      by: ["issueDate"],
      where: { companyId, type: DocType.INVOICE, status: { in: [...OPEN_INVOICE_STATUSES, DocStatus.PAID] }, agencyId: { in: scopeIds } },
      _sum: { total: true },
    }),
    prisma.supplierInvoice.groupBy({
      by: ["invoiceDate"],
      where: { companyId, agencyId: { in: scopeIds } },
      _sum: { total: true },
    }),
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
      where: { agencyId: { in: scopeIds } },
      include: { item: { select: { name: true, sku: true, minStock: true } }, agency: { select: { code: true } } },
      take: 500,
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
    // CA par agence sur la période
    prisma.salesDocument.groupBy({
      by: ["agencyId"],
      where: { companyId, type: DocType.INVOICE, status: { in: [...OPEN_INVOICE_STATUSES, DocStatus.PAID] }, agencyId: { in: scopeIds }, issueDate: inPeriod },
      _sum: { total: true }, _count: true,
    }),
    prisma.customerPayment.aggregate({
      where: { companyId, agencyId: { in: scopeIds }, paidAt: inPeriod },
      _sum: { amount: true }, _count: true,
    }),
    // Lignes des factures de la période → marge commerciale & top articles
    prisma.documentLine.findMany({
      where: {
        document: {
          companyId, type: DocType.INVOICE,
          status: { in: [...OPEN_INVOICE_STATUSES, DocStatus.PAID] },
          agencyId: { in: scopeIds }, issueDate: inPeriod,
        },
      },
      select: {
        quantity: true, total: true, itemId: true,
        document: { select: { agencyId: true } },
      },
      take: 5000,
    }),
    // Période précédente de même durée → variations des KPI
    prisma.documentLine.findMany({
      where: {
        document: {
          companyId, type: DocType.INVOICE,
          status: { in: [...OPEN_INVOICE_STATUSES, DocStatus.PAID] },
          agencyId: { in: scopeIds },
          issueDate: { gte: prevFrom, lt: period.from },
        },
      },
      select: { quantity: true, total: true, itemId: true, document: { select: { agencyId: true } } },
      take: 5000,
    }),
  ]);

  // ─── Série 6 mois (ventes vs achats) ──────────────────────────────────────
  const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  const salesByMonth = new Map<string, number>();
  for (const r of monthlySales) salesByMonth.set(monthKey(r.issueDate), (salesByMonth.get(monthKey(r.issueDate)) ?? 0) + Number(r._sum.total ?? 0));
  const purchByMonth = new Map<string, number>();
  for (const r of monthlyPurchases) purchByMonth.set(monthKey(r.invoiceDate), (purchByMonth.get(monthKey(r.invoiceDate)) ?? 0) + Number(r._sum.total ?? 0));
  const now = new Date();
  const monthlySeries = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (5 - i), 1);
    const key = monthKey(d);
    return {
      label: d.toLocaleDateString("fr-FR", { month: "short" }),
      ventes: Math.round((salesByMonth.get(key) ?? 0) / 1_000_000 * 10) / 10,
      achats: Math.round((purchByMonth.get(key) ?? 0) / 1_000_000 * 10) / 10,
    };
  });

  // ─── Flux récent unifié ────────────────────────────────────────────────────
  const [docs, transfers, orders, invs] = recentDocs;
  const flux = [
    ...docs.map((d) => ({
      kind: "Vente", ref: d.reference, label: `${d.type} — ${d.customer.name}`,
      agency: d.agency.code, date: d.createdAt, amount: Number(d.total), status: d.status,
      href: "/ventes",
    })),
    ...transfers.map((t) => ({
      kind: "Transfert", ref: t.reference, label: `${t.source.code} → ${t.target.code} (${t._count.lines} lig.)`,
      agency: `${t.source.code}→${t.target.code}`, date: t.createdAt, amount: null as number | null, status: t.status,
      href: "/stocks",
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
  const caByAgency = caByAgencyRows
    .map((r) => ({
      name: agencyName.get(r.agencyId)?.name ?? r.agencyId,
      code: agencyName.get(r.agencyId)?.code ?? "",
      value: Math.round(Number(r._sum.total ?? 0)),
      count: r._count,
    }))
    .sort((a, b) => b.value - a.value);
  const caTotal = caByAgency.reduce((s, a) => s + a.value, 0);

  const ruptures = alertsStock.filter((l) => Number(l.quantity) <= 0);
  const sousSeuil = alertsStock.filter((l) => Number(l.quantity) > 0 && Number(l.quantity) <= Number(l.item.minStock));

  // ─── Marge commerciale : CA − coût d'achat des quantités vendues ──────────
  const itemIds = [...new Set(invoiceLines.map((l) => l.itemId).filter((x): x is string => !!x))];
  const costRows = itemIds.length
    ? await prisma.item.findMany({ where: { id: { in: itemIds } }, select: { id: true, sku: true, name: true, purchasePrice: true } })
    : [];
  const costByItem = new Map(costRows.map((i) => [i.id, Number(i.purchasePrice)]));
  const itemLabel = new Map(costRows.map((i) => [i.id, `${i.sku} — ${i.name}`]));

  const sumLines = (lines: typeof invoiceLines) => {
    let ca = 0, marge = 0;
    for (const l of lines) {
      const total = Number(l.total);
      const cost = Number(l.quantity) * (l.itemId ? costByItem.get(l.itemId) ?? 0 : 0);
      ca += total; marge += total - cost;
    }
    return { ca, marge };
  };
  const cur = sumLines(invoiceLines);
  const prev = sumLines(prevInvoiceLines);
  // Quantité totale vendue sur la période (toutes lignes de facture).
  const soldQuantity = Math.round(invoiceLines.reduce((s, l) => s + Number(l.quantity), 0) * 100) / 100;

  const margeByAgencyRows = new Map<string, { ca: number; marge: number }>();
  const topByItem = new Map<string, { qty: number; total: number; cost: number }>();
  for (const l of invoiceLines) {
    const total = Number(l.total);
    const qty = Number(l.quantity);
    const cost = qty * (l.itemId ? costByItem.get(l.itemId) ?? 0 : 0);
    const ag = margeByAgencyRows.get(l.document.agencyId) ?? { ca: 0, marge: 0 };
    ag.ca += total; ag.marge += total - cost;
    margeByAgencyRows.set(l.document.agencyId, ag);
    if (l.itemId) {
      const t = topByItem.get(l.itemId) ?? { qty: 0, total: 0, cost: 0 };
      t.qty += qty; t.total += total; t.cost += cost;
      topByItem.set(l.itemId, t);
    }
  }
  const topItems = [...topByItem.entries()].map(([id, t]) => ({
    name: itemLabel.get(id) ?? id,
    quantity: Math.round(t.qty * 100) / 100,
    total: Math.round(t.total),
    marge: Math.round(t.total - t.cost),
  })).sort((a, b) => b.total - a.total).slice(0, 8);

  const variation = (c: number, p: number) => (p > 0 ? Math.round(((c - p) / p) * 1000) / 10 : null);
  const caNow = Number(caAgg._sum.total ?? 0);
  const resultByAgency = [...margeByAgencyRows.entries()]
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
      ca: { value: Number(caAgg._sum.total ?? 0), count: caAgg._count },
      achats: { value: Number(purchasesAgg._sum.total ?? 0), count: purchasesAgg._count },
      encaissements: { value: Number(paymentsAgg._sum.amount ?? 0), count: paymentsAgg._count },
      receivable,
      payable,
      stockValue,
      treasury,
      pending: pendingTotal,
      marge: Math.round(cur.marge),
      quantity: soldQuantity,
      expenses: {
        value: Number(expensesAgg[0]._sum.amount ?? 0) + Number(expensesAgg[1]._sum.amount ?? 0),
        count: expensesAgg[0]._count + expensesAgg[1]._count,
      },
    },
    variations: {
      ca: variation(caNow, prev.ca),
      marge: variation(cur.marge, prev.marge),
    },
    monthlySeries,
    caByAgency: caByAgency.map((a) => ({ ...a, share: caTotal > 0 ? Math.round((a.value / caTotal) * 100) : 0 })),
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
