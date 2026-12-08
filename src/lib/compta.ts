import { prisma } from "@/lib/prisma";
import { nextLettrageCode, matchAutoLettrageGroups, type LettrageCandidate } from "@/lib/compta-lettrage";

export { nextLettrageCode, matchAutoLettrageGroups, type LettrageCandidate };
import { notify } from "@/lib/notifications";
import { logAudit } from "@/lib/audit";
import { syncStockVariation } from "@/lib/stock-accounting";

/**
 * Comptabilité SYSCOHADA — lectures : balance générale, journal des écritures,
 * grand livre par compte. Toutes les écritures sont produites par les moteurs
 * métier (ventes, achats, caisse, banque, OD) — ici on ne fait que consulter.
 */

const num = (v: unknown) => Number(v ?? 0);

export interface BalancePeriod { startDate: Date; endDate: Date }

/**
 * Balance générale d'un exercice (SYSCOHADA) :
 *  • comptes de bilan (classes 1 à 5) : soldes CUMULÉS jusqu'à la fin de l'exercice ;
 *  • comptes de gestion (classes 6, 7, 8) : mouvements de l'exercice seulement ;
 *  • le résultat des exercices antérieurs non encore soldé par écriture de
 *    clôture est porté sur 130 « Résultat en instance d'affectation », ce qui
 *    garantit un bilan équilibré d'un exercice à l'autre.
 * Sans période : toutes les écritures (compatibilité).
 */
export async function getBalance(companyId: string, agencyIds?: string[], period?: BalancePeriod | null) {
  const lines = await prisma.journalEntryLine.findMany({
    where: {
      entry: { companyId, ...(period ? { entryDate: { lte: period.endDate } } : {}) },
      ...(agencyIds ? { OR: [{ agencyId: null }, { agencyId: { in: agencyIds } }] } : {}),
    },
    include: {
      account: { select: { code: true, label: true, class: true } },
      entry: { select: { entryDate: true } },
    },
  });

  const byAccount = new Map<string, { code: string; label: string; class: number; debit: number; credit: number }>();
  let priorResult = 0; // Σ(crédit − débit) des classes 6-8 antérieures à l'exercice
  for (const l of lines) {
    const cls = l.account.class;
    if (period && cls >= 6 && cls <= 8 && l.entry.entryDate < period.startDate) {
      priorResult += num(l.credit) - num(l.debit);
      continue;
    }
    const key = l.account.code;
    const row = byAccount.get(key) ?? {
      code: l.account.code, label: l.account.label, class: cls, debit: 0, credit: 0,
    };
    row.debit += num(l.debit);
    row.credit += num(l.credit);
    byAccount.set(key, row);
  }
  if (Math.abs(priorResult) >= 0.005) {
    const row = byAccount.get("130") ?? {
      code: "130", label: "Résultat en instance d'affectation (exercices antérieurs)", class: 1, debit: 0, credit: 0,
    };
    if (priorResult > 0) row.credit += priorResult; else row.debit += -priorResult;
    byAccount.set("130", row);
  }

  return [...byAccount.values()]
    .map((r) => ({ ...r, balance: Math.round((r.debit - r.credit) * 100) / 100 }))
    .sort((a, b) => a.code.localeCompare(b.code, "fr", { numeric: true }));
}

export async function listJournalEntries(
  companyId: string,
  opts: { journalId?: string; agencyIds?: string[]; take?: number; search?: string } = {},
) {
  return prisma.journalEntry.findMany({
    where: {
      companyId,
      ...(opts.journalId ? { journalId: opts.journalId } : {}),
      ...(opts.search ? { OR: [{ label: { contains: opts.search } }, { reference: { contains: opts.search } }] } : {}),
      ...(opts.agencyIds
        ? { lines: { some: { OR: [{ agencyId: null }, { agencyId: { in: opts.agencyIds } }] } } }
        : {}),
    },
    include: {
      journal: { select: { code: true, label: true } },
      lines: { include: { account: { select: { code: true, label: true } } } },
    },
    orderBy: { entryDate: "desc" },
    take: opts.take ?? 100,
  });
}

export async function listJournals(companyId: string) {
  return prisma.journal.findMany({ where: { companyId, isActive: true }, orderBy: { code: "asc" } });
}

