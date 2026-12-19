import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { listAdvances } from "@/lib/advances";
import { ensureSalesRepTables } from "@/lib/sales-reps";
import { PAYMENT_METHOD_LABEL } from "@/lib/cash";
import { listCashTransfers } from "@/lib/cash-transfers";
import { POSTED_SALES_STATUSES } from "@/lib/sales-metrics";
import { amount, dateFr } from "@/lib/format";
import { loadCashBalance, loadSalesQuery, type SalesQueryFilters } from "./data";

// Synthèse complète de caisse : rapprochement, nature des mouvements,
// sessions, opérateurs, journées, règlements et ventes de la période.
// Les mêmes sections servent à l'écran et au PDF.

export interface SummarySection {
  title: string;
  subtitle?: string;
  headers: string[];
  numericCols: number[];
  widths?: number[];
  rows: string[][];
  total?: string[];
}

export interface CashSummary {
  kpis: { label: string; value: string; sub?: string }[];
  sections: SummarySection[];
  closing: number;
}

const num = (v: unknown) => Number(v ?? 0);
const round = (v: number) => Math.round(v * 100) / 100;
const sum = <T>(list: T[], f: (x: T) => number) => round(list.reduce((s, x) => s + f(x), 0));
const count = (n: number) => n.toLocaleString("fr-FR");

