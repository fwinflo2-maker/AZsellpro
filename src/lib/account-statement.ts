// Relevé de compte unique : client, fournisseur, banque, caisse, caisse coffre,
// transferts de fonds, ventes ou achats, présenté
// comme un « Account Ledger » (ouverture, une ligne par pièce, débit, crédit,
// solde progressif, totaux). Fenêtre /releves et export /api/releves.
//
// Clients / fournisseurs : lignes comptables rattachées au tiers (tiers-ledger).
// Banque : opérations du compte. Caisse : mouvements des sessions.

import { transferDestination } from "@/lib/transfer-label";
import { prisma } from "@/lib/prisma";
import { movementAccounts, movementParties, operatorNames } from "@/lib/cash-accounts";
import { attributedLines } from "@/lib/tiers-ledger";
import { canSeeTiersBalance } from "@/lib/tiers-balance";
import { documentBuyerMap } from "@/lib/counter-buyers";
import { amount } from "@/lib/format";
import { COFFRE_CODE, canUseCoffre, notCoffre } from "@/lib/coffre";
import { listCashTransfers } from "@/lib/cash-transfers";
import { listBankTransfers } from "@/lib/bank-transfers";
import { POSTED_SALES_STATUSES } from "@/lib/sales-metrics";
import type { SessionContext } from "@/lib/session";

export type StatementKind = "client" | "fournisseur" | "banque" | "caisse" | "coffre" | "transferts" | "ventes" | "achats";

export const STATEMENT_KINDS: { kind: StatementKind; label: string }[] = [
  { kind: "client", label: "Client" },
  { kind: "fournisseur", label: "Fournisseur" },
  { kind: "banque", label: "Compte banque" },
  { kind: "caisse", label: "Compte caisse" },
  { kind: "coffre", label: "Caisse coffre" },
  { kind: "transferts", label: "Transferts de fonds" },
  { kind: "ventes", label: "Ventes" },
  { kind: "achats", label: "Achats" },
];

/** Intitulés des trois colonnes de montants. */
export function statementColumns(kind: StatementKind): [string, string, string] {
  if (kind === "transferts") return ["Envoyé", "Reçu / annulé", "En route"];
  if (kind === "ventes") return ["Facturé", "Encaissé / avoirs", "Reste à encaisser"];
  if (kind === "achats") return ["Facturé", "Réglé", "Reste à payer"];
  return ["Débit", "Crédit", "Solde"];
}

export interface StatementLine {
  date: string;
  time: string;
  type: string;
  number: string;
  ref: string;
  label: string;
  detail: string[];
  debit: number;
  credit: number;
  balance: number;
}

export interface Statement {
  accountName: string;
  accountNo: string;
  opening: number;
  lines: StatementLine[];
  totalDebit: number;
  totalCredit: number;
  closing: number;
  /** Code de l'agence du compte (colonne « Agence »), vide pour un tiers. */
  agency: string;
}

export interface StatementAccount { id: string; label: string }

