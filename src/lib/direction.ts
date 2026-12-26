// Espace Direction générale — PROMPT C.
// Agrégations côté serveur (Prisma), lecture multi-agences filtrée par le
// périmètre de l'utilisateur. Accès réservé aux profils de direction.

import { prisma } from "@/lib/prisma";
import { DocStatus, DocType } from "@prisma/client";
import { resolvePeriod, previousPeriod } from "@/lib/supervision";
import { salesMetrics, netRevenueByAgency, variationPct } from "@/lib/sales-metrics";
import type { SessionContext } from "@/lib/session";
import { SECONDARY_ADMIN_ROLE_NAME } from "@/lib/principal-admin";

// ─── Garde d'accès ──────────────────────────────────────────────────────────

const DIRECTION_ROLES = new Set([
  "Administrateur",
  "Coordinateur d’entreprise",
  "Directeur d’agence",
  "Responsable d'agence",
  "Directeur général",
  SECONDARY_ADMIN_ROLE_NAME,
  "Administrateur principal",
  "Assistant de direction",
  "Auditeur",
  "Contrôleur de gestion",
]);

/**
 * L'espace direction est réservé aux profils de pilotage : lecture des
 * rapports + rôle de direction (ou admin). Les données restent filtrées par
 * les agences autorisées (agencyIds du contexte).
 */
export function canAccessDirection(ctx: SessionContext): boolean {
  if (!ctx.can("reports", "view")) return false;
  const roleName = ctx.dbUser?.role.name ?? ctx.profile.roleLabel.split(" · ")[0];
  return DIRECTION_ROLES.has(roleName);
}

/** Performance des équipes : direction, chefs d'agence et administrateurs (selon leurs agences). */
export function canViewPerformance(ctx: SessionContext): boolean {
  return canAccessDirection(ctx) || ctx.can("administration", "view");
}

// Profils autorisés à gérer l'équipe de leur agence (/direction/equipe).
// Le coordinateur et le DG supervisent via les autres onglets direction.
export const AGENCY_DIRECTOR_ROLES = new Set([
  "Directeur d’agence",
  "Directeur d'agence",
  "Responsable d'agence",
]);

export function isAgencyDirector(ctx: SessionContext): boolean {
  const roleName = ctx.dbUser?.role.name ?? ctx.profile.roleLabel.split(" · ")[0];
  return AGENCY_DIRECTOR_ROLES.has(roleName);
}

// ─── Synthèse consolidée ────────────────────────────────────────────────────

const OPEN_INVOICE = [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID] as const;

