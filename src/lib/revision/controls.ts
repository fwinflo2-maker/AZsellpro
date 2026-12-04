// ─── Révision comptable — règles de contrôle pures ──────────────────────────
// Chaque règle est une fonction indépendante et testable : elle reçoit un
// instantané des données comptables et retourne des anomalies candidates.
// Aucune dépendance Prisma — les tests unitaires couvrent chaque règle.

import { computeBalance6, type EntryLineRow } from "@/lib/dsf/engine";
import {
  CLIENT_ACCOUNT_PREFIXES,
  OHADA_STANDARD,
  SUPPLIER_ACCOUNT_PREFIXES,
  WAITING_ACCOUNT_PREFIX,
} from "@/lib/ohada-plan";

export type Severity = "BLOCKING" | "WARNING" | "INFO";
export type EntityType = "journal_entry" | "account" | "fiscal_year";

export interface FindingDraft {
  checkCode: string;
  severity: Severity;
  message: string;
  detail?: Record<string, unknown>;
  entityType?: EntityType;
  entityId?: string;
  /** Clé d'unicité logique : checkCode + cible (compte, écriture, exercice…). */
  dedupeKey: string;
}

// ─── Données d'entrée (chargées par store.ts) ───────────────────────────────

export interface RevAccount {
  id: string;
  code: string;
  label: string;
  class: number;
  isActive: boolean;
}

export interface RevEntry {
  id: string;
  journalId: string;
  journalCode: string;
  entryDate: Date;
  reference: string | null;
  label: string;
  sourceType: string | null;
  sourceId: string | null;
  isPosted: boolean;
  fiscalYearId: string | null;
}

export interface RevLine extends EntryLineRow {
  agencyId?: string | null;
  lettrage?: string | null;
}

export interface RevYear {
  id: string;
  label: string;
  startDate: Date;
  endDate: Date;
  status: string;
}

export interface ControlContext {
  accounts: RevAccount[];
  entries: RevEntry[];
  lines: RevLine[];
  years: RevYear[];
}

export interface ControlRule {
  code: string;
  label: string;
  description: string;
  run: (ctx: ControlContext) => FindingDraft[];
}

// ─── Helpers ────────────────────────────────────────────────────────────────

const r2 = (n: number) => Math.round(n * 100) / 100;
const startsWithAny = (code: string, prefixes: string[]) => prefixes.some((p) => code.startsWith(p));

function entryTotals(lines: RevLine[]) {
  let debit = 0;
  let credit = 0;
  for (const l of lines) {
    debit += l.debit;
    credit += l.credit;
  }
  return { debit: r2(debit), credit: r2(credit) };
}

// ─── Règles ─────────────────────────────────────────────────────────────────

/** Équilibre débit = crédit de chaque écriture postée. */
export const checkEntryBalance: ControlRule = {
  code: "EQUILIBRE_ECRITURE",
  label: "Écritures déséquilibrées",
  description: "Total débit ≠ total crédit sur une écriture postée.",
  run: ({ entries, lines }) => {
    const byEntry = new Map<string, RevLine[]>();
    for (const l of lines) {
      const list = byEntry.get(l.entryId) ?? [];
      list.push(l);
      byEntry.set(l.entryId, list);
    }
    const out: FindingDraft[] = [];
    for (const e of entries) {
      if (!e.isPosted) continue;
      const el = byEntry.get(e.id) ?? [];
      const { debit, credit } = entryTotals(el);
      if (Math.abs(debit - credit) > 0.005) {
        out.push({
          checkCode: "EQUILIBRE_ECRITURE",
          severity: "BLOCKING",
          message: `Écriture déséquilibrée (${e.journalCode} du ${e.entryDate.toISOString().slice(0, 10)}) : débit ${debit} ≠ crédit ${credit}.`,
          detail: { debit, credit, ecart: r2(debit - credit), label: e.label, reference: e.reference },
          entityType: "journal_entry",
          entityId: e.id,
          dedupeKey: `entry:${e.id}`,
        });
      }
    }
    return out;
  },
};