const TZ = "Africa/Brazzaville";
const dayFmt = new Intl.DateTimeFormat("fr-FR", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric" });
const timeFmt = new Intl.DateTimeFormat("fr-FR", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
/** Date « calendaire » (colonne DATE, enregistrée à minuit UTC). */
const calendar = (d: Date) => d.toISOString().slice(0, 10).split("-").reverse().join("/");
const round = (v: number) => Math.round(v * 100) / 100;
export const todayIso = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());

export function canSeeStatement(ctx: SessionContext, kind: StatementKind): boolean {
  if (kind === "client") return canSeeTiersBalance(ctx, "customer");
  if (kind === "fournisseur") return canSeeTiersBalance(ctx, "supplier");
  if (kind === "coffre") return canUseCoffre(ctx);
  if (kind === "ventes") return ctx.can("sales", "view");
  if (kind === "achats") return ctx.can("purchases", "view");
  return ctx.can(kind === "banque" ? "bank" : "cash", "view");
}

const agencyScope = (ctx: SessionContext) => (ctx.agency ? [ctx.agency.id] : ctx.agencyIds);

function bankWhere(ctx: SessionContext) {
  return { companyId: ctx.companyId!, ...(ctx.profile.scope === "agency" ? { agencyId: { in: ctx.agencyIds } } : {}) };
}

export async function statementAccounts(ctx: SessionContext, kind: StatementKind): Promise<StatementAccount[]> {
  const companyId = ctx.companyId!;
  if (kind === "client" || kind === "fournisseur") {
    const args = { where: { companyId }, select: { id: true, code: true, name: true }, orderBy: { name: "asc" as const } };
    const rows = kind === "client" ? await prisma.customer.findMany(args) : await prisma.supplier.findMany(args);
    return rows.map((r) => ({ id: r.id, label: `${r.name} (${r.code})` }));
  }
  if (kind === "banque") {
    const rows = await prisma.bankAccount.findMany({ where: bankWhere(ctx), orderBy: { name: "asc" } });
    return rows.map((r) => ({ id: r.id, label: [r.name, r.bankName, r.accountNumber].filter(Boolean).join(" · ") }));
  }
  if (kind === "transferts" || kind === "ventes" || kind === "achats") {
    const agencies = await prisma.agency.findMany({ where: { companyId, id: { in: agencyScope(ctx) } }, select: { id: true, name: true }, orderBy: { name: "asc" } });
    return [{ id: ALL, label: "Toutes les agences" }, ...agencies.map((a) => ({ id: a.id, label: a.name }))];
  }
  if (kind === "coffre") {
    const rows = await prisma.cashRegister.findMany({ where: { code: COFFRE_CODE, agencyId: { in: ctx.agencyIds }, agency: { companyId } }, select: { id: true, name: true } });
    return rows.map((r) => ({ id: r.id, label: r.name }));
  }
  const rows = await prisma.cashRegister.findMany({
    where: { ...notCoffre, agencyId: { in: agencyScope(ctx) }, agency: { companyId } },
    include: { agency: { select: { name: true } } },
    orderBy: [{ agencyId: "asc" }, { code: "asc" }],
  });
  return rows.map((r) => ({ id: r.id, label: `${r.agency.name} — ${r.name}` }));
}

type Entry = Omit<StatementLine, "balance">;

/** Compte « toutes les agences » des relevés de transferts, ventes et achats. */
const ALL = "toutes";

/** Sépare le report (avant la période) et calcule le solde progressif. */
function assemble(accountName: string, accountNo: string, opening: number, entries: Entry[], agency = ""): Statement {
  let balance = round(opening);
  let totalDebit = 0;
  let totalCredit = 0;
  const lines = entries.map((e) => {
    balance = round(balance + e.debit - e.credit);
    totalDebit = round(totalDebit + e.debit);
    totalCredit = round(totalCredit + e.credit);
    return { ...e, balance };
  });
  return { accountName, accountNo, opening: round(opening), lines, totalDebit, totalCredit, closing: balance, agency };
}

/** Client, téléphone et articles des pièces de vente citées. */
async function saleDetails(companyId: string, where: { ids?: string[]; references?: string[] }) {
  const or = [
    ...(where.ids?.length ? [{ id: { in: where.ids } }] : []),
    ...(where.references?.length ? [{ reference: { in: where.references } }] : []),
  ];
  const byId = new Map<string, string[]>();
  const byRef = new Map<string, string[]>();
  if (!or.length) return { byId, byRef };
  const docs = await prisma.salesDocument.findMany({
    where: { companyId, OR: or },
    select: {
      id: true, reference: true,
      customer: { select: { name: true, phone: true } },
      lines: { select: { description: true, quantity: true, unitPrice: true, total: true } },
    },
  });
  const buyers = await documentBuyerMap(docs.map((d) => d.id));
  for (const d of docs) {
    const who = buyers.get(d.id) ?? d.customer;
    const head = [who.name, who.phone].filter(Boolean).join(" ");
    const detail = [head, ...d.lines.map((l) => `${l.description} — ${Number(l.quantity)} × ${amount(Number(l.unitPrice))} = ${amount(Number(l.total))}`)];
    byId.set(d.id, detail);
    byRef.set(d.reference, detail);
  }
  return { byId, byRef };
}

const TIERS_TYPES: Record<string, string> = {
  invoice: "Facture", credit_note: "Avoir", payment: "Règlement", supplier_invoice: "Facture", supplier_payment: "Règlement",
  purchase_return: "Retour", opening_customer: "Ouverture", opening_supplier: "Ouverture", extourne: "Extourne", manual: "OD",
};

async function tiersStatement(ctx: SessionContext, kind: "customer" | "supplier", id: string, from: string, until: string): Promise<Statement | null> {
  const companyId = ctx.companyId!;
  const select = { id: true, code: true, name: true } as const;
  const party = kind === "customer"
    ? await prisma.customer.findFirst({ where: { id, companyId }, select })
    : await prisma.supplier.findFirst({ where: { id, companyId }, select });
  if (!party) return null;

  const { lines, accountOf } = await attributedLines(companyId, kind, {
    until: new Date(`${until}T23:59:59.999Z`),
    agencyIds: ctx.agency ? [ctx.agency.id] : null,
  });
  const mine = lines
    .filter((l) => l.partyId === party.id)
    .sort((a, b) => a.entry.entryDate.getTime() - b.entry.entryDate.getTime() || a.entry.id.localeCompare(b.entry.id));
  const start = new Date(`${from}T00:00:00Z`);
  const opening = mine.filter((l) => l.entry.entryDate < start).reduce((s, l) => s + l.debit - l.credit, 0);
  const period = mine.filter((l) => l.entry.entryDate >= start);

  const idsOf = (...types: string[]) => period.filter((l) => types.includes(l.entry.sourceType ?? "") && l.entry.sourceId).map((l) => l.entry.sourceId!);
  const [created, sales] = await Promise.all([
    prisma.journalEntry.findMany({ where: { companyId, id: { in: period.map((l) => l.entry.id) } }, select: { id: true, createdAt: true } }),
    kind === "customer" ? saleDetails(companyId, { ids: idsOf("invoice", "credit_note") }) : null,
  ]);
  const createdAt = new Map(created.map((e) => [e.id, e.createdAt]));

  return assemble(
    `${party.name} (${party.code})`,
    accountOf.get(party.id)?.code ?? (kind === "customer" ? "411" : "401"),
    opening,
    period.map((l) => {
      const at = createdAt.get(l.entry.id);
      return {
        date: calendar(l.entry.entryDate),
        time: at ? timeFmt.format(at) : "",
        type: TIERS_TYPES[l.entry.sourceType ?? ""] ?? l.entry.journal.code,
        number: l.entry.reference ?? "",
        ref: l.lettrage ?? "",
        label: l.entry.label,
        detail: (l.entry.sourceId ? sales?.byId.get(l.entry.sourceId) : undefined) ?? [],
        debit: l.debit,
        credit: l.credit,
      };
    }),
  );
}

const BANK_TYPES = { DEPOSIT: "Dépôt", WITHDRAWAL: "Retrait", TRANSFER_IN: "Virement reçu", TRANSFER_OUT: "Virement émis", FEE: "Frais" } as const;

async function bankStatement(ctx: SessionContext, id: string, from: string, until: string): Promise<Statement | null> {
  const account = await prisma.bankAccount.findFirst({ where: { id, ...bankWhere(ctx) } });
  if (!account) return null;
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${until}T00:00:00Z`);
  const txs = await prisma.bankTransaction.findMany({
    where: { accountId: account.id, transactionDate: { gte: start } },
    orderBy: [{ transactionDate: "asc" }, { createdAt: "asc" }],
  });
  const isDebit = (t: string) => t === "DEPOSIT" || t === "TRANSFER_IN";
  // Ouverture déduite du solde actuel : le relevé reste raccord avec le compte.
  const opening = Number(account.balance) - txs.reduce((s, t) => s + (isDebit(t.type) ? 1 : -1) * Number(t.amount), 0);
  return assemble(
    [account.name, account.bankName].filter(Boolean).join(" — "),
    account.accountNumber ?? "—",
    opening,
    txs.filter((t) => t.transactionDate <= end).map((t) => ({
      date: calendar(t.transactionDate),
      time: timeFmt.format(t.createdAt),
      type: BANK_TYPES[t.type],
      number: t.reference ?? "",
      ref: t.reconciled ? "Rapproché" : "",
      label: t.label ?? BANK_TYPES[t.type],
      detail: [],
      debit: isDebit(t.type) ? Number(t.amount) : 0,
      credit: isDebit(t.type) ? 0 : Number(t.amount),
    })),
  );
}

const CASH_REASONS: Record<string, { type: string; label: string }> = {
  sale: { type: "Vente", label: "Vente encaissée" },
  credit_note: { type: "Avoir", label: "Avoir" },
  purchase: { type: "Achat", label: "Achat payé" },
  purchase_return: { type: "Retour achat", label: "Retour fournisseur" },
};

const docRef = (n: string) => n.replace(/^(POS|Comptant|Remboursement) /, "");

/** Ligne de caisse : montant positif au débit, négatif au crédit. */
function entry(at: Date, type: string, label: string, signed: number, number = ""): Entry {
  return { date: dayFmt.format(at), time: timeFmt.format(at), type, number, ref: "", label, detail: [], debit: signed > 0 ? signed : 0, credit: signed < 0 ? -signed : 0 };
}

function cashEntry(at: Date, reason: string | null, signed: number, number: string, extra: string[] = []): Entry {
  const known = reason ? CASH_REASONS[reason] : undefined;
  const fallback = signed > 0 ? "Encaissement" : "Décaissement";
  return { ...entry(at, known?.type ?? fallback, known?.label ?? reason ?? fallback, signed, number), detail: extra };
}

/** Compte SYSCOHADA et auteur de chaque mouvement, sous la désignation. */
async function movementDetail(companyId: string, movements: { id: string; reason: string | null; reference: string | null; createdById: string | null }[]) {
  const [accounts, names, parties] = await Promise.all([
    movementAccounts(companyId, movements),
    operatorNames(movements.map((m) => m.createdById)),
    movementParties(companyId, movements.map((m) => m.id)),
  ]);
  return (m: { id: string; createdById: string | null }) => {
    const account = accounts.get(m.id);
    const by = m.createdById ? names.get(m.createdById) : undefined;
    const party = parties.get(m.id);
    return [...(party ? [`Bénéficiaire : ${party}`] : []), ...(account ? [`Compte ${account.code} — ${account.label}`] : []), ...(by ? [`Effectué par ${by}`] : [])];
  };
}

async function cashStatement(ctx: SessionContext, id: string, from: string, until: string, coffre = false): Promise<Statement | null> {
  const companyId = ctx.companyId!;
  const register = await prisma.cashRegister.findFirst({
    where: coffre
      ? { id, code: COFFRE_CODE, agencyId: { in: ctx.agencyIds }, agency: { companyId } }
      : { id, ...notCoffre, agencyId: { in: agencyScope(ctx) }, agency: { companyId } },
    include: { agency: { select: { code: true, name: true } } },
  });
  if (!register) return null;
  const start = new Date(`${from}T00:00:00+01:00`);
  const end = new Date(`${until}T23:59:59.999+01:00`);
  const sessions = await prisma.cashSession.findMany({
    where: { registerId: register.id, openedAt: { lte: end } },
    include: { movements: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] } },
    orderBy: { openedAt: "asc" },
  });

  const detailOf = await movementDetail(companyId, sessions.flatMap((s) => s.movements));
  // Chronologie complète de la caisse : le fond d'ouverture de chaque session
  // remet le solde au montant déclaré ; l'écart de clôture est une ligne à part.
  type Move = Entry & { at: Date };
  const all: Move[] = [];
  let running = 0;
  const push = (at: Date, line: Entry) => {
    running = round(running + line.debit - line.credit);
    all.push({ at, ...line });
  };
  for (const s of sessions) {
    const fund = round(Number(s.openingAmount) - running);
    if (Math.abs(fund) > 0.005) push(s.openedAt, entry(s.openedAt, "Ouverture", `Fond de caisse à l'ouverture : ${amount(Number(s.openingAmount))}`, fund));
    for (const m of s.movements) {
      const signed = (m.direction === "IN" ? 1 : -1) * Number(m.amount);
      push(m.createdAt, cashEntry(m.createdAt, m.reason, signed, m.reference ?? "", detailOf(m)));
    }
    if (s.closedAt && s.variance != null && Math.abs(Number(s.variance)) > 0.005) {
      push(s.closedAt, entry(s.closedAt, "Écart", Number(s.variance) < 0 ? "Écart de clôture (manquant)" : "Écart de clôture (excédent)", Number(s.variance)));
    }
  }

  const opening = all.filter((m) => m.at < start).reduce((s, m) => s + m.debit - m.credit, 0);
  const period = all.filter((m) => m.at >= start && m.at <= end);
  const docRef = (n: string) => n.replace(/^(POS|Comptant|Remboursement) /, "");
  const sales = await saleDetails(companyId, { references: [...new Set(period.map((m) => docRef(m.number)).filter(Boolean))] });

  return assemble(
    `Caisse ${register.name} — ${register.agency.name}`,
    `${register.agency.code} / ${register.code}`,
    opening,
    // Comme sur un grand livre de caisse : n° de pièce seul, détail du client et des articles à côté.
    period.map((m) => ({ ...m, number: docRef(m.number), detail: [...m.detail, ...(sales.byRef.get(docRef(m.number)) ?? [])] })),
    register.agency.code,
  );
}