export async function directionSynthesis(companyId: string, agencyIds: string[], periodKey?: string | null, agencyFilter?: string | null) {
  const period = resolvePeriod(periodKey);
  // Filtre agence : l'identifiant doit appartenir au périmètre autorisé.
  const scopeIds = agencyFilter && agencyIds.includes(agencyFilter) ? [agencyFilter] : agencyIds;
  const scope = { in: scopeIds };
  const prev = previousPeriod(period, periodKey);
  const inPeriod = { gte: period.from, lt: period.to };
  const inPrev = { gte: prev.from, lt: prev.to };

  const [ca, caPrev, metrics, metricsPrev, receivable, payable, treasury, stockValue, pendingApprovals, alerts] = await Promise.all([
    // SYSCOHADA : CA = ventes HT nettes des avoirs (comptes 70x).
    netRevenueByAgency(companyId, scopeIds, inPeriod),
    netRevenueByAgency(companyId, scopeIds, inPrev),
    // Marge = CA HT − coût d'achat (CMUP) des quantités vendues.
    salesMetrics(companyId, scopeIds, inPeriod),
    salesMetrics(companyId, scopeIds, inPrev),
    prisma.salesDocument.aggregate({
      where: { companyId, type: DocType.INVOICE, status: { in: [...OPEN_INVOICE] }, agencyId: scope },
      _sum: { total: true, paidAmount: true },
    }),
    prisma.supplierInvoice.aggregate({
      where: { companyId, agencyId: scope, status: { in: ["UNPAID", "PARTIAL"] } },
      _sum: { total: true, paidAmount: true },
    }),
    prisma.bankAccount.aggregate({
      where: { companyId, isActive: true, OR: [{ agencyId: null }, { agencyId: scope }] },
      _sum: { balance: true },
    }),
    prisma.stockLevel.findMany({
      where: { agencyId: scope },
      select: { quantity: true, item: { select: { purchasePrice: true } } },
    }).then((levels) => levels.reduce((s, l) => s + Number(l.quantity) * Number(l.item.purchasePrice), 0)),
    prisma.approvalRequest.count({ where: { companyId, status: "EN_ATTENTE" } }),
    countAlerts(companyId, scopeIds),
  ]);

  const caValue = Math.round(ca.total);
  const margeValue = Math.round(metrics.marge);

  const agencyRows = await prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, code: true, name: true } });
  const agencyName = new Map(agencyRows.map((a) => [a.id, a]));

  return {
    period: period.label,
    kpis: {
      ca: caValue,
      caCount: ca.invoiceCount,
      marge: margeValue,
      margeRate: caValue > 0 ? Math.round((margeValue / caValue) * 1000) / 10 : null,
      receivable: Number(receivable._sum.total ?? 0) - Number(receivable._sum.paidAmount ?? 0),
      payable: Number(payablesTotal(payable)),
      treasury: Number(treasury._sum.balance ?? 0),
      stockValue,
      pendingApprovals,
      alerts,
    },
    variations: {
      ca: variationPct(ca.total, caPrev.total),
      marge: variationPct(metrics.marge, metricsPrev.marge),
    },
    byAgency: [...ca.byAgency.entries()]
      .map(([agencyId, r]) => ({
        agencyId,
        code: agencyName.get(agencyId)?.code ?? "?",
        name: agencyName.get(agencyId)?.name ?? agencyId,
        ca: Math.round(r.ca),
        marge: Math.round(metrics.byAgency.get(agencyId)?.marge ?? 0),
        invoices: r.invoices,
      }))
      .sort((a, b) => b.ca - a.ca),
  };
}

function payablesTotal(p: { _sum: { total: unknown; paidAmount: unknown } }) {
  return Number(p._sum.total ?? 0) - Number(p._sum.paidAmount ?? 0);
}

// ─── Comparaison des agences ────────────────────────────────────────────────

export async function agencyComparison(companyId: string, agencyIds: string[], periodKey?: string | null) {
  const period = resolvePeriod(periodKey);
  const inPeriod = { gte: period.from, lt: period.to };
  const scope = { in: agencyIds };

  const [revenue, stockRows, receivableRows, sessions, targets] = await Promise.all([
    netRevenueByAgency(companyId, agencyIds, inPeriod),
    prisma.stockLevel.groupBy({
      by: ["agencyId"],
      where: { agencyId: scope },
      _sum: { quantity: true },
    }),
    prisma.salesDocument.groupBy({
      by: ["agencyId"],
      where: { companyId, type: DocType.INVOICE, status: { in: [...OPEN_INVOICE] }, agencyId: scope },
      _sum: { total: true, paidAmount: true },
    }),
    prisma.cashSession.findMany({
      where: { status: "OPEN", register: { agencyId: scope } },
      include: { register: { select: { agencyId: true, name: true } }, movements: true },
    }),
    prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, code: true, name: true, type: true } }),
  ]);

  const itemCosts = await prisma.stockLevel.findMany({
    where: { agencyId: scope },
    select: { agencyId: true, quantity: true, item: { select: { purchasePrice: true } } },
  });
  const stockValueByAgency = new Map<string, number>();
  for (const l of itemCosts) {
    stockValueByAgency.set(l.agencyId, (stockValueByAgency.get(l.agencyId) ?? 0) + Number(l.quantity) * Number(l.item.purchasePrice));
  }

  const recMap = new Map(receivableRows.map((r) => [r.agencyId, r]));
  const stockQtyMap = new Map(stockRows.map((r) => [r.agencyId, Number(r._sum.quantity ?? 0)]));

  // Encaissements attendus dans la session de caisse ouverte (mouvements IN).
  const cashByAgency = new Map<string, number>();
  for (const s of sessions) {
    const ins = s.movements.filter((m) => m.direction === "IN").reduce((a, m) => a + Number(m.amount), 0);
    const outs = s.movements.filter((m) => m.direction === "OUT").reduce((a, m) => a + Number(m.amount), 0);
    cashByAgency.set(s.register.agencyId, (cashByAgency.get(s.register.agencyId) ?? 0) + Number(s.openingAmount) + ins - outs);
  }

  return targets.map((a) => {
    const ca = revenue.byAgency.get(a.id);
    const rec = recMap.get(a.id);
    return {
      id: a.id, code: a.code, name: a.name, type: a.type,
      ca: Math.round(ca?.ca ?? 0),
      invoices: ca?.invoices ?? 0,
      stockQty: Math.round((stockQtyMap.get(a.id) ?? 0) * 100) / 100,
      stockValue: Math.round(stockValueByAgency.get(a.id) ?? 0),
      receivable: Math.round(Number(rec?._sum.total ?? 0) - Number(rec?._sum.paidAmount ?? 0)),
      cash: Math.round(cashByAgency.get(a.id) ?? 0),
    };
  }).sort((x, y) => y.ca - x.ca);
}