/** Date de l'écriture dans un exercice ouvert et cohérente avec fiscalYearId. */
export const checkEntryDates: ControlRule = {
  code: "DATE_HORS_EXERCICE",
  label: "Dates hors exercice",
  description: "Écriture datée en dehors de tout exercice ou rattachée au mauvais exercice.",
  run: ({ entries, years }) => {
    const out: FindingDraft[] = [];
    const yearById = new Map(years.map((y) => [y.id, y]));
    for (const e of entries) {
      if (!e.isPosted) continue;
      const covering = years.find(
        (y) => e.entryDate >= y.startDate && e.entryDate <= y.endDate,
      );
      if (!covering) {
        out.push({
          checkCode: "DATE_HORS_EXERCICE",
          severity: "BLOCKING",
          message: `Écriture du ${e.entryDate.toISOString().slice(0, 10)} hors de tout exercice (${e.journalCode} — ${e.label}).`,
          detail: { date: e.entryDate.toISOString().slice(0, 10), journal: e.journalCode, label: e.label },
          entityType: "journal_entry",
          entityId: e.id,
          dedupeKey: `date:${e.id}`,
        });
        continue;
      }
      if (e.fiscalYearId && e.fiscalYearId !== covering.id) {
        const attached = yearById.get(e.fiscalYearId);
        out.push({
          checkCode: "DATE_HORS_EXERCICE",
          severity: "WARNING",
          message: `Écriture du ${e.entryDate.toISOString().slice(0, 10)} rattachée à l'exercice ${attached?.label ?? e.fiscalYearId} alors qu'elle appartient à ${covering.label}.`,
          detail: { date: e.entryDate.toISOString().slice(0, 10), attachedYear: attached?.label ?? e.fiscalYearId, coveringYear: covering.label },
          entityType: "journal_entry",
          entityId: e.id,
          dedupeKey: `fy:${e.id}`,
        });
      }
    }
    return out;
  },
};

/** Comptes utilisés mais inexistants ou désactivés. */
export const checkAccountValidity: ControlRule = {
  code: "COMPTE_INACTIF",
  label: "Comptes inexistants ou inactifs",
  description: "Lignes d'écriture sur un compte inconnu ou désactivé.",
  run: ({ accounts, lines }) => {
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const bad = new Map<string, { count: number; total: number }>();
    for (const l of lines) {
      const acc = byId.get(l.accountId);
      if (acc && acc.isActive) continue;
      const key = l.accountId;
      const row = bad.get(key) ?? { count: 0, total: 0 };
      row.count += 1;
      row.total += l.debit + l.credit;
      bad.set(key, row);
    }
    return [...bad.entries()].map(([accountId, agg]) => {
      const acc = byId.get(accountId);
      return {
        checkCode: "COMPTE_INACTIF",
        severity: "WARNING" as Severity,
        message: `Compte ${acc ? `${acc.code} — ${acc.label} (désactivé)` : accountId} utilisé sur ${agg.count} ligne(s) pour ${r2(agg.total)} F.`,
        detail: { accountId, accountCode: acc?.code ?? null, lines: agg.count, total: r2(agg.total) },
        entityType: "account" as EntityType,
        entityId: accountId,
        dedupeKey: `inactive:${accountId}`,
      };
    });
  },
};

/** Conformité du code compte au plan OHADA (préfixe de la nomenclature). */
export const checkOhadaConformity: ControlRule = {
  code: "COMPTE_HORS_PLAN",
  label: "Comptes hors plan OHADA",
  description: "Compte actif dont le code ne correspond à aucune rubrique du plan OHADA révisé.",
  run: ({ accounts }) => {
    const out: FindingDraft[] = [];
    for (const a of accounts) {
      if (!a.isActive || a.class < 1 || a.class > 9) continue;
      const conform = OHADA_STANDARD.some(
        ([code, , cls]) => cls === a.class && (a.code.startsWith(code) || code.startsWith(a.code)),
      );
      if (!conform) {
        out.push({
          checkCode: "COMPTE_HORS_PLAN",
          severity: "WARNING",
          message: `Compte ${a.code} — ${a.label} (classe ${a.class}) sans correspondance dans le plan OHADA révisé.`,
          detail: { accountCode: a.code, label: a.label, class: a.class },
          entityType: "account",
          entityId: a.id,
          dedupeKey: `ohada:${a.id}`,
        });
      }
    }
    return out;
  },
};

