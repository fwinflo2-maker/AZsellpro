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
    /** Acheteur au comptoir : ses avances sont déduites du ticket. */
    buyer?: { name?: string; phone?: string };
    /** Avance annoncée à l'écran : la vente est refusée si elle a changé. */
    expectedAdvance?: number;
  },
) {
  if (!input.lines.length) throw new Error("Le ticket est vide.");
  // Avant toute écriture : pas de vente au comptoir sans caisse ouverte.
  await assertOpenCashSession(prisma, ctx.agencyId);
  const customerId = input.customerId ?? (await ensureCounterCustomer(ctx.companyId)).id;

  // Même ticket encaissé à l'instant par cette caisse : second envoi, refusé.
  const { findRecentTwinInvoice } = await import("@/lib/sales");
  const twin = await findRecentTwinInvoice(ctx, { customerId, buyerName: input.buyer?.name, lines: input.lines });
  if (twin) {
    throw new Error(`Ce ticket vient déjà d'être encaissé (${twin.reference}). Vérifiez la liste des ventes : aucune nouvelle vente n'a été créée.`);
  }

  const doc = await createSalesDocument(ctx, {
    type: DocType.INVOICE,
    customerId,
    discount: input.discount,
    lines: input.lines,
  });
  // Tout échec avant la fin de la validation retire ce ticket : sinon chaque
  // nouvel essai d'encaissement créait une facture de plus.
  let validated: { paidAmount: unknown };
  const total = Number(doc.total);
  const round = (n: number) => Math.round(n * 100) / 100;
  // Contrôle des montants avant toute validation (stock, écritures).
  const checkPayments = (list: PosPaymentInput[], due: number) => {
    const paid = list.reduce((s, p) => s + Number(p.amount), 0);
    if (list.some((p) => !(Number(p.amount) > 0))) throw new Error("Chaque paiement doit être positif.");
    if (Math.abs(paid - due) > 0.005) {
      throw new Error(`La somme des paiements (${paid.toLocaleString("fr-FR")} FCFA) diffère du net à payer (${due.toLocaleString("fr-FR")} FCFA).`);
    }
  };
  try {
    // L'acheteur est rattaché AVANT la validation, qui impute ses avances.
    const { attachCounterBuyer, findCounterBuyer } = await import("@/lib/counter-buyers");
    const known = input.buyer ? await findCounterBuyer(ctx.companyId, input.buyer) : null;
    if (input.buyer) await attachCounterBuyer(ctx.companyId, doc.id, { ...input.buyer, agencyId: ctx.agencyId });

    const { availableAdvances } = await import("@/lib/advances");
    const available = (await availableAdvances(prisma, ctx.companyId, customerId, known?.id ?? null))
      .reduce((s, a) => s + a.remaining, 0);
    const expected = round(Math.min(available, total));
    if (Math.abs(expected - (input.expectedAdvance ?? 0)) > 1) {
      throw new Error(`L'avance disponible de ce client est de ${expected.toLocaleString("fr-FR")} FCFA : vérifiez le net à payer puis encaissez de nouveau.`);
    }

    if (input.payments && input.payments.length > 0) checkPayments(input.payments, round(total - expected));

    await validateSalesDocument(ctx, doc.id, { settleCounter: false, useAdvances: true });

    validated = await prisma.salesDocument.findUniqueOrThrow({ where: { id: doc.id }, select: { paidAmount: true } });
  } catch (e) {
    const { discardFailedDraft } = await import("@/lib/sales");
    if (await discardFailedDraft(ctx.companyId, doc.id)) {
      throw new Error(`Ticket ${doc.reference} en attente de validation de la remise : il sera encaissé une fois approuvé.`);
    }
    throw e;
  }
  const advance = round(Number(validated.paidAmount));
  const due = round(total - advance);
  const payments: PosPaymentInput[] =
    input.payments && input.payments.length > 0
      ? input.payments
      : due > 0.005 ? [{ method: input.method ?? "cash", amount: due }] : [];
  try {
    checkPayments(payments, due > 0.005 ? due : 0);
    for (const p of payments) {
      await registerCustomerPayment(ctx, {
        customerId,
        documentId: doc.id,
        method: p.method,
        amount: Number(p.amount),
        reference: `POS ${doc.reference}`,
      });
    }
  } catch (e) {
    throw new Error(`Facture ${doc.reference} créée mais encaissement non enregistré (${e instanceof Error ? e.message : "erreur"}). Ne refaites pas la vente : encaissez-la dans Ventes → Règlements.`);
  }

  const cashDue = payments.filter((p) => p.method === "cash").reduce((s, p) => s + Number(p.amount), 0);
  const change =
    cashDue > 0 && input.receivedAmount != null
      ? Math.max(0, Math.round((input.receivedAmount - cashDue) * 100) / 100)
      : 0;

  return { documentId: doc.id, reference: doc.reference, total, change, advance, status: "PAID" as const };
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
          id: true, sku: true, name: true, type: true, barcode: true, salePrice: true,
          purchasePrice: true, minStock: true, taxRateId: true, category: { select: { name: true } },
        },
      },
    },
  });
  const services = await prisma.item.findMany({
    where: { companyId, type: "SERVICE", isActive: true },
    select: { id: true, sku: true, name: true, barcode: true, salePrice: true, taxRateId: true, category: { select: { name: true } } },
  });
  const goods = levels
    .filter((l) => l.item && l.item.type !== "SERVICE" && Number(l.quantity) > 0)
    .map((l) => ({
      id: l.item.id,
      sku: l.item.sku,
      name: l.item.name,
      barcode: l.item.barcode,
      category: l.item.category?.name ?? "Sans catégorie",
      price: Number(l.item.salePrice),
      stock: Number(l.quantity),
      taxRate: l.item.taxRateId ? rates.get(l.item.taxRateId) ?? null : null,
      service: false,
    }));
  return [
    ...goods,
    ...services.map((i) => ({
      id: i.id,
      sku: i.sku,
      name: i.name,
      barcode: i.barcode,
      category: i.category?.name ?? "Sans catégorie",
      price: Number(i.salePrice),
      stock: Number.MAX_SAFE_INTEGER,
      taxRate: i.taxRateId ? rates.get(i.taxRateId) ?? null : null,
      service: true,
    })),
  ].sort((a, b) => a.name.localeCompare(b.name, "fr"));
}