/** Périmètre d'un relevé par agence : une agence autorisée, ou toutes. */
async function agencySelection(ctx: SessionContext, id: string) {
  const scope = agencyScope(ctx);
  if (id === ALL) return { ids: scope, name: "Toutes les agences" };
  if (!scope.includes(id)) return null;
  const agency = await prisma.agency.findFirst({ where: { id, companyId: ctx.companyId! }, select: { name: true } });
  return agency ? { ids: [id], name: agency.name } : null;
}

async function transfersStatement(ctx: SessionContext, id: string, from: string, until: string): Promise<Statement | null> {
  const selection = await agencySelection(ctx, id);
  if (!selection) return null;
  const start = new Date(`${from}T00:00:00+01:00`);
  const end = new Date(`${until}T23:59:59.999+01:00`);
  const transfers = await listCashTransfers(ctx.companyId!, selection.ids);
  const events: (Entry & { at: Date })[] = [];
  for (const t of transfers) {
    const to = transferDestination(t);
    const route = `${t.register} → ${to}`;
    const slip = t.slip ? [`Bordereau ${t.slip}`] : [];
    const sent = new Date(t.createdAt);
    events.push({ at: sent, date: dayFmt.format(sent), time: timeFmt.format(sent), type: "Envoi", number: t.reference, ref: "", label: route, detail: [`Par ${t.createdByName}`, ...slip], debit: t.amount, credit: 0 });
    if (t.status !== "pending" && t.checkedAt) {
      const done = new Date(t.checkedAt);
      const cancelled = t.status === "cancelled";
      events.push({ at: done, date: dayFmt.format(done), time: timeFmt.format(done), type: cancelled ? "Annulation" : "Réception", number: t.reference, ref: "", label: route, detail: t.checkedByName ? [`${cancelled ? "Annulé" : "Confirmé"} par ${t.checkedByName}`] : [], debit: 0, credit: t.amount });
    }
  }
  // Retraits vers les caisses et virements entre banques : partis et reçus aussitôt.
  for (const t of await listBankTransfers(ctx.companyId!, selection.ids)) {
    const at = new Date(t.createdAt);
    const event = { at, date: dayFmt.format(at), time: timeFmt.format(at), number: t.reference, ref: "", label: `${t.from} → ${t.to}`, detail: [] };
    events.push({ ...event, type: "Envoi", debit: t.amount, credit: 0 }, { ...event, type: "Réception", debit: 0, credit: t.amount });
  }
  events.sort((a, b) => a.at.getTime() - b.at.getTime());
  const opening = events.filter((e) => e.at < start).reduce((s, e) => s + e.debit - e.credit, 0);
  return assemble(`Transferts de fonds — ${selection.name}`, "585", opening, events.filter((e) => e.at >= start && e.at <= end).map(({ at: _at, ...e }) => e));
}

