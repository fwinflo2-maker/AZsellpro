// Performance des équipes (espace Direction générale).
// Indicateurs par collaborateur sur la période, bornés aux agences autorisées :
// CA HT facturé net des avoirs (SYSCOHADA : comptes 70x − 709), nombre de
// factures, panier moyen, devis et taux de transformation, encaissements,
// activité tracée (journal d'audit) et dernière connexion.

import { DocStatus, DocType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { resolvePeriod } from "@/lib/supervision";
import { getAvatars } from "@/lib/user-avatar";
import { hiddenUser } from "@/lib/principal-admin";

export interface TeamMemberPerf {
  id: string;
  name: string;
  role: string;
  agency: string;
  active: boolean;
  avatar: string | null;
  lastLoginAt: string | null;
  revenue: number;
  invoices: number;
  avgBasket: number;
  quotes: number;
  quotesConverted: number;
  conversionRate: number | null;
  collected: number;
  actions: number;
  rank: number;
  category: PerfCategory;
  /** Caisse : sessions ouvertes, écart cumulé (valeur absolue), sessions avec écart, mouvements. */
  cashSessions: number;
  cashVariance: number;
  cashVarianceSessions: number;
  cashIn: number;
  cashOut: number;
  /** Stock : mouvements saisis dont ajustements / inventaires. */
  stockMoves: number;
  stockAdjustments: number;
  /** Comptabilité : écritures saisies. */
  journalEntries: number;
}

export type PerfCategory = "direction" | "ventes" | "caisse" | "stock" | "achats" | "compta" | "autre";

export const PERF_CATEGORIES: { key: PerfCategory; label: string }[] = [
  { key: "ventes", label: "Commerciaux" },
  { key: "caisse", label: "Caissiers" },
  { key: "stock", label: "Stock" },
  { key: "achats", label: "Acheteurs" },
  { key: "compta", label: "Comptabilité & trésorerie" },
  { key: "direction", label: "Direction & contrôle" },
  { key: "autre", label: "Autres" },
];

/** Famille métier d'un profil, d'après son nom. */
export function perfCategory(roleName: string): PerfCategory {
  const r = roleName.toLowerCase();
  if (/caiss/.test(r)) return "caisse";
  if (/stock|magasin/.test(r)) return "stock";
  if (/achet/.test(r)) return "achats";
  if (/compta|tr[ée]sor/.test(r)) return "compta";
  if (/commerc|vend/.test(r)) return "ventes";
  if (/direct|admin|coordin|assist|audit|contr[ôo]l|responsable/.test(r)) return "direction";
  return "autre";
}

const POSTED = [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID, DocStatus.PAID];
const n = (v: unknown) => Number(v ?? 0);

export async function teamPerformance(companyId: string, agencyIds: string[], periodKey?: string | null, agencyFilter?: string | null) {
  const period = resolvePeriod(periodKey);
  const scopeIds = agencyFilter && agencyIds.includes(agencyFilter) ? [agencyFilter] : agencyIds;
  const range = { gte: period.from, lt: period.to };

  const users = await prisma.user.findMany({
    where: {
      companyId,
      ...hiddenUser,
      OR: [
        { agencies: { some: { agencyId: { in: scopeIds } } } },
        ...(agencyFilter ? [] : [{ agencies: { none: {} } }]),
      ],
    },
    select: {
      id: true, name: true, isActive: true, lastLoginAt: true,
      role: { select: { name: true } },
      agencies: { select: { agency: { select: { code: true, name: true } } } },
    },
    orderBy: { name: "asc" },
  });
  const ids = users.map((u) => u.id);

  const docWhere = { companyId, agencyId: { in: scopeIds }, createdById: { in: ids }, issueDate: range };
  const [invoiceAgg, creditAgg, quotes, payments, actions, avatars, sessions, cashMoves, stockMoves, journals] = await Promise.all([
    prisma.salesDocument.groupBy({
      by: ["createdById"], where: { ...docWhere, type: DocType.INVOICE, status: { in: POSTED } },
      _sum: { subtotal: true }, _count: { _all: true },
    }),
    prisma.salesDocument.groupBy({
      by: ["createdById"], where: { ...docWhere, type: DocType.CREDIT_NOTE, status: { in: POSTED } },
      _sum: { subtotal: true },
    }),
    prisma.salesDocument.findMany({
      where: { ...docWhere, type: DocType.QUOTE },
      select: { id: true, createdById: true },
    }),
    prisma.customerPayment.groupBy({
      by: ["createdById"], where: { companyId, agencyId: { in: scopeIds }, createdById: { in: ids }, paidAt: range },
      _sum: { amount: true },
    }),
    prisma.auditLog.groupBy({
      by: ["userId"], where: { companyId, userId: { in: ids }, createdAt: range },
      _count: { _all: true },
    }),
    getAvatars(companyId, ids),
    prisma.cashSession.findMany({
      where: { openedById: { in: ids }, openedAt: range, register: { agencyId: { in: scopeIds } } },
      select: { openedById: true, variance: true },
    }),
    prisma.cashMovement.groupBy({
      by: ["createdById", "direction"],
      where: { createdById: { in: ids }, createdAt: range, session: { register: { agencyId: { in: scopeIds } } } },
      _sum: { amount: true },
    }),
    prisma.stockMovement.groupBy({
      by: ["createdById", "reason"],
      where: { companyId, agencyId: { in: scopeIds }, createdById: { in: ids }, createdAt: range },
      _count: { _all: true },
    }),
    prisma.journalEntry.groupBy({
      by: ["createdById"], where: { companyId, createdById: { in: ids }, createdAt: range },
      _count: { _all: true },
    }),
  ]);

  const sess = new Map<string, { n: number; variance: number; withVariance: number }>();
  for (const x of sessions) {
    const c = sess.get(x.openedById) ?? { n: 0, variance: 0, withVariance: 0 };
    c.n++;
    const v = Math.abs(n(x.variance));
    c.variance += v;
    if (v > 0) c.withVariance++;
    sess.set(x.openedById, c);
  }
  const cashIO = new Map<string, { in: number; out: number }>();
  for (const x of cashMoves) {
    if (!x.createdById) continue;
    const c = cashIO.get(x.createdById) ?? { in: 0, out: 0 };
    if (x.direction === "OUT") c.out += n(x._sum.amount); else c.in += n(x._sum.amount);
    cashIO.set(x.createdById, c);
  }
  const stk = new Map<string, { moves: number; adjustments: number }>();
  for (const x of stockMoves) {
    if (!x.createdById) continue;
    const c = stk.get(x.createdById) ?? { moves: 0, adjustments: 0 };
    c.moves += x._count._all;
    if (x.reason === "adjustment" || x.reason === "inventory") c.adjustments += x._count._all;
    stk.set(x.createdById, c);
  }
  const jr = new Map(journals.map((g) => [g.createdById, g._count._all]));

  const converted = quotes.length
    ? await prisma.salesDocument.findMany({
        where: { companyId, parentId: { in: quotes.map((q) => q.id) } },
        select: { parentId: true },
        distinct: ["parentId"],
      })
    : [];
  const convertedSet = new Set(converted.map((c) => c.parentId));

  const inv = new Map(invoiceAgg.map((g) => [g.createdById, g]));
  const cn = new Map(creditAgg.map((g) => [g.createdById, g]));
  const pay = new Map(payments.map((g) => [g.createdById, n(g._sum.amount)]));
  const act = new Map(actions.map((g) => [g.userId, g._count._all]));
  const quoteCount = new Map<string, { total: number; done: number }>();
  for (const q of quotes) {
    if (!q.createdById) continue;
    const c = quoteCount.get(q.createdById) ?? { total: 0, done: 0 };
    c.total++;
    if (convertedSet.has(q.id)) c.done++;
    quoteCount.set(q.createdById, c);
  }

  const members: TeamMemberPerf[] = users.map((u) => {
    const i = inv.get(u.id);
    const c = cn.get(u.id);
    const revenue = n(i?._sum.subtotal) - n(c?._sum.subtotal);
    const invoices = i?._count._all ?? 0;
    const q = quoteCount.get(u.id) ?? { total: 0, done: 0 };
    return {
      id: u.id,
      name: u.name,
      role: u.role.name,
      agency: u.agencies.map((a) => a.agency.code).join(", ") || "Siège",
      active: u.isActive,
      avatar: avatars.get(u.id) ?? null,
      lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
      revenue,
      invoices,
      avgBasket: invoices ? revenue / invoices : 0,
      quotes: q.total,
      quotesConverted: q.done,
      conversionRate: q.total ? Math.round((q.done / q.total) * 100) : null,
      collected: pay.get(u.id) ?? 0,
      actions: act.get(u.id) ?? 0,
      rank: 0,
      category: perfCategory(u.role.name),
      cashSessions: sess.get(u.id)?.n ?? 0,
      cashVariance: sess.get(u.id)?.variance ?? 0,
      cashVarianceSessions: sess.get(u.id)?.withVariance ?? 0,
      cashIn: cashIO.get(u.id)?.in ?? 0,
      cashOut: cashIO.get(u.id)?.out ?? 0,
      stockMoves: stk.get(u.id)?.moves ?? 0,
      stockAdjustments: stk.get(u.id)?.adjustments ?? 0,
      journalEntries: jr.get(u.id) ?? 0,
    };
  });

  members.sort((a, b) => b.revenue - a.revenue || b.collected - a.collected || b.actions - a.actions);
  members.forEach((m, k) => { m.rank = k + 1; });

  // Totaux de l'entreprise : toutes les pièces du périmètre, y compris celles de
  // l'administrateur principal (masqué de la liste) — sinon ses ventes et ses
  // encaissements disparaissaient des totaux.
  const allWhere = { companyId, agencyId: { in: scopeIds }, issueDate: range };
  const [allInv, allCn, allPay] = await Promise.all([
    prisma.salesDocument.aggregate({ where: { ...allWhere, type: DocType.INVOICE, status: { in: POSTED } }, _sum: { subtotal: true }, _count: { _all: true } }),
    prisma.salesDocument.aggregate({ where: { ...allWhere, type: DocType.CREDIT_NOTE, status: { in: POSTED } }, _sum: { subtotal: true } }),
    prisma.customerPayment.aggregate({ where: { companyId, agencyId: { in: scopeIds }, paidAt: range }, _sum: { amount: true } }),
  ]);
  const totals = {
    revenue: n(allInv._sum.subtotal) - n(allCn._sum.subtotal),
    invoices: allInv._count._all,
    collected: n(allPay._sum.amount),
    actions: members.reduce((t, m) => t + m.actions, 0),
  };
  const activeSellers = members.filter((m) => m.invoices > 0).length;

  const byCategory = PERF_CATEGORIES.map((c) => {
    const list = members.filter((m) => m.category === c.key);
    return {
      ...c,
      count: list.length,
      revenue: list.reduce((t, m) => t + m.revenue, 0),
      collected: list.reduce((t, m) => t + m.collected, 0),
      cashVariance: list.reduce((t, m) => t + m.cashVariance, 0),
      actions: list.reduce((t, m) => t + m.actions, 0),
    };
  }).filter((c) => c.count > 0);

  return { period, members, totals, activeSellers, byCategory };
}
