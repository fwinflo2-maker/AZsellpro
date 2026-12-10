"use server";

import { revalidatePath } from "next/cache";
import { DocType } from "@prisma/client";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import {
  createSalesDocument,
  validateSalesDocument,
  convertSalesDocument,
  registerCustomerPayment,
  type SalesLineInput,
} from "@/lib/sales";
import { maybeCreateApprovalRequest } from "@/lib/approvals";

export interface ActionResult {
  ok: boolean;
  error?: string;
  reference?: string;
  /** ID du document créé — permet d'ouvrir directement l'aperçu / impression. */
  documentId?: string;
  /** true = soumis à un circuit de validation (PROMPT B). */
  pending?: boolean;
}

function ctxFromSession(ctx: NonNullable<Awaited<ReturnType<typeof getSessionContext>>>, agencyId?: string) {
  const resolvedAgency = agencyId ?? ctx.agency?.id ?? (ctx.profile.scope === "all" ? ctx.agencyIds[0] : undefined);
  if (!resolvedAgency) return { error: "Aucune agence sélectionnée." as const };
  if (!ctx.agencyIds.includes(resolvedAgency)) return { error: "Agence hors de votre périmètre." as const };
  if (ctx.profile.scope === "agency" && ctx.agency && ctx.agency.id !== resolvedAgency) {
    return { error: "Document hors de votre agence." as const };
  }
  return {
    companyId: ctx.companyId!,
    agencyId: resolvedAgency,
    userId: ctx.dbUser?.id ?? null,
    remiseLimitPct: ctx.specialLimit("REMISE_MAX"),
  };
}

type CreatableType = "QUOTE" | "ORDER" | "DELIVERY" | "INVOICE";

export interface SalesDocPayload {
  customerId: string;
  agencyId?: string;
  issueDate?: string;
  dueDate?: string;
  paymentMethod?: string;
  /** Document d'origine (devis/commande/livraison/facture) pour la conversion et les avoirs. */
  parentId?: string;
  /** Vendeuse (commerciale) qui a amené le client comptoir — obligatoire si des vendeuses existent. */
  salesRepId?: string;
  /** Nom (et téléphone) de l'acheteur pour une vente au client comptoir. */
  counterBuyerName?: string;
  counterBuyerPhone?: string;
  lines: SalesLineInput[];
}

/**
 * Contrôle avant création pour le client comptoir : nom de l'acheteur
 * obligatoire ; vendeuse obligatoire sur les factures seulement (`requireRep`).
 */
async function checkSalesRep(companyId: string, agencyId: string, input: SalesDocPayload, requireRep = true): Promise<string | null> {
  const { isCounterCustomer } = await import("@/lib/sales");
  const { requiresRepForCounter } = await import("@/lib/sales-reps");
  const customer = await prisma.customer.findFirst({ where: { id: input.customerId, companyId }, select: { code: true } });
  if (!isCounterCustomer(customer)) return null;
  if (!(input.counterBuyerName ?? "").trim()) return "Indiquez le nom de l'acheteur (client comptoir).";
  if (!requireRep || input.salesRepId) return null;
  if (await requiresRepForCounter(companyId, agencyId)) {
    return "Indiquez la vendeuse qui a amené ce client comptoir.";
  }
  return null;
}

async function attachSalesRep(companyId: string, documentId: string, input: SalesDocPayload) {
  if (!input.salesRepId && !input.counterBuyerName) return;
  // Seules les ventes au client comptoir portent une vendeuse et un acheteur.
  const { isCounterCustomer } = await import("@/lib/sales");
  const doc = await prisma.salesDocument.findFirst({ where: { id: documentId, companyId }, select: { agencyId: true, customer: { select: { code: true } } } });
  if (!isCounterCustomer(doc?.customer)) return;
  if (input.salesRepId) {
    const { assignDocumentRep } = await import("@/lib/sales-reps");
    await assignDocumentRep(companyId, documentId, input.salesRepId);
  }
  if (input.counterBuyerName) {
    const { attachCounterBuyer } = await import("@/lib/counter-buyers");
    await attachCounterBuyer(companyId, documentId, { name: input.counterBuyerName, phone: input.counterBuyerPhone, agencyId: doc?.agencyId });
  }
}

function parseDate(s?: string): Date | undefined {
  if (!s) return undefined;
  const d = new Date(`${s}T00:00:00`);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

export async function createSalesDocAction(input: {
  type: CreatableType;
} & SalesDocPayload): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("sales", "create")) return { ok: false, error: "Permission « créer » refusée sur les ventes." };
  const scope = ctxFromSession(ctx, input.agencyId);
  if ("error" in scope) return { ok: false, error: scope.error };

  try {
    const counterError = await checkSalesRep(ctx.companyId!, scope.agencyId, input, input.type === "INVOICE");
    if (counterError) return { ok: false, error: counterError };
    const doc = await createSalesDocument(scope, {
      type: DocType[input.type],
      customerId: input.customerId,
      issueDate: parseDate(input.issueDate),
      dueDate: parseDate(input.dueDate),
      paymentMethod: input.paymentMethod || null,
      parentId: input.parentId || undefined,
      lines: input.lines,
    });
    await attachSalesRep(ctx.companyId!, doc.id, input);
    revalidatePath("/ventes", "layout");
    return { ok: true, reference: doc.reference, documentId: doc.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur lors de la création." };
  }
}

