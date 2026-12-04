// ─── Révision comptable — couche base ───────────────────────────────────────
// Exécute les contrôles (src/lib/revision/controls.ts), persiste les anomalies,
// gère le cycle de vie (ouverte → justifiée/résolue), la validation des
// écritures par lot, les clôtures mensuelles et le budget.

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { computeBalance6, type Balance6Row, type EntryLineRow } from "@/lib/dsf/engine";
import { computeRatios, type RatioSet } from "./ratios";
import {
  runAllControls,
  type ControlContext,
  type RevAccount,
  type RevEntry,
  type RevLine,
  type RevYear,
} from "./controls";

// ─── Chargement des données ─────────────────────────────────────────────────

async function loadControlContext(companyId: string): Promise<ControlContext> {
  const [accounts, entries, years] = await Promise.all([
    prisma.account.findMany({
      where: { companyId },
      select: { id: true, code: true, label: true, class: true, isActive: true },
    }),
    prisma.journalEntry.findMany({
      where: { companyId },
      select: {
        id: true, journalId: true, entryDate: true, reference: true, label: true,
        sourceType: true, sourceId: true, isPosted: true, fiscalYearId: true,
        journal: { select: { code: true } },
        lines: {
          select: { entryId: true, accountId: true, debit: true, credit: true, agencyId: true, lettrage: true, entry: { select: { entryDate: true } } },
        },
      },
      orderBy: { entryDate: "asc" },
    }),
    prisma.fiscalYear.findMany({
      where: { companyId },
      select: { id: true, label: true, startDate: true, endDate: true, status: true },
      orderBy: { startDate: "asc" },
    }),
  ]);

  const revAccounts: RevAccount[] = accounts;
  const revEntries: RevEntry[] = entries.map((e) => ({
    id: e.id,
    journalId: e.journalId,
    journalCode: e.journal.code,
    entryDate: e.entryDate,
    reference: e.reference,
    label: e.label,
    sourceType: e.sourceType,
    sourceId: e.sourceId,
    isPosted: e.isPosted,
    fiscalYearId: e.fiscalYearId,
  }));
  const revLines: RevLine[] = entries.flatMap((e) =>
    e.lines.map((l) => ({
      entryId: l.entryId,
      accountId: l.accountId,
      debit: Number(l.debit),
      credit: Number(l.credit),
      entryDate: l.entry.entryDate,
      agencyId: l.agencyId,
      lettrage: l.lettrage,
    })),
  );
  const revYears: RevYear[] = years;
  return { accounts: revAccounts, entries: revEntries, lines: revLines, years: revYears };
}

// ─── Exécution des contrôles ────────────────────────────────────────────────

export interface RunResult {
  runId: string;
  detected: number;
  created: number;
  updated: number;
  resolved: number;
  openBlocking: number;
}

/**
 * Exécute tous les contrôles et synchronise les anomalies persistées :
 * - nouvelle anomalie → créée (OPEN) ;
 * - anomalie déjà connue → message/détail rafraîchis, statut conservé ;
 * - anomalie ouverte non reproduite → RESOLVED (« non reproduite »).
 */
