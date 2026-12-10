import { DocType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { assertOpenCashSession } from "@/lib/cash";
import {
  createSalesDocument, validateSalesDocument, registerCustomerPayment, ensureCounterCustomer,
  type SalesContext, type SalesLineInput,
} from "@/lib/sales";

/**
 * Point de vente (PROMPT 9 §2/§5) : encaissement comptoir en une seule
 * opération — facture validée (stock OUT + écriture VE), paiement immédiat
 * (écriture 571/521/511 + 411) et mouvement de caisse si espèces.
 */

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
  // Avant toute écriture : pas de vente au comptoir sans caisse ouverte.
  await assertOpenCashSession(prisma, ctx.agencyId);
  const customerId = input.customerId ?? (await ensureCounterCustomer(ctx.companyId)).id;

  const doc = await createSalesDocument(ctx, {
    type: DocType.INVOICE,
    customerId,
    discount: input.discount,
    lines: input.lines,
  });
  await validateSalesDocument(ctx, doc.id, { settleCounter: false });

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
  const rates = new Map(
    (await prisma.taxRate.findMany({ where: { companyId, isActive: true }, select: { id: true, rate: true } }))
      .map((r) => [r.id, Number(r.rate)]),
  );
  const levels = await prisma.stockLevel.findMany({
    where: { agencyId },
    include: {
      item: {
        select: {
          id: true, sku: true, name: true, barcode: true, salePrice: true,
          purchasePrice: true, minStock: true, taxRateId: true, category: { select: { name: true } },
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
      taxRate: l.item.taxRateId ? rates.get(l.item.taxRateId) ?? null : null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "fr"));
}
