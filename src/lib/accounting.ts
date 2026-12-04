import type { Prisma } from "@prisma/client";

type Tx = Prisma.TransactionClient;

export interface EntryLineInput {
  /** Code compte OHADA (411, 701, 571…). */
  accountCode: string;
  debit?: number;
  credit?: number;
  /** Agence pour l'analytique. */
  agencyId?: string | null;
  lettrage?: string;
}

export interface PostEntryInput {
  companyId: string;
  /** Code journal : VE, AC, BQ, CA, OD. */
  journalCode: string;
  entryDate?: Date;
  reference?: string | null;
  label: string;
  sourceType?: string; // invoice | payment | purchase | manual | closing
  sourceId?: string;
  agencyId?: string | null;
  createdById?: string | null;
  lines: EntryLineInput[];
}

/**
 * Comptabilise une écriture équilibrée (débit = crédit).
 * Les écritures automatiques issues d'opérations validées sont postées
 * immédiatement (isPosted = true) — PROMPT MAÎTRE §6 & §10.
 */
export async function postJournalEntry(tx: Tx, input: PostEntryInput) {
  const journal = await tx.journal.findFirst({
    where: { companyId: input.companyId, code: input.journalCode, isActive: true },
  });
  if (!journal) throw new Error(`Journal « ${input.journalCode} » introuvable.`);

  const codes = [...new Set(input.lines.map((l) => l.accountCode))];
  const accounts = await tx.account.findMany({
    where: { companyId: input.companyId, code: { in: codes }, isActive: true },
  });
  const byCode = new Map(accounts.map((a) => [a.code, a]));

  let totalDebit = 0;
  let totalCredit = 0;
  const resolved = input.lines.map((l) => {
    const account = byCode.get(l.accountCode);
    if (!account) throw new Error(`Compte OHADA « ${l.accountCode} » introuvable.`);
    const debit = l.debit ?? 0;
    const credit = l.credit ?? 0;
    if (debit < 0 || credit < 0 || (debit > 0 && credit > 0)) {
      throw new Error(`Ligne invalide sur le compte ${l.accountCode} (débit/crédit exclusifs).`);
    }
    totalDebit += debit;
    totalCredit += credit;
    return { account, debit, credit, agencyId: l.agencyId ?? input.agencyId ?? null, lettrage: l.lettrage };
  });

  if (resolved.length === 0 || totalDebit === 0 || Math.abs(totalDebit - totalCredit) > 0.005) {
    throw new Error(`Écriture déséquilibrée : débit ${totalDebit} ≠ crédit ${totalCredit}.`);
  }

  const entryDate = input.entryDate ?? new Date();
  const fiscalYear = await tx.fiscalYear.findFirst({
    where: {
      companyId: input.companyId,
      status: "OPEN",
      startDate: { lte: entryDate },
      endDate: { gte: entryDate },
    },
  });

  // Exercice clôturé : si l'entreprise a des exercices définis et qu'aucun
  // exercice OUVERT ne couvre la date, l'écriture est refusée (PROMPT E §3).
  const hasYears = await tx.fiscalYear.count({ where: { companyId: input.companyId } });
  if (hasYears > 0 && !fiscalYear) {
    const covering = await tx.fiscalYear.findFirst({
      where: {
        companyId: input.companyId,
        startDate: { lte: entryDate },
        endDate: { gte: entryDate },
      },
      select: { label: true, status: true },
    });
    throw new Error(
      covering
        ? `Exercice ${covering.label} ${covering.status === "CLOSED" ? "clôturé" : covering.status.toLowerCase()} — écriture refusée.`
        : `Aucun exercice ouvert ne couvre le ${entryDate.toISOString().slice(0, 10)}.`,
    );
  }

  return tx.journalEntry.create({
    data: {
      companyId: input.companyId,
      fiscalYearId: fiscalYear?.id ?? null,
      journalId: journal.id,
      entryDate,
      reference: input.reference ?? null,
      label: input.label,
      sourceType: input.sourceType ?? null,
      sourceId: input.sourceId ?? null,
      isPosted: true,
      createdById: input.createdById ?? null,
      lines: {
        create: resolved.map((l) => ({
          accountId: l.account.id,
          debit: l.debit,
          credit: l.credit,
          agencyId: l.agencyId,
          lettrage: l.lettrage ?? null,
        })),
      },
    },
    include: { lines: true },
  });
}