// ─── Trésorerie ─────────────────────────────────────────────────────────────

export async function directionTreasury(companyId: string, agencyIds: string[]) {
  const scope = { in: agencyIds };
  const today = new Date();
  const in30 = new Date(today.getTime() + 30 * 86400_000);

  const [accounts, sessions, expectedIn, expectedOut, recentTx] = await Promise.all([
    prisma.bankAccount.findMany({
      where: { companyId, isActive: true, OR: [{ agencyId: null }, { agencyId: scope }] },
      include: { agency: { select: { code: true, name: true } } },
      orderBy: { name: "asc" },
    }),
    prisma.cashSession.findMany({
      where: { status: "OPEN", register: { agencyId: scope } },
      include: { register: { include: { agency: { select: { code: true, name: true } } } }, movements: true },
    }),
    // Encaissements attendus : factures clients échues dans les 30 jours.
    prisma.salesDocument.aggregate({
      where: { companyId, type: DocType.INVOICE, status: { in: [...OPEN_INVOICE] }, agencyId: scope, dueDate: { gte: today, lte: in30 } },
      _sum: { total: true, paidAmount: true },
    }),
    // Décaissements attendus : factures fournisseurs échues dans les 30 jours.
    prisma.supplierInvoice.aggregate({
      where: { companyId, agencyId: scope, status: { in: ["UNPAID", "PARTIAL"] }, dueDate: { gte: today, lte: in30 } },
      _sum: { total: true, paidAmount: true },
    }),
    prisma.bankTransaction.findMany({
      where: { account: { companyId, OR: [{ agencyId: null }, { agencyId: scope }] }, transactionDate: { gte: new Date(today.getTime() - 30 * 86400_000) } },
      include: { account: { select: { name: true } } },
      orderBy: { transactionDate: "desc" },
      take: 20,
    }),
  ]);

  const bankTotal = accounts.reduce((s, a) => s + Number(a.balance), 0);
  const cashRows = sessions.map((s) => {
    const ins = s.movements.filter((m) => m.direction === "IN").reduce((a, m) => a + Number(m.amount), 0);
    const outs = s.movements.filter((m) => m.direction === "OUT").reduce((a, m) => a + Number(m.amount), 0);
    return {
      id: s.id, register: s.register.name,
      agency: `${s.register.agency.code} — ${s.register.agency.name}`,
      theoretical: Math.round(Number(s.openingAmount) + ins - outs),
      openedAt: s.openedAt,
    };
  });
  const cashTotal = cashRows.reduce((s, c) => s + c.theoretical, 0);
  const expectedInAmount = Math.max(0, Number(expectedIn._sum.total ?? 0) - Number(expectedIn._sum.paidAmount ?? 0));
  const expectedOutAmount = Math.max(0, Number(expectedOut._sum.total ?? 0) - Number(expectedOut._sum.paidAmount ?? 0));

  // Échéances détaillées (factures clients + fournisseurs, 30 jours).
  const agencyMeta = await prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, code: true } });
  const agencyCode = new Map(agencyMeta.map((a) => [a.id, a.code]));
  const [dueClients, dueSuppliers] = await Promise.all([
    prisma.salesDocument.findMany({
      where: { companyId, type: DocType.INVOICE, status: { in: [...OPEN_INVOICE] }, agencyId: scope, dueDate: { lte: in30 } },
      include: { customer: { select: { name: true } }, agency: { select: { code: true } } },
      orderBy: { dueDate: "asc" }, take: 30,
    }),
    prisma.supplierInvoice.findMany({
      where: { companyId, agencyId: scope, status: { in: ["UNPAID", "PARTIAL"] }, dueDate: { lte: in30 } },
      include: { supplier: { select: { name: true } } },
      orderBy: { dueDate: "asc" }, take: 30,
    }),
  ]);

  return {
    bankAccounts: accounts.map((a) => ({
      id: a.id, name: a.name, bank: a.bankName, agency: a.agency ? `${a.agency.code} — ${a.agency.name}` : "Siège",
      balance: Math.round(Number(a.balance)), currency: a.currency,
    })),
    bankTotal: Math.round(bankTotal),
    cashSessions: cashRows,
    cashTotal: Math.round(cashTotal),
    forecast: {
      current: Math.round(bankTotal + cashTotal),
      expectedIn: Math.round(expectedInAmount),
      expectedOut: Math.round(expectedOutAmount),
      projected: Math.round(bankTotal + cashTotal + expectedInAmount - expectedOutAmount),
    },
    dueClients: dueClients.map((d) => ({
      ref: d.reference, customer: d.customer.name, agency: d.agency.code,
      due: d.dueDate!, remaining: Math.round(Number(d.total) - Number(d.paidAmount)),
    })),
    dueSuppliers: dueSuppliers.map((d) => ({
      ref: d.reference, supplier: d.supplier.name, agency: agencyCode.get(d.agencyId) ?? "?",
      due: d.dueDate!, remaining: Math.round(Number(d.total) - Number(d.paidAmount)),
    })),
    recentTx: recentTx.map((t) => ({
      date: t.transactionDate, label: t.label ?? t.type, account: t.account.name,
      amount: Number(t.amount), type: t.type,
    })),
  };
}