const ZONE = "Africa/Brazzaville";
const dayTime = new Intl.DateTimeFormat("fr-FR", { timeZone: ZONE, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" });
const hourOf = new Intl.DateTimeFormat("fr-FR", { timeZone: ZONE, hour: "2-digit" });

/** Nature d'un mouvement, d'après le libellé posé par l'opération qui l'a créé. */
function nature(direction: string, reason: string): string {
  if (/^annulation versement/i.test(reason)) return "Annulations de versement";
  if (/^réception versement/i.test(reason)) return "Versements reçus";
  if (/^versement/i.test(reason)) return "Versements et remises de fonds";
  if (/^retrait/i.test(reason)) return "Retraits de banque";
  if (/rembours/i.test(reason)) return "Remboursements clients";
  if (/acompte|avance/i.test(reason)) return "Acomptes et avances";
  if (direction === "IN" && /^encaissement|vente/i.test(reason)) return "Ventes et règlements clients";
  return direction === "IN" ? "Autres encaissements" : "Dépenses et autres décaissements";
}

/** Additionne des lignes { clé, sens, montant } en nombre / entrées / sorties. */
function tally(entries: { key: string; direction: string; amount: number }[]) {
  const map = new Map<string, { n: number; in: number; out: number }>();
  for (const e of entries) {
    const row = map.get(e.key) ?? { n: 0, in: 0, out: 0 };
    row.n += 1;
    if (e.direction === "IN") row.in = round(row.in + e.amount);
    else row.out = round(row.out + e.amount);
    map.set(e.key, row);
  }
  return [...map.entries()];
}

function tallySection(title: string, first: string, entries: [string, { n: number; in: number; out: number }][], subtitle?: string): SummarySection {
  return {
    title,
    subtitle,
    headers: [first, "Opérations", "Entrées", "Sorties", "Net"],
    numericCols: [1, 2, 3, 4],
    widths: [3, 1, 1.4, 1.4, 1.4],
    rows: entries.map(([key, r]) => [key, count(r.n), amount(r.in), amount(r.out), amount(round(r.in - r.out))]),
    total: ["Total", count(sum(entries, ([, r]) => r.n)), amount(sum(entries, ([, r]) => r.in)), amount(sum(entries, ([, r]) => r.out)), amount(sum(entries, ([, r]) => r.in - r.out))],
  };
}

/**
 * Encaissements des ventes : pour chaque facture, montant du produit (TTC),
 * acompte (avance client imputée), cash payé et autres modes ; puis les
 * avances clients reçues sur la période.
 */
export async function loadSaleCollections(input: {
  companyId: string;
  agencyIds: string[];
  range: { gte: Date; lt: Date };
}): Promise<SummarySection[]> {
  const { companyId, agencyIds, range } = input;
  if (!agencyIds.length) return [];
  await ensureSalesRepTables();
  const invoices = await prisma.salesDocument.findMany({
    where: { companyId, agencyId: { in: agencyIds }, issueDate: range, status: { in: [...POSTED_SALES_STATUSES] }, type: "INVOICE" },
    select: { id: true, reference: true, issueDate: true, total: true, paidAmount: true, customer: { select: { name: true } } },
    orderBy: [{ issueDate: "asc" }, { reference: "asc" }],
    take: 2000,
  });
  const ids = invoices.map((d) => d.id);
  const [payments, allocations, buyers, advances] = await Promise.all([
    ids.length ? prisma.customerPayment.findMany({ where: { companyId, documentId: { in: ids } }, select: { documentId: true, method: true, amount: true } }) : [],
    ids.length ? prisma.$queryRaw<{ document_id: string; total: unknown }[]>`
      SELECT document_id, SUM(amount) AS total FROM advance_allocations
      WHERE company_id = ${companyId} AND document_id IN (${Prisma.join(ids)}) GROUP BY document_id` : [],
    ids.length ? prisma.$queryRaw<{ document_id: string; name: string }[]>`
      SELECT d.document_id, b.name FROM counter_buyer_documents d JOIN counter_buyers b ON b.id = d.buyer_id
      WHERE d.company_id = ${companyId} AND d.document_id IN (${Prisma.join(ids)})` : [],
    listAdvances(companyId, { agencyIds }),
  ]);
  const advanceOf = new Map(allocations.map((a) => [a.document_id, num(a.total)]));
  const buyerOf = new Map(buyers.map((b) => [b.document_id, b.name]));
  const cashOf = new Map<string, number>();
  const otherOf = new Map<string, number>();
  for (const p of payments) {
    const target = p.method === "cash" ? cashOf : otherOf;
    target.set(p.documentId!, round((target.get(p.documentId!) ?? 0) + num(p.amount)));
  }
  const lines = invoices.map((d) => {
    const total = num(d.total);
    const acompte = advanceOf.get(d.id) ?? 0;
    const cash = cashOf.get(d.id) ?? 0;
    const other = otherOf.get(d.id) ?? 0;
    return { d, total, acompte, cash, other, rest: Math.max(0, round(total - acompte - cash - other)) };
  });
  const fromIso = range.gte.toISOString().slice(0, 10);
  const toIso = new Date(range.lt.getTime() - 86_400_000).toISOString().slice(0, 10);
  const received = advances.filter((a) => a.date >= fromIso && a.date <= toIso);
  const waiting = advances.filter((a) => a.remaining > 0.005);
  return [
    {
      title: "Encaissements des ventes",
      subtitle: "Par facture : montant du produit (TTC), acompte / avance client imputée, cash payé et autres modes",
      headers: ["Facture", "Date", "Client", "Montant TTC", "Acompte / avance", "Cash payé", "Autres modes", "Reste dû"],
      numericCols: [3, 4, 5, 6, 7],
      widths: [1.3, 1, 2.4, 1.2, 1.2, 1.1, 1.1, 1.1],
      rows: lines.map((l) => [
        l.d.reference, dateFr(l.d.issueDate), buyerOf.get(l.d.id) ? `${buyerOf.get(l.d.id)} (comptoir)` : l.d.customer.name,
        amount(l.total), amount(l.acompte), amount(l.cash), amount(l.other), amount(l.rest),
      ]),
      total: ["Total", "", `${count(lines.length)} facture(s)`, amount(sum(lines, (l) => l.total)), amount(sum(lines, (l) => l.acompte)),
        amount(sum(lines, (l) => l.cash)), amount(sum(lines, (l) => l.other)), amount(sum(lines, (l) => l.rest))],
    },
    {
      title: "Avances clients",
      subtitle: `Avances reçues sur la période · reste à servir toutes périodes : ${amount(sum(waiting, (a) => a.remaining))} FCFA`,
      headers: ["Date", "Client", "Mode", "Avance reçue", "Déjà servi", "Reste à servir"],
      numericCols: [3, 4, 5],
      widths: [1, 2.6, 1.2, 1.3, 1.2, 1.3],
      rows: received.map((a) => [dateFr(`${a.date}T00:00:00.000Z`), a.customer, PAYMENT_METHOD_LABEL[a.method] ?? a.method, amount(a.amount), amount(a.used), amount(a.remaining)]),
      total: ["Total", "", "", amount(sum(received, (a) => a.amount)), amount(sum(received, (a) => a.used)), amount(sum(received, (a) => a.remaining))],
    },
  ];
}

export async function loadCashSummary(input: {
  companyId: string;
  agencyIds: string[];
  range: { gte: Date; lt: Date };
  registerId: string;
  filters: SalesQueryFilters;
}): Promise<CashSummary> {
  const { companyId, agencyIds, range, registerId } = input;
  // Les horodatages sont en UTC : la journée est celle de Brazzaville (UTC+1).
  const local = { gte: new Date(range.gte.getTime() - 3_600_000), lt: new Date(range.lt.getTime() - 3_600_000) };
  const registerWhere = { agencyId: { in: agencyIds }, agency: { companyId }, ...(registerId ? { id: registerId } : {}) };
  const salesDocWhere = { companyId, agencyId: { in: agencyIds }, issueDate: range, status: { in: [...POSTED_SALES_STATUSES] } };

  const [opening, closing, sessions, movements, payments, supplierPayments, documents, byArticle, byRep, transfers, collections] = await Promise.all([
    loadCashBalance({ companyId, agencyIds, range: { gte: range.gte, lt: range.gte }, registerId }),
    loadCashBalance({ companyId, agencyIds, range, registerId }),
    prisma.cashSession.findMany({
      where: { openedAt: { lt: local.lt }, OR: [{ closedAt: null }, { closedAt: { gte: local.gte } }], register: registerWhere },
      include: { register: { select: { code: true, name: true, agency: { select: { code: true } } } }, movements: { select: { direction: true, amount: true } } },
      orderBy: { openedAt: "asc" },
    }),
    prisma.cashMovement.findMany({
      where: { createdAt: local, session: { register: registerWhere } },
      select: { createdAt: true, direction: true, amount: true, reason: true, createdById: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.customerPayment.findMany({ where: { companyId, agencyId: { in: agencyIds }, paidAt: local }, select: { method: true, amount: true } }),
    prisma.supplierPayment.findMany({ where: { companyId, agencyId: { in: agencyIds }, paidAt: local }, select: { method: true, amount: true } }),
    prisma.salesDocument.findMany({
      where: { ...salesDocWhere, type: { in: ["INVOICE", "CREDIT_NOTE"] } },
      select: { type: true, subtotal: true, discount: true, taxTotal: true, total: true, paidAmount: true, createdAt: true },
    }),
    loadSalesQuery({ companyId, agencyIds, range, groupBy: "article", filters: input.filters }),
    loadSalesQuery({ companyId, agencyIds, range, groupBy: "rep", filters: input.filters }),
    listCashTransfers(companyId, agencyIds),
    loadSaleCollections({ companyId, agencyIds, range }),
  ]);

  const userIds = [...new Set([
    ...movements.map((m) => m.createdById),
    ...sessions.flatMap((s) => [s.openedById, s.closedById]),
  ].filter((v): v is string => !!v))];
  const users = userIds.length ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [];
  const userName = (id: string | null) => users.find((u) => u.id === id)?.name ?? "—";

  const moves = movements.map((m) => ({
    direction: m.direction,
    amount: num(m.amount),
    nature: nature(m.direction, m.reason ?? ""),
    operator: userName(m.createdById),
    day: dayKey.format(m.createdAt),
  }));
  const totalIn = sum(moves.filter((m) => m.direction === "IN"), (m) => m.amount);
  const totalOut = sum(moves.filter((m) => m.direction === "OUT"), (m) => m.amount);
  const floats = sum(sessions.filter((s) => s.openedAt >= local.gte), (s) => num(s.openingAmount));
  // Ce qui reste pour équilibrer : écarts de clôture et soldes des sessions fermées.
  const adjustment = round(closing - (opening + floats + totalIn - totalOut));
  const closedInPeriod = sessions.filter((s) => s.closedAt && s.closedAt < local.lt);

  const invoices = documents.filter((d) => d.type === "INVOICE");
  const creditNotes = documents.filter((d) => d.type === "CREDIT_NOTE");
  const invoiced = sum(invoices, (d) => num(d.total));
  const credited = sum(creditNotes, (d) => num(d.total));
  const collectedOnInvoices = sum(invoices, (d) => num(d.paidAmount));

  const methodRows = (list: { method: string; amount: unknown }[]) => {
    const map = new Map<string, { n: number; total: number }>();
    for (const p of list) {
      const row = map.get(p.method) ?? { n: 0, total: 0 };
      row.n += 1;
      row.total = round(row.total + num(p.amount));
      map.set(p.method, row);
    }
    return [...map.entries()].sort((a, b) => b[1].total - a[1].total);
  };
  const methodSection = (title: string, list: { method: string; amount: unknown }[], subtitle: string): SummarySection => {
    const rows = methodRows(list);
    return {
      title,
      subtitle,
      headers: ["Mode de règlement", "Nombre", "Montant"],
      numericCols: [1, 2],
      widths: [4, 1, 1.6],
      rows: rows.map(([m, r]) => [PAYMENT_METHOD_LABEL[m] ?? m, count(r.n), amount(r.total)]),
      total: ["Total", count(sum(rows, ([, r]) => r.n)), amount(sum(rows, ([, r]) => r.total))],
    };
  };

  const hours = tally(invoices.map((d) => ({ key: `${hourOf.format(d.createdAt).replace(/\D/g, "")} h`, direction: "IN", amount: num(d.total) })))
    .sort((a, b) => a[0].localeCompare(b[0]));
  const pending = transfers.filter((t) => t.status === "pending");

  const sections: SummarySection[] = [
    {
      title: "Rapprochement de caisse",
      subtitle: `Du solde au début de la période au solde au ${dateFr(new Date(range.lt.getTime() - 86_400_000))}`,
      headers: ["Élément", "Montant"],
      numericCols: [1],
      rows: [
        ["Solde au début de la période", amount(opening)],
        ["+ Fonds de caisse à l'ouverture des sessions", amount(floats)],
        ["+ Entrées de la période", amount(totalIn)],
        ["− Sorties de la période", amount(totalOut)],
        ["± Écarts et soldes des sessions clôturées", amount(adjustment)],
      ],
      total: ["Solde en caisse à la fin de la période", amount(closing)],
    },
    tallySection("Mouvements par nature", "Nature", tally(moves.map((m) => ({ key: m.nature, direction: m.direction, amount: m.amount })))),
    tallySection("Mouvements par opérateur", "Opérateur", tally(moves.map((m) => ({ key: m.operator, direction: m.direction, amount: m.amount })))),
    tallySection("Mouvements par journée", "Date",
      tally(moves.map((m) => ({ key: m.day, direction: m.direction, amount: m.amount }))).map(([k, r]) => [dateFr(`${k}T00:00:00.000Z`), r])),
    {
      title: "Sessions de caisse",
      subtitle: "Ouvertures, clôtures, comptages et écarts",
      headers: ["Caisse", "Ouverture", "Ouverte par", "Clôture", "Clôturée par", "Fond", "Entrées", "Sorties", "Solde théorique", "Compté", "Écart"],
      numericCols: [5, 6, 7, 8, 9, 10],
      widths: [1.4, 1.1, 1.1, 1.1, 1.1, 0.9, 1, 1, 1.1, 0.9, 0.8],
      rows: sessions.map((s) => {
        const inn = sum(s.movements.filter((m) => m.direction === "IN"), (m) => num(m.amount));
        const out = sum(s.movements.filter((m) => m.direction === "OUT"), (m) => num(m.amount));
        const closed = s.status === "CLOSED";
        return [
          `${s.register.agency.code} · ${s.register.code} ${s.register.name}`,
          dayTime.format(s.openedAt),
          userName(s.openedById),
          s.closedAt ? dayTime.format(s.closedAt) : "En cours",
          s.closedById ? userName(s.closedById) : "—",
          amount(num(s.openingAmount)),
          amount(inn),
          amount(out),
          amount(closed ? num(s.theoreticalAmount) : round(num(s.openingAmount) + inn - out)),
          closed ? amount(num(s.closingAmount)) : "—",
          closed ? amount(num(s.variance)) : "—",
        ];
      }),
    },
    {
      title: "Versements en attente de confirmation",
      headers: ["Référence", "Caisse", "Destination", "Bordereau", "Montant"],
      numericCols: [4],
      rows: pending.map((t) => [
        t.reference, t.register,
        t.destination === "bank" ? `Banque ${t.bankName ?? ""}` : t.destination === "agency" ? `Agence ${t.targetAgencyName ?? ""}` : "Caisse coffre",
        t.slip ?? "—", amount(t.amount),
      ]),
      total: ["Total", "", "", "", amount(sum(pending, (t) => t.amount))],
    },
    methodSection("Règlements clients par mode", payments, "Toutes les caisses des agences choisies ; les remboursements sont déduits"),
    methodSection("Règlements fournisseurs par mode", supplierPayments, "Toutes les caisses des agences choisies"),
    {
      title: "Récapitulatif des ventes",
      subtitle: "Factures et avoirs validés des agences choisies",
      headers: ["Élément", "Montant"],
      numericCols: [1],
      rows: [
        ["Nombre de factures", count(invoices.length)],
        ["Ticket moyen TTC", amount(invoices.length ? Math.round(invoiced / invoices.length) : 0)],
        ["Total HT", amount(sum(invoices, (d) => num(d.subtotal)))],
        ["Remises accordées", amount(sum(invoices, (d) => num(d.discount)))],
        ["TVA et centimes", amount(sum(invoices, (d) => num(d.total) - num(d.subtotal)))],
        ["Total TTC facturé", amount(invoiced)],
        [`Avoirs (${creditNotes.length})`, amount(credited)],
        ["Net TTC", amount(round(invoiced - credited))],
        ["Encaissé sur ces factures", amount(collectedOnInvoices)],
      ],
      total: ["Reste à encaisser (ventes à crédit)", amount(Math.max(0, round(invoiced - collectedOnInvoices)))],
    },
    ...collections,
    {
      title: "Ventes par heure",
      headers: ["Heure", "Factures", "Total TTC"],
      numericCols: [1, 2],
      widths: [3, 1, 1.6],
      rows: hours.map(([h, r]) => [h, count(r.n), amount(r.in)]),
    },
    {
      title: "Ventes par vendeuse",
      headers: ["Vendeuse", "Pièces", "Quantité", "Montant HT net"],
      numericCols: [1, 2, 3],
      widths: [3, 1, 1, 1.6],
      rows: byRep.groups.map((g) => [g.label, count(g.documents), count(g.quantity), amount(g.amount)]),
      total: ["Total", count(byRep.totalDocuments), count(byRep.totalQuantity), amount(byRep.totalAmount)],
    },
    {
      title: "Dix articles les plus vendus",
      headers: ["Référence", "Article", "Quantité", "Montant HT net"],
      numericCols: [2, 3],
      widths: [1.2, 3, 1, 1.4],
      rows: byArticle.groups.slice(0, 10).map((g) => [g.reference || "—", g.label, count(g.quantity), amount(g.amount)]),
    },
  ];

  return {
    closing,
    kpis: [
      { label: "Solde au début", value: `${amount(opening)} FCFA` },
      { label: "Entrées", value: `${amount(totalIn)} FCFA`, sub: `${count(moves.filter((m) => m.direction === "IN").length)} opération(s)` },
      { label: "Sorties", value: `${amount(totalOut)} FCFA`, sub: `${count(moves.filter((m) => m.direction === "OUT").length)} opération(s)` },
      { label: "Ventes TTC nettes", value: `${amount(round(invoiced - credited))} FCFA`, sub: `${count(invoices.length)} facture(s)` },
      { label: "Écarts de clôture", value: `${amount(sum(closedInPeriod, (s) => num(s.variance)))} FCFA`, sub: `${count(closedInPeriod.length)} session(s) clôturée(s)` },
    ],
    sections,
  };
}
