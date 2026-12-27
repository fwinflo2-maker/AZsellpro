"use server";

import { assertCounterRefundable, settleCounterReturn } from "@/lib/counter-refunds";
import { revalidatePath } from "next/cache";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { validateSalesDocument } from "@/lib/sales";
import { validateTransfer } from "@/lib/transfers";
import { orderPurchaseOrder } from "@/lib/purchases";
import { decideApproval } from "@/lib/approvals";

export interface ActionResult {
  ok: boolean;
  error?: string;
}

/**
 * Centre de validation — dispatch centralisé (PROMPT 9 §7).
 * Chaque branche revérifie la permission granulaire côté serveur.
 */
export async function validatePendingAction(input: {
  kind: "sales_doc" | "transfer" | "purchase_order";
  id: string;
}): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };

  const agencyIds = scopeAgencyIds(ctx);
  const scope = {
    companyId: ctx.companyId!,
    agencyId: ctx.agency?.id ?? agencyIds[0] ?? "",
    agencyIds,
    userId: ctx.dbUser?.id ?? null,
  };

  try {
    switch (input.kind) {
      case "sales_doc": {
        if (!ctx.can("sales", "validate")) return { ok: false, error: "Permission « valider » refusée sur les ventes." };
        const doc = await prisma.salesDocument.findFirst({
          where: { id: input.id, companyId: ctx.companyId! },
          select: { total: true },
        });
        if (doc && !ctx.withinApprovalLimit(Number(doc.total))) {
          return { ok: false, error: `Montant ${Number(doc.total).toLocaleString("fr-FR")} FCFA supérieur à votre plafond d'approbation.` };
        }
        await assertCounterRefundable(scope, input.id);
        await validateSalesDocument(scope, input.id);
        // Retour comptoir : l'argent sort de la caisse dans la foulée.
        await settleCounterReturn(scope, input.id);
        break;
      }
      case "transfer": {
        if (!ctx.can("stock", "validate")) return { ok: false, error: "Permission « valider » refusée sur les stocks." };
        await validateTransfer(scope, input.id);
        break;
      }
      case "purchase_order": {
        if (!ctx.can("purchases", "validate")) return { ok: false, error: "Permission « valider » refusée sur les achats." };
        const order = await prisma.purchaseOrder.findFirst({
          where: { id: input.id, companyId: ctx.companyId! },
          select: { total: true },
        });
        if (order && !ctx.withinApprovalLimit(Number(order.total))) {
          return { ok: false, error: `Montant ${Number(order.total).toLocaleString("fr-FR")} FCFA supérieur à votre plafond d'approbation.` };
        }
        await orderPurchaseOrder(scope, input.id);
        break;
      }
      default:
        return { ok: false, error: "Type d'opération inconnu." };
    }
    revalidatePath("/validation");
    revalidatePath("/ventes");
    revalidatePath("/stocks");
    revalidatePath("/achats");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur de validation." };
  }
}

/**
 * Circuit de validation (PROMPT B) — approuver ou refuser une étape.
 * L'éligibilité (profil de l'étape ou délégation active) est vérifiée dans
 * decideApproval ; le refus exige un commentaire.
 */
export async function decideApprovalAction(input: {
  requestId: string;
  decision: "APPROUVE" | "REFUSE";
  comment?: string;
}): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  const res = await decideApproval(ctx, input.requestId, input.decision, input.comment);
  if (res.ok) {
    revalidatePath("/validation");
    revalidatePath("/achats");
    revalidatePath("/ventes");
    revalidatePath("/stocks");
    revalidatePath("/caisses");
  }
  return res;
}
