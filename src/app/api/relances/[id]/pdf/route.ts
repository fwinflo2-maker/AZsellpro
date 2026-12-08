import { pdfResponse } from "@/lib/pdf/pdf-response";
import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { amount, dateFr } from "@/lib/format";
import { generateExecutiveReportPdf, type ReportRowStyle } from "@/lib/pdf/report-pdf";
import { canSeeTiersBalance } from "@/lib/tiers-balance";
import { dunningText, levelLabel, listDunning } from "@/lib/dunning";

// Lettre de relance client (PDF) : rappel, relance ou mise en demeure, avec
// le détail des factures échues.

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return NextResponse.json({ error: "Non authentifié." }, { status: 401 });
  if (!canSeeTiersBalance(ctx, "customer")) return NextResponse.json({ error: "Accès refusé." }, { status: 403 });
  const { id } = await params;
  const url = new URL(request.url);
  const [row] = await listDunning(ctx, id);
  if (!row) return NextResponse.json({ error: "Aucune facture échue pour ce client." }, { status: 404 });
  const level = Math.min(3, Math.max(1, Number(url.searchParams.get("niveau")) || row.suggested));
  const [company, customer] = await Promise.all([
    prisma.company.findUnique({ where: { id: ctx.companyId } }),
    prisma.customer.findFirst({ where: { id, companyId: ctx.companyId }, select: { name: true, code: true, address: true, phone: true, email: true } }),
  ]);
  if (!company || !customer) return NextResponse.json({ error: "Introuvable." }, { status: 404 });

  const body = row.invoices.map((i) => [i.reference, dateFr(i.issueDate), dateFr(i.due), `${i.daysLate} j`, amount(i.total), amount(Math.round(i.rest))]);
  body.push(["", "", "", "TOTAL ÉCHU", "", amount(Math.round(row.overdue))]);
  const styles: ReportRowStyle[] = body.map((_, i) => (i === body.length - 1 ? "total" : "normal"));
  const text = dunningText(level, { company: company.name, customer: customer.name, total: amount(Math.round(row.overdue)), count: row.invoices.length });

  const buffer = await generateExecutiveReportPdf({
    company: {
      name: company.name, legalForm: company.legalForm, taxId: company.taxId, rccm: company.rccm,
      address: company.address, phone: company.phone, email: company.email, logoUrl: company.logoUrl,
    },
    title: levelLabel(level).toUpperCase(),
    subtitle: `${customer.name} (${customer.code})`,
    badge: dateFr(new Date()).toUpperCase(),
    editedBy: ctx.dbUser?.name ?? null,
    meta: [
      ["Client", `${customer.name} (${customer.code})`],
      ["Adresse", customer.address ?? "—"],
      ["Téléphone", customer.phone ?? "—"],
      ["Montant échu", `${amount(Math.round(row.overdue))} FCFA`],
      ["Retard maximal", `${row.maxLate} jours`],
      ["Niveau", levelLabel(level)],
    ],
    blocks: [
      { type: "callout", tone: level >= 3 ? "danger" : level === 2 ? "warning" : "info", title: levelLabel(level), body: text },
      {
        type: "table",
        title: "Factures échues",
        subtitle: "Montants en FCFA",
        headers: ["Facture", "Date", "Échéance", "Retard", "Montant TTC", "Reste dû"],
        widths: [18, 14, 14, 10, 20, 20],
        numericCols: [4, 5],
        rows: body,
        rowStyles: styles,
      },
      ...(row.notDue > 0.005 ? [{ type: "text" as const, title: "Information", paragraphs: [{ heading: "Encours non échu", body: `${amount(Math.round(row.notDue))} FCFA arrivent à échéance prochainement.` }] }] : []),
    ],
    signatures: ["Le Service recouvrement", "La Direction"],
  });
  return pdfResponse(buffer, `inline; filename="relance-${customer.code}.pdf"`);
}
