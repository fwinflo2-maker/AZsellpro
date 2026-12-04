import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { listDsfNotes } from "@/lib/dsf/store";
import { loadDsfPage } from "@/app/(app)/comptabilite/dsf/data";
import { amount } from "@/lib/format";
import { generateExecutiveReportPdf, type ReportTableSection } from "@/lib/pdf/report-pdf";

export async function GET(request: Request) {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return NextResponse.json({ error: "Non authentifié." }, { status: 401 });
  if (!ctx.can("accounting", "view")) return NextResponse.json({ error: "Accès refusé." }, { status: 403 });

  const url = new URL(request.url);
  const exId = url.searchParams.get("ex");
  const inline = url.searchParams.get("inline") === "1";

  const data = await loadDsfPage(ctx, exId);
  if (!data) return NextResponse.json({ error: "Exercice introuvable." }, { status: 404 });
  const { year, comp } = data;

  const [company, notes] = await Promise.all([
    prisma.company.findUnique({ where: { id: ctx.companyId } }),
    listDsfNotes(ctx.companyId, year.id),
  ]);
  if (!company) return NextResponse.json({ error: "Société introuvable." }, { status: 404 });

  const sheets = Object.fromEntries(comp.sheetsN.map((s) => [s.key, s]));
  const sheetDefs: [string, string][] = [
    ["BILAN_ACTIF", "Bilan — Actif"],
    ["BILAN_PASSIF", "Bilan — Passif"],
    ["COMPTE_RESULTAT", "Compte de résultat"],
    ["TRESORERIE", "Tableau des flux de trésorerie"],
  ];

  const tables: ReportTableSection[] = [];
  for (const [key, title] of sheetDefs) {
    const s = sheets[key];
    if (!s) continue;
    tables.push({
      title,
      subtitle: s.disclaimer ?? undefined,
      headers: ["Poste / Rubrique", "Exercice N (FCFA)"],
      numericCols: [1],
      rows: s.items.map((item) => [
        `${item.kind === "poste" ? "   " : ""}${item.code ? `${item.code} · ` : ""}${item.label}`,
        item.amount == null ? "—" : amount(Math.round(item.amount)),
      ]),
    });
  }

  const buffer = await generateExecutiveReportPdf({
    company: {
      name: company.name,
      legalForm: company.legalForm,
      taxId: company.taxId,
      rccm: company.rccm,
      address: company.address,
      phone: company.phone,
      email: company.email,
      logoUrl: company.logoUrl,
    },
    title: "LIASSE DSF",
    subtitle: "États financiers SYSCOHADA révisé",
    badge: `EXERCICE ${year.label}`,
    meta: [
      ["Période", `${year.startDate.toISOString().slice(0, 10)} → ${year.endDate.toISOString().slice(0, 10)}`],
      ["Référentiel", "SYSCOHADA révisé"],
      ["Comparatif", comp.fiscalYearN1 ? comp.fiscalYearN1.label : "Premier exercice"],
    ],
    disclaimer: comp.controls.hasErrors
      ? "ATTENTION : des anomalies bloquantes ont été détectées sur cet exercice. Consultez la page Validation avant arrêt définitif."
      : `Gabarit ${comp.templateVersions["BILAN_ACTIF"] ?? "standard"} — document établi à partir des écritures comptabilisées.`,
    tables,
    textSections: [
      {
        title: "Notes annexes",
        paragraphs: notes.map((n) => ({
          heading: `${n.ref} — ${n.title}`,
          body: n.body || "(Note non rédigée)",
        })),
      },
    ],
  });

  const safeLabel = year.label.replace(/[^\w-]+/g, "-");
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="liasse-dsf-${safeLabel}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
