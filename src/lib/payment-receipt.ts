// Reçu de règlement (client, avance client ou fournisseur) en PDF.

import { documentBuyerMap } from "@/lib/counter-buyers";
import { prisma } from "@/lib/prisma";
import { amount, dateFr } from "@/lib/format";
import { generateExecutiveReportPdf } from "@/lib/pdf/report-pdf";
import { customerBalance, listAdvances } from "@/lib/advances";
import { COUNTER_CUSTOMER_CODE } from "@/lib/sales";
import { scopeAgencyIds, type SessionContext } from "@/lib/session";

const METHOD: Record<string, string> = { cash: "Espèces", bank: "Virement bancaire", mobile_money: "Mobile Money", check: "Chèque" };

export type ReceiptKind = "client" | "fournisseur";

export async function paymentReceipt(ctx: SessionContext, kind: ReceiptKind, id: string): Promise<{ buffer: Buffer; filename: string } | null> {
  const companyId = ctx.companyId;
  if (!companyId) return null;
  const allowed = kind === "client"
    ? ctx.can("sales", "view") || ctx.can("cash", "view") || ctx.can("bank", "view") || ctx.can("accounting", "view")
    : ctx.can("purchases", "view") || ctx.can("cash", "view") || ctx.can("bank", "view") || ctx.can("accounting", "view");
  if (!allowed) return null;
  const agencyIds = scopeAgencyIds(ctx);
  const company = await prisma.company.findUnique({ where: { id: companyId } });
  if (!company) return null;

  let party: string;
  let partyLabel: string;
  let piece: string;
  let pieceLabel = "Facture";
  let paidAt: Date;
  let method: string;
  let reference: string | null;
  let value: number;
  let agencyId: string;
  let authorId: string | null = null;
  let title: string;
  let number: string;
  let docTotal: number | null = null;
  let docPaid: number | null = null;
  // Coordonnées imprimées et situation du client (reçus clients seulement).
  const identity: [string, string][] = [];
  let advanceState: { used: number; remaining: number } | null = null;
  let balance: number | null = null;

  if (kind === "client") {
    const p = await prisma.customerPayment.findFirst({
      where: { id, companyId, agencyId: { in: agencyIds } },
      include: { customer: true, document: true },
    });
    if (!p) return null;
    const advance = p.documentId ? null : (await listAdvances(companyId, { agencyIds })).find((a) => a.id === p.id) ?? null;
    // Au comptoir, le nom de l'acheteur remplace « client comptoir ».
    const counter = p.customer.code === COUNTER_CUSTOMER_CODE;
    let buyer: { id: string | null; name: string; phone: string | null } | null = null;
    if (p.documentId) {
      const map = await documentBuyerMap([p.documentId, p.document?.parentId ?? ""]);
      buyer = map.get(p.documentId) ?? map.get(p.document?.parentId ?? "") ?? null;
    } else if (advance?.buyerId) {
      const [row] = await prisma.$queryRaw<{ id: string; name: string; phone: string | null }[]>`
        SELECT id, name, phone FROM counter_buyers WHERE id = ${advance.buyerId} AND company_id = ${companyId}`;
      buyer = row ?? null;
    }
    party = buyer?.name ?? advance?.customer ?? p.customer.name;
    if (counter) {
      identity.push(["Type de client", "Client comptoir"]);
      if (buyer?.phone) identity.push(["Téléphone", buyer.phone]);
    } else {
      identity.push(["N° client", p.customer.code]);
      if (p.customer.phone) identity.push(["Téléphone", p.customer.phone]);
      if (p.customer.address) identity.push(["Adresse", p.customer.address]);
      if (p.customer.email) identity.push(["E-mail", p.customer.email]);
    }
    if (advance) advanceState = { used: advance.used, remaining: advance.remaining };
    // Un comptoir sans acheteur connu n'a pas de solde propre.
    balance = await customerBalance(companyId, p.customerId, counter ? { buyerId: buyer?.id ?? null } : null);
    partyLabel = "Client";
    paidAt = p.paidAt;
    method = p.method;
    reference = p.reference;
    value = Number(p.amount);
    agencyId = p.agencyId;
    authorId = p.createdById;
    if (p.document) {
      piece = p.document.reference;
      docTotal = Number(p.document.total);
      docPaid = Number(p.document.paidAmount);
      title = value < 0 ? "REMBOURSEMENT CLIENT" : "REÇU DE RÈGLEMENT";
    } else {
      piece = advance ? `Avance — reste à servir ${amount(advance.remaining)} FCFA` : "Avance client";
      pieceLabel = "Objet";
      title = value < 0 ? "REMBOURSEMENT CLIENT" : "REÇU D'AVANCE";
    }
    number = `RC-${p.id.slice(-8).toUpperCase()}`;
  } else {
    const p = await prisma.supplierPayment.findFirst({
      where: { id, companyId, agencyId: { in: agencyIds } },
      include: { supplier: true, invoice: true },
    });
    if (!p) return null;
    party = p.supplier.name;
    partyLabel = "Fournisseur";
    piece = p.invoice?.reference ?? "—";
    paidAt = p.paidAt;
    method = p.method;
    reference = p.reference;
    value = Number(p.amount);
    agencyId = p.agencyId;
    if (p.invoice) {
      docTotal = Number(p.invoice.total);
      docPaid = Number(p.invoice.paidAmount);
    }
    title = "ORDRE DE PAIEMENT FOURNISSEUR";
    number = `RF-${p.id.slice(-8).toUpperCase()}`;
  }

  const [agency, author] = await Promise.all([
    prisma.agency.findUnique({ where: { id: agencyId }, select: { name: true } }),
    authorId ? prisma.user.findUnique({ where: { id: authorId }, select: { name: true } }) : Promise.resolve(null),
  ]);

  const meta: [string, string][] = [
    ["N° de pièce", number],
    ["Date", dateFr(paidAt.toISOString())],
    [partyLabel, party],
    ...identity,
    [pieceLabel, piece],
    ["Mode de paiement", METHOD[method] ?? method],
    ["Référence", reference ?? "—"],
    ["Agence", agency?.name ?? "—"],
    ...(author ? [["Saisi par", author.name] as [string, string]] : []),
  ];

  const buffer = await generateExecutiveReportPdf({
    company: {
      name: company.name, legalForm: company.legalForm, taxId: company.taxId, rccm: company.rccm,
      address: company.address, phone: company.phone, email: company.email, logoUrl: company.logoUrl,
    },
    title,
    subtitle: `${partyLabel} : ${party}`,
    badge: number,
    editedBy: ctx.dbUser?.name ?? null,
    meta,
    kpis: [{ label: kind === "client" ? "Montant reçu" : "Montant payé", value: `${amount(value)} FCFA` }],
    blocks: [
      {
        type: "table",
        title: "Détail du règlement",
        subtitle: "Montants en FCFA",
        headers: ["Date", partyLabel, pieceLabel, "Mode", "Montant"],
        widths: [14, 28, 24, 18, 16],
        numericCols: [4],
        rows: [
          [dateFr(paidAt.toISOString()), party, piece, METHOD[method] ?? method, amount(value)],
          ...(docTotal !== null && docPaid !== null
            ? [["", "", "Total facture", "", amount(docTotal)], ["", "", "Total réglé à ce jour", "", amount(docPaid)], ["", "", "Reste à payer", "", amount(Math.max(0, docTotal - docPaid))]]
            : []),
        ],
        rowStyles: docTotal !== null && docPaid !== null ? ["normal", "normal", "normal", "total"] : ["normal"],
      },
      ...(advanceState
        ? [{
            type: "table" as const,
            title: "Situation de l'avance",
            subtitle: "Montants en FCFA, à la date d'édition",
            headers: ["Avance versée", "Déjà servie en marchandise", "Reste à servir"],
            widths: [34, 33, 33],
            numericCols: [0, 1, 2],
            rows: [[amount(value), amount(advanceState.used), amount(advanceState.remaining)]],
            rowStyles: ["total" as const],
          }]
        : []),
      ...(balance !== null
        ? [{
            type: "callout" as const,
            tone: "info" as const,
            title: "Situation du compte client à ce jour",
            body: balance > 0.005
              ? `Avance en votre faveur : ${amount(balance)} FCFA.`
              : balance < -0.005
                ? `Reste à payer sur l'ensemble de votre compte : ${amount(-balance)} FCFA.`
                : "Votre compte est soldé.",
          }]
        : []),
    ],
    signatures: kind === "client"
      ? [{ role: "Le Client", name: party }, { role: "Le Caissier", name: author?.name }, "Le Comptable"]
      : [{ role: "Le Bénéficiaire", name: party }, "Le Comptable", "Le Directeur"],
  });
  return { buffer, filename: number };
}