async function salesStatement(ctx: SessionContext, id: string, from: string, until: string): Promise<Statement | null> {
  const selection = await agencySelection(ctx, id);
  if (!selection) return null;
  const companyId = ctx.companyId!;
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${until}T23:59:59.999Z`);
  const docs = { companyId, agencyId: { in: selection.ids }, status: { in: [...POSTED_SALES_STATUSES] } };
  const payments = { companyId, agencyId: { in: selection.ids } };
  const [invoicedBefore, creditedBefore, paidBefore, documents, paid] = await Promise.all([
    prisma.salesDocument.aggregate({ where: { ...docs, type: "INVOICE", issueDate: { lt: start } }, _sum: { total: true } }),
    prisma.salesDocument.aggregate({ where: { ...docs, type: "CREDIT_NOTE", issueDate: { lt: start } }, _sum: { total: true } }),
    prisma.customerPayment.aggregate({ where: { ...payments, paidAt: { lt: start } }, _sum: { amount: true } }),
    prisma.salesDocument.findMany({
      where: { ...docs, type: { in: ["INVOICE", "CREDIT_NOTE"] }, issueDate: { gte: start, lte: end } },
      select: { id: true, reference: true, type: true, total: true, issueDate: true, createdAt: true, customer: { select: { name: true, code: true } } },
    }),
    prisma.customerPayment.findMany({ where: { ...payments, paidAt: { gte: start, lte: end } } }),
  ]);
  const [customers, buyers] = await Promise.all([
    prisma.customer.findMany({ where: { companyId, id: { in: [...new Set(paid.map((p) => p.customerId))] } }, select: { id: true, name: true, code: true } }),
    documentBuyerMap(documents.map((d) => d.id)),
  ]);
  const customerName = new Map(customers.map((c) => [c.id, `${c.name} (${c.code})`]));
  const events: (Entry & { at: Date })[] = [
    ...documents.map((d) => {
      const credit = d.type === "CREDIT_NOTE";
      return { at: d.issueDate, date: calendar(d.issueDate), time: timeFmt.format(d.createdAt), type: credit ? "Avoir" : "Facture", number: d.reference, ref: "", label: buyers.get(d.id)?.name ?? `${d.customer.name} (${d.customer.code})`, detail: [], debit: credit ? 0 : Number(d.total), credit: credit ? Number(d.total) : 0 };
    }),
    ...paid.map((p) => {
      const value = Number(p.amount);
      return { at: p.paidAt, date: dayFmt.format(p.paidAt), time: timeFmt.format(p.paidAt), type: value < 0 ? "Remboursement" : "Règlement", number: p.reference ?? "", ref: "", label: customerName.get(p.customerId) ?? "Client", detail: [], debit: value < 0 ? -value : 0, credit: value > 0 ? value : 0 };
    }),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());
  const opening = Number(invoicedBefore._sum.total ?? 0) - Number(creditedBefore._sum.total ?? 0) - Number(paidBefore._sum.amount ?? 0);
  return assemble(`Ventes — ${selection.name}`, "411", opening, events.map(({ at: _at, ...e }) => e));
}

async function purchasesStatement(ctx: SessionContext, id: string, from: string, until: string): Promise<Statement | null> {
  const selection = await agencySelection(ctx, id);
  if (!selection) return null;
  const companyId = ctx.companyId!;
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${until}T23:59:59.999Z`);
  const scope = { companyId, agencyId: { in: selection.ids } };
  const [invoicedBefore, paidBefore, invoices, paid] = await Promise.all([
    prisma.supplierInvoice.aggregate({ where: { ...scope, invoiceDate: { lt: start } }, _sum: { total: true } }),
    prisma.supplierPayment.aggregate({ where: { ...scope, paidAt: { lt: start } }, _sum: { amount: true } }),
    prisma.supplierInvoice.findMany({ where: { ...scope, invoiceDate: { gte: start, lte: end } }, include: { supplier: { select: { name: true } } } }),
    prisma.supplierPayment.findMany({ where: { ...scope, paidAt: { gte: start, lte: end } }, include: { supplier: { select: { name: true } }, invoice: { select: { reference: true } } } }),
  ]);
  const events: (Entry & { at: Date })[] = [
    ...invoices.map((i) => ({ at: i.invoiceDate, date: calendar(i.invoiceDate), time: timeFmt.format(i.createdAt), type: "Facture", number: i.reference, ref: "", label: i.supplier.name, detail: [], debit: Number(i.total), credit: 0 })),
    ...paid.map((p) => ({ at: p.paidAt, date: dayFmt.format(p.paidAt), time: timeFmt.format(p.paidAt), type: "Règlement", number: p.invoice?.reference ?? p.reference ?? "", ref: "", label: p.supplier.name, detail: [], debit: 0, credit: Number(p.amount) })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());
  const opening = Number(invoicedBefore._sum.total ?? 0) - Number(paidBefore._sum.amount ?? 0);
  return assemble(`Achats — ${selection.name}`, "401", opening, events.map(({ at: _at, ...e }) => e));
}

