// Modification du prix de vente depuis l'alerte « au-dessous du prix d'achat ».
// Ouverte au vendeur sur SA facture : seuls les prix des lignes signalées
// changent, et seulement à la hausse. Stock et écriture sont repassés par la
// correction de facture habituelle (contre-passation, audit).

import { DocType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { canEditValidated, correctInvoice } from "@/lib/admin-invoice-edit";
import { belowCostSales } from "@/lib/below-cost";
import { applyDiscount, computeLines } from "@/lib/sales";
import { documentCentimes } from "@/lib/vat-congo";
import { scopeAgencyIds, type SessionContext } from "@/lib/session";

export async function fixSalePrices(ctx: SessionContext, documentId: string, prices: { lineId: string; unitPrice: number }[]) {
  const companyId = ctx.companyId!;
  // La liste de l'alerte fait foi : sa propre vente (ou administrateur), encore signalée.
  const flagged = (await belowCostSales({ companyId, userId: ctx.dbUser!.id, agencyIds: scopeAgencyIds(ctx), all: canEditValidated(ctx) }))
    .find((s) => s.id === documentId);
  if (!flagged) throw new Error("Cette vente n'est plus dans vos alertes.");
  const doc = await prisma.salesDocument.findFirst({ where: { id: documentId, companyId, type: DocType.INVOICE }, include: { lines: true } });
  if (!doc) throw new Error("Facture introuvable.");

  const next = new Map(prices.map((p) => [p.lineId, Math.round(Number(p.unitPrice) * 100) / 100]));
  for (const [lineId, price] of next) {
    const line = flagged.lines.find((l) => l.id === lineId);
    if (!line) throw new Error("Seuls les articles signalés se modifient ici.");
    if (!(price >= line.unitPrice)) throw new Error(`« ${line.name} » : le nouveau prix doit être supérieur à l'ancien.`);
  }
  if (!doc.lines.some((l) => next.has(l.id) && next.get(l.id) !== Number(l.unitPrice))) throw new Error("Aucun prix modifié.");

  // Les centimes de la pièce d'origine sont conservés.
  const centimesRate = Number(doc.taxTotal) > 0 ? (documentCentimes(doc) / Number(doc.taxTotal)) * 100 : 0;
  const computed = await prisma.$transaction((tx) => computeLines(tx, companyId, doc.lines.map((l) => ({
    itemId: l.itemId, description: l.description, quantity: Number(l.quantity),
    unitPrice: next.get(l.id) ?? Number(l.unitPrice), discount: Number(l.discount), taxRate: Number(l.taxRate),
  })), { centimesRate }));

  return correctInvoice(ctx, doc.id, {
    customerId: doc.customerId, date: doc.issueDate, dueDate: doc.dueDate,
    lines: computed.lines, totals: applyDiscount(computed, Number(doc.discount), null),
  }, { priceFix: true });
}