/** Crée un avoir (CREDIT_NOTE) rattaché à une facture — circuit AVOIR appliqué. */
export async function createCreditNoteAction(input: SalesDocPayload): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("sales", "create")) return { ok: false, error: "Permission « créer » refusée sur les ventes." };
  const scope = ctxFromSession(ctx, input.agencyId);
  if ("error" in scope) return { ok: false, error: scope.error };

  try {
    const doc = await createSalesDocument(scope, {
      type: DocType.CREDIT_NOTE,
      customerId: input.customerId,
      issueDate: parseDate(input.issueDate),
      dueDate: parseDate(input.dueDate),
      paymentMethod: input.paymentMethod || null,
      parentId: input.parentId || undefined,
      lines: input.lines,
    });
    revalidatePath("/ventes", "layout");
    return { ok: true, reference: doc.reference, documentId: doc.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur lors de la création de l'avoir." };
  }
}

/** Crée une facture brouillon puis la valide immédiatement (stock + écriture VE). */
export async function createValidatedInvoiceAction(input: SalesDocPayload): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("sales", "create") || !ctx.can("sales", "validate")) {
    return { ok: false, error: "Permissions « créer » et « valider » requises sur les ventes." };
  }
  const scope = ctxFromSession(ctx, input.agencyId);
  if ("error" in scope) return { ok: false, error: scope.error };

  try {
    const repError = await checkSalesRep(ctx.companyId!, scope.agencyId, input);
    if (repError) return { ok: false, error: repError };
    const doc = await createSalesDocument(scope, {
      type: DocType.INVOICE,
      customerId: input.customerId,
      issueDate: parseDate(input.issueDate),
      dueDate: parseDate(input.dueDate),
      paymentMethod: input.paymentMethod || null,
      lines: input.lines,
    });
    await attachSalesRep(ctx.companyId!, doc.id, input);
    await validateSalesDocument(scope, doc.id);
    revalidatePath("/ventes", "layout");
    return { ok: true, reference: doc.reference, documentId: doc.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur lors de la création et validation." };
  }
}

/** Conservé pour compatibilité : crée une facture. */
export async function createInvoiceAction(input: {
  customerId: string;
  agencyId?: string;
  lines: SalesLineInput[];
}): Promise<ActionResult> {
  return createSalesDocAction({ ...input, type: "INVOICE" });
}

export async function validateSalesDocAction(documentId: string): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("sales", "validate")) return { ok: false, error: "Permission « valider » refusée sur les ventes." };

  const doc = await prisma.salesDocument.findFirst({
    where: { id: documentId, companyId: ctx.companyId! },
    select: { total: true, agencyId: true },
  });
  if (!doc) return { ok: false, error: "Document introuvable." };
  const scope = ctxFromSession(ctx, doc.agencyId);
  if ("error" in scope) return { ok: false, error: scope.error };

  try {
    if (!ctx.withinApprovalLimit(Number(doc.total))) {
      return { ok: false, error: `Montant ${Number(doc.total).toLocaleString("fr-FR")} FCFA supérieur à votre plafond d'approbation.` };
    }
    await validateSalesDocument(scope, documentId);
    revalidatePath("/ventes", "layout");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur lors de la validation." };
  }
}

/** Conservé pour compatibilité. */
export async function validateInvoiceAction(documentId: string): Promise<ActionResult> {
  return validateSalesDocAction(documentId);
}

export async function convertSalesDocAction(documentId: string, target?: "INVOICE"): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("sales", "create")) return { ok: false, error: "Permission « créer » refusée sur les ventes." };

  const existing = await prisma.salesDocument.findFirst({
    where: { id: documentId, companyId: ctx.companyId! },
    select: { agencyId: true },
  });
  if (!existing) return { ok: false, error: "Document introuvable." };
  const scope = ctxFromSession(ctx, existing.agencyId);
  if ("error" in scope) return { ok: false, error: scope.error };

  try {
    const doc = await convertSalesDocument(scope, documentId, target ? DocType[target] : undefined);
    revalidatePath("/ventes", "layout");
    return { ok: true, reference: doc.reference };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur lors de la conversion." };
  }
}

export async function registerPaymentAction(input: {
  customerId: string;
  documentId?: string;
  method: "cash" | "bank" | "mobile_money" | "check";
  amount: number;
  reference?: string;
}): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("sales", "create")) return { ok: false, error: "Permission « créer » refusée sur les ventes." };

  let targetAgencyId: string | undefined;
  if (input.documentId) {
    const doc = await prisma.salesDocument.findFirst({
      where: { id: input.documentId, companyId: ctx.companyId! },
      select: { agencyId: true },
    });
    if (!doc) return { ok: false, error: "Document introuvable." };
    targetAgencyId = doc.agencyId;
  }
  const scope = ctxFromSession(ctx, targetAgencyId);
  if ("error" in scope) return { ok: false, error: scope.error };

  try {
    // PROMPT B : circuit PAIEMENT éventuel — l'encaissement n'est appliqué
    // qu'après approbation (payload rejoué par le moteur).
    const req = await maybeCreateApprovalRequest({
      companyId: ctx.companyId!, documentType: "PAIEMENT",
      documentId: input.documentId ?? `customer:${input.customerId}`,
      requesterId: ctx.dbUser?.id ?? null, agencyId: scope.agencyId, amount: input.amount,
      payload: {
        kind: "customer", customerId: input.customerId,
        documentId: input.documentId ?? null, method: input.method,
        amount: input.amount, reference: input.reference ?? null,
      },
    });
    if (req) {
      revalidatePath("/ventes", "layout");
      revalidatePath("/validation");
      return { ok: true, pending: true };
    }
    const payment = await registerCustomerPayment(scope, input);
    revalidatePath("/ventes", "layout");
    return { ok: true, reference: payment.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur lors de l'encaissement." };
  }
}

export { scopeAgencyIds };