export async function runRevision(
  companyId: string,
  userId: string | null,
  trigger: "MANUAL" | "SCHEDULED" = "MANUAL",
): Promise<RunResult> {
  const ctx = await loadControlContext(companyId);
  const drafts = runAllControls(ctx);

  const existing = await prisma.revisionFinding.findMany({ where: { companyId } });
  const byDedupe = new Map(existing.map((f) => [f.dedupeKey, f]));
  const seen = new Set(drafts.map((d) => d.dedupeKey));

  let created = 0;
  let updated = 0;
  let resolved = 0;

  const run = await prisma.revisionRun.create({
    data: {
      companyId,
      trigger,
      startedById: userId,
      finishedAt: new Date(),
      detected: drafts.length,
    },
  });

  for (const d of drafts) {
    const prev = byDedupe.get(d.dedupeKey);
    const data = {
      runId: run.id,
      checkCode: d.checkCode,
      severity: d.severity,
      message: d.message,
      detail: (d.detail ?? undefined) as Prisma.InputJsonValue | undefined,
      entityType: d.entityType ?? null,
      entityId: d.entityId ?? null,
    };
    if (prev) {
      // Un statut JUSTIFIED/RESOLVED est conservé, sauf si l'anomalie est
      // réapparue après résolution → on la rouvre.
      const reopen = prev.status === "RESOLVED";
      await prisma.revisionFinding.update({
        where: { id: prev.id },
        data: { ...data, ...(reopen ? { status: "OPEN", resolvedById: null, resolvedAt: null, comment: null } : {}) },
      });
      updated++;
    } else {
      await prisma.revisionFinding.create({
        data: { companyId, dedupeKey: d.dedupeKey, status: "OPEN", ...data },
      });
      created++;
    }
  }

  // Auto-résolution des anomalies ouvertes non reproduites par ce run.
  const stale = existing.filter((f) => f.status === "OPEN" && !seen.has(f.dedupeKey));
  for (const f of stale) {
    await prisma.revisionFinding.update({
      where: { id: f.id },
      data: {
        status: "RESOLVED",
        resolvedAt: new Date(),
        comment: "Non reproduite lors de la dernière exécution des contrôles.",
      },
    });
    resolved++;
  }

  const openBlocking = await prisma.revisionFinding.count({
    where: { companyId, status: "OPEN", severity: "BLOCKING" },
  });
  await prisma.revisionRun.update({
    where: { id: run.id },
    data: { created, updated, openBlocking },
  });

  await logAudit({
    companyId,
    userId,
    action: "run",
    entity: "revision",
    entityId: run.id,
    detail: `Contrôles de révision : ${drafts.length} anomalie(s) détectée(s), ${created} nouvelle(s), ${openBlocking} bloquante(s) ouverte(s)`,
  });

  return { runId: run.id, detected: drafts.length, created, updated, resolved, openBlocking };
}

// ─── Lecture des anomalies ──────────────────────────────────────────────────

export async function listFindings(
  companyId: string,
  opts: { status?: string; severity?: string; checkCode?: string; take?: number } = {},
) {
  return prisma.revisionFinding.findMany({
    where: {
      companyId,
      ...(opts.status ? { status: opts.status } : {}),
      ...(opts.severity ? { severity: opts.severity } : {}),
      ...(opts.checkCode ? { checkCode: opts.checkCode } : {}),
    },
    orderBy: [{ severity: "asc" }, { createdAt: "desc" }],
    take: opts.take ?? 300,
  });
}

export async function listRuns(companyId: string, take = 10) {
  return prisma.revisionRun.findMany({
    where: { companyId },
    orderBy: { startedAt: "desc" },
    take,
  });
}

/** Nombre d'anomalies ouvertes par gravité (badge sur la page). */
export async function countOpenFindings(companyId: string) {
  const grouped = await prisma.revisionFinding.groupBy({
    by: ["severity"],
    where: { companyId, status: "OPEN" },
    _count: { _all: true },
  });
  const out = { BLOCKING: 0, WARNING: 0, INFO: 0 };
  for (const g of grouped) out[g.severity as keyof typeof out] = g._count._all;
  return out;
}

// ─── Cycle de vie des anomalies ─────────────────────────────────────────────

export async function updateFindingStatus(
  ctx: { companyId: string; userId?: string | null },
  findingId: string,
  status: "OPEN" | "JUSTIFIED" | "RESOLVED",
  comment?: string,
) {
  const finding = await prisma.revisionFinding.findFirst({
    where: { id: findingId, companyId: ctx.companyId },
  });
  if (!finding) throw new Error("Anomalie introuvable.");
  if (status !== "OPEN" && (!comment || !comment.trim())) {
    throw new Error("Un commentaire est obligatoire pour justifier ou résoudre une anomalie.");
  }
  const updated = await prisma.revisionFinding.update({
    where: { id: finding.id },
    data: {
      status,
      comment: comment?.trim() || null,
      resolvedById: status === "OPEN" ? null : ctx.userId ?? null,
      resolvedAt: status === "OPEN" ? null : new Date(),
    },
  });
  await logAudit({
    companyId: ctx.companyId,
    userId: ctx.userId ?? null,
    action: "update",
    entity: "revision_finding",
    entityId: finding.id,
    detail: `Anomalie ${finding.checkCode} → ${status}${comment ? ` — ${comment.slice(0, 120)}` : ""}`,
  });
  return updated;
}

// ─── Validation des écritures par lot ───────────────────────────────────────

