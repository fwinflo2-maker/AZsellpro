// Système minimal de trésorerie (SMT) — SYSCOHADA révisé (AUDCIF, art. 13 et
// suivants). Destiné aux très petites entités dont le chiffre d'affaires
// annuel HT ne dépasse pas : 60 M FCFA (négoce), 40 M (artisanat et
// assimilés), 30 M (services). Comptabilité de trésorerie : un livre des
// recettes et des dépenses, puis bilan / compte de résultat / tableau de
// trésorerie simplifiés et notes annexes.
//
// Ici le livre est DÉRIVÉ du grand livre : chaque mouvement d'un compte de
// trésorerie (classe 5) est une recette (débit) ou une dépense (crédit),
// classé selon sa contrepartie. Les virements de compte à compte (pièces
// 100 % trésorerie) sont exclus. Aucune double saisie.

import { prisma } from "@/lib/prisma";

export type SmtActivity = "negoce" | "artisanat" | "services";
export const SMT_THRESHOLDS: Record<SmtActivity, number> = { negoce: 60_000_000, artisanat: 40_000_000, services: 30_000_000 };
export const SMT_ACTIVITY_LABEL: Record<SmtActivity, string> = { negoce: "Négoce", artisanat: "Artisanat et assimilés", services: "Services" };
export interface SmtConfig { system: "normal" | "smt"; activity: SmtActivity }

const CONFIG_KEY = "accounting.smt";

export async function getSmtConfig(companyId: string): Promise<SmtConfig> {
  const row = await prisma.companySetting.findUnique({ where: { companyId_key: { companyId, key: CONFIG_KEY } }, select: { value: true } });
  const v = (row?.value ?? {}) as Partial<SmtConfig>;
  return { system: v.system === "smt" ? "smt" : "normal", activity: v.activity && v.activity in SMT_THRESHOLDS ? v.activity : "negoce" };
}

export async function saveSmtConfig(companyId: string, cfg: SmtConfig, userId?: string | null) {
  await prisma.companySetting.upsert({
    where: { companyId_key: { companyId, key: CONFIG_KEY } },
    create: { companyId, key: CONFIG_KEY, value: cfg as unknown as object, updatedById: userId ?? null },
    update: { value: cfg as unknown as object, version: { increment: 1 }, updatedById: userId ?? null },
  });
}

// Rubriques du livre (ordre d'affichage).
export const RECEIPT_CATS = ["Ventes encaissées", "Autres produits encaissés", "Apports de l'exploitant / capital", "Emprunts reçus", "Cessions d'immobilisations", "Autres recettes"] as const;
export const EXPENSE_CATS = ["Achats de marchandises et matières", "Transports et services extérieurs", "Impôts et taxes", "Charges de personnel", "Frais financiers", "Autres charges", "Investissements (immobilisations)", "Remboursements d'emprunts", "Prélèvements de l'exploitant", "Autres dépenses"] as const;

function receiptCategory(code: string): string {
  if (code.startsWith("70") || code.startsWith("41")) return "Ventes encaissées";
  if (/^7[1-9]/.test(code) || code.startsWith("44")) return "Autres produits encaissés";
  if (code.startsWith("10") || code.startsWith("46")) return "Apports de l'exploitant / capital";
  if (code.startsWith("16") || code.startsWith("17")) return "Emprunts reçus";
  if (code.startsWith("82") || code.startsWith("2")) return "Cessions d'immobilisations";
  return "Autres recettes";
}
function expenseCategory(code: string): string {
  if (code.startsWith("60") || code.startsWith("40")) return "Achats de marchandises et matières";
  if (code.startsWith("61") || code.startsWith("62") || code.startsWith("63")) return "Transports et services extérieurs";
  if (code.startsWith("64") || code.startsWith("44") || code.startsWith("89")) return "Impôts et taxes";
  if (code.startsWith("66") || code.startsWith("42") || code.startsWith("43")) return "Charges de personnel";
  if (code.startsWith("67")) return "Frais financiers";
  if (code.startsWith("6") || code.startsWith("8")) return "Autres charges";
  if (code.startsWith("2")) return "Investissements (immobilisations)";
  if (code.startsWith("16") || code.startsWith("17")) return "Remboursements d'emprunts";
  if (code.startsWith("10") || code.startsWith("46")) return "Prélèvements de l'exploitant";
  return "Autres dépenses";
}

export interface SmtBookLine {
  date: Date; journal: string; reference: string | null; label: string; treasury: string;
  receipt: number; expense: number; category: string; counterpart: string;
}

const isTreasury = (code: string, cls: number) => cls === 5 && !code.startsWith("50");

/** Livre des recettes et des dépenses d'une période. */
export async function smtBook(companyId: string, from: Date, to: Date) {
  const entries = await prisma.journalEntry.findMany({
    where: { companyId, isPosted: true, entryDate: { gte: from, lte: to }, lines: { some: { account: { class: 5 } } } },
    select: {
      entryDate: true, reference: true, label: true, journal: { select: { code: true } },
      lines: { select: { debit: true, credit: true, account: { select: { code: true, class: true, label: true } } } },
    },
    orderBy: [{ entryDate: "asc" }, { createdAt: "asc" }],
  });
  const book: SmtBookLine[] = [];
  for (const e of entries) {
    const treasury = e.lines.filter((l) => isTreasury(l.account.code, l.account.class));
    const others = e.lines.filter((l) => !isTreasury(l.account.code, l.account.class));
    if (!treasury.length || !others.length) continue; // virement interne
    // Contrepartie principale = ligne non-trésorerie au montant le plus élevé.
    const main = [...others].sort((a, b) => Number(b.debit) + Number(b.credit) - Number(a.debit) - Number(a.credit))[0];
    for (const t of treasury) {
      const d = Number(t.debit), c = Number(t.credit);
      if (d === 0 && c === 0) continue;
      book.push({
        date: e.entryDate, journal: e.journal.code, reference: e.reference, label: e.label, treasury: t.account.code,
        receipt: d, expense: c,
        category: d > 0 ? receiptCategory(main.account.code) : expenseCategory(main.account.code),
        counterpart: `${main.account.code} ${main.account.label}`,
      });
    }
  }
  return book;
}

