// Journal de gestion & statistiques : rapport ventes / achats, dépenses,
// brouillard de caisse, crédits clients et fournisseurs, registres (ventes,
// achats, TVA), répartitions (modes de paiement, articles, clients, vendeurs).
// Toutes les données sont lues en base, bornées au périmètre d'agences.

import { DocType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  POSTED_SALES_STATUSES, lastMonths, monthKey, monthlyNetRevenue, monthlyPurchasesHt,
  netRevenueByAgency, purchasesHt, salesMetrics, type DateRange,
} from "@/lib/sales-metrics";
import { syncStockVariation } from "@/lib/stock-accounting";

const num = (v: unknown) => Number(v ?? 0);
const round = (v: number) => Math.round(v);
const ratio = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);

// ─── Période ────────────────────────────────────────────────────────────────

export interface StatsPeriod { key: string; from: Date; to: Date; label: string }

export const PERIOD_CHOICES = [
  ["today", "Aujourd'hui"], ["week", "7 jours"], ["month", "Mois"], ["quarter", "Trimestre"], ["year", "Année"],
] as const;

function parseDay(v: string | null | undefined): Date | null {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function statsPeriod(key: string | null, du?: string | null, au?: string | null): StatsPeriod {
  const fmt = (d: Date) => d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });
  const from = parseDay(du), to = parseDay(au);
  if (from && to && to >= from) {
    const end = new Date(to); end.setDate(end.getDate() + 1);
    return { key: "custom", from, to: end, label: `du ${fmt(from)} au ${fmt(to)}` };
  }
  const now = new Date();
  const y = now.getFullYear(), m = now.getMonth(), d = now.getDate();
  switch (key) {
    case "today": return { key, from: new Date(y, m, d), to: new Date(y, m, d + 1), label: `journée du ${fmt(now)}` };
    case "week": return { key, from: new Date(y, m, d - 6), to: new Date(y, m, d + 1), label: "7 derniers jours" };
    case "quarter": return { key, from: new Date(y, Math.floor(m / 3) * 3, 1), to: new Date(y, m + 1, 1), label: `T${Math.floor(m / 3) + 1} ${y}` };
    case "year": return { key, from: new Date(y, 0, 1), to: new Date(y + 1, 0, 1), label: `exercice ${y}` };
    default: return { key: "month", from: new Date(y, m, 1), to: new Date(y, m + 1, 1), label: now.toLocaleDateString("fr-FR", { month: "long", year: "numeric" }) };
  }
}

// ─── Libellés SYSCOHADA des charges (classe 6) ──────────────────────────────

const CHARGE_GROUPS: Record<string, string> = {
  "60": "Achats et variations de stocks",
  "61": "Transports",
  "62": "Services extérieurs A (loyers, entretien, assurances…)",
  "63": "Services extérieurs B (honoraires, publicité, télécom, frais bancaires…)",
  "64": "Impôts et taxes",
  "65": "Autres charges",
  "66": "Charges de personnel",
  "67": "Frais financiers et charges assimilées",
  "68": "Dotations aux amortissements",
  "69": "Dotations aux provisions",
};

const METHOD_LABEL: Record<string, string> = {
  cash: "Espèces", bank: "Virement / banque", mobile_money: "Mobile money", check: "Chèque", card: "Carte",
};
export const methodLabel = (m: string | null | undefined) => (m ? METHOD_LABEL[m] ?? m : "—");

// ─── Calcul ─────────────────────────────────────────────────────────────────