export interface SessionStatement extends Statement {
  /** false : session encore ouverte, le document est une situation provisoire. */
  closed: boolean;
  register: string;
  agencyName: string;
  openedAt: string;
  closedAt: string;
  closedByName: string | null;
  theoretical: number;
  counted: number;
  variance: number;
}

/** Mouvements d'une session de caisse (clôturée ou en cours), présentés comme le relevé de caisse. */
export async function buildSessionStatement(ctx: SessionContext, sessionId: string): Promise<SessionStatement | null> {
  if (!ctx.companyId || !canSeeStatement(ctx, "caisse")) return null;
  const session = await prisma.cashSession.findFirst({
    where: { id: sessionId, register: { ...(canUseCoffre(ctx) ? {} : notCoffre), agencyId: { in: agencyScope(ctx) }, agency: { companyId: ctx.companyId } } },
    include: {
      register: { include: { agency: { select: { code: true, name: true } } } },
      movements: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
    },
  });
  if (!session) return null;
  const closed = session.status === "CLOSED" && !!session.closedAt;
  const closedAt = session.closedAt ?? new Date();
  const detailOf = await movementDetail(ctx.companyId, session.movements);
  const entries: Entry[] = session.movements.map((m) => {
    const signed = (m.direction === "IN" ? 1 : -1) * Number(m.amount);
    return cashEntry(m.createdAt, m.reason, signed, m.reference ?? "", detailOf(m));
  });
  const variance = Number(session.variance ?? 0);
  if (Math.abs(variance) > 0.005) {
    // L'écart est constaté au comptage, donc avant l'envoi du montant compté.
    const line = entry(closedAt, "Écart", variance < 0 ? "Écart de clôture (manquant)" : "Écart de clôture (excédent)", variance);
    const sentAt = session.movements.findIndex((m) => m.direction === "OUT" && m.createdAt >= closedAt && m.reason?.startsWith("Versement "));
    entries.splice(sentAt < 0 ? entries.length : sentAt, 0, line);
  }
  const sales = await saleDetails(ctx.companyId, { references: [...new Set(entries.map((e) => docRef(e.number)).filter(Boolean))] });
  const closer = session.closedById ? await prisma.user.findUnique({ where: { id: session.closedById }, select: { name: true } }) : null;
  const statement = assemble(
    `Caisse ${session.register.name} — ${session.register.agency.name}`,
    `${session.register.agency.code} / ${session.register.code}`,
    Number(session.openingAmount),
    entries.map((e) => ({ ...e, number: docRef(e.number), detail: [...e.detail, ...(sales.byRef.get(docRef(e.number)) ?? [])] })),
    session.register.agency.code,
  );
  const moment = (d: Date) => `${dayFmt.format(d)} ${timeFmt.format(d)}`;
  return {
    ...statement,
    closed,
    register: session.register.name,
    agencyName: session.register.agency.name,
    openedAt: moment(session.openedAt),
    closedAt: moment(closedAt),
    closedByName: closer?.name ?? null,
    theoretical: Number(session.theoreticalAmount ?? 0),
    counted: Number(session.closingAmount ?? 0),
    variance,
  };
}

