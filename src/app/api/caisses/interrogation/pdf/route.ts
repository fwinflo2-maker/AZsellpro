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
  loadCashLedger,
  loadSalesQuery,
  resolvePeriod,
  SALES_GROUPS,
  type CustomerFamily,
  type SalesGroupBy,
} from "@/app/(app)/caisses/interrogation/data";

import { loadCashSummary, loadSaleCollections } from "@/app/(app)/caisses/interrogation/summary";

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
  const view = params.get("vue") === "ventes" ? "ventes" : params.get("vue") === "synthese" ? "synthese" : "caisse";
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
  let title = "Journal de ventes";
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
    title = "Journal de ventes";
    meta.push(["Ventilation", groupLabel], ["Pièces", `${result.totalDocuments} document(s)`]);
    kpis.push(
      { label: "Ventes HT nettes", value: `${amount(result.totalAmount)} FCFA`, sub: "Factures moins avoirs" },
      { label: "Pièces", value: result.totalDocuments.toLocaleString("fr-FR"), sub: `${result.totalCreditNotes} avoir(s)` },
      { label: "Quantité nette", value: result.totalQuantity.toLocaleString("fr-FR", { maximumFractionDigits: 3 }) },
      { label: "Lignes", value: result.totalLines.toLocaleString("fr-FR") },
    );
    blocks.push(
      {
        type: "table",
        title: `Ventes regroupées par ${groupLabel.toLowerCase()}`,
        headers: ["Référence", groupLabel, "Pièces", "Avoirs", "Quantité nette", "Montant HT net"],
        rows: result.groups.length
          ? result.groups.map((row) => [row.reference || "—", row.label, row.documents, row.creditNotes, row.quantity, amount(row.amount)])
          : [["Aucune donnée pour ces critères.", "", "", "", "", ""]],
        numericCols: [2, 3, 4, 5],
        widths: [0.8, 2.4, 0.7, 0.7, 1, 1.2],
      },
      {
        type: "table",
        title: "Détail des ventes",
        subtitle: `${result.details.length} ligne(s) affichée(s) sur ${result.totalLines}.`,
        headers: ["Date", "Pièce", "Type", "Agence", "Client / acheteur", "Famille", "Vendeuse", "Article", "Qté", "Montant HT"],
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
            ])
          : [["Aucune donnée pour ces critères.", "", "", "", "", "", "", "", "", ""]],
        numericCols: [8, 9],
        widths: [0.8, 1, 0.7, 1.1, 1.3, 0.8, 1, 2, 0.55, 1.1],
        footnote: result.truncated ? "Détail limité aux 500 premières lignes. Les totaux et regroupements portent sur toutes les lignes." : undefined,
      },
    );
    for (const s of await loadSaleCollections({ companyId: ctx.companyId, agencyIds, range })) {
      const rows = s.rows.length ? s.rows : [s.headers.map((_, i) => (i === 0 ? "Aucune donnée sur la période." : ""))];
      blocks.push({ type: "table", title: s.title, subtitle: s.subtitle, headers: s.headers, numericCols: s.numericCols, widths: s.widths, rows: s.total && s.rows.length ? [...rows, s.total] : rows, rowStyles: s.total && s.rows.length ? [...rows.map(() => "normal" as const), "total" as const] : undefined });
    }
    auditDetail = `PDF ventes (${from} → ${to}, ventilation ${groupLabel})`;
  } else {
    const rawDirection = params.get("sens") ?? "";
    const direction: "" | "IN" | "OUT" = rawDirection === "IN" || rawDirection === "OUT" ? rawDirection : "";
    const rawAccount = params.get("compte") ?? "";
    const ledger = await loadCashLedger({
      companyId: ctx.companyId,
      agencyIds,
      range,
      registerId: params.get("caisse") ?? "",
      direction,
      accountCode: /^\d{2,12}$/.test(rawAccount) ? rawAccount : "",
    });
    title = "Brouillard de caisse";
    const account = (a: { code: string; label: string } | null) => (a ? `${a.code} — ${a.label}` : "Non comptabilisé");
    meta.push(["Opérations", `${ledger.totalCount.toLocaleString("fr-FR")}`]);
    kpis.push(
      { label: "Solde de départ", value: `${amount(ledger.opening)} FCFA` },
      { label: "Entrées", value: `${amount(ledger.totalIn)} FCFA` },
      { label: "Sorties", value: `${amount(ledger.totalOut)} FCFA` },
      { label: "Solde final", value: `${amount(ledger.closing)} FCFA` },
    );
    const body = [
      ["", "", "", "Solde de départ", "", "", "", "", "", "", amount(ledger.opening)],
      ...ledger.rows.map((row) => [
        row.date,
        row.register,
        row.reference,
        row.reason,
        account(row.direction === "IN" ? ledger.cash : row.account),
        account(row.direction === "IN" ? row.account : ledger.cash),
        row.party,
        row.operator,
        row.direction === "IN" ? amount(row.amount) : "",
        row.direction === "OUT" ? amount(row.amount) : "",
        amount(row.balanceAfter),
      ]),
      ["", "", "", "Totaux de la période · solde final", "", "", "", "", amount(ledger.totalIn), amount(ledger.totalOut), amount(ledger.closing)],
    ];
    blocks.push(
      {
        type: "table",
        title: "Brouillard de caisse",
        subtitle: "Montants en FCFA",
        headers: ["Date / heure", "Caisse", "Pièce", "Libellé", "Compte débité", "Compte crédité", "Bénéficiaire", "Effectué par", "Entrée", "Sortie", "Solde"],
        rows: body,
        rowStyles: body.map((_, i) => (i === 0 ? "opening" as const : i === body.length - 1 ? "total" as const : "normal" as const)),
        numericCols: [8, 9, 10],
        widths: [1.1, 0.9, 0.8, 1.4, 1.2, 1.2, 1.1, 0.8, 0.9, 0.9, 1],
        footnote: ledger.truncated ? "Détail limité aux 5 000 opérations les plus récentes. Les totaux portent sur toute la période." : undefined,
      },
      {
        type: "table",
        title: "Récapitulatif par compte",
        headers: ["Compte SYSCOHADA", "Opérations", "Entrées", "Sorties"],
        rows: ledger.byAccount.length
          ? ledger.byAccount.map((t) => [account(t.account), t.count, amount(t.in), amount(t.out)])
          : [["Aucune opération sur la période.", "", "", ""]],
        numericCols: [1, 2, 3],
        widths: [3, 1, 1.4, 1.4],
      },
    );
    auditDetail = `PDF brouillard de caisse (${from} → ${to})`;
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
    subtitle: `${title} — AZsellpro+`,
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