/**
 * Continuité des soldes entre exercices : le solde de clôture de N-1 doit
 * égaler le solde d'ouverture de N, compte par compte.
 */
export const checkYearContinuity: ControlRule = {
  code: "CONTINUITE_EXERCICES",
  label: "Rupture de continuité entre exercices",
  description: "Solde de clôture de l'exercice N-1 différent du solde d'ouverture de N.",
  run: ({ accounts, lines, years }) => {
    const sorted = [...years].sort((a, b) => a.startDate.getTime() - b.startDate.getTime());
    const out: FindingDraft[] = [];
    const accById = new Map(accounts.map((a) => [a.id, a]));

    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const curr = sorted[i];
      // Clôture N-1 : lignes jusqu'à endDate(prev). Ouverture N : lignes avant startDate(curr).
      const closePrev = computeBalance6(accounts, lines, { startDate: prev.startDate, endDate: prev.endDate });
      const openCurr = computeBalance6(accounts, lines, { startDate: curr.startDate, endDate: curr.endDate });
      const openById = new Map(openCurr.map((r) => [r.accountId, r]));
      for (const row of closePrev) {
        const open = openById.get(row.accountId);
        const openNet = open ? r2(open.openDebit - open.openCredit) : 0;
        const closeNet = r2(row.closeDebit - row.closeCredit);
        if (Math.abs(openNet - closeNet) > 0.01) {
          const acc = accById.get(row.accountId);
          out.push({
            checkCode: "CONTINUITE_EXERCICES",
            severity: "WARNING",
            message: `Rupture de continuité sur ${acc?.code ?? row.accountId} (${acc?.label ?? ""}) entre ${prev.label} et ${curr.label} : clôture ${closeNet} ≠ ouverture ${openNet}.`,
            detail: { accountId: row.accountId, accountCode: acc?.code ?? null, prevYear: prev.label, currYear: curr.label, closeNet, openNet, ecart: r2(openNet - closeNet) },
            entityType: "account",
            entityId: row.accountId,
            dedupeKey: `continuity:${row.accountId}:${prev.id}:${curr.id}`,
          });
        }
      }
    }
    return out;
  },
};

/** Soldes anormaux des comptes de tiers (client créditeur, fournisseur débiteur). */
export const checkAbnormalTierBalances: ControlRule = {
  code: "SOLDE_ANORMAL_TIERS",
  label: "Soldes anormaux des comptes de tiers",
  description: "Client avec solde créditeur ou fournisseur avec solde débiteur sur l'exercice courant.",
  run: ({ accounts, lines, years }) => {
    const out: FindingDraft[] = [];
    const current = years.filter((y) => y.status === "OPEN").sort((a, b) => b.startDate.getTime() - a.startDate.getTime())[0]
      ?? [...years].sort((a, b) => b.startDate.getTime() - a.startDate.getTime())[0];
    if (!current) return out;
    const balance = computeBalance6(accounts, lines, current);
    for (const row of balance) {
      if (Math.abs(row.net) < 0.01) continue;
      const isClient = startsWithAny(row.code, CLIENT_ACCOUNT_PREFIXES);
      const isSupplier = startsWithAny(row.code, SUPPLIER_ACCOUNT_PREFIXES);
      if (isClient && row.net < 0) {
        out.push({
          checkCode: "SOLDE_ANORMAL_TIERS",
          severity: "WARNING",
          message: `Client créditeur : compte ${row.code} — ${row.label} présente un solde créditeur de ${r2(-row.net)} F (avances reçues ou erreur d'imputation).`,
          detail: { accountId: row.accountId, accountCode: row.code, solde: r2(-row.net), nature: "client_crediteur" },
          entityType: "account",
          entityId: row.accountId,
          dedupeKey: `tiers:${row.accountId}:${current.id}`,
        });
      } else if (isSupplier && row.net > 0) {
        out.push({
          checkCode: "SOLDE_ANORMAL_TIERS",
          severity: "WARNING",
          message: `Fournisseur débiteur : compte ${row.code} — ${row.label} présente un solde débiteur de ${r2(row.net)} F (trop-perçu ou erreur d'imputation).`,
          detail: { accountId: row.accountId, accountCode: row.code, solde: r2(row.net), nature: "fournisseur_debiteur" },
          entityType: "account",
          entityId: row.accountId,
          dedupeKey: `tiers:${row.accountId}:${current.id}`,
        });
      }
    }
    return out;
  },
};

