import { pdfResponse } from "@/lib/pdf/pdf-response";
import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { buildXlsx } from "@/lib/xlsx-writer";
import { prisma } from "@/lib/prisma";
import { amount, dateFr } from "@/lib/format";
import { generateExecutiveReportPdf, type ReportRowStyle } from "@/lib/pdf/report-pdf";
import type { ReportColumn, ReportRow } from "@/lib/report-builder";
import { runReport } from "@/lib/report-builder";
import { canUseReports, readReportParams } from "@/lib/report-params";

// Export PDF, Excel (.xlsx) ou CSV (séparateur « ; », UTF-8 BOM) d'un état de /rapports/etats.

type Cell = string | number | null;

const csvCell = (v: Cell) => {
  const s = v == null ? "" : typeof v === "number" ? String(v).replace(".", ",") : v;
  return /["\r\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export async function GET(request: Request) {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return NextResponse.json({ error: "Non authentifié." }, { status: 401 });
  if (!canUseReports(ctx)) return NextResponse.json({ error: "Accès refusé." }, { status: 403 });
  const url = new URL(request.url);
  const { type, params, list } = readReportParams(ctx, (k) => url.searchParams.get(k));
  const def = list.find((r) => r.id === type);
  if (!def) return NextResponse.json({ error: "État inconnu." }, { status: 404 });

  const res = await runReport(def.id, params);
  const rows: Cell[][] = [
    [def.label],
    [`Période du ${params.du} au ${params.au}`],
    [],
    res.columns.map((c) => c.label),
    ...res.rows.map((r) => res.columns.map((c) => r[c.key] ?? null)),
    ...(res.totals ? [res.columns.map((c) => res.totals![c.key] ?? null)] : []),
  ];

  await logAudit({
    companyId: ctx.companyId, userId: ctx.dbUser?.id ?? null, action: "export", entity: "report", entityId: def.id,
    detail: `Export de l'état « ${def.label} » (${params.du} → ${params.au}) : ${res.rows.length} ligne(s)`,
  });

  const base = `${def.id}-${params.du}_${params.au}`;
  if (url.searchParams.get("format") === "pdf") {
    const company = await prisma.company.findUnique({ where: { id: ctx.companyId } });
    if (!company) return NextResponse.json({ error: "Société introuvable." }, { status: 404 });
    const agencies = await prisma.agency.findMany({ where: { id: { in: params.agencyIds } }, select: { code: true, name: true } });
    const agencyLabel = params.agencyIds.length === 1 && agencies[0] ? `${agencies[0].code} — ${agencies[0].name}` : `Toutes agences (${params.agencyIds.length})`;
    const numeric = res.columns.map((c, i) => (c.kind && c.kind !== "text" && c.kind !== "date" ? i : -1)).filter((i) => i >= 0);
    const rowsPdf = res.rows.map((r) => res.columns.map((c) => pdfCell(c, r[c.key])));
    const styles: ReportRowStyle[] = res.rows.map((r) => (r._strong || (typeof r.label === "string" && /^(TOTAL|RÉSULTAT)/.test(r.label)) ? "subtotal" : "normal"));
    if (res.totals && res.rows.length) {
      rowsPdf.push(res.columns.map((c) => (res.totals![c.key] != null ? pdfCell(c.kind === "date" ? { ...c, kind: "text" } : c, res.totals![c.key]) : "")));
      styles.push("total");
    }
    const hasPeriod = def.filters.includes("periode");
    const buffer = await generateExecutiveReportPdf({
      company: { name: company.name, legalForm: company.legalForm, taxId: company.taxId, rccm: company.rccm, address: company.address, phone: company.phone, email: company.email, logoUrl: company.logoUrl },
      title: def.label.toUpperCase(),
      subtitle: def.description,
      badge: hasPeriod ? `${dateFr(params.du)} → ${dateFr(params.au)}` : "ÉTAT",
      orientation: res.columns.length > 6 ? "landscape" : "portrait",
      meta: [
        ...(hasPeriod ? [["Période", `Du ${dateFr(params.du)} au ${dateFr(params.au)}`] as [string, string]] : []),
        ["Périmètre", agencyLabel],
        ["Lignes", String(res.rows.length)],
        ["Devise", "FCFA"],
      ],
      blocks: [{
        type: "table", title: def.label, subtitle: res.note, headers: res.columns.map((c) => c.label),
        rows: rowsPdf.length ? rowsPdf : [res.columns.map((_, i) => (i === 0 ? "Aucune donnée pour ces critères." : ""))],
        numericCols: numeric, rowStyles: rowsPdf.length ? styles : undefined,
        widths: res.columns.map((c) => (c.wrap ? (c.key === "label" ? 3.4 : 2.2) : c.key === "ref" || c.key === "sign" ? 0.45 : c.kind === "date" ? 1.1 : 1)),
      }],
    });
    return pdfResponse(buffer, `inline; filename="${base}.pdf"`);
  }
  if (url.searchParams.get("format") === "excel") {
    const body = buildXlsx(def.label.slice(0, 31), rows);
    return new NextResponse(new Uint8Array(body), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${base}.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  }
  const text = "﻿" + rows.map((r) => r.map(csvCell).join(";")).join("\r\n");
  return new NextResponse(text, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${base}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}

function pdfCell(c: ReportColumn, v: ReportRow[string]): string {
  if (v == null || v === "") return "";
  if (c.kind === "money") return amount(Math.round(Number(v)));
  if (c.kind === "num") return Number(v).toLocaleString("fr-FR", { maximumFractionDigits: 3 });
  if (c.kind === "pct") return `${Number(v).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %`;
  if (c.kind === "date" && /^\d{4}-\d{2}-\d{2}$/.test(String(v))) return dateFr(String(v));
  return String(v);
}
