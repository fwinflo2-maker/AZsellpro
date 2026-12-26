// Règles articles — SOURCE UNIQUE.
// 1. Vendre au-dessous du prix d'achat reste possible : confirmation en rouge à la
//    saisie, puis alerte à la connexion (`lib/below-cost.ts`).
// 2. Une prestation de service n'a ni stock, ni seuil d'alerte, ni mouvement.

import type { Prisma } from "@prisma/client";

export const isService = (type: string | null | undefined) => type === "SERVICE";

/** Le prix d'achat n'est pas inférieur au prix de vente. */
export const isBelowCost = (salePrice: number, purchasePrice: number) => purchasePrice > 0 && salePrice <= purchasePrice;

/** Commande fournisseur : produits stockés uniquement. */
export async function assertPurchaseLines(
  tx: Prisma.TransactionClient,
  companyId: string,
  lines: { itemId: string }[],
) {
  if (!lines.length) return;
  const service = await tx.item.findFirst({
    where: { companyId, id: { in: lines.map((l) => l.itemId) }, type: "SERVICE" },
    select: { name: true },
  });
  if (service) throw new Error(`« ${service.name} » est une prestation de service : elle ne se commande pas en stock.`);
}
