"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import {
  createPurchaseOrder,
  orderPurchaseOrder,
  receivePurchaseOrder,
  returnPurchaseOrder,
  refundSupplierReturn,
  createSupplierInvoice,
  paySupplierInvoice,
  type PurchaseLineInput,
} from "@/lib/purchases";
import { maybeCreateApprovalRequest, assertNoPendingApproval } from "@/lib/approvals";

export interface ActionResult {
  ok: boolean;
  error?: string;
  reference?: string;
  invoiceId?: string;
  /** La commande est enregistrée mais la facture n'a pas pu être générée. */
  warning?: string;
  /** true = l'opération est soumise à un circuit de validation (PROMPT B). */
  pending?: boolean;
}

function scope(ctx: NonNullable<Awaited<ReturnType<typeof getSessionContext>>>, agencyId?: string) {
  const resolved = agencyId ?? ctx.agency?.id ?? (ctx.profile.scope === "all" ? ctx.agencyIds[0] : undefined);
  if (!resolved) return { error: "Aucune agence sélectionnée." as const };
  if (!ctx.agencyIds.includes(resolved)) return { error: "Agence hors de votre périmètre." as const };
  if (ctx.profile.scope === "agency" && ctx.agency && ctx.agency.id !== resolved) {
    return { error: "Document hors de votre agence." as const };
  }
  return { companyId: ctx.companyId!, agencyId: resolved, userId: ctx.dbUser?.id ?? null };
}

function perm(ctx: NonNullable<Awaited<ReturnType<typeof getSessionContext>>>, action: "create" | "validate" | "edit") {
  return ctx.can("purchases", action);
}

/**
 * Enchaîne les étapes restantes d'une commande (envoi, réception en stock) et
 * génère la facture fournisseur en une seule fois, selon les droits.
 */
async function invoiceOrder(
  ctx: NonNullable<Awaited<ReturnType<typeof getSessionContext>>>,
  orderId: string,
) {
  const order = await prisma.purchaseOrder.findFirst({
    where: { id: orderId, companyId: ctx.companyId! },
    select: { agencyId: true, supplierId: true, status: true, total: true },
  });
  if (!order) throw new Error("Commande introuvable.");
  const s = scope(ctx, order.agencyId);
  if ("error" in s) throw new Error(s.error);
  if (!perm(ctx, "create")) throw new Error("Permission « créer » refusée sur les achats.");
  if (order.status === "DRAFT" || order.status === "ORDERED") {
    if (!perm(ctx, "validate")) throw new Error("Permission « valider » refusée sur les achats.");
    if (!ctx.withinApprovalLimit(Number(order.total))) throw new Error("Montant supérieur à votre plafond d'approbation.");
    await assertNoPendingApproval(ctx.companyId!, "COMMANDE_ACHAT", orderId);
    if (order.status === "DRAFT") await orderPurchaseOrder(s, orderId);
    await receivePurchaseOrder(s, orderId);
  }
  return createSupplierInvoice(s, { supplierId: order.supplierId, orderId });
}

/** « Facturer » depuis le suivi des commandes, quel que soit leur avancement. */
export async function invoiceOrderAction(orderId: string): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  try {
    const inv = await invoiceOrder(ctx, orderId);
    return { ok: true, reference: inv.reference, invoiceId: inv.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  } finally {
    revalidatePath("/achats", "layout");
    revalidatePath("/stocks");
  }
}

