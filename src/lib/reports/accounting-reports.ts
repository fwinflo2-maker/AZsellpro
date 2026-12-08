// États comptables SYSCOHADA révisé calculés CÔTÉ SERVEUR pour l'édition
// PDF : grand livre d'un compte (solde d'ouverture, solde progressif,
// totaux, solde de clôture), balance générale à 6 colonnes, et soldes
// intermédiaires de gestion (fonction pure, réutilisée par la direction).

import { prisma } from "@/lib/prisma";
import { getBalance, getGrandLivre, getOpeningBalance, type BalancePeriod } from "@/lib/compta";
import { syncStockVariation } from "@/lib/stock-accounting";

const round2 = (v: number) => Math.round(v * 100) / 100;

export const CLASS_LABELS: Record<number, string> = {
  1: "Comptes de ressources durables",
  2: "Comptes d'actif immobilisé",
  3: "Comptes de stocks",
  4: "Comptes de tiers",
  5: "Comptes de trésorerie",
  6: "Comptes de charges des activités ordinaires",
  7: "Comptes de produits des activités ordinaires",
  8: "Comptes des autres charges et des autres produits",
  9: "Comptes des engagements hors bilan et analytiques",
};

// ─── Grand livre d'un compte ────────────────────────────────────────────────

export interface AccountStatementRow {
  date: Date;
  journal: string;
  reference: string | null;
  label: string;
  lettrage: string | null;
  debit: number;
  credit: number;
  /** Solde progressif (débit − crédit), solde d'ouverture inclus. */
  balance: number;
}

export interface AccountStatement {
  account: { id: string; code: string; label: string; class: number };
  opening: { debit: number; credit: number; balance: number };
  rows: AccountStatementRow[];
  movements: { debit: number; credit: number; count: number };
  closing: { debit: number; credit: number; balance: number };
  truncated: boolean;
}

/** Calcule le solde progressif à partir d'un solde d'ouverture (fonction pure). */
export function runningBalances<T extends { debit: number; credit: number }>(opening: number, lines: T[]): (T & { balance: number })[] {
  let bal = opening;
  return lines.map((l) => {
    bal = round2(bal + l.debit - l.credit);
    return { ...l, balance: bal };
  });
}

export async function buildAccountStatement(
  companyId: string,
  accountId: string,
  agencyIds: string[] | undefined,
  period: BalancePeriod,
): Promise<AccountStatement | null> {
  await syncStockVariation(companyId);
  const account = await prisma.account.findFirst({
    where: { id: accountId, companyId },
    select: { id: true, code: true, label: true, class: true },
  });
  if (!account) return null;

  const [opening, lines] = await Promise.all([
    getOpeningBalance(companyId, accountId, agencyIds, period),
    getGrandLivre(companyId, accountId, agencyIds, period),
  ]);
  const openingBalance = round2(opening.debit - opening.credit);
  const rows = runningBalances(openingBalance, lines.map((l) => ({
    date: l.entry.entryDate,
    journal: l.entry.journal.code,
    reference: l.entry.reference,
    label: l.entry.label,
    lettrage: l.lettrage,
    debit: Number(l.debit),
    credit: Number(l.credit),
  })));
  const mvD = round2(rows.reduce((s, r) => s + r.debit, 0));
  const mvC = round2(rows.reduce((s, r) => s + r.credit, 0));
  const closingBalance = round2(openingBalance + mvD - mvC);
  return {
    account,
    opening: { debit: round2(opening.debit), credit: round2(opening.credit), balance: openingBalance },
    rows,
    movements: { debit: mvD, credit: mvC, count: rows.length },
    closing: {
      debit: closingBalance > 0 ? closingBalance : 0,
      credit: closingBalance < 0 ? -closingBalance : 0,
      balance: closingBalance,
    },
    truncated: rows.length >= 3000,
  };
}

// ─── Balance générale à 6 colonnes ──────────────────────────────────────────

export interface BalanceRow {
  code: string;
  label: string;
  class: number;
  openingD: number; openingC: number;
  moveD: number; moveC: number;
  closingD: number; closingC: number;
}

/**
 * Combine la balance d'ouverture (cumul au jour précédant l'exercice) et la
 * balance de clôture en balance à 6 colonnes (fonction pure). Les soldes
 * sont présentés du côté de leur sens (débiteur / créditeur).
 */
export function mergeSixColumnBalance(
  opening: { code: string; label: string; class: number; debit: number; credit: number; balance: number }[],
  closing: { code: string; label: string; class: number; debit: number; credit: number; balance: number }[],
): BalanceRow[] {
  const open = new Map(opening.map((r) => [r.code, r]));
  const close = new Map(closing.map((r) => [r.code, r]));
  const codes = new Set([...open.keys(), ...close.keys()]);
  const out: BalanceRow[] = [];
  for (const code of codes) {
    const o = open.get(code);
    const c = close.get(code);
    const cls = c?.class ?? o!.class;
    // Comptes de gestion (6-8) : remis à zéro à chaque exercice.
    const gestion = cls >= 6 && cls <= 8;
    const oD = gestion ? 0 : o?.debit ?? 0;
    const oC = gestion ? 0 : o?.credit ?? 0;
    const ob = oD - oC;
    // Cumuls de clôture − cumuls d'ouverture = mouvements de l'exercice.
    const moveD = round2(Math.max(0, (c?.debit ?? oD) - oD));
    const moveC = round2(Math.max(0, (c?.credit ?? oC) - oC));
    const cb = ob + moveD - moveC;
    out.push({
      code, label: c?.label ?? o!.label, class: cls,
      openingD: round2(Math.max(0, ob)), openingC: round2(Math.max(0, -ob)),
      moveD, moveC,
      closingD: round2(Math.max(0, cb)), closingC: round2(Math.max(0, -cb)),
    });
  }
  return out
    .filter((r) => r.openingD || r.openingC || r.moveD || r.moveC || r.closingD || r.closingC)
    .sort((a, b) => a.code.localeCompare(b.code, "fr", { numeric: true }));
}

