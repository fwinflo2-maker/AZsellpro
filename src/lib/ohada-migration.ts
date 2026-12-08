// Mise à niveau automatique du plan comptable SYSCOHADA révisé sur les
// sociétés existantes. Exécutée une fois par société et par version du plan
// (marqueur dans CompanySetting), au démarrage du serveur.

import { prisma } from "@/lib/prisma";
import { importOhadaStandard, type OhadaImportResult } from "@/lib/ohada";

/** Incrémenter à chaque correction du plan intégré (`ohada-plan.ts`). */
export const SYSCOHADA_PLAN_VERSION = "2017-revise-2026-12-06";
export const PLAN_VERSION_KEY = "accounting.syscohadaPlanVersion";

export interface PlanMigrationSummary {
  companies: number;
  migrated: number;
  created: number;
  relabeled: number;
  warnings: number;
  errors: string[];
}

export interface PlanVersionStatus {
  version: string;
  appliedAt: string;
  created: number;
  relabeled: number;
  warnings: string[];
  errors: string[];
}

/** Applique le plan SYSCOHADA révisé à une société et mémorise la version appliquée. */
export async function applySyscohadaPlan(companyId: string, dbUser: { id: string } | null): Promise<OhadaImportResult> {
  const res = await importOhadaStandard({ companyId, dbUser });
  const value: PlanVersionStatus = {
    version: SYSCOHADA_PLAN_VERSION,
    appliedAt: new Date().toISOString(),
    created: res.created,
    relabeled: res.relabeled,
    warnings: res.warnings,
    errors: res.errors,
  };
  await prisma.companySetting.upsert({
    where: { companyId_key: { companyId, key: PLAN_VERSION_KEY } },
    create: { companyId, key: PLAN_VERSION_KEY, value: { ...value }, updatedById: dbUser?.id ?? null },
    update: { value: { ...value }, version: { increment: 1 }, updatedById: dbUser?.id ?? null },
  });
  return res;
}

/** Statut de la dernière mise à niveau du plan pour une société (null si jamais appliquée). */
export async function getPlanVersionStatus(companyId: string): Promise<(PlanVersionStatus & { upToDate: boolean }) | null> {
  const s = await prisma.companySetting.findUnique({ where: { companyId_key: { companyId, key: PLAN_VERSION_KEY } } });
  const v = s?.value as Partial<PlanVersionStatus> | null | undefined;
  if (!v?.version) return null;
  return {
    version: v.version, appliedAt: v.appliedAt ?? "", created: v.created ?? 0, relabeled: v.relabeled ?? 0,
    warnings: Array.isArray(v.warnings) ? v.warnings : [], errors: Array.isArray(v.errors) ? v.errors : [],
    upToDate: v.version === SYSCOHADA_PLAN_VERSION,
  };
}

export async function migrateSyscohadaPlans(): Promise<PlanMigrationSummary> {
  const summary: PlanMigrationSummary = { companies: 0, migrated: 0, created: 0, relabeled: 0, warnings: 0, errors: [] };
  const companies = await prisma.company.findMany({ select: { id: true } });
  summary.companies = companies.length;
  const done = await prisma.companySetting.findMany({
    where: { key: PLAN_VERSION_KEY },
    select: { companyId: true, value: true },
  });
  const upToDate = new Set(
    done.filter((s) => (s.value as { version?: string } | null)?.version === SYSCOHADA_PLAN_VERSION).map((s) => s.companyId),
  );

  for (const c of companies) {
    if (upToDate.has(c.id)) continue;
    try {
      const res = await applySyscohadaPlan(c.id, null);
      summary.migrated++;
      summary.created += res.created;
      summary.relabeled += res.relabeled;
      summary.warnings += res.warnings.length;
      summary.errors.push(...res.errors.map((e) => `${c.id} ${e}`));
    } catch (e) {
      summary.errors.push(`${c.id} : ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return summary;
}