export async function managementStats(companyId: string, agencyIds: string[], period: StatsPeriod, opts: { margins: boolean; allAgencies?: boolean }) {
  await syncStockVariation(companyId);
  const range: DateRange = { gte: period.from, lt: period.to };
  const agencyIn = { in: agencyIds };
  // Écritures comptables : en vue « toutes agences », on inclut aussi les lignes sans agence (frais de siège…).
  const lineScope = opts.allAgencies ? { OR: [{ agencyId: agencyIn }, { agencyId: null }] } : { agencyId: agencyIn };
  const months = lastMonths(12, new Date(period.to.getTime() - 1));
  const yearRange: DateRange = { gte: months[0].from, lt: new Date(months[11].from.getFullYear(), months[11].from.getMonth() + 1, 1) };

  const [
    revenue, purchases, metrics, monthlySales, monthlyPurch, chargeLines, monthlyChargeLines,
    customerPayments, supplierPayments, salesRegister, purchaseRegister, vatDeductible,
    openInvoices, openSupplierInvoices, cashMovements, cashSessions, agencies,
  ] = await Promise.all([
    netRevenueByAgency(companyId, agencyIds, range),
    purchasesHt(companyId, agencyIds, range),
    salesMetrics(companyId, agencyIds, range),
    monthlyNetRevenue(companyId, agencyIds, yearRange),
    monthlyPurchasesHt(companyId, agencyIds, yearRange),
    // Dépenses : comptes de charges (classe 6) hors achats de marchandises / variations.
    prisma.journalEntryLine.findMany({
      where: { entry: { companyId, entryDate: range }, ...lineScope, account: { code: { startsWith: "6" } } },
      select: {
        debit: true, credit: true, agencyId: true,
        account: { select: { code: true, label: true } },
        entry: { select: { entryDate: true, reference: true, label: true, journal: { select: { code: true } } } },
      },
      orderBy: { entry: { entryDate: "desc" } },
      take: 5000,
    }),
    prisma.journalEntryLine.findMany({
      where: {
        entry: { companyId, entryDate: yearRange }, ...lineScope,
        account: { code: { startsWith: "6" }, NOT: { code: { startsWith: "60" } } },
      },
      select: { debit: true, credit: true, entry: { select: { entryDate: true } } },
    }),
    prisma.customerPayment.findMany({
      where: { companyId, agencyId: agencyIn, paidAt: range },
      select: { amount: true, method: true },
    }),
    prisma.supplierPayment.findMany({
      where: { companyId, agencyId: agencyIn, paidAt: range },
      select: { amount: true, method: true },
    }),
    prisma.salesDocument.findMany({
      where: { companyId, agencyId: agencyIn, type: { in: [DocType.INVOICE, DocType.CREDIT_NOTE] }, status: { in: [...POSTED_SALES_STATUSES] }, issueDate: range },
      select: {
        id: true, reference: true, type: true, issueDate: true, subtotal: true, taxTotal: true, total: true, paidAmount: true,
        paymentMethod: true, createdById: true, customerId: true, discount: true,
        customer: { select: { name: true } }, agency: { select: { code: true } },
        creator: { select: { name: true } },
      },
      orderBy: [{ issueDate: "asc" }, { reference: "asc" }],
    }),
    prisma.supplierInvoice.findMany({
      where: { companyId, agencyId: agencyIn, invoiceDate: range },
      select: { id: true, reference: true, invoiceDate: true, dueDate: true, total: true, paidAmount: true, status: true, supplier: { select: { name: true } } },
      orderBy: [{ invoiceDate: "asc" }, { reference: "asc" }],
    }),
    prisma.journalEntryLine.aggregate({
      where: { entry: { companyId, entryDate: range }, ...lineScope, account: { code: { startsWith: "445" } } },
      _sum: { debit: true, credit: true },
    }),
    prisma.salesDocument.findMany({
      where: { companyId, agencyId: agencyIn, type: DocType.INVOICE, status: { in: ["VALIDATED", "PARTIALLY_PAID"] } },
      select: { total: true, paidAmount: true, issueDate: true, dueDate: true, customerId: true, customer: { select: { name: true, phone: true, creditLimit: true, paymentTermsDays: true } } },
    }),
    prisma.supplierInvoice.findMany({
      where: { companyId, agencyId: agencyIn, status: { in: ["UNPAID", "PARTIAL"] } },
      select: { total: true, paidAmount: true, invoiceDate: true, dueDate: true, supplierId: true, supplier: { select: { name: true } } },
    }),
    prisma.cashMovement.findMany({
      where: { createdAt: range, session: { register: { agencyId: agencyIn } } },
      select: {
        id: true, direction: true, amount: true, reason: true, reference: true, createdAt: true, createdById: true,
        session: { select: { id: true, register: { select: { code: true, name: true } } } },
      },
      orderBy: { createdAt: "asc" },
      take: 3000,
    }),
    prisma.cashSession.findMany({
      where: { openedAt: range, register: { agencyId: agencyIn } },
      select: {
        id: true, openedAt: true, closedAt: true, openingAmount: true, closingAmount: true, theoreticalAmount: true, variance: true, status: true, openedById: true,
        register: { select: { code: true, name: true } },
      },
      orderBy: { openedAt: "asc" },
    }),
    prisma.agency.findMany({ where: { id: agencyIn }, select: { id: true, code: true, name: true } }),
  ]);

  const agencyCode = new Map(agencies.map((a) => [a.id, a.code]));

  // ── Synthèse ──
  const caHt = revenue.total;
  const collected = customerPayments.reduce((s, p) => s + num(p.amount), 0);
  const paidOut = supplierPayments.reduce((s, p) => s + num(p.amount), 0);
  let expensesTotal = 0;
  const groups = new Map<string, number>();
  const byAccount = new Map<string, { code: string; label: string; amount: number }>();
  const expenseList: { date: Date; reference: string | null; label: string; account: string; accountLabel: string; agency: string; amount: number }[] = [];
  for (const l of chargeLines) {
    const v = num(l.debit) - num(l.credit);
    const code = l.account.code;
    const g = code.slice(0, 2);
    groups.set(g, (groups.get(g) ?? 0) + v);
    if (g === "60") continue; // achats suivis séparément
    expensesTotal += v;
    const acc = byAccount.get(code) ?? { code, label: l.account.label, amount: 0 };
    acc.amount += v;
    byAccount.set(code, acc);
    if (v !== 0 && expenseList.length < 500) {
      expenseList.push({
        date: l.entry.entryDate, reference: l.entry.reference, label: l.entry.label, account: code,
        accountLabel: l.account.label, agency: l.agencyId ? agencyCode.get(l.agencyId) ?? "" : "", amount: v,
      });
    }
  }
  const chargeGroups = [...groups.entries()]
    .map(([g, amount]) => ({ code: g, label: CHARGE_GROUPS[g] ?? `Comptes ${g}`, amount: round(amount) }))
    .filter((g) => g.amount !== 0)
    .sort((a, b) => a.code.localeCompare(b.code));
  const totalCharges = chargeGroups.reduce((s, g) => s + g.amount, 0);

  const invoices = salesRegister.filter((d) => d.type === DocType.INVOICE);
  const credits = salesRegister.filter((d) => d.type === DocType.CREDIT_NOTE);
  const sign = (t: DocType) => (t === DocType.CREDIT_NOTE ? -1 : 1);
  const vatCollected = salesRegister.reduce((s, d) => s + sign(d.type) * (num(d.total) - num(d.subtotal)), 0);
  const vatDeduct = num(vatDeductible._sum.debit) - num(vatDeductible._sum.credit);
  const ttcSales = salesRegister.reduce((s, d) => s + sign(d.type) * num(d.total), 0);

  const summary = {
    caHt: round(caHt),
    caTtc: round(ttcSales),
    invoiceCount: revenue.invoiceCount,
    creditNoteCount: credits.length,
    creditNotesHt: round(credits.reduce((s, d) => s + num(d.subtotal), 0)),
    avgBasket: revenue.invoiceCount ? round(invoices.reduce((s, d) => s + num(d.subtotal), 0) / revenue.invoiceCount) : 0,
    purchasesHt: round(purchases),
    purchaseToSalesRatio: ratio(purchases, caHt),
    salesToPurchasesCoverage: purchases > 0 ? Math.round((caHt / purchases) * 100) / 100 : null,
    marge: opts.margins ? round(metrics.marge) : null,
    margeRate: opts.margins ? ratio(metrics.marge, metrics.ca) : null,
    expensesTotal: round(expensesTotal),
    expensesToSalesRatio: ratio(expensesTotal, caHt),
    totalCharges: round(totalCharges),
    // Solde de gestion simplifié : CA HT − achats HT − autres charges (avant variation de stock).
    operatingBalance: round(caHt - purchases - expensesTotal),
    collected: round(collected),
    collectionRate: ratio(collected, ttcSales),
    supplierPaid: round(paidOut),
    netCashFlow: round(collected - paidOut),
  };

  // ── Évolution mensuelle (12 mois) ──
  const monthlyCharges = new Map<string, number>();
  for (const l of monthlyChargeLines) {
    const k = monthKey(l.entry.entryDate);
    monthlyCharges.set(k, (monthlyCharges.get(k) ?? 0) + num(l.debit) - num(l.credit));
  }
  const monthly = months.map((m) => {
    const ventes = monthlySales.get(m.key) ?? 0;
    const achats = monthlyPurch.get(m.key) ?? 0;
    const depenses = monthlyCharges.get(m.key) ?? 0;
    return {
      key: m.key,
      label: m.from.toLocaleDateString("fr-FR", { month: "short", year: "2-digit" }),
      ventes: round(ventes), achats: round(achats), depenses: round(depenses),
      ratio: ratio(achats, ventes), solde: round(ventes - achats - depenses),
    };
  });

  // ── Brouillard de caisse ──
  const sessionOpening = new Map(cashSessions.map((s) => [s.id, num(s.openingAmount)]));
  const running = new Map<string, number>();
  const userIds = new Set<string>();
  for (const s of cashSessions) userIds.add(s.openedById);
  for (const m of cashMovements) if (m.createdById) userIds.add(m.createdById);
  for (const d of salesRegister) if (d.createdById) userIds.add(d.createdById);
  const users = userIds.size
    ? await prisma.user.findMany({ where: { id: { in: [...userIds] } }, select: { id: true, name: true } })
    : [];
  const userName = new Map(users.map((u) => [u.id, u.name]));

  const cashBook = cashMovements.map((m) => {
    const sid = m.session.id;
    if (!running.has(sid)) running.set(sid, sessionOpening.get(sid) ?? 0);
    const amt = num(m.amount);
    const bal = running.get(sid)! + (m.direction === "IN" ? amt : -amt);
    running.set(sid, bal);
    return {
      id: m.id, at: m.createdAt, register: m.session.register.code,
      label: (() => { const reason = m.reason ?? "Mouvement de caisse"; const ref = (m.reference ?? "").replace(/^(POS|Comptant|Remboursement) /, ""); return ref && !reason.includes(ref) ? `${reason} — ${ref}` : reason; })(),
      reference: m.reference, in: m.direction === "IN" ? amt : 0, out: m.direction === "OUT" ? amt : 0,
      balance: round(bal), by: m.createdById ? userName.get(m.createdById) ?? "" : "",
    };
  });
  const cashDaysMap = new Map<string, { day: string; in: number; out: number; count: number }>();
  for (const m of cashBook) {
    const k = m.at.toISOString().slice(0, 10);
    const e = cashDaysMap.get(k) ?? { day: k, in: 0, out: 0, count: 0 };
    e.in += m.in; e.out += m.out; e.count += 1;
    cashDaysMap.set(k, e);
  }
  const cashDays = [...cashDaysMap.values()].map((d) => ({ ...d, in: round(d.in), out: round(d.out), net: round(d.in - d.out) }));
  const cashTotals = { in: round(cashBook.reduce((s, m) => s + m.in, 0)), out: round(cashBook.reduce((s, m) => s + m.out, 0)) };
  const sessions = cashSessions.map((s) => ({
    id: s.id, register: `${s.register.code} — ${s.register.name}`, openedAt: s.openedAt, closedAt: s.closedAt,
    cashier: userName.get(s.openedById) ?? "", opening: round(num(s.openingAmount)),
    theoretical: s.theoreticalAmount != null ? round(num(s.theoreticalAmount)) : null,
    counted: s.closingAmount != null ? round(num(s.closingAmount)) : null,
    variance: s.variance != null ? round(num(s.variance)) : null, open: s.status === "OPEN",
  }));

  // ── Crédits clients (balance âgée) ──
  const today = new Date();
  const dayMs = 86_400_000;
  type Aging = { current: number; d30: number; d60: number; d90: number; over90: number };
  const emptyAging = (): Aging => ({ current: 0, d30: 0, d60: 0, d90: 0, over90: 0 });
  const bucket = (a: Aging, due: Date, v: number) => {
    const late = Math.floor((today.getTime() - due.getTime()) / dayMs);
    if (late <= 0) a.current += v; else if (late <= 30) a.d30 += v; else if (late <= 60) a.d60 += v; else if (late <= 90) a.d90 += v; else a.over90 += v;
  };
  const custMap = new Map<string, { id: string; name: string; phone: string | null; limit: number; count: number; due: number; aging: Aging; oldest: Date }>();
  const custAging = emptyAging();
  for (const inv of openInvoices) {
    const rest = num(inv.total) - num(inv.paidAmount);
    if (rest <= 0.5) continue;
    const due = inv.dueDate ?? new Date(inv.issueDate.getTime() + inv.customer.paymentTermsDays * dayMs);
    const e = custMap.get(inv.customerId) ?? { id: inv.customerId, name: inv.customer.name, phone: inv.customer.phone, limit: num(inv.customer.creditLimit), count: 0, due: 0, aging: emptyAging(), oldest: inv.issueDate };
    e.count += 1; e.due += rest;
    if (inv.issueDate < e.oldest) e.oldest = inv.issueDate;
    bucket(e.aging, due, rest);
    bucket(custAging, due, rest);
    custMap.set(inv.customerId, e);
  }
  const customerCredits = [...custMap.values()].sort((a, b) => b.due - a.due);

  const supMap = new Map<string, { name: string; count: number; due: number; overdue: number }>();
  for (const inv of openSupplierInvoices) {
    const rest = num(inv.total) - num(inv.paidAmount);
    if (rest <= 0.5) continue;
    const e = supMap.get(inv.supplierId) ?? { name: inv.supplier.name, count: 0, due: 0, overdue: 0 };
    e.count += 1; e.due += rest;
    if (inv.dueDate && inv.dueDate < today) e.overdue += rest;
    supMap.set(inv.supplierId, e);
  }
  const supplierCredits = [...supMap.values()].sort((a, b) => b.due - a.due);

  // ── Répartitions ──
  const byMethod = new Map<string, number>();
  for (const p of customerPayments) byMethod.set(p.method, (byMethod.get(p.method) ?? 0) + num(p.amount));
  const paymentMethods = [...byMethod.entries()].map(([m, v]) => ({ method: methodLabel(m), amount: round(v), share: ratio(v, collected) ?? 0 })).sort((a, b) => b.amount - a.amount);

  const custSales = new Map<string, { name: string; ca: number; count: number }>();
  const sellerSales = new Map<string, { name: string; ca: number; count: number }>();
  for (const d of salesRegister) {
    const v = sign(d.type) * num(d.subtotal);
    const c = custSales.get(d.customerId) ?? { name: d.customer.name, ca: 0, count: 0 };
    c.ca += v; if (d.type === DocType.INVOICE) c.count += 1;
    custSales.set(d.customerId, c);
    const sk = d.createdById ?? "?";
    const s = sellerSales.get(sk) ?? { name: d.creator?.name ?? "Non attribué", ca: 0, count: 0 };
    s.ca += v; if (d.type === DocType.INVOICE) s.count += 1;
    sellerSales.set(sk, s);
  }
  const topCustomers = [...custSales.values()].sort((a, b) => b.ca - a.ca).slice(0, 10).map((c) => ({ ...c, ca: round(c.ca), share: ratio(c.ca, caHt) ?? 0 }));
  const sellers = [...sellerSales.values()].sort((a, b) => b.ca - a.ca).map((s) => ({ ...s, ca: round(s.ca), share: ratio(s.ca, caHt) ?? 0 }));

  const soldIds = [...metrics.byItem.keys()].filter(Boolean);
  const soldItems = soldIds.length
    ? await prisma.item.findMany({ where: { id: { in: soldIds } }, select: { id: true, name: true, sku: true, category: { select: { name: true } } } })
    : [];
  const nameOf = new Map(soldItems.map((i) => [i.id, `${i.sku} — ${i.name}`]));
  const topItems = [...metrics.byItem.entries()]
    .map(([id, b]) => ({ name: nameOf.get(id) ?? "Ligne libre", qty: Math.round(b.qty * 100) / 100, ca: round(b.ca), marge: opts.margins ? round(b.marge) : null, share: ratio(b.ca, metrics.ca) ?? 0 }))
    .sort((a, b) => b.ca - a.ca)
    .slice(0, 15);
  // Ventes par catégorie d'articles.
  const catOf = new Map(soldItems.map((i) => [i.id, i.category?.name ?? "Sans catégorie"]));
  const catMap = new Map<string, { name: string; ca: number; qty: number; marge: number }>();
  for (const [id, b] of metrics.byItem.entries()) {
    const name = catOf.get(id) ?? "Lignes libres / services";
    const e = catMap.get(name) ?? { name, ca: 0, qty: 0, marge: 0 };
    e.ca += b.ca; e.qty += b.qty; e.marge += b.marge;
    catMap.set(name, e);
  }
  const byCategory = [...catMap.values()].sort((a, b) => b.ca - a.ca)
    .map((c) => ({ name: c.name, ca: round(c.ca), qty: Math.round(c.qty * 100) / 100, marge: opts.margins ? round(c.marge) : null, share: ratio(c.ca, metrics.ca) ?? 0 }));
  const byAgency = [...revenue.byAgency.entries()]
    .map(([id, r]) => ({ code: agencyCode.get(id) ?? "?", name: agencies.find((a) => a.id === id)?.name ?? "", ca: round(r.ca), invoices: r.invoices, share: ratio(r.ca, caHt) ?? 0 }))
    .sort((a, b) => b.ca - a.ca);

  // ── Registres ──
  const salesRows = salesRegister.map((d) => ({
    id: d.id, date: d.issueDate, reference: d.reference, credit: d.type === DocType.CREDIT_NOTE,
    customer: d.customer.name, agency: d.agency.code,
    ht: round(sign(d.type) * num(d.subtotal)), tva: round(sign(d.type) * (num(d.total) - num(d.subtotal))), ttc: round(sign(d.type) * num(d.total)),
    paid: round(num(d.paidAmount)), rest: d.type === DocType.INVOICE ? round(num(d.total) - num(d.paidAmount)) : 0,
    method: methodLabel(d.paymentMethod),
  }));
  const purchaseRows = purchaseRegister.map((p) => ({
    id: p.id, date: p.invoiceDate, reference: p.reference, supplier: p.supplier.name,
    ttc: round(num(p.total)), paid: round(num(p.paidAmount)), rest: round(num(p.total) - num(p.paidAmount)), status: p.status, due: p.dueDate,
  }));

  const extras = await computeExtras({
    companyId, agencyIds, period, range, lineScope, margins: opts.margins, allAgencies: !!opts.allAgencies,
    caHt, purchases, expensesTotal, marge: metrics.marge, groups: new Map(chargeGroups.map((g) => [g.code, g.amount])),
    invoices: invoices.map((d) => ({ date: d.issueDate, ht: num(d.subtotal), discount: num(d.discount) })),
    creditNotesHt: credits.reduce((s, d) => s + num(d.subtotal), 0),
    openInvoices: openInvoices.map((i) => ({ rest: num(i.total) - num(i.paidAmount), due: i.dueDate ?? new Date(i.issueDate.getTime() + i.customer.paymentTermsDays * 86_400_000) })),
    openSupplierInvoices: openSupplierInvoices.map((i) => ({ rest: num(i.total) - num(i.paidAmount), due: i.dueDate ?? i.invoiceDate })),
    receivable: customerCredits.reduce((s, c) => s + c.due, 0),
    payable: supplierCredits.reduce((s, c) => s + c.due, 0),
    purchaseRegister: purchaseRegister.map((p) => ({ supplier: p.supplier.name, ttc: num(p.total) })),
    ttcSales,
  });

  return {
    period,
    summary,
    extras,
    byCategory,
    monthly,
    expenses: {
      total: round(expensesTotal),
      // Dépenses seulement : la classe 60 (achats et coût des marchandises
      // vendues, variation de stock 603) n'est pas une dépense — elle apparaît
      // déjà dans les achats et la marge commerciale.
      groups: chargeGroups.filter((g) => g.code !== "60"),
      byAccount: [...byAccount.values()].map((a) => ({ ...a, amount: round(a.amount), share: ratio(a.amount, expensesTotal) ?? 0 })).sort((a, b) => b.amount - a.amount),
      list: expenseList.map((e) => ({ ...e, amount: round(e.amount) })),
    },
    cash: { book: cashBook, days: cashDays, totals: cashTotals, sessions, truncated: cashMovements.length >= 3000 },
    credits: {
      customerTotal: round(customerCredits.reduce((s, c) => s + c.due, 0)),
      aging: Object.fromEntries(Object.entries(custAging).map(([k, v]) => [k, round(v)])) as Aging,
      customers: customerCredits.map((c) => ({
        ...c, due: round(c.due), overLimit: c.limit > 0 && c.due > c.limit,
        aging: Object.fromEntries(Object.entries(c.aging).map(([k, v]) => [k, round(v)])) as Aging,
      })),
      supplierTotal: round(supplierCredits.reduce((s, c) => s + c.due, 0)),
      suppliers: supplierCredits.map((s) => ({ ...s, due: round(s.due), overdue: round(s.overdue) })),
    },
    registers: {
      sales: salesRows,
      salesTotals: {
        ht: round(salesRows.reduce((s, r) => s + r.ht, 0)), tva: round(salesRows.reduce((s, r) => s + r.tva, 0)),
        ttc: round(salesRows.reduce((s, r) => s + r.ttc, 0)), rest: round(salesRows.reduce((s, r) => s + r.rest, 0)),
      },
      purchases: purchaseRows,
      purchaseTotals: { ttc: round(purchaseRows.reduce((s, r) => s + r.ttc, 0)), paid: round(purchaseRows.reduce((s, r) => s + r.paid, 0)), rest: round(purchaseRows.reduce((s, r) => s + r.rest, 0)) },
      vat: { collected: round(vatCollected), deductible: round(vatDeduct), due: round(vatCollected - vatDeduct) },
    },
    breakdown: { paymentMethods, topCustomers, sellers, topItems, byAgency },
  };
}