// ─── Créances & dettes (balance âgée) ───────────────────────────────────────

function agingBuckets(dueDate: Date | null, today: Date) {
  if (!dueDate) return "non-échu";
  const days = Math.floor((today.getTime() - dueDate.getTime()) / 86400_000);
  if (days <= 0) return "à échéance";
  if (days <= 30) return "1-30 j";
  if (days <= 60) return "31-60 j";
  if (days <= 90) return "61-90 j";
  return "+90 j";
}

export async function directionReceivablesPayables(companyId: string, agencyIds: string[]) {
  const scope = { in: agencyIds };
  const today = new Date();

  const [openInvoices, openSupplierInvoices, agencyMeta] = await Promise.all([
    prisma.salesDocument.findMany({
      where: { companyId, type: DocType.INVOICE, status: { in: [...OPEN_INVOICE] }, agencyId: scope },
      include: { customer: { select: { name: true, creditLimit: true } }, agency: { select: { code: true } } },
      orderBy: { dueDate: "asc" }, take: 500,
    }),
    prisma.supplierInvoice.findMany({
      where: { companyId, agencyId: scope, status: { in: ["UNPAID", "PARTIAL"] } },
      include: { supplier: { select: { name: true } } },
      orderBy: { dueDate: "asc" }, take: 500,
    }),
    prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, code: true } }),
  ]);
  const agencyCode = new Map(agencyMeta.map((a) => [a.id, a.code]));

  const BUCKETS = ["à échéance", "1-30 j", "31-60 j", "61-90 j", "+90 j", "non-échu"] as const;
  const clientAging = new Map<string, number>(BUCKETS.map((b) => [b, 0]));
  const supplierAging = new Map<string, number>(BUCKETS.map((b) => [b, 0]));
  const topDebts: { kind: "client" | "fournisseur"; ref: string; name: string; agency: string; remaining: number; due: Date | null; daysLate: number }[] = [];

  for (const d of openInvoices) {
    const remaining = Math.round(Number(d.total) - Number(d.paidAmount));
    const b = agingBuckets(d.dueDate, today);
    clientAging.set(b, (clientAging.get(b) ?? 0) + remaining);
    const daysLate = d.dueDate ? Math.max(0, Math.floor((today.getTime() - d.dueDate.getTime()) / 86400_000)) : 0;
    topDebts.push({ kind: "client", ref: d.reference, name: d.customer.name, agency: d.agency.code, remaining, due: d.dueDate, daysLate });
  }
  for (const d of openSupplierInvoices) {
    const remaining = Math.round(Number(d.total) - Number(d.paidAmount));
    const b = agingBuckets(d.dueDate, today);
    supplierAging.set(b, (supplierAging.get(b) ?? 0) + remaining);
    const daysLate = d.dueDate ? Math.max(0, Math.floor((today.getTime() - d.dueDate.getTime()) / 86400_000)) : 0;
    topDebts.push({ kind: "fournisseur", ref: d.reference, name: d.supplier.name, agency: agencyCode.get(d.agencyId) ?? "?", remaining, due: d.dueDate, daysLate });
  }
  topDebts.sort((a, b) => b.remaining - a.remaining);

  // Encours par client vs plafond de crédit.
  const openByCustomer = new Map<string, { name: string; open: number; limit: number }>();
  for (const d of openInvoices) {
    const e = openByCustomer.get(d.customerId) ?? { name: d.customer.name, open: 0, limit: Number(d.customer.creditLimit ?? 0) };
    e.open += Number(d.total) - Number(d.paidAmount);
    openByCustomer.set(d.customerId, e);
  }
  const creditExceeded = [...openByCustomer.entries()]
    .map(([id, v]) => ({ id, name: v.name, open: Math.round(v.open), limit: v.limit }))
    .filter((c) => c.limit > 0 && c.open > c.limit)
    .sort((a, b) => b.open - b.limit - (a.open - a.limit));

  const totalClient = [...clientAging.values()].reduce((a, b) => a + b, 0);
  const totalSupplier = [...supplierAging.values()].reduce((a, b) => a + b, 0);

  return {
    clientAging: BUCKETS.map((b) => ({ bucket: b, amount: clientAging.get(b) ?? 0, share: totalClient > 0 ? Math.round(((clientAging.get(b) ?? 0) / totalClient) * 100) : 0 })),
    supplierAging: BUCKETS.map((b) => ({ bucket: b, amount: supplierAging.get(b) ?? 0, share: totalSupplier > 0 ? Math.round(((supplierAging.get(b) ?? 0) / totalSupplier) * 100) : 0 })),
    totals: { clients: Math.round(totalClient), suppliers: Math.round(totalSupplier) },
    topDebts: topDebts.slice(0, 15),
    creditExceeded,
  };
}

