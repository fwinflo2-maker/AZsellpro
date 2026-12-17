import { NextResponse } from "next/server";
import { pdfResponse } from "@/lib/pdf/pdf-response";
import { generateExecutiveReportPdf, type ReportBlock } from "@/lib/pdf/report-pdf";
import { amount, dateFr } from "@/lib/format";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { canInterrogateCash } from "@/lib/classic-home";
import { logAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import {
  CUSTOMER_FAMILY_LABELS,
  loadCashBalance,
  loadCashMovements,
  loadSalesQuery,
  resolvePeriod,
  SALES_GROUPS,
  type CustomerFamily,
  type SalesGroupBy,
} from "@/app/(app)/caisses/interrogation/data";

import { loadCashSummary } from "@/app/(app)/caisses/interrogation/summary";

const STOCK_ORANGE = "#EA580C";
const SALES_GROUPS_BY_VALUE = new Set<string>(SALES_GROUPS.map((group) => group.value));
const FAMILY_VALUES = new Set<string>(Object.keys(CUSTOMER_FAMILY_LABELS));

export async function GET(request: Request) {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return NextResponse.json({ error: "Non authentifié." }, { status: 401 });
  if (!canInterrogateCash(ctx)) return NextResponse.json({ error: "Accès refusé." }, { status: 403 });

  const url = new URL(request.url);
  const params = url.searchParams;
  const { from, to, range } = resolvePeriod(params.get("du") ?? "", params.get("au") ?? "");
  const allowedAgencyIds = scopeAgencyIds(ctx);
  const rawAgencyId = params.get("agence") ?? "";
  const agencyId = allowedAgencyIds.includes(rawAgencyId) ? rawAgencyId : "";
  const agencyIds = agencyId ? [agencyId] : allowedAgencyIds;
  const view = params.get("vue") === "caisse" ? "caisse" : params.get("vue") === "synthese" ? "synthese" : "ventes";
  const rawGroup = params.get("groupe") ?? "";
  const groupBy: SalesGroupBy = SALES_GROUPS_BY_VALUE.has(rawGroup) ? rawGroup as SalesGroupBy : "article";
  const rawFamily = params.get("famille") ?? "";
  const family: CustomerFamily | "" = FAMILY_VALUES.has(rawFamily) ? rawFamily as CustomerFamily : "";
  const company = await prisma.company.findUnique({ where: { id: ctx.companyId } });
  if (!company) return NextResponse.json({ error: "Société introuvable." }, { status: 404 });

  const agencies = await prisma.agency.findMany({
    where: { id: { in: agencyIds }, companyId: ctx.companyId },
    select: { code: true, name: true },
  });
  const agencyLabel = agencyId && agencies[0]
    ? `${agencies[0].code} — ${agencies[0].name}`
    : agencies.length > 1 ? `Toutes les agences (${agencies.length})` : agencies[0]?.name ?? "Aucune agence";
  const blocks: ReportBlock[] = [];
  const kpis: { label: string; value: string; sub?: string }[] = [];
  const meta: [string, string][] = [
    ["Période", `Du ${dateFr(from)} au ${dateFr(to)}`],
    ["Périmètre", agencyLabel],
  ];
  let title = "Interrogation des ventes";
  let auditDetail = "";

  const balance = await loadCashBalance({
    companyId: ctx.companyId, agencyIds, range, registerId: view !== "ventes" ? params.get("caisse") ?? "" : "",
  });

  if (view === "synthese") {
    const summary = await loadCashSummary({
      companyId: ctx.companyId, agencyIds, range, registerId: params.get("caisse") ?? "",
      filters: { itemId: "", categoryId: "", customerId: "", repId: "", family: "" },
    });
    title = "Synthèse de caisse";
    kpis.push(...summary.kpis);
    for (const s of summary.sections) {
      const empty = s.headers.map((_, i) => (i === 0 ? "Aucune donnée sur la période." : ""));
      const rows = s.rows.length ? s.rows : [empty];
      blocks.push({
        type: "table",
        title: s.title,
        subtitle: s.subtitle,
        headers: s.headers,
        numericCols: s.numericCols,
        widths: s.widths,
        rows: s.total && s.rows.length ? [...rows, s.total] : rows,
        rowStyles: s.total && s.rows.length ? [...rows.map(() => "normal" as const), "total" as const] : undefined,
      });
    }
    // Feuille de comptage à remplir à la main.
    const coins = [10000, 5000, 2000, 1000, 500, 250, 200, 100, 50, 25, 10, 5];
    blocks.push({
      type: "table",
      title: "Billetage — comptage physique",
      subtitle: "À remplir au moment du contrôle de caisse",
      headers: ["Billet / pièce (FCFA)", "Nombre", "Montant"],
      widths: [2, 2, 2],
      rows: [...coins.map((c) => [c.toLocaleString("fr-FR"), "", ""]), ["Total compté", "", ""], ["Écart avec le solde en caisse", "", ""]],
      rowStyles: [...coins.map(() => "normal" as const), "subtotal" as const, "subtotal" as const],
    });
    auditDetail = `PDF synthèse de caisse (${from} → ${to})`;
  } else if (view === "ventes") {
    const result = await loadSalesQuery({
      companyId: ctx.companyId,
      agencyIds,
      range,
      groupBy,
      filters: {
        itemId: params.get("article") ?? "",
        categoryId: params.get("categorie") ?? "",
        customerId: params.get("client") ?? "",
        repId: params.get("vendeuse") ?? "",
        family,
      },
    });
    const groupLabel = SALES_GROUPS.find((group) => group.value === groupBy)?.label ?? "Article";
    title = "Interrogation des ventes";
    meta.push(["Ventilation", groupLabel], ["Pièces", `${result.totalDocuments} document(s)`]);
    kpis.push(
      { label: "Ventes HT nettes", value: `${amount(result.totalAmount)} FCFA`, sub: "Factures moins avoirs" },
      { label: "Pièces", value: result.totalDocuments.toLocaleString("fr-FR"), sub: `${result.totalCreditNotes} avoir(s)` },
      { label: "Quantité nette", value: result.totalQuantity.toLocaleString("fr-FR", { maximumFractionDigits: 3 }) },
      { label: "Lignes", value: result.totalLines.toLocaleString("fr-FR") },
    );
    const showGroupStock = groupBy === "article" || groupBy === "category";
    const stockText = (v: number | null) => v == null ? "—" : v.toLocaleString("fr-FR", { maximumFractionDigits: 3 });
    blocks.push(
      {
        type: "table",
        title: `Ventes regroupées par ${groupLabel.toLowerCase()}`,
        headers: ["Référence", groupLabel, "Pièces", "Avoirs", "Quantité nette", "Montant HT net", ...(showGroupStock ? ["Stock restant"] : [])],
        rows: result.groups.length
          ? result.groups.map((row) => [row.reference || "—", row.label, row.documents, row.creditNotes, row.quantity, amount(row.amount), ...(showGroupStock ? [stockText(row.stock)] : [])])
          : [["Aucune donnée pour ces critères.", "", "", "", "", "", ...(showGroupStock ? [""] : [])]],
        numericCols: [2, 3, 4, 5, ...(showGroupStock ? [6] : [])],
        colColors: showGroupStock ? { 6: STOCK_ORANGE } : undefined,
        widths: [0.8, 2.4, 0.7, 0.7, 1, 1.2, ...(showGroupStock ? [0.9] : [])],
      },
      {
        type: "table",
        title: "Détail des ventes",
        subtitle: `${result.details.length} ligne(s) affichée(s) sur ${result.totalLines}.`,
        headers: ["Date", "Pièce", "Type", "Agence", "Client / acheteur", "Famille", "Vendeuse", "Article", "Qté", "Montant HT", "Stock restant"],
        rows: result.details.length
          ? result.details.map((line) => [
              dateFr(line.date),
              line.reference,
              line.isCreditNote ? "Avoir" : "Facture",
              line.agencyLabel,
              line.customerLabel,
              line.familyLabel,
              line.repLabel,
              `${line.sku !== "—" ? `${line.sku} — ` : ""}${line.label}`,
              line.quantity,
              amount(line.amount),
              stockText(line.stock),
            ])
          : [["Aucune donnée pour ces critères.", "", "", "", "", "", "", "", "", "", ""]],
        numericCols: [8, 9, 10],
        colColors: { 10: STOCK_ORANGE },
        widths: [0.8, 1, 0.7, 1.1, 1.3, 0.8, 1, 2, 0.55, 1.1, 0.75],
        footnote: result.truncated ? "Détail limité aux 500 premières lignes. Les totaux et regroupements portent sur toutes les lignes." : undefined,
      },
    );
    auditDetail = `PDF ventes (${from} → ${to}, ventilation ${groupLabel})`;
  } else {
    const rawDirection = params.get("sens") ?? "";
    const direction: "" | "IN" | "OUT" = rawDirection === "IN" || rawDirection === "OUT" ? rawDirection : "";
    const movements = await loadCashMovements({
      companyId: ctx.companyId,
      agencyIds,
      range,
      registerId: params.get("caisse") ?? "",
      direction,
    });
    title = "Mouvements de caisse";
    meta.push(["Mouvements", `${movements.totalCount.toLocaleString("fr-FR")} mouvement(s)`]);
    kpis.push(
      { label: "Entrées", value: `${amount(movements.totalIn)} FCFA` },
      { label: "Sorties", value: `${amount(movements.totalOut)} FCFA` },
      { label: "Net", value: `${amount(movements.totalIn - movements.totalOut)} FCFA` },
      { label: "Mouvements", value: movements.totalCount.toLocaleString("fr-FR") },
    );
    blocks.push({
      type: "table",
      title: "Mouvements de caisse",
      subtitle: `${movements.rows.length} ligne(s) affichée(s) sur ${movements.totalCount}.`,
      headers: ["Date / heure", "Agence", "Caisse", "Session", "Sens", "Motif", "Référence", "Opérateur", "Montant", "Solde après"],
      rows: movements.rows.length
        ? movements.rows.map((row) => [
            row.date,
            row.agency,
            row.register,
            row.session,
            row.direction === "IN" ? "Entrée" : "Sortie",
            row.reason,
            row.reference,
            row.operator,
            amount(row.amount),
            amount(row.balanceAfter),
          ])
        : [["Aucun mouvement pour ces critères.", "", "", "", "", "", "", "", "", ""]],
      numericCols: [8, 9],
      widths: [1.1, 1.2, 1.3, 0.75, 0.65, 1.7, 1, 1, 1, 1],
      footnote: movements.truncated ? "Détail limité aux 5 000 mouvements les plus récents. Les totaux portent sur toute la période." : undefined,
    });
    auditDetail = `PDF mouvements de caisse (${from} → ${to})`;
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
    title: title.toUpperCase(),
    subtitle: "Interrogation de caisse — AZsellpro+",
    badge: `${dateFr(from)} → ${dateFr(to)}`,
    meta,
    orientation: "landscape",
    kpis,
    blocks,
    bottomTotal: { label: `Solde en caisse au ${dateFr(to)}`, value: `${amount(balance)} FCFA` },
    confidential: true,
    signatures: ["La Caissière", "Le Comptable", "Le Directeur"],
    editedBy: ctx.dbUser?.name ?? null,
  });
  await logAudit({
    companyId: ctx.companyId,
    userId: ctx.dbUser?.id ?? null,
    action: "export",
    entity: "report",
    entityId: "cash-interrogation",
    detail: auditDetail,
  });
  const filename = `interrogation-${view}-${from}_${to}.pdf`;
  return pdfResponse(buffer, `attachment; filename="${filename}"`);
}