export type ManagementStats = Awaited<ReturnType<typeof managementStats>>;

// ─── Indicateurs complémentaires ────────────────────────────────────────────
// N-1, soldes intermédiaires de gestion (SYSCOHADA), ratios de trésorerie
// (DSO, DPO, rotation des stocks, BFR, seuil de rentabilité), ventes
// journalières, alertes de stock, échéancier prévisionnel, fournisseurs,
// qualité des ventes (remises, retours, annulations).

const DAY = 86_400_000;
const WEEKDAYS = ["Dimanche", "Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi"];

interface ExtrasInput {
  companyId: string; agencyIds: string[]; period: StatsPeriod; range: DateRange;
  lineScope: object; margins: boolean; allAgencies: boolean;
  caHt: number; purchases: number; expensesTotal: number; marge: number; groups: Map<string, number>;
  invoices: { date: Date; ht: number; discount: number }[];
  creditNotesHt: number;
  openInvoices: { rest: number; due: Date }[];
  openSupplierInvoices: { rest: number; due: Date }[];
  receivable: number; payable: number;
  purchaseRegister: { supplier: string; ttc: number }[];
  ttcSales: number;
}

async function computeExtras(x: ExtrasInput) {
  const agencyIn = { in: x.agencyIds };
  const shift = (d: Date) => new Date(d.getFullYear() - 1, d.getMonth(), d.getDate());
  const prevRange: DateRange = { gte: shift(x.period.from), lt: shift(x.period.to) };
  const now = new Date();
  const dormantSince = new Date(now.getTime() - 90 * DAY);

  const [prevRevenue, prevPurchases, prevCharges, prevMetrics, levels, recentOut, cancelled, banks] = await Promise.all([
    netRevenueByAgency(x.companyId, x.agencyIds, prevRange),
    purchasesHt(x.companyId, x.agencyIds, prevRange),
    prisma.journalEntryLine.aggregate({
      where: { entry: { companyId: x.companyId, entryDate: prevRange }, ...x.lineScope, account: { code: { startsWith: "6" }, NOT: { code: { startsWith: "60" } } } },
      _sum: { debit: true, credit: true },
    }),
    x.margins ? salesMetrics(x.companyId, x.agencyIds, prevRange) : Promise.resolve(null),
    prisma.stockLevel.findMany({
      where: { agencyId: agencyIn, item: { isActive: true, type: "PRODUCT" } },
      select: { quantity: true, agencyId: true, item: { select: { id: true, sku: true, name: true, minStock: true, purchasePrice: true } }, agency: { select: { code: true } } },
    }),
    prisma.stockMovement.groupBy({ by: ["itemId"], where: { companyId: x.companyId, agencyId: agencyIn, direction: "OUT", createdAt: { gte: dormantSince } }, _count: true }),
    prisma.salesDocument.count({ where: { companyId: x.companyId, agencyId: agencyIn, type: DocType.INVOICE, status: "CANCELLED", issueDate: x.range } }),
    prisma.bankAccount.findMany({
      where: { companyId: x.companyId, isActive: true, ...(x.allAgencies ? { OR: [{ agencyId: agencyIn }, { agencyId: null }] } : { agencyId: agencyIn }) },
      select: { name: true, bankName: true, balance: true },
    }),
  ]);

  // ── Comparaison N-1 ──
  const prevExpenses = num(prevCharges._sum.debit) - num(prevCharges._sum.credit);
  const vs = (cur: number, prev: number) => ({ current: round(cur), previous: round(prev), variation: prev !== 0 ? Math.round(((cur - prev) / Math.abs(prev)) * 1000) / 10 : null });
  const comparison = {
    label: `${x.period.label} comparé à la même période de l'année précédente`,
    rows: [
      { label: "Chiffre d'affaires HT", ...vs(x.caHt, prevRevenue.total) },
      { label: "Nombre de factures", ...vs(x.invoices.length, prevRevenue.invoiceCount) },
      { label: "Achats HT", ...vs(x.purchases, prevPurchases) },
      { label: "Dépenses (hors achats)", ...vs(x.expensesTotal, prevExpenses) },
      ...(x.margins && prevMetrics ? [{ label: "Marge commerciale", ...vs(x.marge, prevMetrics.marge) }] : []),
      { label: "Solde de gestion", ...vs(x.caHt - x.purchases - x.expensesTotal, prevRevenue.total - prevPurchases - prevExpenses) },
    ],
  };

  // ── Soldes intermédiaires de gestion (présentation SYSCOHADA simplifiée) ──
  const g = (k: string) => x.groups.get(k) ?? 0;
  const margeCo = x.margins ? x.marge : x.caHt - x.purchases;
  const va = margeCo - g("61") - g("62") - g("63") - g("64") - g("65");
  const ebe = va - g("66");
  const re = ebe - g("68") - g("69");
  const rf = -g("67");
  const sig = [
    { label: "Chiffre d'affaires HT", value: round(x.caHt), note: "ventes nettes des avoirs" },
    { label: x.margins ? "Marge commerciale" : "Marge brute sur achats", value: round(margeCo), note: x.margins ? "CA − coût d'achat des marchandises vendues" : "CA − achats HT" },
    { label: "Valeur ajoutée", value: round(va), note: "marge − transports, services extérieurs, impôts et taxes, autres charges (61 à 65)" },
    { label: "Excédent brut d'exploitation (EBE)", value: round(ebe), note: "valeur ajoutée − charges de personnel (66)" },
    { label: "Résultat d'exploitation", value: round(re), note: "EBE − dotations aux amortissements et provisions (68, 69)" },
    { label: "Résultat avant impôt (estimé)", value: round(re + rf), note: "résultat d'exploitation − frais financiers (67)" },
  ];

  // ── Stocks ──
  type Lvl = (typeof levels)[number];
  const stockValue = levels.reduce((s, l) => s + Math.max(0, num(l.quantity)) * num(l.item.purchasePrice), 0);
  const perItem = new Map<string, { sku: string; name: string; qty: number; value: number; agencies: string[] }>();
  for (const l of levels) {
    const e = perItem.get(l.item.id) ?? { sku: l.item.sku, name: l.item.name, qty: 0, value: 0, agencies: [] };
    e.qty += num(l.quantity);
    e.value += Math.max(0, num(l.quantity)) * num(l.item.purchasePrice);
    e.agencies.push(l.agency.code);
    perItem.set(l.item.id, e);
  }
  const outOfStock = [...perItem.values()].filter((i) => i.qty <= 0).slice(0, 60).map((i) => ({ sku: i.sku, name: i.name, qty: Math.round(i.qty * 100) / 100 }));
  const belowMin = levels
    .filter((l: Lvl) => num(l.item.minStock) > 0 && num(l.quantity) > 0 && num(l.quantity) < num(l.item.minStock))
    .slice(0, 60)
    .map((l: Lvl) => ({ sku: l.item.sku, name: l.item.name, agency: l.agency.code, qty: Math.round(num(l.quantity) * 100) / 100, min: Math.round(num(l.item.minStock) * 100) / 100 }));
  const moving = new Set(recentOut.map((r) => r.itemId));
  const dormant = [...perItem.entries()]
    .filter(([id, i]) => i.qty > 0 && !moving.has(id))
    .map(([, i]) => ({ sku: i.sku, name: i.name, qty: Math.round(i.qty * 100) / 100, value: round(i.value) }))
    .sort((a, b) => b.value - a.value);
  const dormantValue = dormant.reduce((s, d) => s + d.value, 0);

  // ── Ratios de trésorerie ──
  const elapsedEnd = Math.min(now.getTime(), x.period.to.getTime());
  const days = Math.max(1, Math.round((elapsedEnd - x.period.from.getTime()) / DAY));
  const costOfSales = x.margins ? x.caHt - x.marge : x.purchases;
  const purchasesTtc = x.purchaseRegister.reduce((s, p) => s + p.ttc, 0) || x.purchases;
  const dso = x.ttcSales > 0 ? Math.round((x.receivable / x.ttcSales) * days) : null;
  const dpo = purchasesTtc > 0 ? Math.round((x.payable / purchasesTtc) * days) : null;
  const dio = costOfSales > 0 ? Math.round((stockValue / costOfSales) * days) : null;
  const bfr = stockValue + x.receivable - x.payable;
  const marginRate = x.caHt > 0 ? margeCo / x.caHt : 0;
  const fixedCharges = x.expensesTotal;
  const breakEven = marginRate > 0 ? fixedCharges / marginRate : null;
  const bankTotal = banks.reduce((s, b) => s + num(b.balance), 0);
  const ratios = {
    days,
    dso, dpo, dio,
    cashCycle: dso != null && dio != null && dpo != null ? dio + dso - dpo : null,
    bfr: round(bfr),
    bfrDays: x.caHt > 0 ? Math.round((bfr / x.caHt) * days) : null,
    stockValue: round(stockValue),
    breakEven: breakEven != null ? round(breakEven) : null,
    breakEvenReached: breakEven != null ? x.caHt >= breakEven : null,
    safetyMargin: breakEven != null ? round(x.caHt - breakEven) : null,
    bankTotal: round(bankTotal),
    banks: banks.map((b) => ({ name: b.bankName ? `${b.name} (${b.bankName})` : b.name, balance: round(num(b.balance)) })),
    monthsOfCharges: fixedCharges > 0 ? Math.round((bankTotal / (fixedCharges / days * 30)) * 10) / 10 : null,
  };

  // ── Ventes journalières et par jour de semaine ──
  const dayMap = new Map<string, { day: string; ca: number; count: number }>();
  const wd = WEEKDAYS.map((name) => ({ name, ca: 0, count: 0 }));
  for (const i of x.invoices) {
    const k = `${i.date.getFullYear()}-${String(i.date.getMonth() + 1).padStart(2, "0")}-${String(i.date.getDate()).padStart(2, "0")}`;
    const e = dayMap.get(k) ?? { day: k, ca: 0, count: 0 };
    e.ca += i.ht; e.count += 1;
    dayMap.set(k, e);
    const w = wd[i.date.getDay()];
    w.ca += i.ht; w.count += 1;
  }
  const daily = [...dayMap.values()].sort((a, b) => a.day.localeCompare(b.day)).map((d) => ({ ...d, ca: round(d.ca) }));
  const bestDay = daily.reduce<(typeof daily)[number] | null>((b, d) => (!b || d.ca > b.ca ? d : b), null);
  const weekdays = [...wd.slice(1), wd[0]].map((w) => ({ ...w, ca: round(w.ca) }));

  // ── Échéancier prévisionnel ──
  const schedule = (rows: { rest: number; due: Date }[]) => {
    const b = { overdue: 0, d7: 0, d30: 0, d60: 0, later: 0 };
    for (const r of rows) {
      if (r.rest <= 0.5) continue;
      const inDays = Math.floor((r.due.getTime() - now.getTime()) / DAY);
      if (inDays < 0) b.overdue += r.rest; else if (inDays <= 7) b.d7 += r.rest; else if (inDays <= 30) b.d30 += r.rest; else if (inDays <= 60) b.d60 += r.rest; else b.later += r.rest;
    }
    return Object.fromEntries(Object.entries(b).map(([k, v]) => [k, round(v)])) as typeof b;
  };
  const inflows = schedule(x.openInvoices);
  const outflows = schedule(x.openSupplierInvoices);

  // ── Fournisseurs ──
  const supMap = new Map<string, { name: string; ttc: number; count: number }>();
  for (const p of x.purchaseRegister) {
    const e = supMap.get(p.supplier) ?? { name: p.supplier, ttc: 0, count: 0 };
    e.ttc += p.ttc; e.count += 1;
    supMap.set(p.supplier, e);
  }
  const purchTotal = x.purchaseRegister.reduce((s, p) => s + p.ttc, 0);
  const topSuppliers = [...supMap.values()].sort((a, b) => b.ttc - a.ttc).slice(0, 10).map((s) => ({ ...s, ttc: round(s.ttc), share: ratio(s.ttc, purchTotal) ?? 0 }));

  // ── Qualité des ventes ──
  const grossHt = x.invoices.reduce((s, i) => s + i.ht + i.discount, 0);
  const discounts = x.invoices.reduce((s, i) => s + i.discount, 0);
  const quality = {
    discounts: round(discounts),
    discountRate: ratio(discounts, grossHt),
    returnsHt: round(x.creditNotesHt),
    returnRate: ratio(x.creditNotesHt, x.invoices.reduce((s, i) => s + i.ht, 0)),
    cancelled,
    avgDailySales: round(x.caHt / days),
  };

  return {
    comparison, sig, ratios,
    stock: { value: round(stockValue), outOfStock, belowMin, dormant: dormant.slice(0, 40), dormantCount: dormant.length, dormantValue: round(dormantValue) },
    daily, bestDay, weekdays,
    schedule: { inflows, outflows },
    topSuppliers,
    quality,
  };
}

