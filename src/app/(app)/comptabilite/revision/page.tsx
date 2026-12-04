import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { listJournals } from "@/lib/compta";
import {
  budgetReport,
  countOpenFindings,
  getFinancialAnalysis,
  listBudgetLines,
  listFindings,
  listPendingEntries,
  listPeriodCloses,
  listRuns,
  listValidationBatches,
} from "@/lib/revision/store";
import { dateFr } from "@/lib/format";
import { RevisionClient } from "./revision-client";

export const instant = false;

export default async function RevisionPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("accounting", "view") && !ctx.can("reports", "view")) redirect("/espace");

  const params = await searchParams;
  const str = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
  const companyId = ctx.companyId!;
  const scopeIds = scopeAgencyIds(ctx);
  const fyParam = str(params.ex);

  const [
    counts,
    findings,
    runs,
    pending,
    batches,
    journals,
    analysis,
    fiscalYears,
    budgetLines,
    closes,
    agencies,
    accounts,
  ] = await Promise.all([
    countOpenFindings(companyId),
    listFindings(companyId, { take: 400 }),
    listRuns(companyId, 10),
    listPendingEntries(companyId, { agencyIds: scopeIds.length ? scopeIds : undefined }),
    listValidationBatches(companyId, 20),
    listJournals(companyId),
    getFinancialAnalysis(companyId),
    prisma.fiscalYear.findMany({
      where: { companyId },
      orderBy: { startDate: "desc" },
      select: { id: true, label: true, startDate: true, endDate: true, status: true },
    }),
    listBudgetLines(companyId),
    listPeriodCloses(companyId),
    prisma.agency.findMany({
      where: { companyId, isActive: true },
      select: { id: true, code: true, name: true },
      orderBy: { code: "asc" },
    }),
    prisma.account.findMany({
      where: { companyId, isActive: true, class: { in: [6, 7] } },
      select: { id: true, code: true, label: true, class: true },
      orderBy: { code: "asc" },
    }),
  ]);

  const fySelected = fyParam
    ? fiscalYears.find((f) => f.id === fyParam) ?? fiscalYears[0] ?? null
    : fiscalYears[0] ?? null;
  const report = fySelected ? await budgetReport(companyId, fySelected.id) : null;

  const canValidate = ctx.can("accounting", "validate");
  const canClose = canValidate && ctx.hasSpecial("CLOTURER_PERIODE");
  const canBudget = ctx.can("accounting", "edit") || ctx.can("reports", "edit") || ctx.can("reports", "create");

  return (
    <RevisionClient
      counts={counts}
      findings={findings.map((f) => ({
        id: f.id,
        checkCode: f.checkCode,
        severity: f.severity,
        message: f.message,
        detail: f.detail,
        entityType: f.entityType,
        entityId: f.entityId,
        status: f.status,
        comment: f.comment,
        resolvedAt: f.resolvedAt ? dateFr(f.resolvedAt) : null,
        createdAt: dateFr(f.createdAt),
      }))}
      runs={runs.map((r) => ({
        id: r.id,
        trigger: r.trigger,
        detected: r.detected,
        created: r.created,
        openBlocking: r.openBlocking,
        at: dateFr(r.startedAt),
      }))}
      pending={pending.map((e) => ({
        id: e.id,
        date: dateFr(e.entryDate),
        journalId: e.journalId,
        journal: e.journal.code,
        journalLabel: e.journal.label,
        reference: e.reference,
        label: e.label,
        sourceType: e.sourceType,
        debit: Math.round(e.lines.reduce((s, l) => s + Number(l.debit), 0) * 100) / 100,
        credit: Math.round(e.lines.reduce((s, l) => s + Number(l.credit), 0) * 100) / 100,
        lines: e.lines.map((l) => ({
          code: l.account.code,
          label: l.account.label,
          debit: Number(l.debit),
          credit: Number(l.credit),
        })),
      }))}
      batches={batches.map((b) => ({
        id: b.id,
        journalId: b.journalId,
        periodStart: dateFr(b.periodStart),
        periodEnd: dateFr(b.periodEnd),
        entryCount: b.entryCount,
        note: b.note,
        at: dateFr(b.validatedAt),
      }))}
      journals={journals.map((j) => ({ id: j.id, code: j.code, label: j.label }))}
      analysis={analysis.map((a) => ({
        year: a.fiscalYear.label,
        status: a.fiscalYear.status,
        ratios: {
          actifCirculant: a.ratios.actifCirculant,
          actifTotal: a.ratios.actifTotal,
          passifCirculant: a.ratios.passifCirculant,
          capitauxPermanents: a.ratios.capitauxPermanents,
          dettesFinancieres: a.ratios.dettesFinancieres,
          tresorerieNette: a.ratios.tresorerieNette,
          chiffreAffaires: a.ratios.chiffreAffaires,
          chargesTotales: a.ratios.chargesTotales,
          resultatNet: a.ratios.resultatNet,
          liquidite: a.ratios.liquidite,
          solvabilite: a.ratios.solvabilite,
          endettement: a.ratios.endettement,
          fondsRoulement: a.ratios.fondsRoulement,
          bfr: a.ratios.bfr,
          seuilRentabilite: a.ratios.seuilRentabilite,
        },
      }))}
      fiscalYears={fiscalYears.map((f) => ({ id: f.id, label: f.label, status: f.status }))}
      selectedYearId={fySelected?.id ?? null}
      budgetLines={budgetLines.map((b) => ({
        id: b.id,
        fiscalYearId: b.fiscalYearId,
        accountId: b.accountId,
        accountCode: b.account.code,
        accountLabel: b.account.label,
        agencyId: b.agencyId,
        agencyCode: b.agency?.code ?? null,
        period: b.period,
        amount: Number(b.amount),
        note: b.note,
      }))}
      budgetReport={report?.rows.map((r) => ({ ...r })) ?? null}
      accounts={accounts.map((a) => ({ id: a.id, code: a.code, label: a.label, class: a.class }))}
      agencies={agencies.map((a) => ({ id: a.id, code: a.code, name: a.name }))}
      closes={closes.map((c) => ({
        id: c.id,
        year: c.year,
        month: c.month,
        at: dateFr(c.closedAt),
      }))}
      canValidate={canValidate}
      canClose={canClose}
      canBudget={canBudget}
      canExport={ctx.can("accounting", "export")}
    />
  );
}