export async function listAccounts(companyId: string) {
  return prisma.account.findMany({
    where: { companyId, isActive: true },
    orderBy: { code: "asc" },
  });
}

// ─── Exercice ────────────────────────────────────────────────────────────────

/** Exercice le plus récent de l'entreprise. */
export async function getCurrentFiscalYear(companyId: string) {
  return prisma.fiscalYear.findFirst({
    where: { companyId },
    orderBy: { startDate: "desc" },
  });
}

/** Clôture un exercice : passe le statut à CLOSED et journalise l'opération. */
export async function closeFiscalYear(
  companyId: string,
  fiscalYearId: string,
  userId?: string | null,
) {
  // Les mouvements de stock de l'exercice doivent être passés avant la clôture.
  await syncStockVariation(companyId);
  return prisma.$transaction(async (tx) => {
    const year = await tx.fiscalYear.findFirst({ where: { id: fiscalYearId, companyId } });
    if (!year) throw new Error("Exercice introuvable.");
    if (year.status !== "OPEN") throw new Error(`Exercice déjà ${year.status.toLowerCase()}.`);

    // Révision comptable : la clôture est refusée tant qu'une anomalie
    // bloquante reste ouverte (PROMPT — module révision).
    const blocking = await tx.revisionFinding.count({
      where: { companyId, status: "OPEN", severity: "BLOCKING" },
    });
    if (blocking > 0) {
      throw new Error(
        `Clôture impossible : ${blocking} anomalie(s) bloquante(s) ouverte(s) en révision comptable.`,
      );
    }

    const updated = await tx.fiscalYear.update({
      where: { id: year.id },
      data: { status: "CLOSED" },
    });
    await logAudit({
        companyId,
        userId: userId ?? null,
        agencyId: null,
        action: "close",
        entity: "fiscal_year",
        entityId: year.id,
        detail: `Exercice ${year.label} clôturé`,
      }, tx);
    await notify(
      {
        companyId,
        audience: null,
        type: "info",
        title: `Exercice ${year.label} clôturé`,
        body: "Les états financiers peuvent être générés pour archivage.",
        href: "/comptabilite",
      },
      tx,
    );
    return updated;
  });
}

/** Rouvre un exercice clôturé — droit spécial ROUVRIR_PERIODE exigé en amont. */
export async function reopenFiscalYear(
  companyId: string,
  fiscalYearId: string,
  userId?: string | null,
  reason?: string,
) {
  return prisma.$transaction(async (tx) => {
    const year = await tx.fiscalYear.findFirst({ where: { id: fiscalYearId, companyId } });
    if (!year) throw new Error("Exercice introuvable.");
    if (year.status !== "CLOSED") throw new Error(`Seul un exercice clôturé peut être rouvert (statut : ${year.status.toLowerCase()}).`);

    const updated = await tx.fiscalYear.update({
      where: { id: year.id },
      data: { status: "OPEN" },
    });
    await logAudit({
        companyId,
        userId: userId ?? null,
        agencyId: null,
        action: "reopen",
        entity: "fiscal_year",
        entityId: year.id,
        detail: `Exercice ${year.label} rouvert${reason ? ` — motif : ${reason}` : ""}`,
      }, tx);
    return updated;
  });
}

/**
 * Extourne une écriture postée : contre-passation automatique (débit ↔ crédit)
 * dans le même journal, sans altérer l'écriture d'origine — droit spécial
 * EXTOURNER_ECRITURE exigé en amont.
 */
export async function reverseJournalEntry(
  companyId: string,
  entryId: string,
  userId?: string | null,
) {
  const { postJournalEntry } = await import("@/lib/accounting");
  return prisma.$transaction(async (tx) => {
    const entry = await tx.journalEntry.findFirst({
      where: { id: entryId, companyId },
      include: { lines: { include: { account: true } }, journal: true },
    });
    if (!entry) throw new Error("Écriture introuvable.");
    if (!entry.isPosted) throw new Error("Seule une écriture postée peut être extournée.");
    const already = await tx.journalEntry.findFirst({
      where: { companyId, sourceType: "extourne", sourceId: entry.id },
      select: { id: true },
    });
    if (already) throw new Error("Cette écriture a déjà été extournée.");

    const lines = entry.lines.map((l) => ({
      accountCode: l.account.code,
      debit: Number(l.credit),
      credit: Number(l.debit),
      agencyId: l.agencyId,
      lettrage: l.lettrage ?? undefined,
    }));
    const reversal = await postJournalEntry(tx, {
      companyId,
      journalCode: entry.journal.code,
      entryDate: new Date(),
      reference: entry.reference ? `EXT-${entry.reference}` : null,
      label: `Extourne — ${entry.label}`,
      sourceType: "extourne",
      sourceId: entry.id,
      createdById: userId ?? null,
      lines,
    });
    await logAudit({
        companyId,
        userId: userId ?? null,
        agencyId: null,
        action: "reverse",
        entity: "journal_entry",
        entityId: entry.id,
        detail: `Écriture « ${entry.label} » extournée par ${reversal.id}`,
      }, tx);
    return reversal;
  });
}