export async function listPendingEntries(
  companyId: string,
  opts: { journalId?: string; from?: Date; to?: Date; agencyIds?: string[] } = {},
) {
  return prisma.journalEntry.findMany({
    where: {
      companyId,
      isPosted: true,
      validatedAt: null,
      ...(opts.journalId ? { journalId: opts.journalId } : {}),
      ...(opts.from || opts.to
        ? { entryDate: { ...(opts.from ? { gte: opts.from } : {}), ...(opts.to ? { lte: opts.to } : {}) } }
        : {}),
      ...(opts.agencyIds
        ? { lines: { some: { OR: [{ agencyId: null }, { agencyId: { in: opts.agencyIds } }] } } }
        : {}),
    },
    include: {
      journal: { select: { id: true, code: true, label: true } },
      lines: { include: { account: { select: { code: true, label: true } } } },
    },
    orderBy: [{ entryDate: "asc" }, { createdAt: "asc" }],
    take: 500,
  });
}

export async function listValidationBatches(companyId: string, take = 20) {
  return prisma.entryValidationBatch.findMany({
    where: { companyId },
    orderBy: { validatedAt: "desc" },
    take,
  });
}

/**
 * Valide un lot d'écritures (journal + période) : les écritures sélectionnées
 * sont marquées validées et verrouillées — toute correction ultérieure passe
 * par une extourne tracée (reverseJournalEntry).
 */
export async function validateEntriesBatch(
  ctx: { companyId: string; userId?: string | null },
  input: { journalId: string; periodStart: Date; periodEnd: Date; entryIds?: string[]; note?: string },
) {
  const where: Prisma.JournalEntryWhereInput = {
    companyId: ctx.companyId,
    journalId: input.journalId,
    isPosted: true,
    validatedAt: null,
    entryDate: { gte: input.periodStart, lte: input.periodEnd },
    ...(input.entryIds?.length ? { id: { in: input.entryIds } } : {}),
  };
  const targets = await prisma.journalEntry.findMany({
    where,
    select: { id: true, entryDate: true },
  });
  if (targets.length === 0) throw new Error("Aucune écriture à valider sur ce lot.");

  const batch = await prisma.entryValidationBatch.create({
    data: {
      companyId: ctx.companyId,
      journalId: input.journalId,
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
      entryCount: targets.length,
      note: input.note ?? null,
      validatedById: ctx.userId ?? null,
    },
  });
  await prisma.journalEntry.updateMany({
    where: { id: { in: targets.map((t) => t.id) } },
    data: { validatedAt: new Date(), validatedById: ctx.userId ?? null, validationBatchId: batch.id },
  });
  const journal = await prisma.journal.findUnique({ where: { id: input.journalId }, select: { code: true } });
  await logAudit({
    companyId: ctx.companyId,
    userId: ctx.userId ?? null,
    action: "validate",
    entity: "journal_entries",
    entityId: batch.id,
    detail: `Lot de ${targets.length} écriture(s) validé — journal ${journal?.code ?? input.journalId}, ${input.periodStart.toISOString().slice(0, 10)} → ${input.periodEnd.toISOString().slice(0, 10)}`,
  });
  return batch;
}

// ─── Clôtures mensuelles ────────────────────────────────────────────────────

export async function listPeriodCloses(companyId: string) {
  return prisma.periodClose.findMany({ where: { companyId }, orderBy: [{ year: "desc" }, { month: "desc" }] });
}

/**
 * Clôture un mois : refusée tant qu'une anomalie BLOQUANTE est ouverte sur la
 * période (ou, à défaut de granularité, toute anomalie bloquante ouverte).
 */
export async function closePeriod(
  ctx: { companyId: string; userId?: string | null },
  year: number,
  month: number,
) {
  if (month < 1 || month > 12) throw new Error("Mois invalide (1-12).");
  const existing = await prisma.periodClose.findUnique({
    where: { companyId_year_month: { companyId: ctx.companyId, year, month } },
  });
  if (existing) throw new Error(`Le mois ${String(month).padStart(2, "0")}/${year} est déjà clôturé.`);

  const blocking = await prisma.revisionFinding.findMany({
    where: { companyId: ctx.companyId, status: "OPEN", severity: "BLOCKING" },
    select: { id: true, checkCode: true, message: true },
    take: 20,
  });
  if (blocking.length > 0) {
    throw new Error(
      `${blocking.length} anomalie(s) bloquante(s) ouverte(s) — clôture impossible. ` +
      blocking.slice(0, 3).map((b) => b.checkCode).join(", ") +
      (blocking.length > 3 ? "…" : ""),
    );
  }

  const close = await prisma.periodClose.create({
    data: { companyId: ctx.companyId, year, month, closedById: ctx.userId ?? null },
  });
  await logAudit({
    companyId: ctx.companyId,
    userId: ctx.userId ?? null,
    action: "close",
    entity: "period_close",
    entityId: close.id,
    detail: `Clôture mensuelle ${String(month).padStart(2, "0")}/${year}`,
  });
  return close;
}

