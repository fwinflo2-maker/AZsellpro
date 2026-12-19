import { NextResponse } from "next/server";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { amount, dateFr } from "@/lib/format";
import { pdfResponse } from "@/lib/pdf/pdf-response";
import { generateExecutiveReportPdf } from "@/lib/pdf/report-pdf";

// Avis d'opération bancaire (dépôt, retrait, virement, frais).

const LABEL: Record<string, string> = {
  DEPOSIT: "Dépôt", WITHDRAWAL: "Retrait", TRANSFER_IN: "Virement entrant", TRANSFER_OUT: "Virement sortant", FEE: "Frais bancaires",
};
const IN = new Set(["DEPOSIT", "TRANSFER_IN"]);

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return NextResponse.json({ error: "Non authentifié." }, { status: 401 });
  if (!ctx.can("bank", "view")) return NextResponse.json({ error: "Accès refusé." }, { status: 403 });
  const { id } = await params;
  const agencyIds = scopeAgencyIds(ctx);
  const tx = await prisma.bankTransaction.findFirst({
    where: { id, account: { companyId: ctx.companyId, OR: [{ agencyId: { in: agencyIds } }, { agencyId: null }] } },
    include: { account: true },
  });
  if (!tx) return NextResponse.json({ error: "Opération introuvable." }, { status: 404 });
  const company = await prisma.company.findUnique({ where: { id: ctx.companyId } });
  if (!company) return NextResponse.json({ error: "Introuvable." }, { status: 404 });

  const number = `OB-${tx.id.slice(-8).toUpperCase()}`;
  const kind = LABEL[tx.type] ?? tx.type;
  const sign = IN.has(tx.type) ? "+" : "−";
  const buffer = await generateExecutiveReportPdf({
    company: {
      name: company.name, legalForm: company.legalForm, taxId: company.taxId, rccm: company.rccm,
      address: company.address, phone: company.phone, email: company.email, logoUrl: company.logoUrl,
    },
    title: "AVIS D'OPÉRATION BANCAIRE",
    subtitle: `${kind} — ${tx.account.name}`,
    badge: number,
    editedBy: ctx.dbUser?.name ?? null,
    meta: [
      ["N° de pièce", number],
      ["Date", dateFr(tx.transactionDate.toISOString())],
      ["Compte", tx.account.name],
      ["Banque", tx.account.bankName ?? "—"],
      ["N° de compte", tx.account.accountNumber ?? "—"],
      ["Opération", kind],
      ["Libellé", tx.label ?? "—"],
      ["Référence", tx.reference ?? "—"],
      ["Pointage", tx.reconciled ? "Pointé" : "À pointer"],
    ],
    kpis: [{ label: "Montant", value: `${sign} ${amount(Number(tx.amount))} FCFA` }],
    blocks: [
      {
        type: "table",
        title: "Détail de l'opération",
        subtitle: "Montants en FCFA",
        headers: ["Date", "Opération", "Libellé", "Montant"],
        widths: [16, 22, 42, 20],
        numericCols: [3],
        rows: [[dateFr(tx.transactionDate.toISOString()), kind, tx.label ?? "", `${sign} ${amount(Number(tx.amount))}`]],
        rowStyles: ["normal"],
      },
    ],
    signatures: ["Le Trésorier", "Le Comptable", "Le Directeur"],
  });
  return pdfResponse(buffer, `inline; filename="${number}.pdf"`);
}
