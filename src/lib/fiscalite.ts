import { prisma } from "@/lib/prisma";

/**
 * Fiscalité SYSCOHADA révisé — TVA collectée / facturée (443), déductible / récupérable (445),
 * retenues (447) calculées depuis les écritures comptables postées, plus les taux configurés.
 */

const num = (v: unknown) => Number(v ?? 0);

export interface TaxPeriod {
  from: Date;
  to: Date;
  label: string;
}

export function resolveTaxPeriod(period?: string | null): TaxPeriod {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  switch (period) {
    case "year":
      return { from: new Date(y, 0, 1), to: new Date(y + 1, 0, 1), label: `${y}` };
    case "all":
      return { from: new Date(2000, 0, 1), to: new Date(2100, 0, 1), label: "Depuis l'origine" };
    case "month":
    default:
      return { from: new Date(y, m, 1), to: new Date(y, m + 1, 1), label: now.toLocaleDateString("fr-FR", { month: "long", year: "numeric" }) };
  }
}

export async function getTaxSummary(companyId: string, period?: string | null) {
  const p = resolveTaxPeriod(period);
  const inPeriod = { gte: p.from, lt: p.to };

  const [collected, deductible, withholding, rates] = await Promise.all([
    // TVA facturée (SYSCOHADA révisé : 443 / 4431…)
    prisma.journalEntryLine.aggregate({
      where: { entry: { companyId, entryDate: inPeriod }, account: { code: { startsWith: "443" } } },
      _sum: { credit: true, debit: true },
    }),
    // TVA récupérable (SYSCOHADA révisé : 445 / 4452…)
    prisma.journalEntryLine.aggregate({
      where: { entry: { companyId, entryDate: inPeriod }, account: { code: { startsWith: "445" } } },
      _sum: { debit: true, credit: true },
    }),
    // Retenues à la source / impôts et taxes (447…)
    prisma.journalEntryLine.aggregate({
      where: { entry: { companyId, entryDate: inPeriod }, account: { code: { startsWith: "447" } } },
      _sum: { credit: true, debit: true },
    }),
    prisma.taxRate.findMany({ where: { companyId, isActive: true }, orderBy: { code: "asc" } }),
  ]);

  const tvaCollectee = num(collected._sum.credit) - num(collected._sum.debit);
  const tvaDeductible = num(deductible._sum.debit) - num(deductible._sum.credit);
  const retenues = num(withholding._sum.credit) - num(withholding._sum.debit);

  return {
    period: p.label,
    tvaCollectee: Math.round(tvaCollectee * 100) / 100,
    tvaDeductible: Math.round(tvaDeductible * 100) / 100,
    netTva: Math.round((tvaCollectee - tvaDeductible) * 100) / 100,
    retenues: Math.round(retenues * 100) / 100,
    rates: rates.map((r) => ({ code: r.code, label: r.label, rate: num(r.rate), type: r.type })),
  };
}