// ─── Stocks ─────────────────────────────────────────────────────────────────

export async function directionStocks(companyId: string, agencyIds: string[]) {
  const scope = { in: agencyIds };
  const dormantSince = new Date(Date.now() - 90 * 86400_000);

  const [levels, transfers, lastInventories] = await Promise.all([
    prisma.stockLevel.findMany({
      where: { agencyId: scope, item: { type: "PRODUCT" } },
      include: {
        item: { select: { id: true, name: true, sku: true, purchasePrice: true, minStock: true, salePrice: true } },
        agency: { select: { code: true, name: true } },
      },
    }),
    prisma.stockTransfer.findMany({
      where: { companyId, status: "SHIPPED", OR: [{ sourceId: scope }, { targetId: scope }] },
      include: {
        source: { select: { code: true, name: true } },
        target: { select: { code: true, name: true } },
        lines: { select: { quantity: true } },
      },
      orderBy: { createdAt: "desc" }, take: 20,
    }),
    prisma.stockInventory.findMany({
      where: { companyId, status: "VALIDATED", agencyId: scope },
      include: { agency: { select: { code: true } }, lines: { select: { countedQty: true, theoreticalQty: true } } },
      orderBy: { validatedAt: "desc" }, take: 5,
    }),
  ]);

  // Dernier mouvement par article+agence pour détecter le stock dormant.
  // Agrégat exact (pas de troncature) : dernier mouvement par agence+article.
  const movements = await prisma.stockMovement.groupBy({
    by: ["agencyId", "itemId"],
    where: { companyId, agencyId: scope },
    _max: { createdAt: true },
  });
  const lastMove = new Map<string, Date>();
  for (const m of movements) {
    if (m._max.createdAt) lastMove.set(`${m.agencyId}:${m.itemId}`, m._max.createdAt);
  }

  const ruptures: { item: string; sku: string; agency: string }[] = [];
  const dormant: { item: string; sku: string; agency: string; qty: number; value: number; lastMove: string | null }[] = [];
  let totalValue = 0;
  const byAgency = new Map<string, { code: string; name: string; value: number; qty: number }>();

  for (const l of levels) {
    const qty = Number(l.quantity);
    const value = qty * Number(l.item.purchasePrice);
    totalValue += value;
    const ag = byAgency.get(l.agencyId) ?? { code: l.agency.code, name: l.agency.name, value: 0, qty: 0 };
    ag.value += value; ag.qty += qty;
    byAgency.set(l.agencyId, ag);
    if (qty <= 0) ruptures.push({ item: l.item.name, sku: l.item.sku, agency: l.agency.code });
    const lm = lastMove.get(`${l.agencyId}:${l.item.id}`);
    if (qty > 0 && (!lm || lm < dormantSince)) {
      dormant.push({
        item: l.item.name, sku: l.item.sku, agency: l.agency.code,
        qty, value: Math.round(value), lastMove: lm ? lm.toISOString().slice(0, 10) : null,
      });
    }
  }
  dormant.sort((a, b) => b.value - a.value);

  const inventoryVariances = lastInventories.map((inv) => {
    const diff = inv.lines.reduce((s, l) => s + (Number(l.countedQty) - Number(l.theoreticalQty)), 0);
    return { ref: inv.reference, agency: inv.agency.code, lines: inv.lines.length, variance: Math.round(diff * 100) / 100, at: inv.validatedAt?.toISOString().slice(0, 10) ?? "" };
  });

  return {
    totalValue: Math.round(totalValue),
    byAgency: [...byAgency.values()].map((a) => ({ ...a, value: Math.round(a.value), qty: Math.round(a.qty * 100) / 100 })).sort((a, b) => b.value - a.value),
    ruptures: ruptures.slice(0, 30),
    dormantCount: dormant.length,
    dormant: dormant.slice(0, 15),
    transfersInTransit: transfers.map((t) => ({
      ref: t.reference, route: `${t.source.code} → ${t.target.code}`,
      lines: t.lines.length, qty: t.lines.reduce((s, l) => s + Number(l.quantity), 0),
      shippedAt: t.createdAt.toISOString().slice(0, 10),
    })),
    inventoryVariances,
  };
}

