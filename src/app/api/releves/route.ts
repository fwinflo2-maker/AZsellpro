import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { amount } from "@/lib/format";
import { buildXlsx } from "@/lib/xlsx-writer";
import { pdfResponse } from "@/lib/pdf/pdf-response";
import { generateExecutiveReportPdf, type ReportRowStyle } from "@/lib/pdf/report-pdf";
import { STATEMENT_KINDS, buildStatement, canSeeStatement, parseStatementParams, statementColumns } from "@/lib/account-statement";

// Relevé de compte : /api/releves?type=client|fournisseur|banque|caisse|coffre|transferts|ventes|achats&id=&du=&au=&format=pdf|excel

export async function GET(request: Request) {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return NextResponse.json({ error: "Non authentifié." }, { status: 401 });
  const url = new URL(request.url);
  const { kind, id, from, until } = parseStatementParams((k) => url.searchParams.get(k) ?? undefined);
  if (!canSeeStatement(ctx, kind)) return NextResponse.json({ error: "Accès refusé." }, { status: 403 });
  const data = id ? await buildStatement(ctx, kind, id, from, until) : null;
  if (!data) return NextResponse.json({ error: "Compte introuvable." }, { status: 404 });

  const format = url.searchParams.get("format") === "pdf" ? "pdf" : "excel";
  const label = STATEMENT_KINDS.find((k) => k.kind === kind)!.label;
  const [debitLabel, creditLabel, balanceLabel] = statementColumns(kind);
  const fr = (v: string) => v.split("-").reverse().join("/");
  const file = `releve-${kind}-${from}-${until}`;
  await logAudit({ companyId: ctx.companyId, userId: ctx.dbUser?.id ?? null, action: "export", entity: "account_statement", entityId: id!, detail: `Relevé ${label} ${data.accountName} du ${fr(from)} au ${fr(until)} (${format})` });

  if (format === "excel") {
    const rows: (string | number | null)[][] = [
      [`Relevé de compte — ${label}`], [data.accountName], [`Compte ${data.accountNo}`], [`Du ${fr(from)} au ${fr(until)}`], [],
      ["Date", "Heure", "Type", "N° pièce", "Réf.", "Désignation", debitLabel, creditLabel, balanceLabel, "Agence"],
      [fr(from), "", "", "", "", "Solde d'ouverture", null, null, data.opening],
      ...data.lines.map((l) => [l.date, l.time, l.type, l.number, l.ref, [l.label, ...l.detail].join(" | "), l.debit || null, l.credit || null, l.balance, data.agency]),
      ["", "", "", "", "", "TOTAUX · SOLDE ACTUEL", data.totalDebit, data.totalCredit, data.closing],
    ];
    return new NextResponse(new Uint8Array(buildXlsx("Releve", rows)), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${file}.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const company = await prisma.company.findUnique({ where: { id: ctx.companyId } });
  if (!company) return NextResponse.json({ error: "Société introuvable." }, { status: 404 });
  const money = (v: number) => (v ? amount(v) : "");
  const agencyCell = data.agency ? [data.agency] : [];
  const body: string[][] = [
    [fr(from), "", "", "Solde d'ouverture", "", "", amount(data.opening), ...agencyCell],
    ...data.lines.map((l) => [
      `${l.date}\n${l.time}`, l.type, [l.number, l.ref].filter(Boolean).join("\n"),
      [l.label, ...l.detail].join("\n"), money(l.debit), money(l.credit), amount(l.balance), ...agencyCell,
    ]),
    ["", "", "", "TOTAUX · SOLDE ACTUEL", amount(data.totalDebit), amount(data.totalCredit), amount(data.closing), ...(data.agency ? [""] : [])],
  ];
  const styles: ReportRowStyle[] = body.map((_, i) => (i === 0 ? "opening" : i === body.length - 1 ? "total" : "normal"));
  const buffer = await generateExecutiveReportPdf({
    company: {
      name: company.name, legalForm: company.legalForm, taxId: company.taxId, rccm: company.rccm,
      address: company.address, phone: company.phone, email: company.email, logoUrl: company.logoUrl,
    },
    title: "RELEVÉ DE COMPTE",
    subtitle: `${label} — ${data.accountName}`,
    badge: `DU ${fr(from)} AU ${fr(until)}`,
    orientation: "landscape",
    editedBy: ctx.dbUser?.name ?? null,
    confidential: true,
    meta: [["Compte", data.accountName], ["N° de compte", data.accountNo], ["Période", `${fr(from)} — ${fr(until)}`], ["Lignes", String(data.lines.length)]],
    kpis: [
      { label: "Solde d'ouverture", value: amount(data.opening) },
      { label: `Total ${debitLabel.toLowerCase()}`, value: amount(data.totalDebit) },
      { label: `Total ${creditLabel.toLowerCase()}`, value: amount(data.totalCredit) },
      { label: "Solde actuel", value: amount(data.closing) },
    ],
    blocks: [{
      type: "table",
      title: data.accountName,
      subtitle: "Montants en FCFA",
      headers: ["Date", "Type", "N° / Réf.", "Désignation", debitLabel, creditLabel, balanceLabel, ...(data.agency ? ["Agence"] : [])],
      widths: [9, 9, 13, 34, 10, 10, 11, ...(data.agency ? [6] : [])],
      numericCols: [4, 5, 6],
      rows: body,
      rowStyles: styles,
    }],
  });
  return pdfResponse(buffer, `inline; filename="${file}.pdf"`);
}
