import { DocType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  createSalesDocument, validateSalesDocument, registerCustomerPayment,
  type SalesContext, type SalesLineInput,
} from "@/lib/sales";

/**
 * Point de vente (PROMPT 9 §2/§5) : encaissement comptoir en une seule
 * opération — facture validée (stock OUT + écriture VE), paiement immédiat
 * (écriture 571/521/511 + 411) et mouvement de caisse si espèces.
 */

const WALKIN_CODE = "COMPT-OIR";

async function resolveWalkInCustomer(companyId: string) {
  const existing = await prisma.customer.findFirst({
    where: { companyId, code: WALKIN_CODE },
  });
  if (existing) return existing;
  return prisma.customer.create({
    data: {
      companyId,
      code: WALKIN_CODE,
      name: "Client comptoir",
      type: "CUSTOMER",
      creditLimit: 0, // vente au comptant : pas de crédit
      paymentTermsDays: 0,
    },
  });
}

export interface PosPaymentInput {
  method: "cash" | "bank" | "mobile_money" | "check";
  amount: number;
}

export async function posCheckout(
  ctx: SalesContext,
  input: {
    customerId?: string;
    lines: SalesLineInput[];
    /** Paiement unique (mode historique) — ignoré si `payments` est fourni. */
    method?: "cash" | "bank" | "mobile_money" | "check";
    /** Paiement ventilé : plusieurs moyens dont la somme doit égaler le total TTC. */
    payments?: PosPaymentInput[];
    /** Espèces reçues au total — pour le rendu monnaie (sur la part espèces). */
    receivedAmount?: number;
    /** Remise globale HT en FCFA. */
    discount?: number;
  },
) {
  if (!input.lines.length) throw new Error("Le ticket est vide.");
  const customerId = input.customerId ?? (await resolveWalkInCustomer(ctx.companyId)).id;

  const doc = await createSalesDocument(ctx, {
    type: DocType.INVOICE,
    customerId,
    discount: input.discount,
    lines: input.lines,
  });
  await validateSalesDocument(ctx, doc.id);

  const total = Number(doc.total);
  const payments: PosPaymentInput[] =
    input.payments && input.payments.length > 0
      ? input.payments
      : [{ method: input.method ?? "cash", amount: total }];

  const paid = payments.reduce((s, p) => s + Number(p.amount), 0);
  if (payments.some((p) => !(Number(p.amount) > 0))) throw new Error("Chaque paiement doit être positif.");
  if (Math.abs(paid - total) > 0.005) {
    throw new Error(`La somme des paiements (${paid.toLocaleString("fr-FR")} FCFA) diffère du total TTC (${total.toLocaleString("fr-FR")} FCFA).`);
  }
  for (const p of payments) {
    await registerCustomerPayment(ctx, {
      customerId,
      documentId: doc.id,
      method: p.method,
      amount: Number(p.amount),
      reference: `POS ${doc.reference}`,
    });
  }

  const cashDue = payments.filter((p) => p.method === "cash").reduce((s, p) => s + Number(p.amount), 0);
  const change =
    cashDue > 0 && input.receivedAmount != null
      ? Math.max(0, Math.round((input.receivedAmount - cashDue) * 100) / 100)
      : 0;

  return { documentId: doc.id, reference: doc.reference, total, change, status: "PAID" as const };
}

/** Catalogue POS : articles actifs avec stock disponible dans l'agence. */
export async function posCatalog(companyId: string, agencyId: string) {
  const levels = await prisma.stockLevel.findMany({
    where: { agencyId },
    include: {
      item: {
        select: {
          id: true, sku: true, name: true, barcode: true, salePrice: true,
          purchasePrice: true, minStock: true, category: { select: { name: true } },
        },
      },
    },
  });
  return levels
    .filter((l) => l.item && Number(l.quantity) > 0)
    .map((l) => ({
      id: l.item.id,
      sku: l.item.sku,
      name: l.item.name,
      barcode: l.item.barcode,
      category: l.item.category?.name ?? "Sans catégorie",
      price: Number(l.item.salePrice),
      stock: Number(l.quantity),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "fr"));
}