// ─── Alertes (PROMPT C §7) ──────────────────────────────────────────────────

export const ALERT_RULE_CODES = [
  { code: "TREASURY_LOW", label: "Trésorerie sous le seuil", hasThreshold: true, unit: "FCFA" },
  { code: "CASH_VARIANCE", label: "Écart de caisse anormal", hasThreshold: true, unit: "%" },
  { code: "STOCK_RUPTURE", label: "Rupture de stock", hasThreshold: false, unit: null },
  { code: "INVOICE_OVERDUE", label: "Facture client en retard", hasThreshold: true, unit: "jours" },
] as const;

export type AlertRuleCode = (typeof ALERT_RULE_CODES)[number]["code"];

export async function listAlertRules(companyId: string) {
  const rules = await prisma.alertRule.findMany({ where: { companyId } });
  const byCode = new Map(rules.map((r) => [r.code, r]));
  return ALERT_RULE_CODES.map((c) => {
    const r = byCode.get(c.code);
    return {
      code: c.code, label: c.label, hasThreshold: c.hasThreshold, unit: c.unit,
      enabled: r?.enabled ?? false,
      threshold: r?.threshold != null ? Number(r.threshold) : null,
      overdueDays: r?.overdueDays ?? 30,
      severity: r?.severity ?? "WARNING",
      audience: r?.audience ?? "",
    };
  });
}

