import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { generateExecutiveReportPdf, type ReportTableSection } from "@/lib/pdf/report-pdf";

function detectNumericCols(headers: string[], rows: (string | number)[][]): number[] {
  return headers
    .map((_, idx) =>
      rows.some((r) => typeof r[idx] === "number" || /^[\s\d.,+\-−FCFA%]+$/i.test(String(r[idx] ?? ""))) ? idx : -1,
    )
    .filter((i) => i > 0);
}

export async function POST(request: Request) {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return NextResponse.json({ error: "Non authentifié." }, { status: 401 });
  if (!ctx.can("reports", "view") && !ctx.can("accounting", "view") && !ctx.can("administration", "view")) {
    return NextResponse.json({ error: "Accès refusé." }, { status: 403 });
  }

  const body = (await request.json().catch(() => null)) as {
    key?: string;
    filename?: string;
    title?: string;
    subtitle?: string;
    orientation?: "portrait" | "landscape";
    kpis?: { label: string; value: string }[];
    headers?: string[];
    rows?: (string | number)[][];
    tables?: { title: string; subtitle?: string; headers: string[]; rows: (string | number)[][] }[];
    period?: string;
    disclaimer?: string;
  } | null;

  const hasSingle = Array.isArray(body?.headers) && Array.isArray(body?.rows);
  const hasMulti = Array.isArray(body?.tables) && body.tables.length > 0;
  if (!body?.title || (!hasSingle && !hasMulti)) {
    return NextResponse.json({ error: "Données de rapport invalides." }, { status: 400 });
  }

  const company = await prisma.company.findUnique({ where: { id: ctx.companyId } });
  if (!company) return NextResponse.json({ error: "Société introuvable." }, { status: 404 });

  const tables: ReportTableSection[] = hasMulti
    ? body.tables!.map((t) => ({
        title: t.title,
        subtitle: t.subtitle,
        headers: t.headers,
        rows: t.rows,
        numericCols: detectNumericCols(t.headers, t.rows),
      }))
    : [
        {
          title: body.title,
          subtitle: body.subtitle,
          headers: body.headers!,
          rows: body.rows!,
          numericCols: detectNumericCols(body.headers!, body.rows!),
        },
      ];

  const totalRows = tables.reduce((s, t) => s + t.rows.length, 0);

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
    title: body.title.toUpperCase(),
    subtitle: body.subtitle ?? "AZsellpro+ ERP",
    badge: (body.period ?? "SYSCOHADA RÉVISÉ").toUpperCase(),
    orientation: body.orientation ?? (tables[0].headers.length > 5 ? "landscape" : "portrait"),
    kpis: body.kpis,
    disclaimer: body.disclaimer,
    meta: [
      ["Document", body.title],
      ["Volume", `${totalRows} ligne(s)`],
      ["Édité par", ctx.profile.name ?? "Utilisateur"],
    ],
    tables,
  });

  const safeKey = (body.filename ?? body.key ?? "rapport").replace(/[^\w-]+/g, "-");
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${safeKey}-${new Date().toISOString().slice(0, 10)}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