export async function buildStatement(ctx: SessionContext, kind: StatementKind, id: string, from: string, until: string): Promise<Statement | null> {
  if (!ctx.companyId || !canSeeStatement(ctx, kind)) return null;
  if (kind === "client") return tiersStatement(ctx, "customer", id, from, until);
  if (kind === "fournisseur") return tiersStatement(ctx, "supplier", id, from, until);
  if (kind === "banque") return bankStatement(ctx, id, from, until);
  if (kind === "coffre") return cashStatement(ctx, id, from, until, true);
  if (kind === "transferts") return transfersStatement(ctx, id, from, until);
  if (kind === "ventes") return salesStatement(ctx, id, from, until);
  if (kind === "achats") return purchasesStatement(ctx, id, from, until);
  return cashStatement(ctx, id, from, until);
}

/** Paramètres d'URL communs à la fenêtre et à l'export. */
export function parseStatementParams(get: (key: string) => string | undefined) {
  const raw = get("type") ?? "";
  // Anciennes adresses du relevé tiers : ?type=clients|fournisseurs.
  const kind: StatementKind = raw.startsWith("fournisseur") ? "fournisseur" : STATEMENT_KINDS.find((k) => k.kind === raw)?.kind ?? "client";
  const valid = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
  const until = valid(get("au")) ?? todayIso();
  const from = valid(get("du")) ?? `${until.slice(0, 4)}-01-01`;
  return { kind, id: get("id") || null, from, until };
}