/** Anomalies bloquantes ouvertes sur une période donnée (pour affichage). */
export async function blockingFindingsForMonth(companyId: string, year: number, month: number) {
  const start = new Date(Date.UTC(year, month - 1, 1));
  const end = new Date(Date.UTC(year, month, 0));
  // Les anomalies liées à une écriture sont filtrées par date via entityId ;
  // par simplicité on retourne toutes les bloquantes ouvertes avec leur cible.
  const findings = await prisma.revisionFinding.findMany({
    where: { companyId, status: "OPEN", severity: "BLOCKING" },
    select: { id: true, checkCode: true, message: true, entityType: true, entityId: true },
  });
  if (findings.length === 0) return { count: 0, items: [] as typeof findings, period: { start, end } };
  // Filtrage fin : on conserve les anomalies datées dans le mois quand la cible
  // est une écriture ; les autres (comptes, exercices) bloquent toujours.
  const entryIds = findings.filter((f) => f.entityType === "journal_entry" && f.entityId).map((f) => f.entityId!);
  const entries = entryIds.length
    ? await prisma.journalEntry.findMany({
        where: { id: { in: entryIds } },
        select: { id: true, entryDate: true },
      })
    : [];
  const inMonth = new Set(
    entries.filter((e) => e.entryDate >= start && e.entryDate <= end).map((e) => e.id),
  );
  const items = findings.filter(
    (f) => f.entityType !== "journal_entry" || (f.entityId != null && inMonth.has(f.entityId)),
  );
  return { count: items.length, items, period: { start, end } };
}

// ─── Budget ─────────────────────────────────────────────────────────────────

export async function listBudgetLines(
  companyId: string,
  opts: { fiscalYearId?: string; period?: string; agencyId?: string } = {},
) {
  return prisma.budgetLine.findMany({
    where: {
      companyId,
      ...(opts.fiscalYearId ? { fiscalYearId: opts.fiscalYearId } : {}),
      ...(opts.period ? { period: opts.period } : {}),
      ...(opts.agencyId ? { agencyId: opts.agencyId } : {}),
    },
    include: {
      account: { select: { code: true, label: true, class: true } },
      agency: { select: { code: true, name: true } },
    },
    orderBy: [{ period: "asc" }, { account: { code: "asc" } }],
  });
}

export async function upsertBudgetLine(
  ctx: { companyId: string; userId?: string | null },
  input: {
    id?: string;
    fiscalYearId?: string | null;
    accountId: string;
    agencyId?: string | null;
    period: string; // « 2026 » ou « 2026-03 »
    amount: number;
    note?: string;
  },
) {
  if (!/^\d{4}(-\d{2})?$/.test(input.period)) throw new Error("Période invalide (format AAAA ou AAAA-MM).");
  if (!Number.isFinite(input.amount)) throw new Error("Montant invalide.");

  const account = await prisma.account.findFirst({
    where: { id: input.accountId, companyId: ctx.companyId },
    select: { id: true },
  });
  if (!account) throw new Error("Compte introuvable.");

  const data = {
    fiscalYearId: input.fiscalYearId ?? null,
    accountId: input.accountId,
    agencyId: input.agencyId ?? null,
    period: input.period,
    amount: input.amount,
    note: input.note ?? null,
  };

  let row;
  let isUpdate = Boolean(input.id);
  if (input.id) {
    row = await prisma.budgetLine.update({ where: { id: input.id }, data });
  } else {
    const existing = await prisma.budgetLine.findFirst({
      where: {
        companyId: ctx.companyId,
        fiscalYearId: data.fiscalYearId,
        accountId: data.accountId,
        agencyId: data.agencyId,
        period: data.period,
      },
    });
    isUpdate = Boolean(existing);
    row = existing
      ? await prisma.budgetLine.update({ where: { id: existing.id }, data })
      : await prisma.budgetLine.create({ data: { ...data, companyId: ctx.companyId } });
  }
  await logAudit({
    companyId: ctx.companyId,
    userId: ctx.userId ?? null,
    action: isUpdate ? "update" : "create",
    entity: "budget_line",
    entityId: row.id,
    detail: `Budget ${input.period} — compte ${input.accountId} : ${input.amount} F`,
  });
  return row;
}