export async function createPurchaseOrderAction(input: {
  supplierId: string;
  agencyId?: string;
  expectedAt?: string;
  lines: PurchaseLineInput[];
}): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!perm(ctx, "create")) return { ok: false, error: "Permission « créer » refusée sur les achats." };
  const s = scope(ctx, input.agencyId);
  if ("error" in s) return { ok: false, error: s.error };
  try {
    const order = await createPurchaseOrder(s, {
      supplierId: input.supplierId,
      expectedAt: input.expectedAt ? new Date(input.expectedAt) : undefined,
      lines: input.lines,
    });
    // PROMPT B : circuit COMMANDE_ACHAT éventuel (seuils de montant).
    const req = await maybeCreateApprovalRequest({
      companyId: ctx.companyId!, documentType: "COMMANDE_ACHAT", documentId: order.id,
      requesterId: ctx.dbUser?.id ?? null, agencyId: s.agencyId, amount: Number(order.total),
    });
    revalidatePath("/achats", "layout");
    revalidatePath("/validation");
    // Sans circuit de validation en attente, la facture est générée tout de suite.
    if (req || !perm(ctx, "validate") || !ctx.withinApprovalLimit(Number(order.total))) {
      return { ok: true, reference: order.reference, pending: !!req };
    }
    try {
      const inv = await invoiceOrder(ctx, order.id);
      revalidatePath("/stocks");
      return { ok: true, reference: inv.reference, invoiceId: inv.id };
    } catch (e) {
      return { ok: true, reference: order.reference, warning: `Commande ${order.reference} enregistrée, mais la facture n'a pas été générée : ${e instanceof Error ? e.message : "erreur"}` };
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function orderPurchaseOrderAction(orderId: string): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!perm(ctx, "validate")) return { ok: false, error: "Permission « valider » refusée sur les achats." };
  const order = await prisma.purchaseOrder.findFirst({
    where: { id: orderId, companyId: ctx.companyId! },
    select: { total: true, agencyId: true },
  });
  if (!order) return { ok: false, error: "Commande introuvable." };
  const s = scope(ctx, order.agencyId);
  if ("error" in s) return { ok: false, error: s.error };
  try {
    if (!ctx.withinApprovalLimit(Number(order.total))) {
      return { ok: false, error: `Montant ${Number(order.total).toLocaleString("fr-FR")} FCFA supérieur à votre plafond d'approbation.` };
    }
    await assertNoPendingApproval(ctx.companyId!, "COMMANDE_ACHAT", orderId);
    await orderPurchaseOrder(s, orderId);
    revalidatePath("/achats", "layout");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function receivePurchaseOrderAction(orderId: string): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!perm(ctx, "validate")) return { ok: false, error: "Permission « valider » refusée sur les achats." };
  const order = await prisma.purchaseOrder.findFirst({
    where: { id: orderId, companyId: ctx.companyId! },
    select: { agencyId: true },
  });
  if (!order) return { ok: false, error: "Commande introuvable." };
  const s = scope(ctx, order.agencyId);
  if ("error" in s) return { ok: false, error: s.error };
  try {
    await receivePurchaseOrder(s, orderId);
    revalidatePath("/achats", "layout");
    revalidatePath("/stocks");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function createSupplierInvoiceAction(input: {
  supplierId: string;
  orderId: string;
}): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!perm(ctx, "create")) return { ok: false, error: "Permission « créer » refusée sur les achats." };
  const order = await prisma.purchaseOrder.findFirst({
    where: { id: input.orderId, companyId: ctx.companyId! },
    select: { agencyId: true },
  });
  if (!order) return { ok: false, error: "Commande introuvable." };
  const s = scope(ctx, order.agencyId);
  if ("error" in s) return { ok: false, error: s.error };
  try {
    const inv = await createSupplierInvoice(s, input);
    revalidatePath("/achats", "layout");
    return { ok: true, reference: inv.reference, invoiceId: inv.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function paySupplierInvoiceAction(input: {
  invoiceId: string;
  method: "cash" | "bank" | "mobile_money" | "check";
  amount: number;
  reference?: string;
  bankAccountId?: string;
}): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  // Le règlement fournisseur est une opération de trésorerie (caisse ou banque), pas d'achat.
  if (!ctx.can("purchases", "view") || !(ctx.can("cash", "create") || ctx.can("bank", "create"))) {
    return { ok: false, error: "Règlement fournisseur réservé aux profils de trésorerie (caisse ou banque)." };
  }
  const inv = await prisma.supplierInvoice.findFirst({
    where: { id: input.invoiceId, companyId: ctx.companyId! },
    select: { agencyId: true },
  });
  if (!inv) return { ok: false, error: "Facture introuvable." };
  const s = scope(ctx, inv.agencyId);
  if ("error" in s) return { ok: false, error: s.error };
  try {
    // PROMPT B : circuit PAIEMENT éventuel — le règlement n'est appliqué
    // qu'après approbation (payload rejoué par le moteur).
    const req = await maybeCreateApprovalRequest({
      companyId: ctx.companyId!, documentType: "PAIEMENT", documentId: input.invoiceId,
      requesterId: ctx.dbUser?.id ?? null, agencyId: s.agencyId, amount: input.amount,
      payload: { kind: "supplier", invoiceId: input.invoiceId, method: input.method, amount: input.amount, reference: input.reference ?? null, bankAccountId: input.bankAccountId ?? null },
    });
    if (req) {
      revalidatePath("/achats", "layout");
      revalidatePath("/validation");
      return { ok: true, pending: true };
    }
    await paySupplierInvoice(s, input);
    revalidatePath("/achats", "layout");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

/** Règlement global d'un fournisseur, réparti sur ses factures les plus anciennes. */
export async function paySupplierGlobalAction(input: {
  supplierId: string;
  agencyId: string;
  method: "cash" | "bank" | "mobile_money" | "check";
  amount: number;
  reference?: string;
  bankAccountId?: string;
}): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("purchases", "view") || !(ctx.can("cash", "create") || ctx.can("bank", "create"))) {
    return { ok: false, error: "Règlement fournisseur réservé aux profils de trésorerie (caisse ou banque)." };
  }
  const s = scope(ctx, input.agencyId);
  if ("error" in s) return { ok: false, error: s.error };
  try {
    const req = await maybeCreateApprovalRequest({
      companyId: ctx.companyId!, documentType: "PAIEMENT", documentId: `supplier:${input.supplierId}:${Date.now()}`,
      requesterId: ctx.dbUser?.id ?? null, agencyId: s.agencyId, amount: input.amount,
      payload: { kind: "supplier", allocate: true, supplierId: input.supplierId, method: input.method, amount: input.amount, reference: input.reference ?? null, bankAccountId: input.bankAccountId ?? null },
    });
    if (req) {
      revalidatePath("/validation");
      return { ok: true, pending: true };
    }
    const { allocateSupplierPayment } = await import("@/lib/bulk-payments");
    await allocateSupplierPayment(s, input);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  } finally {
    revalidatePath("/achats", "layout");
  }
}

export async function supplierRefundAction(input: { returnReference: string; amount: number }): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("cash", "create")) return { ok: false, error: "Permission « créer » refusée sur les caisses." };
  try {
    await refundSupplierReturn({ companyId: ctx.companyId!, agencyIds: scopeAgencyIds(ctx), userId: ctx.dbUser?.id ?? null }, input);
    revalidatePath("/achats", "layout");
    revalidatePath("/caisses", "layout");
    revalidatePath("/comptabilite", "layout");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function returnPurchaseOrderAction(input: {
  orderId: string;
  lines: { lineId: string; quantity: number }[];
  reason?: string;
  refundAmount?: number;
}): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (input.refundAmount && !ctx.can("cash", "create")) return { ok: false, error: "Permission « créer » refusée sur les caisses : enregistrez le retour sans remboursement." };
  if (!perm(ctx, "edit") && !perm(ctx, "validate")) {
    return { ok: false, error: "Permission « modifier » ou « valider » refusée sur les achats." };
  }
  const order = await prisma.purchaseOrder.findFirst({
    where: { id: input.orderId, companyId: ctx.companyId! },
    select: { agencyId: true },
  });
  if (!order) return { ok: false, error: "Commande introuvable." };
  const s = scope(ctx, order.agencyId);
  if ("error" in s) return { ok: false, error: s.error };
  try {
    const res = await returnPurchaseOrder(s, input.orderId, input.lines, input.reason, Number(input.refundAmount) || 0);
    revalidatePath("/caisses", "layout");
    revalidatePath("/achats", "layout");
    revalidatePath("/stocks");
    revalidatePath("/comptabilite", "layout");
    return { ok: true, reference: res.reference };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur lors du retour." };
  }
}