/** Grand livre : toutes les lignes d'un compte avec leur écriture. */
export async function getGrandLivre(companyId: string, accountId: string, agencyIds?: string[], period?: BalancePeriod | null) {
  return prisma.journalEntryLine.findMany({
    where: {
      accountId,
      entry: { companyId, ...(period ? { entryDate: { gte: period.startDate, lte: period.endDate } } : {}) },
      ...(agencyIds ? { OR: [{ agencyId: null }, { agencyId: { in: agencyIds } }] } : {}),
    },
    include: {
      entry: { include: { journal: { select: { code: true } } } },
    },
    orderBy: [{ entry: { entryDate: "asc" } }, { id: "asc" }],
    take: 3000,
  });
}

/**
 * Solde d'ouverture d'un compte au début d'un exercice (report à nouveau) :
 * cumul des mouvements antérieurs pour les comptes de bilan ; zéro pour les
 * comptes de gestion (6-8), remis à zéro à chaque exercice.
 */
export async function getOpeningBalance(companyId: string, accountId: string, agencyIds: string[] | undefined, period: BalancePeriod) {
  const account = await prisma.account.findFirst({ where: { id: accountId, companyId }, select: { class: true } });
  if (!account || account.class >= 6) return { debit: 0, credit: 0 };
  const agg = await prisma.journalEntryLine.aggregate({
    where: {
      accountId,
      entry: { companyId, entryDate: { lt: period.startDate } },
      ...(agencyIds ? { OR: [{ agencyId: null }, { agencyId: { in: agencyIds } }] } : {}),
    },
    _sum: { debit: true, credit: true },
  });
  return { debit: num(agg._sum.debit), credit: num(agg._sum.credit) };
}

// ─── Lettrage comptable (AN-08) ─────────────────────────────────────────────

export async function listLettrageLines(
  companyId: string,
  opts: { accountId?: string; agencyIds?: string[]; onlyUnlettered?: boolean } = {},
) {
  return prisma.journalEntryLine.findMany({
    where: {
      entry: { companyId, isPosted: true },
      ...(opts.accountId
        ? { accountId: opts.accountId }
        : {
            account: {
              OR: [
                { code: { startsWith: "40" } },
                { code: { startsWith: "41" } },
                { code: { startsWith: "42" } },
              ],
            },
          }),
      ...(opts.onlyUnlettered ? { lettrage: null } : {}),
      ...(opts.agencyIds ? { OR: [{ agencyId: null }, { agencyId: { in: opts.agencyIds } }] } : {}),
    },
    include: {
      account: { select: { id: true, code: true, label: true } },
      entry: { select: { id: true, entryDate: true, reference: true, label: true, journal: { select: { code: true } } } },
    },
    orderBy: [{ entry: { entryDate: "asc" } }, { id: "asc" }],
    take: 400,
  });
}

