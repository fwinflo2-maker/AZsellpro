import { pdfResponse } from "@/lib/pdf/pdf-response";
import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { amount, dateFr } from "@/lib/format";
import { buildXlsx } from "@/lib/xlsx-writer";
import { generateExecutiveReportPdf, type ReportRowStyle } from "@/lib/pdf/report-pdf";
import { buildTiersBalance, canSeeTiersBalance, parseUntil } from "@/lib/tiers-balance";
import { AGING_BUCKETS, buildAging } from "@/lib/aging";

// Exports de la balance tiers (Créances / Dettes) et de la balance âgée :
// ?type=clients|fournisseurs &au=AAAA-MM-JJ &q= &tous=1 &vue=agee &format=pdf|excel

type Cell = string | number | null;

export async function GET(request: Request) {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return NextResponse.json({ error: "Non authentifié." }, { status: 401 });
  const url = new URL(request.url);
  const kind = url.searchParams.get("type") === "fournisseurs" ? "supplier" : "customer";
  if (!canSeeTiersBalance(ctx, kind)) return NextResponse.json({ error: "Accès refusé." }, { status: 403 });
  const format = url.searchParams.get("format") === "pdf" ? "pdf" : "excel";
  const aged = url.searchParams.get("vue") === "agee";
  const isC = kind === "customer";
  const label = isC ? "clients" : "fournisseurs";
  const stamp = new Date().toISOString().slice(0, 10);

  let rows: Cell[][];
  let title: string;
  let until = new Date();
  if (aged) {
    const data = await buildAging(ctx, kind);
    title = `Balance âgée ${label}`;
    rows = [["Code", isC ? "Client" : "Fournisseur", ...AGING_BUCKETS, "Non ventilé", "Solde"]];
    for (const r of data.rows) rows.push([r.code, r.name, ...r.buckets, r.other, r.total]);
    rows.push(["", "TOTAL", ...data.totals.buckets, data.totals.other, data.totals.total]);
  } else {
    until = parseUntil(url.searchParams.get("au"));
    const data = await buildTiersBalance(ctx, kind, { until, q: url.searchParams.get("q") ?? "", all: url.searchParams.get("tous") === "1" });
    title = `Balance ${label} au ${dateFr(until)}`;
    rows = [["Compte", "Code", isC ? "Client" : "Fournisseur", "Total débit", "Total crédit", "Solde débiteur", "Solde créditeur"]];
    for (const r of data.rows) rows.push([r.account ?? (isC ? "411" : "401"), r.code, r.name, r.debit, r.credit, r.soldeD, r.soldeC]);
    rows.push(["", "", "TOTAL", data.totals.debit, data.totals.credit, data.totals.soldeD, data.totals.soldeC]);

    if (format === "pdf") {
      const company = await prisma.company.findUnique({ where: { id: ctx.companyId } });
      if (!company) return NextResponse.json({ error: "Société introuvable." }, { status: 404 });
      const body = rows.slice(1).map((r) => r.map((v, i) => (i >= 3 ? (typeof v === "number" && v !== 0 ? amount(v) : "") : String(v ?? ""))));
      const styles: ReportRowStyle[] = body.map((_, i) => (i === body.length - 1 ? "total" : "normal"));
      const unNet = data.unattributed.debit - data.unattributed.credit;
      const net = data.totals.soldeD - data.totals.soldeC;
      const buffer = await generateExecutiveReportPdf({
        company: {
          name: company.name, legalForm: company.legalForm, taxId: company.taxId, rccm: company.rccm,
          address: company.address, phone: company.phone, email: company.email, logoUrl: company.logoUrl,
        },
        title: `BALANCE ${label.toUpperCase()}`,
        subtitle: `Balance auxiliaire ${isC ? "411" : "401"} — SYSCOHADA révisé`,
        badge: `AU ${dateFr(until)}`.toUpperCase(),
        orientation: "landscape",
        editedBy: ctx.dbUser?.name ?? null,
        confidential: true,
        meta: [
          ["Arrêtée au", dateFr(until)],
          ["Périmètre", ctx.agency ? `Agence ${ctx.agency.code}` : "Toutes agences"],
          ["Tiers", String(data.rows.length)],
          ["Référentiel", "SYSCOHADA révisé"],
        ],
        kpis: [
          { label: "Total débit", value: amount(data.totals.debit) },
          { label: "Total crédit", value: amount(data.totals.credit) },
          { label: isC ? "Créances nettes" : "Dettes nettes", value: `${amount(Math.abs(net))} ${net >= 0 ? "D" : "C"}` },
          { label: isC ? "Clients créditeurs (419)" : "Fournisseurs débiteurs (409)", value: amount(isC ? data.totals.soldeC : data.totals.soldeD), tone: (isC ? data.totals.soldeC : data.totals.soldeD) > 0 ? "alert" : "neutral" },
        ],
        blocks: [
          ...(Math.abs(unNet) > 0.005
            ? [{ type: "callout" as const, tone: "warning" as const, title: "Écritures non affectées", body: `${amount(Math.abs(unNet))} F ${unNet > 0 ? "D" : "C"} passés sur le collectif sans tiers identifiable : à réimputer sur les comptes auxiliaires.` }]
            : []),
          {
            type: "table",
            title: `Balance ${label}`,
            subtitle: "Montants en FCFA",
            headers: rows[0].map(String),
            widths: [10, 9, 33, 12, 12, 12, 12],
            numericCols: [3, 4, 5, 6],
            rows: body,
            rowStyles: styles,
          },
        ],
        signatures: ["Établi par — Le Comptable", "Approuvé par — La Direction"],
      });
      await logAudit({ companyId: ctx.companyId, userId: ctx.dbUser?.id ?? null, action: "export", entity: "balance_tiers", entityId: "pdf", detail: `${title} (PDF)` });
      return pdfResponse(buffer, `inline; filename="balance-${label}-${stamp}.pdf"`);
    }
  }

  await logAudit({ companyId: ctx.companyId, userId: ctx.dbUser?.id ?? null, action: "export", entity: "balance_tiers", entityId: "excel", detail: `${title} (Excel)` });
  const body = buildXlsx(aged ? "Balance agee" : "Balance tiers", rows);
  return new NextResponse(new Uint8Array(body), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${aged ? "balance-agee" : "balance"}-${label}-${stamp}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