export async function saveAlertRule(
  companyId: string,
  input: { code: string; enabled: boolean; threshold?: number | null; overdueDays?: number; severity?: string; audience?: string },
) {
  if (!ALERT_RULE_CODES.some((c) => c.code === input.code)) throw new Error("Règle inconnue.");
  const severity = ["INFO", "WARNING", "CRITICAL"].includes(input.severity ?? "") ? input.severity! : "WARNING";
  await prisma.alertRule.upsert({
    where: { companyId_code: { companyId, code: input.code } },
    update: {
      enabled: input.enabled,
      threshold: input.threshold ?? null,
      overdueDays: Math.max(0, Math.round(input.overdueDays ?? 30)),
      severity, audience: input.audience?.trim() ?? "",
    },
    create: {
      companyId, code: input.code, enabled: input.enabled,
      threshold: input.threshold ?? null,
      overdueDays: Math.max(0, Math.round(input.overdueDays ?? 30)),
      severity, audience: input.audience?.trim() ?? "",
    },
  });
}

/** Évalue les règles actives sur les données réelles du périmètre. */
export async function evaluateDirectionAlerts(companyId: string, agencyIds: string[]) {
  const rules = (await prisma.alertRule.findMany({ where: { companyId, enabled: true } }));
  if (!rules.length) return [];
  const scope = { in: agencyIds };
  const today = new Date();
  const alerts: { code: string; label: string; severity: string; message: string; count?: number }[] = [];

  for (const rule of rules) {
    const threshold = rule.threshold != null ? Number(rule.threshold) : null;
    switch (rule.code as AlertRuleCode) {
      case "TREASURY_LOW": {
        if (threshold == null) break;
        const bank = await prisma.bankAccount.aggregate({
          where: { companyId, isActive: true, OR: [{ agencyId: null }, { agencyId: scope }] },
          _sum: { balance: true },
        });
        const balance = Number(bank._sum.balance ?? 0);
        if (balance < threshold) {
          alerts.push({ code: rule.code, label: "Trésorerie sous le seuil", severity: rule.severity, message: `Trésorerie ${Math.round(balance).toLocaleString("fr-FR")} FCFA < seuil ${threshold.toLocaleString("fr-FR")} FCFA.` });
        }
        break;
      }
      case "CASH_VARIANCE": {
        if (threshold == null) break;
        const sessions = await prisma.cashSession.findMany({
          where: { status: "CLOSED", register: { agencyId: scope }, closedAt: { gte: new Date(Date.now() - 7 * 86400_000) } },
          select: { variance: true, register: { select: { name: true } } },
        });
        const bad = sessions.filter((s) => s.variance != null && Math.abs(Number(s.variance)) > threshold);
        if (bad.length) {
          alerts.push({ code: rule.code, label: "Écart de caisse anormal", severity: rule.severity, message: `${bad.length} clôture(s) de caisse avec écart > ${threshold} FCFA cette semaine.`, count: bad.length });
        }
        break;
      }
      case "STOCK_RUPTURE": {
        const ruptures = await prisma.stockLevel.count({ where: { agencyId: scope, quantity: { lte: 0 }, item: { type: "PRODUCT" } } });
        if (ruptures > 0) {
          alerts.push({ code: rule.code, label: "Rupture de stock", severity: rule.severity, message: `${ruptures} ligne(s) de stock en rupture ou négatives.`, count: ruptures });
        }
        break;
      }
      case "INVOICE_OVERDUE": {
        const limit = new Date(today.getTime() - rule.overdueDays * 86400_000);
        const late = await prisma.salesDocument.count({
          where: { companyId, type: DocType.INVOICE, status: { in: [...OPEN_INVOICE] }, agencyId: scope, dueDate: { lt: limit } },
        });
        if (late > 0) {
          alerts.push({ code: rule.code, label: "Facture client en retard", severity: rule.severity, message: `${late} facture(s) client impayée(s) depuis plus de ${rule.overdueDays} jour(s).`, count: late });
        }
        break;
      }
    }
  }
  const order = { CRITICAL: 0, WARNING: 1, INFO: 2 };
  return alerts.sort((a, b) => (order[a.severity as keyof typeof order] ?? 3) - (order[b.severity as keyof typeof order] ?? 3));
}

async function countAlerts(companyId: string, agencyIds: string[]) {
  const alerts = await evaluateDirectionAlerts(companyId, agencyIds);
  return alerts.length;
}
