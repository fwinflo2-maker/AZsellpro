// Relevé de compte unique : client, fournisseur, banque ou caisse, présenté
// comme un « Account Ledger » (ouverture, une ligne par pièce, débit, crédit,
// solde progressif, totaux). Fenêtre /releves et export /api/releves.
//
// Clients / fournisseurs : lignes comptables rattachées au tiers (tiers-ledger).
// Banque : opérations du compte. Caisse : mouvements des sessions.

import { prisma } from "@/lib/prisma";
import { attributedLines } from "@/lib/tiers-ledger";
import { canSeeTiersBalance } from "@/lib/tiers-balance";
import { documentBuyerMap } from "@/lib/counter-buyers";
import { amount } from "@/lib/format";
import type { SessionContext } from "@/lib/session";

export type StatementKind = "client" | "fournisseur" | "banque" | "caisse";

export const STATEMENT_KINDS: { kind: StatementKind; label: string }[] = [
  { kind: "client", label: "Client" },
  { kind: "fournisseur", label: "Fournisseur" },
  { kind: "banque", label: "Compte banque" },
  { kind: "caisse", label: "Compte caisse" },
];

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
  const rows = await prisma.cashRegister.findMany({
    where: { agencyId: { in: agencyScope(ctx) }, agency: { companyId } },
    include: { agency: { select: { name: true } } },
    orderBy: [{ agencyId: "asc" }, { code: "asc" }],
  });
  return rows.map((r) => ({ id: r.id, label: `${r.agency.name} — ${r.name}` }));
}

type Entry = Omit<StatementLine, "balance">;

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

function cashEntry(at: Date, reason: string | null, signed: number, number: string): Entry {
  const known = reason ? CASH_REASONS[reason] : undefined;
  const fallback = signed > 0 ? "Encaissement" : "Décaissement";
  return entry(at, known?.type ?? fallback, known?.label ?? reason ?? fallback, signed, number);
}

async function cashStatement(ctx: SessionContext, id: string, from: string, until: string): Promise<Statement | null> {
  const companyId = ctx.companyId!;
  const register = await prisma.cashRegister.findFirst({
    where: { id, agencyId: { in: agencyScope(ctx) }, agency: { companyId } },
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
      push(m.createdAt, cashEntry(m.createdAt, m.reason, signed, m.reference ?? ""));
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
    period.map((m) => ({ ...m, number: docRef(m.number), detail: sales.byRef.get(docRef(m.number)) ?? [] })),
    register.agency.code,
  );
}

export interface SessionStatement extends Statement {
  register: string;
  agencyName: string;
  openedAt: string;
  closedAt: string;
  closedByName: string | null;
  theoretical: number;
  counted: number;
  variance: number;
}

/** Mouvements d'une session de caisse clôturée, présentés comme le relevé de caisse. */
export async function buildSessionStatement(ctx: SessionContext, sessionId: string): Promise<SessionStatement | null> {
  if (!ctx.companyId || !canSeeStatement(ctx, "caisse")) return null;
  const session = await prisma.cashSession.findFirst({
    where: { id: sessionId, status: "CLOSED", register: { agencyId: { in: agencyScope(ctx) }, agency: { companyId: ctx.companyId } } },
    include: {
      register: { include: { agency: { select: { code: true, name: true } } } },
      movements: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
    },
  });
  if (!session?.closedAt) return null;
  const closedAt = session.closedAt;
  const entries: Entry[] = session.movements.map((m) => {
    const signed = (m.direction === "IN" ? 1 : -1) * Number(m.amount);
    return cashEntry(m.createdAt, m.reason, signed, m.reference ?? "");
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
    entries.map((e) => ({ ...e, number: docRef(e.number), detail: sales.byRef.get(docRef(e.number)) ?? [] })),
    session.register.agency.code,
  );
  const moment = (d: Date) => `${dayFmt.format(d)} ${timeFmt.format(d)}`;
  return {
    ...statement,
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
  return cashStatement(ctx, id, from, until);
}

/** Paramètres d'URL communs à la fenêtre et à l'export. */
export function parseStatementParams(get: (key: string) => string | undefined) {
  const raw = get("type") ?? "";
  // Anciennes adresses du relevé tiers : ?type=clients|fournisseurs.
  const kind: StatementKind = raw.startsWith("fournisseur") ? "fournisseur" : raw === "banque" ? "banque" : raw === "caisse" ? "caisse" : "client";
  const valid = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
  const until = valid(get("au")) ?? todayIso();
  const from = valid(get("du")) ?? `${until.slice(0, 4)}-01-01`;
  return { kind, id: get("id") || null, from, until };
}