export async function buildGeneralBalance(companyId: string, agencyIds: string[] | undefined, period: BalancePeriod) {
  await syncStockVariation(companyId);
  const dayBefore = new Date(period.startDate.getTime() - 86_400_000);
  const [openingRows, closingRows] = await Promise.all([
    getBalance(companyId, agencyIds, { startDate: period.startDate, endDate: dayBefore }),
    getBalance(companyId, agencyIds, period),
  ]);
  const rows = mergeSixColumnBalance(openingRows, closingRows);
  const sum = (k: keyof BalanceRow) => round2(rows.reduce((s, r) => s + (r[k] as number), 0));
  const totals = {
    openingD: sum("openingD"), openingC: sum("openingC"),
    moveD: sum("moveD"), moveC: sum("moveC"),
    closingD: sum("closingD"), closingC: sum("closingC"),
  };
  return {
    rows,
    totals,
    balanced: Math.abs(totals.closingD - totals.closingC) < 0.5 && Math.abs(totals.moveD - totals.moveC) < 0.5,
  };
}

// ─── Soldes intermédiaires de gestion (SYSCOHADA révisé) ────────────────────

export interface SigInputRow { code: string; debit: number; credit: number }

export interface SigResult {
  ventesMarchandises: number;
  chiffreAffaires: number;
  margeCommerciale: number;
  valeurAjoutee: number;
  chargesPersonnel: number;
  ebe: number;
  resultatExploitation: number;
  resultatFinancier: number;
  rao: number;
  resultatHao: number;
  participation: number;
  impot: number;
  resultatNet: number;
}

/**
 * Soldes intermédiaires de gestion à partir des mouvements des comptes de
 * gestion (classes 6, 7, 8). Convention : net = crédit − débit, donc produits
 * positifs et charges négatives. Le résultat net est le total exact des
 * classes 6 à 8, quelles que soient les rubriques.
 */
export function computeSig(rows: SigInputRow[]): SigResult {
  const p = (prefixes: string[], excludes: string[] = []) => rows
    .filter((r) => prefixes.some((x) => r.code.startsWith(x)) && !excludes.some((x) => r.code.startsWith(x)))
    .reduce((s, r) => s + r.credit - r.debit, 0);

  const ventesMarchandises = p(["701"]);
  const chiffreAffaires = p(["70"]);
  const margeCommerciale = p(["701"]) + p(["601", "6031"]);
  const valeurAjoutee = p(["70", "71", "72", "73", "75", "78"], ["787"]) + p(["60", "61", "62", "63", "64", "65"]);
  const chargesPersonnel = p(["66"]);
  const ebe = valeurAjoutee + chargesPersonnel;
  const resultatExploitation = ebe + p(["79"], ["797"]) + p(["68", "69"], ["687", "697"]);
  const resultatFinancier = p(["77", "787", "797"]) + p(["67", "687", "697"]);
  const rao = resultatExploitation + resultatFinancier;
  const resultatHao = p(["81", "82", "83", "84", "85", "86", "88"]);
  const participation = p(["87"]);
  const impot = p(["89"]);
  const resultatNet = rows
    .filter((r) => /^[678]/.test(r.code))
    .reduce((s, r) => s + r.credit - r.debit, 0);
  const r = (v: number) => Math.round(v);
  return {
    ventesMarchandises: r(ventesMarchandises),
    chiffreAffaires: r(chiffreAffaires),
    margeCommerciale: r(margeCommerciale),
    valeurAjoutee: r(valeurAjoutee),
    chargesPersonnel: r(-chargesPersonnel),
    ebe: r(ebe),
    resultatExploitation: r(resultatExploitation),
    resultatFinancier: r(resultatFinancier),
    rao: r(rao),
    resultatHao: r(resultatHao),
    participation: r(-participation),
    impot: r(-impot),
    resultatNet: r(resultatNet),
  };
}

/** Mouvements des comptes de gestion d'une période, prêts pour computeSig. */
export async function loadSigRows(
  companyId: string,
  range: { gte: Date; lt: Date },
  agencyIds: string[] | undefined,
): Promise<SigInputRow[]> {
  await syncStockVariation(companyId);
  const lines = await prisma.journalEntryLine.findMany({
    where: {
      entry: { companyId, entryDate: range },
      account: { class: { in: [6, 7, 8] } },
      ...(agencyIds ? { agencyId: { in: agencyIds } } : {}),
    },
    select: { debit: true, credit: true, account: { select: { code: true } } },
  });
  const by = new Map<string, SigInputRow>();
  for (const l of lines) {
    const row = by.get(l.account.code) ?? { code: l.account.code, debit: 0, credit: 0 };
    row.debit += Number(l.debit);
    row.credit += Number(l.credit);
    by.set(l.account.code, row);
  }
  return [...by.values()];
}
