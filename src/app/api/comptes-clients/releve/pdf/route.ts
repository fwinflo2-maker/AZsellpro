import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/session";
import { canManageClientAccounts } from "@/lib/classic-home";
import { findAccountHolder } from "@/lib/customer-portal";
import { clientStatement } from "@/lib/client-statement";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { amount, dateFr } from "@/lib/format";
import { pdfResponse } from "@/lib/pdf/pdf-response";
import { generateExecutiveReportPdf, type ReportRowStyle } from "@/lib/pdf/report-pdf";

/** État d'un client (en compte ou comptoir) : /api/comptes-clients/releve/pdf?id= */
export async function GET(request: Request) {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return NextResponse.json({ error: "Non authentifié." }, { status: 401 });
  if (!canManageClientAccounts(ctx)) return NextResponse.json({ error: "Accès refusé." }, { status: 403 });
  const id = new URL(request.url).searchParams.get("id") ?? "";
  const holder = id ? await findAccountHolder(ctx.companyId, id) : null;
  const data = holder ? await clientStatement(ctx, holder) : null;
  if (!holder || !data) return NextResponse.json({ error: "Client introuvable ou relevé non autorisé." }, { status: 404 });
  const company = await prisma.company.findUnique({ where: { id: ctx.companyId } });
  if (!company) return NextResponse.json({ error: "Société introuvable." }, { status: 404 });

  const money = (v: number) => (v ? amount(v) : "");
  const body: string[][] = [
    ...data.lines.map((l) => [
      l.date, l.type, l.number, [l.label, ...l.detail].join("\n"), money(l.debit), money(l.credit), amount(l.balance),
    ]),
    ["", "", "", "TOTAUX · SOLDE ACTUEL", amount(data.totalDebit), amount(data.totalCredit), amount(data.closing)],
  ];
  const styles: ReportRowStyle[] = body.map((_, i) => (i === body.length - 1 ? "total" : "normal"));
  await logAudit({ companyId: ctx.companyId, userId: ctx.dbUser?.id ?? null, action: "export", entity: "account_statement", entityId: id, detail: `Relevé client ${holder.name}` });

  const buffer = await generateExecutiveReportPdf({
    company: {
      name: company.name, legalForm: company.legalForm, taxId: company.taxId, rccm: company.rccm,
      address: company.address, phone: company.phone, email: company.email, logoUrl: company.logoUrl,
    },
    title: "RELEVÉ DE COMPTE",
    subtitle: `${holder.kind === "counter" ? "Client comptoir" : `Client ${holder.code}`} — ${holder.name}`,
    badge: `AU ${dateFr(new Date())}`,
    orientation: "landscape",
    editedBy: ctx.dbUser?.name ?? null,
    confidential: true,
    meta: [
      ["Client", holder.name],
      ["Compte", holder.kind === "counter" ? "Comptoir" : holder.code],
      ["Téléphone", holder.phone ?? "—"],
      ["Adresse", holder.address ?? "—"],
    ],
    kpis: [
      { label: "Total débit", value: amount(data.totalDebit) },
      { label: "Total crédit", value: amount(data.totalCredit) },
      { label: data.closing > 0.005 ? "Reste à payer" : "Solde en sa faveur", value: amount(Math.abs(data.closing)) },
    ],
    blocks: [{
      type: "table",
      title: holder.name,
      subtitle: "Montants en FCFA",
      headers: ["Date", "Type", "N° pièce", "Désignation", "Débit", "Crédit", "Solde"],
      widths: [9, 10, 14, 34, 11, 11, 11],
      numericCols: [4, 5, 6],
      rows: body,
      rowStyles: styles,
    }],
  });
  return pdfResponse(buffer, `inline; filename="releve-${holder.name.replace(/[^\w-]+/g, "-")}.pdf"`);
}
