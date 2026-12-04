import { prisma } from "@/lib/prisma";
import { notify } from "@/lib/notifications";
import { logAudit } from "@/lib/audit";

/**
 * Comptabilité SYSCOHADA — lectures : balance générale, journal des écritures,
 * grand livre par compte. Toutes les écritures sont produites par les moteurs
 * métier (ventes, achats, caisse, banque, OD) — ici on ne fait que consulter.
 */

const num = (v: unknown) => Number(v ?? 0);

/** Balance générale : totaux débit/crédit par compte sur le périmètre. */
export async function getBalance(companyId: string, agencyIds?: string[]) {
  const lines = await prisma.journalEntryLine.findMany({
    where: {
      entry: { companyId },
      ...(agencyIds ? { OR: [{ agencyId: null }, { agencyId: { in: agencyIds } }] } : {}),
    },
    include: { account: { select: { code: true, label: true, class: true } } },
  });

  const byAccount = new Map<string, { code: string; label: string; class: number; debit: number; credit: number }>();
  for (const l of lines) {
    const key = l.account.code;
    const row = byAccount.get(key) ?? {
      code: l.account.code, label: l.account.label, class: l.account.class, debit: 0, credit: 0,
    };
    row.debit += num(l.debit);
    row.credit += num(l.credit);
    byAccount.set(key, row);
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
export async function getGrandLivre(companyId: string, accountId: string, agencyIds?: string[]) {
  return prisma.journalEntryLine.findMany({
    where: {
      accountId,
      entry: { companyId },
      ...(agencyIds ? { OR: [{ agencyId: null }, { agencyId: { in: agencyIds } }] } : {}),
    },
    include: {
      entry: { include: { journal: { select: { code: true } } } },
    },
    orderBy: [{ entry: { entryDate: "asc" } }, { id: "asc" }],
    take: 500,
  });
}
