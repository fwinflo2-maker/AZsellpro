import { NextResponse } from "next/server";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { amount, dateFr } from "@/lib/format";
import { pdfResponse } from "@/lib/pdf/pdf-response";
import { generateExecutiveReportPdf } from "@/lib/pdf/report-pdf";

// Bon d'ajustement de stock (reason = adjustment) ou bon de retour fournisseur
// (reason = purchase_return : toutes les lignes du même retour BR-…).

const qty = (v: number) => v.toLocaleString("fr-FR", { maximumFractionDigits: 3 });

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return NextResponse.json({ error: "Non authentifié." }, { status: 401 });
  const { id } = await params;
  const agencyIds = scopeAgencyIds(ctx);
  const m = await prisma.stockMovement.findFirst({
    where: { id, companyId: ctx.companyId, agencyId: { in: agencyIds }, reason: { in: ["adjustment", "purchase_return"] } },
    include: { item: { select: { sku: true, name: true } } },
  });
  if (!m) return NextResponse.json({ error: "Mouvement introuvable." }, { status: 404 });
  const isReturn = m.reason === "purchase_return";
  if (!(isReturn ? ctx.can("purchases", "view") : ctx.can("stock", "view"))) return NextResponse.json({ error: "Accès refusé." }, { status: 403 });

  const ref = (m.reference ?? "").split(" · ")[0];
  const group = isReturn && ref
    ? await prisma.stockMovement.findMany({
        where: { companyId: ctx.companyId, agencyId: m.agencyId, reason: "purchase_return", reference: { startsWith: ref } },
        include: { item: { select: { sku: true, name: true } } },
        orderBy: { createdAt: "asc" },
      })
    : [m];
  const [company, agency, author] = await Promise.all([
    prisma.company.findUnique({ where: { id: ctx.companyId } }),
    prisma.agency.findUnique({ where: { id: m.agencyId }, select: { name: true } }),
    m.createdById ? prisma.user.findUnique({ where: { id: m.createdById }, select: { name: true } }) : Promise.resolve(null),
  ]);
  if (!company) return NextResponse.json({ error: "Introuvable." }, { status: 404 });

  const number = isReturn && ref ? ref : `AJ-${m.id.slice(-8).toUpperCase()}`;
  const motif = (m.reference ?? "").split(" · ")[1] ?? "—";
  const rows = group.map((g) => {
    const cost = g.unitCost ? Number(g.unitCost) : null;
    return [g.item.sku, g.item.name, `${g.direction === "IN" ? "+" : "−"}${qty(Number(g.quantity))}`, cost !== null ? amount(cost) : ""];
  });
  const buffer = await generateExecutiveReportPdf({
    company: {
      name: company.name, legalForm: company.legalForm, taxId: company.taxId, rccm: company.rccm,
      address: company.address, phone: company.phone, email: company.email, logoUrl: company.logoUrl,
    },
    title: isReturn ? "BON DE RETOUR FOURNISSEUR" : "BON D'AJUSTEMENT DE STOCK",
    subtitle: `${number} — ${agency?.name ?? ""}`,
    badge: dateFr(m.createdAt.toISOString()).toUpperCase(),
    editedBy: ctx.dbUser?.name ?? null,
    meta: [
      ["N° de pièce", number],
      ["Date", dateFr(m.createdAt.toISOString())],
      ["Agence", agency?.name ?? "—"],
      ...(isReturn ? [["Motif", motif] as [string, string]] : [["Référence", m.reference ?? "—"] as [string, string]]),
      ["Saisi par", author?.name ?? "—"],
    ],
    blocks: [
      {
        type: "table",
        title: isReturn ? "Articles retournés" : "Mouvement de stock",
        headers: ["Référence", "Article", "Quantité", "Coût unitaire"],
        widths: [18, 46, 16, 20],
        numericCols: [2, 3],
        rows,
        rowStyles: rows.map(() => "normal" as const),
      },
    ],
    signatures: isReturn ? ["Le Magasinier", "Le Transporteur", "Le Fournisseur"] : ["Le Magasinier", "Le Responsable", "Le Directeur"],
  });
  return pdfResponse(buffer, `inline; filename="${number.replace(/[^\w-]+/g, "-")}.pdf"`);
}