/** Solde des comptes de trésorerie à une date (incluse). */
async function treasuryBalance(companyId: string, until: Date) {
  const agg = await prisma.journalEntryLine.aggregate({
    where: { account: { companyId, class: 5, NOT: { code: { startsWith: "50" } } }, entry: { companyId, isPosted: true, entryDate: { lte: until } } },
    _sum: { debit: true, credit: true },
  });
  return Number(agg._sum.debit ?? 0) - Number(agg._sum.credit ?? 0);
}

/** Solde (débit − crédit) cumulé d'un groupe de préfixes à une date. */
async function balanceOf(companyId: string, prefixes: string[], until: Date) {
  const agg = await prisma.journalEntryLine.aggregate({
    where: { account: { companyId, OR: prefixes.map((p) => ({ code: { startsWith: p } })) }, entry: { companyId, isPosted: true, entryDate: { lte: until } } },
    _sum: { debit: true, credit: true },
  });
  return Number(agg._sum.debit ?? 0) - Number(agg._sum.credit ?? 0);
}

/** Chiffre d'affaires HT (comptes 70) de la période. */
export async function turnoverHT(companyId: string, from: Date, to: Date) {
  const agg = await prisma.journalEntryLine.aggregate({
    where: { account: { companyId, code: { startsWith: "70" } }, entry: { companyId, isPosted: true, entryDate: { gte: from, lte: to } } },
    _sum: { debit: true, credit: true },
  });
  return Number(agg._sum.credit ?? 0) - Number(agg._sum.debit ?? 0);
}

/** États SMT : trésorerie, résultat, bilan simplifié, éligibilité. */
export async function smtStatements(companyId: string, from: Date, to: Date) {
  const cfg = await getSmtConfig(companyId);
  const dayBefore = new Date(from.getTime() - 1);
  const [book, openingCash, closingCash, ca, stocksEnd, stocksStart, recvEnd, recvStart, payEnd, payStart, fixedEnd, loansEnd, equityEnd] = await Promise.all([
    smtBook(companyId, from, to),
    treasuryBalance(companyId, dayBefore),
    treasuryBalance(companyId, to),
    turnoverHT(companyId, from, to),
    balanceOf(companyId, ["3"], to), balanceOf(companyId, ["3"], dayBefore),
    balanceOf(companyId, ["41"], to), balanceOf(companyId, ["41"], dayBefore),
    balanceOf(companyId, ["40"], to), balanceOf(companyId, ["40"], dayBefore),
    balanceOf(companyId, ["2"], to),
    balanceOf(companyId, ["16", "17"], to),
    balanceOf(companyId, ["10", "11", "12"], to),
  ]);
  const sum = (cats: readonly string[], key: "receipt" | "expense") =>
    cats.map((c) => ({ category: c, amount: book.filter((b) => b.category === c).reduce((s, b) => s + b[key], 0) }));
  const receipts = sum(RECEIPT_CATS, "receipt");
  const expenses = sum(EXPENSE_CATS, "expense");
  const totalIn = receipts.reduce((s, r) => s + r.amount, 0);
  const totalOut = expenses.reduce((s, r) => s + r.amount, 0);

  // Résultat SMT : recettes et dépenses d'exploitation, corrigées des
  // variations de stocks, de créances clients et de dettes fournisseurs.
  const opIn = receipts.filter((r) => ["Ventes encaissées", "Autres produits encaissés"].includes(r.category)).reduce((s, r) => s + r.amount, 0);
  const opOut = expenses.filter((r) => ["Achats de marchandises et matières", "Transports et services extérieurs", "Impôts et taxes", "Charges de personnel", "Frais financiers", "Autres charges"].includes(r.category)).reduce((s, r) => s + r.amount, 0);
  const dStock = stocksEnd - stocksStart;
  const dRecv = recvEnd - recvStart;
  const dPay = -(payEnd - payStart); // dettes fournisseurs (solde créditeur) en positif
  const result = opIn - opOut + dStock + dRecv - dPay;

  const threshold = SMT_THRESHOLDS[cfg.activity];
  return {
    config: cfg, from, to, book,
    receipts, expenses, totalIn, totalOut,
    cash: { opening: openingCash, closing: closingCash, flow: totalIn - totalOut },
    result: { opIn, opOut, dStock, dRecv, dPay, value: result },
    balance: {
      fixed: Math.max(0, fixedEnd), stocks: Math.max(0, stocksEnd), receivables: Math.max(0, recvEnd), cash: closingCash,
      payables: Math.max(0, -payEnd), loans: Math.max(0, -loansEnd), equity: -equityEnd,
    },
    eligibility: { turnover: ca, threshold, eligible: ca <= threshold },
  };
}
