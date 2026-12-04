// Export CSV/Excel de la liasse DSF — GET /comptabilite/dsf/export?what=...&ex=...

import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { computeDsf, listDsfNotes } from "@/lib/dsf/store";
import { balance6Csv, balanceCompareCsv, comparisonCsv, notesCsv, sheetCsv } from "@/lib/dsf/export";
import type { FiscalPeriod } from "@/lib/dsf/engine";

const SHEET_ROUTE: Record<string, number> = {
  bilan_actif: 0,
  bilan_passif: 1,
  compte_resultat: 2,
  tresorerie: 3,
};

export async function GET(req: Request) {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  if (!ctx.can("accounting", "export")) return NextResponse.json({ error: "Export non autorisé" }, { status: 403 });

  const url = new URL(req.url);
  const what = url.searchParams.get("what") ?? "balance";
  const exId = url.searchParams.get("ex");

  const companyId = ctx.companyId;
  const year = exId
    ? await prisma.fiscalYear.findFirst({ where: { id: exId, companyId } })
    : await prisma.fiscalYear.findFirst({ where: { companyId }, orderBy: { startDate: "desc" } });
  if (!year) return NextResponse.json({ error: "Exercice introuvable" }, { status: 404 });

  const period: FiscalPeriod = { id: year.id, label: year.label, startDate: year.startDate, endDate: year.endDate };
  const comp = await computeDsf(companyId, period);
  const labelN = comp.fiscalYearN.label;
  const labelN1 = comp.fiscalYearN1?.label ?? null;
  const safe = (s: string) => s.replace(/[^\w-]+/g, "-");

  let csv = "";
  let name = `dsf-${safe(labelN)}`;

  if (what === "balance") {
    csv = balanceCompareCsv(comp.balanceN, comp.balanceN1, labelN, labelN1);
    name += "-balance";
  } else if (what === "balance6") {
    csv = balance6Csv(comp.balanceN, `${labelN} — balance 6 colonnes`);
    name += "-balance6";
  } else if (what === "comparaison" && comp.comparison) {
    csv = comparisonCsv(comp.comparison, labelN, labelN1 ?? "N-1");
    name += "-comparaison";
  } else if (what in SHEET_ROUTE) {
    const idx = SHEET_ROUTE[what];
    const sheetN = comp.sheetsN[idx];
    const sheetN1 = comp.sheetsN1?.[idx] ?? null;
    csv = sheetCsv(sheetN, labelN, sheetN1);
    name += `-${what}`;
  } else if (what === "notes") {
    const notes = await listDsfNotes(companyId, year.id);
    csv = notesCsv(notes.map((n) => ({ ref: n.ref, title: n.title, body: n.body })));
    name += "-notes";
  } else {
    return NextResponse.json({ error: "Export inconnu" }, { status: 400 });
  }

  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}.csv"`,
    },
  });
}
