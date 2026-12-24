import { NextResponse } from "next/server";
import { pdfResponse } from "@/lib/pdf/pdf-response";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { amount, dateFr } from "@/lib/format";
import { generateExecutiveReportPdf } from "@/lib/pdf/report-pdf";
import { listCashTransfers } from "@/lib/cash-transfers";
import { transferDestination } from "@/lib/transfer-label";

// Bordereau de versement de fin de journée (caisse → banque / caisse coffre / autre agence).

const STATUS = { pending: "À vérifier par la comptabilité", verified: "Réception confirmée", cancelled: "Annulé" } as const;

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return NextResponse.json({ error: "Non authentifié." }, { status: 401 });
  if (!ctx.can("cash", "view")) return NextResponse.json({ error: "Accès refusé." }, { status: 403 });
  const { id } = await params;
  const transfers = await listCashTransfers(ctx.companyId, scopeAgencyIds(ctx));
  const t = transfers.find((x) => x.id === id);
  if (!t) return NextResponse.json({ error: "Versement introuvable." }, { status: 404 });
  const company = await prisma.company.findUnique({ where: { id: ctx.companyId } });
  if (!company) return NextResponse.json({ error: "Introuvable." }, { status: 404 });

  const dest = transferDestination(t);
  const buffer = await generateExecutiveReportPdf({
    company: {
      name: company.name, legalForm: company.legalForm, taxId: company.taxId, rccm: company.rccm,
      address: company.address, phone: company.phone, email: company.email, logoUrl: company.logoUrl,
    },
    title: "BORDEREAU DE VERSEMENT",
    subtitle: t.reference,
    badge: dateFr(t.createdAt).toUpperCase(),
    editedBy: ctx.dbUser?.name ?? null,
    meta: [
      ["Référence", t.reference],
      ["Caisse d'origine", t.register],
      ["Déclaré par", t.createdByName],
      ["Destination", dest],
      ["N° de bordereau bancaire", t.slip ?? "—"],
      ["Montant versé", `${amount(t.amount)} FCFA`],
      ["Statut", STATUS[t.status]],
      ["Vérifié par", t.checkedByName ? `${t.checkedByName} le ${dateFr(t.checkedAt ?? "")}` : "—"],
    ],
    blocks: [
      {
        type: "table",
        title: "Détail du versement",
        subtitle: "Montants en FCFA",
        headers: ["Référence", "Date", "Caisse", "Destination", "Montant"],
        widths: [20, 14, 22, 28, 16],
        numericCols: [4],
        rows: [
          [t.reference, dateFr(t.createdAt), t.register, dest, amount(t.amount)],
          ["", "", "", "TOTAL", amount(t.amount)],
        ],
        rowStyles: ["normal", "total"],
      },
    ],
    signatures: [
      { role: "La Caissière", name: t.createdByName },
      { role: t.destination === "agency" || t.destination === "register" ? "La caisse destinataire (réception)" : "Le Comptable (réception)",
        // Une entrée directe n'a pas de réceptionnaire : le nom reste à écrire.
        name: t.status === "verified" && !["Entrée directe", "Automatique à la clôture"].includes(t.checkedByName ?? "") ? t.checkedByName : null },
      "Le Directeur",
    ],
  });
  return pdfResponse(buffer, `inline; filename="versement-${t.reference}.pdf"`);
}