export async function letterEntryLines(
  companyId: string,
  lineIds: string[],
  userId?: string | null,
) {
  const uniqueIds = [...new Set(lineIds)].filter(Boolean);
  if (uniqueIds.length < 2) throw new Error("Sélectionnez au moins 2 lignes à lettrer.");

  return prisma.$transaction(async (tx) => {
    const lines = await tx.journalEntryLine.findMany({
      where: { id: { in: uniqueIds }, entry: { companyId, isPosted: true } },
      include: { account: { select: { id: true, code: true } } },
    });
    if (lines.length !== uniqueIds.length) throw new Error("Une ou plusieurs lignes sont introuvables.");

    const accountIds = new Set(lines.map((l) => l.accountId));
    if (accountIds.size !== 1) throw new Error("Toutes les lignes lettrées doivent appartenir au même compte.");
    if (lines.some((l) => l.lettrage)) throw new Error("Certaines lignes sélectionnées sont déjà lettrées.");

    const sumDebit = lines.reduce((s, l) => s + Number(l.debit), 0);
    const sumCredit = lines.reduce((s, l) => s + Number(l.credit), 0);
    if (Math.abs(sumDebit - sumCredit) > 0.01) {
      throw new Error(
        `Sélection déséquilibrée : débit ${sumDebit.toFixed(2)} ≠ crédit ${sumCredit.toFixed(2)}.`,
      );
    }

    const accountId = lines[0].accountId;
    const existing = await tx.journalEntryLine.findMany({
      where: { accountId, lettrage: { not: null }, entry: { companyId } },
      select: { lettrage: true },
    });
    const code = nextLettrageCode(existing.map((e) => e.lettrage!).filter(Boolean));

    await tx.journalEntryLine.updateMany({
      where: { id: { in: uniqueIds } },
      data: { lettrage: code },
    });

    await logAudit({
      companyId,
      userId: userId ?? null,
      action: "letter",
      entity: "account",
      entityId: accountId,
      detail: `Lettrage ${code} sur compte ${lines[0].account.code} (${uniqueIds.length} lignes, ${Math.round(sumDebit)} FCFA)`,
    }, tx);

    return { code, count: uniqueIds.length };
  });
}

export async function unletterEntryLines(
  companyId: string,
  accountId: string,
  code: string,
  userId?: string | null,
) {
  const cleanCode = code.trim().toUpperCase();
  if (!cleanCode) throw new Error("Code de lettrage requis.");
  return prisma.$transaction(async (tx) => {
    const account = await tx.account.findFirst({ where: { id: accountId, companyId } });
    if (!account) throw new Error("Compte introuvable.");
    const res = await tx.journalEntryLine.updateMany({
      where: { accountId, lettrage: cleanCode, entry: { companyId } },
      data: { lettrage: null },
    });
    if (res.count === 0) throw new Error(`Aucune ligne lettrée « ${cleanCode} » sur ${account.code}.`);

    await logAudit({
      companyId,
      userId: userId ?? null,
      action: "unletter",
      entity: "account",
      entityId: accountId,
      detail: `Délettrage ${cleanCode} sur compte ${account.code} (${res.count} lignes)`,
    }, tx);

    return { count: res.count };
  });
}

export async function autoLetterAccount(
  companyId: string,
  accountId: string,
  userId?: string | null,
) {
  return prisma.$transaction(async (tx) => {
    const account = await tx.account.findFirst({ where: { id: accountId, companyId } });
    if (!account) throw new Error("Compte introuvable.");

    const openLines = await tx.journalEntryLine.findMany({
      where: { accountId, lettrage: null, entry: { companyId, isPosted: true } },
      include: { entry: { select: { id: true, reference: true, sourceType: true, sourceId: true } } },
      orderBy: [{ entry: { entryDate: "asc" } }, { id: "asc" }],
    });

    const groups = matchAutoLettrageGroups(
      openLines.map((l) => ({
        id: l.id,
        reference: l.entry.reference,
        sourceType: l.entry.sourceType,
        sourceId: l.entry.sourceId,
        entryId: l.entry.id,
        debit: Number(l.debit),
        credit: Number(l.credit),
      })),
    );
    if (groups.length === 0) return { groups: 0, lines: 0 };

    const existing = await tx.journalEntryLine.findMany({
      where: { accountId, lettrage: { not: null }, entry: { companyId } },
      select: { lettrage: true },
    });
    const usedCodes = new Set(existing.map((e) => e.lettrage!).filter(Boolean));
    let totalLines = 0;

    for (const ids of groups) {
      const code = nextLettrageCode(usedCodes);
      usedCodes.add(code);
      await tx.journalEntryLine.updateMany({ where: { id: { in: ids } }, data: { lettrage: code } });
      totalLines += ids.length;
    }

    await logAudit({
      companyId,
      userId: userId ?? null,
      action: "letter",
      entity: "account",
      entityId: accountId,
      detail: `Auto-lettrage compte ${account.code} : ${groups.length} groupe(s), ${totalLines} ligne(s)`,
    }, tx);

    return { groups: groups.length, lines: totalLines };
  });
}