/** Comptes d'attente (classe 47) non soldés en fin d'exercice. */
export const checkWaitingAccounts: ControlRule = {
  code: "COMPTE_ATTENTE_NON_SOLDE",
  label: "Comptes d'attente non soldés",
  description: "Comptes transitoires ou d'attente (classe 47) avec un solde résiduel.",
  run: ({ accounts, lines, years }) => {
    const out: FindingDraft[] = [];
    const sorted = [...years].sort((a, b) => b.startDate.getTime() - a.startDate.getTime());
    const current = sorted.find((y) => y.status === "OPEN") ?? sorted[0];
    if (!current) return out;
    const balance = computeBalance6(accounts, lines, current);
    for (const row of balance) {
      if (!row.code.startsWith(WAITING_ACCOUNT_PREFIX) || Math.abs(row.net) < 0.01) continue;
      out.push({
        checkCode: "COMPTE_ATTENTE_NON_SOLDE",
        severity: "WARNING",
        message: `Compte d'attente non soldé : ${row.code} — ${row.label}, solde ${r2(row.net)} F à la clôture de ${current.label}.`,
        detail: { accountId: row.accountId, accountCode: row.code, solde: r2(row.net), year: current.label },
        entityType: "account",
        entityId: row.accountId,
        dedupeKey: `waiting:${row.accountId}:${current.id}`,
      });
    }
    return out;
  },
};

/** Écritures manuelles sans référence de pièce justificative. */
export const checkMissingPiece: ControlRule = {
  code: "ECRITURE_SANS_PIECE",
  label: "Écritures sans pièce justificative",
  description: "Écriture manuelle (OD) sans référence de pièce jointe.",
  run: ({ entries }) => {
    const out: FindingDraft[] = [];
    for (const e of entries) {
      if (!e.isPosted) continue;
      const manual = e.sourceType === "manual" || e.sourceType === null || e.sourceType === "od";
      if (!manual) continue;
      if (e.reference && e.reference.trim() !== "") continue;
      out.push({
        checkCode: "ECRITURE_SANS_PIECE",
        severity: "INFO",
        message: `Écriture manuelle sans pièce justificative : ${e.journalCode} du ${e.entryDate.toISOString().slice(0, 10)} — ${e.label}.`,
        detail: { date: e.entryDate.toISOString().slice(0, 10), journal: e.journalCode, label: e.label, sourceType: e.sourceType },
        entityType: "journal_entry",
        entityId: e.id,
        dedupeKey: `piece:${e.id}`,
      });
    }
    return out;
  },
};

