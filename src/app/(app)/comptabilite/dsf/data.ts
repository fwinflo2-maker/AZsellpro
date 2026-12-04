import { prisma } from "@/lib/prisma";
import { computeDsf, ensureDsfSetup, listStatements, type DsfComputation } from "@/lib/dsf/store";
import type { FiscalPeriod } from "@/lib/dsf/engine";
import type { SessionContext } from "@/lib/session";

export interface DsfPageData {
  years: { id: string; label: string; status: string; startDate: Date; endDate: Date }[];
  year: { id: string; label: string; status: string; startDate: Date; endDate: Date };
  comp: DsfComputation;
  statements: Awaited<ReturnType<typeof listStatements>>;
}

/** Charge exercices, calcul DSF et versions arrêtées pour une page. */
export async function loadDsfPage(ctx: SessionContext, exId?: string | null): Promise<DsfPageData | null> {
  const companyId = ctx.companyId!;
  await ensureDsfSetup(companyId);
  const years = await prisma.fiscalYear.findMany({
    where: { companyId },
    orderBy: { startDate: "desc" },
    select: { id: true, label: true, status: true, startDate: true, endDate: true },
  });
  const year = (exId ? years.find((y) => y.id === exId) : undefined) ?? years[0] ?? null;
  if (!year) return null;
  const period: FiscalPeriod = { id: year.id, label: year.label, startDate: year.startDate, endDate: year.endDate };
  const [comp, statements] = await Promise.all([
    computeDsf(companyId, period),
    listStatements(companyId),
  ]);
  return { years, year, comp, statements };
}