export async function deleteBudgetLine(ctx: { companyId: string; userId?: string | null }, id: string) {
  const row = await prisma.budgetLine.findFirst({ where: { id, companyId: ctx.companyId } });
  if (!row) throw new Error("Ligne budgétaire introuvable.");
  await prisma.budgetLine.delete({ where: { id } });
  await logAudit({
    companyId: ctx.companyId,
    userId: ctx.userId ?? null,
    action: "delete",
    entity: "budget_line",
    entityId: id,
    detail: `Ligne budgétaire ${row.period} supprimée`,
  });
}

// ─── Analyse financière ─────────────────────────────────────────────────────

export interface YearAnalysis {
  fiscalYear: { id: string; label: string; startDate: Date; endDate: Date; status: string };
  ratios: RatioSet;
  balance: Balance6Row[];
}

/** Ratios + balance pour chaque exercice (pour les courbes multi-exercices). */
export async function getFinancialAnalysis(companyId: string): Promise<YearAnalysis[]> {
  const years = await prisma.fiscalYear.findMany({
    where: { companyId },
    orderBy: { startDate: "asc" },
  });
  if (years.length === 0) return [];

  const accounts = await prisma.account.findMany({
    where: { companyId },
    select: { id: true, code: true, label: true, class: true },
  });
  const entries = await prisma.journalEntry.findMany({
    where: { companyId, isPosted: true },
    select: {
      entryDate: true,
      lines: { select: { accountId: true, debit: true, credit: true } },
    },
  });
  const lines: EntryLineRow[] = entries.flatMap((e) =>
    e.lines.map((l) => ({
      entryId: "x",
      accountId: l.accountId,
      debit: Number(l.debit),
      credit: Number(l.credit),
      entryDate: e.entryDate,
    })),
  );

  return years.map((y) => ({
    fiscalYear: y,
    ratios: computeRatios(accounts, lines, { startDate: y.startDate, endDate: y.endDate }),
    balance: computeBalance6(accounts, lines, { startDate: y.startDate, endDate: y.endDate }),
  }));
}

/** Réalisé vs budget pour un exercice : mouvements nets par compte (6/7). */
export async function budgetReport(companyId: string, fiscalYearId: string) {
  const year = await prisma.fiscalYear.findFirst({ where: { id: fiscalYearId, companyId } });
  if (!year) throw new Error("Exercice introuvable.");

  const [budgets, accounts, entries] = await Promise.all([
    prisma.budgetLine.findMany({
      where: { companyId, fiscalYearId },
      include: { account: { select: { code: true, label: true, class: true } }, agency: { select: { code: true } } },
    }),
    prisma.account.findMany({ where: { companyId }, select: { id: true, code: true, label: true, class: true } }),
    prisma.journalEntry.findMany({
      where: { companyId, isPosted: true, entryDate: { gte: year.startDate, lte: year.endDate } },
      select: { lines: { select: { accountId: true, debit: true, credit: true } } },
    }),
  ]);

  const realized = new Map<string, number>();
  for (const e of entries) {
    for (const l of e.lines) {
      realized.set(l.accountId, (realized.get(l.accountId) ?? 0) + Number(l.debit) - Number(l.credit));
    }
  }

  const rows = budgets.map((b) => {
    const acc = accounts.find((a) => a.id === b.accountId) ?? b.account;
    // Réalisé « sens economic » : charges positives, produits négatifs → on
    // présente la valeur absolue du solde pour les comptes 6/7.
    const raw = realized.get(b.accountId) ?? 0;
    const sens = acc.class === 7 ? -raw : raw;
    const ecart = Math.round((sens - Number(b.amount)) * 100) / 100;
    return {
      id: b.id,
      accountCode: acc.code,
      accountLabel: acc.label,
      accountClass: acc.class,
      agencyCode: b.agency?.code ?? null,
      period: b.period,
      budget: Number(b.amount),
      realized: Math.round(sens * 100) / 100,
      ecart,
      ecartPct: Number(b.amount) !== 0 ? Math.round((ecart / Math.abs(Number(b.amount))) * 1000) / 10 : null,
    };
  });
  return { year, rows };
}