/** Doublons probables : même journal, même date, même montant, libellé proche. */
export const checkDuplicateEntries: ControlRule = {
  code: "DOUBLON_ECRITURE",
  label: "Écritures en double probables",
  description: "Plusieurs écritures quasi identiques (journal, date, montant, libellé) sur la même période.",
  run: ({ entries, lines }) => {
    const totals = new Map<string, { debit: number; credit: number }>();
    const byEntry = new Map<string, RevLine[]>();
    for (const l of lines) {
      const list = byEntry.get(l.entryId) ?? [];
      list.push(l);
      byEntry.set(l.entryId, list);
    }
    for (const e of entries) {
      if (!e.isPosted || e.sourceType === "extourne") continue;
      const t = entryTotals(byEntry.get(e.id) ?? []);
      totals.set(e.id, t);
    }
    const groups = new Map<string, RevEntry[]>();
    for (const e of entries) {
      if (!e.isPosted || e.sourceType === "extourne") continue;
      const t = totals.get(e.id);
      if (!t || t.debit === 0) continue;
      const label = e.label.trim().toLowerCase().replace(/\s+/g, " ");
      const key = `${e.journalId}|${e.entryDate.toISOString().slice(0, 10)}|${t.debit}|${label}`;
      const list = groups.get(key) ?? [];
      list.push(e);
      groups.set(key, list);
    }
    const out: FindingDraft[] = [];
    for (const [, group] of groups) {
      if (group.length < 2) continue;
      for (const e of group) {
        out.push({
          checkCode: "DOUBLON_ECRITURE",
          severity: "WARNING",
          message: `Écriture probablement en double : ${e.journalCode} du ${e.entryDate.toISOString().slice(0, 10)} — ${e.label} (${group.length} occurrences).`,
          detail: { date: e.entryDate.toISOString().slice(0, 10), journal: e.journalCode, label: e.label, occurrences: group.map((g) => g.id) },
          entityType: "journal_entry",
          entityId: e.id,
          dedupeKey: `dup:${e.id}`,
        });
      }
    }
    return out;
  },
};

/**
 * Cadrage des comptes de tiers : soldes non lettrés sur les comptes
 * clients/fournisseurs (411/401 et assimilés) — informatif.
 */
export const checkUntiedTiers: ControlRule = {
  code: "TIERS_NON_LETTRES",
  label: "Comptes de tiers non lettrés",
  description: "Montants non lettrés sur les comptes clients et fournisseurs à la clôture de l'exercice courant.",
  run: ({ accounts, lines, years }) => {
    const sorted = [...years].sort((a, b) => b.startDate.getTime() - a.startDate.getTime());
    const current = sorted.find((y) => y.status === "OPEN") ?? sorted[0];
    if (!current) return [];
    const accById = new Map(accounts.map((a) => [a.id, a]));
    const agg = new Map<string, { debit: number; credit: number; count: number }>();
    for (const l of lines) {
      if (l.entryDate < current.startDate || l.entryDate > current.endDate) continue;
      const acc = accById.get(l.accountId);
      if (!acc) continue;
      const isTier = startsWithAny(acc.code, [...CLIENT_ACCOUNT_PREFIXES, ...SUPPLIER_ACCOUNT_PREFIXES, "419", "409", "421", "422"]);
      if (!isTier) continue;
      if (l.lettrage) continue;
      const row = agg.get(l.accountId) ?? { debit: 0, credit: 0, count: 0 };
      row.debit += l.debit;
      row.credit += l.credit;
      row.count += 1;
      agg.set(l.accountId, row);
    }
    const out: FindingDraft[] = [];
    for (const [accountId, a] of agg) {
      const acc = accById.get(accountId)!;
      const solde = r2(a.debit - a.credit);
      if (Math.abs(solde) < 0.01) continue;
      out.push({
        checkCode: "TIERS_NON_LETTRES",
        severity: "INFO",
        message: `Compte ${acc.code} — ${acc.label} : ${a.count} ligne(s) non lettrée(s), solde net ${solde} F sur ${current.label}.`,
        detail: { accountId, accountCode: acc.code, lines: a.count, solde, year: current.label },
        entityType: "account",
        entityId: accountId,
        dedupeKey: `untied:${accountId}:${current.id}`,
      });
    }
    return out;
  },
};

/** Registre des contrôles exécutés à la demande ou planifiés. */
export const CONTROL_RULES: ControlRule[] = [
  checkEntryBalance,
  checkEntryDates,
  checkAccountValidity,
  checkOhadaConformity,
  checkYearContinuity,
  checkAbnormalTierBalances,
  checkWaitingAccounts,
  checkMissingPiece,
  checkDuplicateEntries,
  checkUntiedTiers,
];

/** Exécute tous les contrôles et retourne les anomalies candidates. */
export function runAllControls(ctx: ControlContext): FindingDraft[] {
  return CONTROL_RULES.flatMap((rule) => rule.run(ctx));
}
