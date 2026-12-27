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
import { isCashier } from "@/lib/classic-home";
import { canEditValidated } from "@/lib/admin-invoice-edit";
import { chosenDate } from "@/lib/admin-corrections";
import { maybeCreateApprovalRequest } from "@/lib/approvals";
import { assertCounterRefundable, settleCounterReturn } from "@/lib/counter-refunds";

export interface ActionResult {
  ok: boolean;
  error?: string;
  reference?: string;
  /** ID du document créé — permet d'ouvrir directement l'aperçu / impression. */
  documentId?: string;
  /** true = soumis à un circuit de validation (PROMPT B). */
  pending?: boolean;
  /** La pièce est enregistrée mais une suite a échoué (acompte…). */
  warning?: string;
  /** Somme sortie de la caisse (retour du client comptoir), ou pourquoi elle ne l'a pas été. */
  refunded?: number;
  refundError?: string;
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
    direct: isCashier(ctx),
    selfApproves: (total: number) => ctx.can("sales", "validate") && ctx.withinApprovalLimit(total),
  };
}

/** Date saisie à l'encaissement : libre pour l'administrateur, celle du jour sinon. */
function chosenPaymentDate(ctx: NonNullable<Awaited<ReturnType<typeof getSessionContext>>>, date?: string) {
  if (!date || date === new Date().toISOString().slice(0, 10)) return undefined;
  if (!canEditValidated(ctx)) throw new Error("Seul l'administrateur peut choisir la date d'un règlement.");
  return chosenDate(date, new Date());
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
  /** Acompte versé avec la facture (client enregistré), encaissé à la validation. */
  advanceAmount?: number;
  /** Renvoi après une coupure : ancienneté du premier envoi resté sans réponse. */
  retryAgeMs?: number;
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
  if (isCashier(ctx)) {
    if (input.type !== "INVOICE" && input.type !== "QUOTE") return { ok: false, error: "Ce profil ne crée ni commande ni livraison." };
    // La facture de la caissière n'a pas de brouillon : elle est émise aussitôt.
    if (input.type === "INVOICE") return createValidatedInvoiceAction(input);
  }
  const scope = ctxFromSession(ctx, input.agencyId);
  if ("error" in scope) return { ok: false, error: scope.error };

  try {
    const counterError = await checkSalesRep(ctx.companyId!, scope.agencyId, input, input.type === "INVOICE");
    if (counterError) return { ok: false, error: counterError };
    if (input.type === "INVOICE" && !input.parentId) {
      const { findRecentTwinInvoice } = await import("@/lib/sales");
      const twin = await findRecentTwinInvoice(scope, { customerId: input.customerId, buyerName: input.counterBuyerName, lines: input.lines }, input.retryAgeMs);
      if (twin) return { ok: true, reference: twin.reference, documentId: twin.id };
    }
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
    if (scope.direct) await validateSalesDocument(scope, doc.id);
    revalidatePath("/ventes", "layout");
    return { ok: true, reference: doc.reference, documentId: doc.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur lors de la création." };
  }
}

/** Facture interrompue par une coupure : enregistrée en brouillon, sans validation. */
export async function saveInvoiceDraftAction(input: SalesDocPayload): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("sales", "create")) return { ok: false, error: "Permission « créer » refusée sur les ventes." };
  const scope = ctxFromSession(ctx, input.agencyId);
  if ("error" in scope) return { ok: false, error: scope.error };
  if (!input.customerId || !input.lines?.length) return { ok: false, error: "Saisie incomplète." };

  try {
    const counterError = await checkSalesRep(ctx.companyId!, scope.agencyId, input);
    if (counterError) return { ok: false, error: counterError };
    // Un envoi était parti avant la coupure : la facture existe peut-être déjà.
    if (input.retryAgeMs != null) {
      const { findRecentTwinInvoice } = await import("@/lib/sales");
      const twin = await findRecentTwinInvoice(scope, { customerId: input.customerId, buyerName: input.counterBuyerName, lines: input.lines }, input.retryAgeMs);
      if (twin) return { ok: true, reference: twin.reference, documentId: twin.id };
    }
    const doc = await createSalesDocument(scope, {
      type: DocType.INVOICE,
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
    return { ok: false, error: e instanceof Error ? e.message : "Erreur lors de l'enregistrement du brouillon." };
  }
}

/** Crée un avoir (CREDIT_NOTE) rattaché à une facture — circuit AVOIR appliqué. */
export async function createCreditNoteAction(input: SalesDocPayload): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("sales", "create")) return { ok: false, error: "Permission « créer » refusée sur les ventes." };
  const scope = ctxFromSession(ctx, input.agencyId);
  if ("error" in scope) return { ok: false, error: scope.error };
  if (scope.direct && !input.parentId) return { ok: false, error: "Un retour se fait à partir de la facture d'origine." };

  let createdId: string | null = null;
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
    createdId = doc.id;
    let refund = {};
    if (scope.direct) {
      await assertCounterRefundable(scope, doc.id);
      await validateSalesDocument(scope, doc.id);
      refund = await settleCounterReturn(scope, doc.id);
      revalidatePath("/caisses", "layout");
    }
    revalidatePath("/ventes", "layout");
    return { ok: true, reference: doc.reference, documentId: doc.id, ...refund };
  } catch (e) {
    if (scope.direct && createdId) {
      // Avoir déjà validé (seule la suite a échoué) : on le garde. Sinon on retire le brouillon.
      if (await prisma.salesDocument.count({ where: { id: createdId, status: { not: "DRAFT" } } })) {
        revalidatePath("/ventes", "layout");
        return { ok: true, documentId: createdId };
      }
      const { discardFailedDraft } = await import("@/lib/sales");
      await discardFailedDraft(ctx.companyId!, createdId);
    }
    return { ok: false, error: e instanceof Error ? e.message : "Erreur lors de la création de l'avoir." };
  }
}

/** Crée une facture brouillon puis la valide immédiatement (stock + écriture VE). */
export async function createValidatedInvoiceAction(input: SalesDocPayload): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("sales", "create") || !(ctx.can("sales", "validate") || isCashier(ctx))) {
    return { ok: false, error: "Permissions « créer » et « valider » requises sur les ventes." };
  }
  const scope = ctxFromSession(ctx, input.agencyId);
  if ("error" in scope) return { ok: false, error: scope.error };

  let createdId: string | null = null;
  try {
    const repError = await checkSalesRep(ctx.companyId!, scope.agencyId, input);
    if (repError) return { ok: false, error: repError };
    const advance = Math.round(Number(input.advanceAmount ?? 0) * 100) / 100;
    const method = (["cash", "bank", "mobile_money", "check"] as const).find((m) => m === input.paymentMethod) ?? "cash";
    if (advance < 0) return { ok: false, error: "Acompte invalide." };
    // Espèces : la caisse doit être ouverte AVANT de valider la facture.
    if (advance > 0 && method === "cash") {
      const { assertOpenCashSession } = await import("@/lib/cash");
      await assertOpenCashSession(prisma, scope.agencyId);
    }
    // Même facture déjà enregistrée à l'instant : on l'ouvre au lieu d'en créer une autre.
    const { findRecentTwinInvoice } = await import("@/lib/sales");
    const twin = await findRecentTwinInvoice(scope, { customerId: input.customerId, buyerName: input.counterBuyerName, lines: input.lines }, input.retryAgeMs);
    if (twin) return { ok: true, reference: twin.reference, documentId: twin.id };
    // Facture tirée d'un proforma : celui-ci doit être disponible et n'être facturé qu'une fois.
    if (input.parentId) {
      const quote = await prisma.salesDocument.findFirst({
        where: { id: input.parentId, companyId: ctx.companyId!, agencyId: scope.agencyId, customerId: input.customerId, type: DocType.QUOTE, status: "VALIDATED" },
        select: { id: true },
      });
      if (!quote) return { ok: false, error: "Proforma introuvable pour ce client et cette agence." };
      const used = await prisma.salesDocument.findFirst({
        where: { companyId: ctx.companyId!, parentId: quote.id, type: { in: [DocType.ORDER, DocType.INVOICE] }, status: { not: "CANCELLED" } },
        select: { reference: true },
      });
      if (used) return { ok: false, error: `Ce proforma est déjà facturé ou converti (${used.reference}).` };
    }
    const doc = await createSalesDocument(scope, {
      type: DocType.INVOICE,
      customerId: input.customerId,
      issueDate: parseDate(input.issueDate),
      dueDate: parseDate(input.dueDate),
      paymentMethod: input.paymentMethod || null,
      parentId: input.parentId || undefined,
      lines: input.lines,
    });
    createdId = doc.id;
    await attachSalesRep(ctx.companyId!, doc.id, input);
    await validateSalesDocument(scope, doc.id, { incomingPayment: advance });
    const warning = advance > 0 ? await collectInvoiceAdvance(doc.id, advance, method) : undefined;
    revalidatePath("/ventes", "layout");
    return { ok: true, reference: doc.reference, documentId: doc.id, warning };
  } catch (e) {
    // Échec de la validation : le brouillon créé à l'instant est retiré, pour
    // qu'un nouvel essai ne produise pas une seconde facture identique.
    // Facture déjà validée (seule la suite a échoué) : on l'ouvre.
    if (createdId && (await prisma.salesDocument.count({ where: { id: createdId, status: { not: "DRAFT" } } }))) {
      revalidatePath("/ventes", "layout");
      return { ok: true, documentId: createdId };
    }
    if (createdId) {
      const { discardFailedDraft } = await import("@/lib/sales");
      if (await discardFailedDraft(ctx.companyId!, createdId)) {
        revalidatePath("/ventes", "layout");
        return { ok: true, pending: true, documentId: createdId };
      }
    }
    return { ok: false, error: e instanceof Error ? e.message : "Erreur lors de la création et validation." };
  }
}

/**
 * Encaisse l'acompte saisi sur une facture qui vient d'être validée. Ce qui
 * dépasse le reste à payer reste en avance sur le compte du client.
 * Renvoie un message si tout n'a pas été encaissé.
 */
async function collectInvoiceAdvance(
  documentId: string,
  amount: number,
  method: "cash" | "bank" | "mobile_money" | "check",
): Promise<string | undefined> {
  const doc = await prisma.salesDocument.findUnique({
    where: { id: documentId },
    select: { reference: true, customerId: true, total: true, paidAmount: true, customer: { select: { code: true } } },
  });
  const { isCounterCustomer } = await import("@/lib/sales");
  // Comptoir : la facture est déjà encaissée en totalité.
  if (!doc || isCounterCustomer(doc.customer)) return undefined;
  const due = Math.max(0, Math.round((Number(doc.total) - Number(doc.paidAmount)) * 100) / 100);
  const parts = [
    { documentId, amount: Math.min(amount, due), reference: `Acompte ${doc.reference}` },
    { documentId: undefined, amount: Math.round((amount - due) * 100) / 100, reference: `Avance ${doc.reference}` },
  ].filter((p) => p.amount > 0.005);
  for (const p of parts) {
    const res = await registerPaymentAction({ customerId: doc.customerId, method, ...p });
    if (!res.ok) return `Facture ${doc.reference} validée, mais l'acompte n'a pas été encaissé : ${res.error} Saisissez-le dans Ventes → Règlements.`;
    if (res.pending) return `Facture ${doc.reference} validée. L'acompte attend une approbation avant d'être encaissé.`;
  }
  return undefined;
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
  const cashier = isCashier(ctx);
  if (!cashier && !ctx.can("sales", "validate")) return { ok: false, error: "Permission « valider » refusée sur les ventes." };

  const doc = await prisma.salesDocument.findFirst({
    where: { id: documentId, companyId: ctx.companyId! },
    select: { total: true, agencyId: true, type: true },
  });
  if (!doc) return { ok: false, error: "Document introuvable." };
  const scope = ctxFromSession(ctx, doc.agencyId);
  if ("error" in scope) return { ok: false, error: scope.error };

  if (cashier && (doc.type === "ORDER" || doc.type === "DELIVERY")) return { ok: false, error: "Ce profil ne valide ni commande ni livraison." };

  try {
    if (!cashier && !ctx.withinApprovalLimit(Number(doc.total))) {
      return { ok: false, error: `Montant ${Number(doc.total).toLocaleString("fr-FR")} FCFA supérieur à votre plafond d'approbation.` };
    }
    if (doc.type === "CREDIT_NOTE") await assertCounterRefundable(scope, documentId);
    await validateSalesDocument(scope, documentId);
    let refund = {};
    if (doc.type === "CREDIT_NOTE") {
      refund = await settleCounterReturn(scope, documentId);
      revalidatePath("/caisses", "layout");
    }
    revalidatePath("/ventes", "layout");
    return { ok: true, ...refund };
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
  if (isCashier(ctx)) return { ok: false, error: "Ce profil ne convertit ni devis ni commande." };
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

/**
 * « Facturer » un devis, une commande ou une livraison en une seule fois :
 * validation de la pièce, création de la facture puis sa validation.
 */
export async function invoiceSalesDocAction(documentId: string): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("sales", "create") || !ctx.can("sales", "validate")) {
    return { ok: false, error: "Permissions « créer » et « valider » requises sur les ventes." };
  }
  const source = await prisma.salesDocument.findFirst({
    where: { id: documentId, companyId: ctx.companyId! },
    select: { agencyId: true, status: true, total: true },
  });
  if (!source) return { ok: false, error: "Document introuvable." };
  const scope = ctxFromSession(ctx, source.agencyId);
  if ("error" in scope) return { ok: false, error: scope.error };

  let invoiceId: string | null = null;
  try {
    if (!ctx.withinApprovalLimit(Number(source.total))) {
      return { ok: false, error: `Montant ${Number(source.total).toLocaleString("fr-FR")} FCFA supérieur à votre plafond d'approbation.` };
    }
    if (source.status === "DRAFT") await validateSalesDocument(scope, documentId);
    const invoice = await convertSalesDocument(scope, documentId, DocType.INVOICE);
    invoiceId = invoice.id;
    await validateSalesDocument(scope, invoice.id);
    return { ok: true, reference: invoice.reference, documentId: invoice.id };
  } catch (e) {
    const message = e instanceof Error ? e.message : "Erreur lors de la facturation.";
    if (invoiceId) {
      // Facture déjà validée (seule la suite a échoué) : on l'ouvre.
      if (await prisma.salesDocument.count({ where: { id: invoiceId, status: { not: "DRAFT" } } })) {
        return { ok: true, documentId: invoiceId, warning: message };
      }
      // Sinon le brouillon est retiré, pour pouvoir réessayer proprement.
      const { discardFailedDraft } = await import("@/lib/sales");
      await discardFailedDraft(ctx.companyId!, invoiceId);
    }
    return { ok: false, error: message };
  } finally {
    revalidatePath("/ventes", "layout");
  }
}

export async function registerPaymentAction(input: {
  customerId: string;
  documentId?: string;
  method: "cash" | "bank" | "mobile_money" | "check";
  amount: number;
  reference?: string;
  bankAccountId?: string;
  /** Date du règlement (AAAA-MM-JJ) : choisie par l'administrateur seulement. */
  date?: string;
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
    const paidAt = chosenPaymentDate(ctx, input.date);
    // PROMPT B : circuit PAIEMENT éventuel — l'encaissement n'est appliqué
    // qu'après approbation (payload rejoué par le moteur). Caissière : encaissé
    // et comptabilisé tout de suite.
    const req = scope.direct ? null : await maybeCreateApprovalRequest({
      companyId: ctx.companyId!, documentType: "PAIEMENT",
      documentId: input.documentId ?? `customer:${input.customerId}`,
      requesterId: ctx.dbUser?.id ?? null, agencyId: scope.agencyId, amount: input.amount,
      payload: {
        kind: "customer", customerId: input.customerId,
        documentId: input.documentId ?? null, method: input.method,
        amount: input.amount, reference: input.reference ?? null, bankAccountId: input.bankAccountId ?? null,
        paidAt: paidAt?.toISOString() ?? null,
      },
    });
    if (req) {
      revalidatePath("/ventes", "layout");
      revalidatePath("/validation");
      return { ok: true, pending: true };
    }
    const payment = await registerCustomerPayment(scope, { ...input, paidAt });
    revalidatePath("/ventes", "layout");
    return { ok: true, reference: payment.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur lors de l'encaissement." };
  }
}

/** Règlement global d'un client, réparti sur ses factures les plus anciennes. */
export async function registerGlobalPaymentAction(input: {
  customerId: string;
  agencyId: string;
  method: "cash" | "bank" | "mobile_money" | "check";
  amount: number;
  reference?: string;
  bankAccountId?: string;
  date?: string;
}): Promise<ActionResult & { receipts?: { id: string; label: string }[] }> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("sales", "create")) return { ok: false, error: "Permission « créer » refusée sur les ventes." };
  const scope = ctxFromSession(ctx, input.agencyId);
  if ("error" in scope) return { ok: false, error: scope.error };

  try {
    const paidAt = chosenPaymentDate(ctx, input.date);
    // Le circuit PAIEMENT porte sur le montant global, pas sur chaque part.
    const req = scope.direct ? null : await maybeCreateApprovalRequest({
      companyId: ctx.companyId!, documentType: "PAIEMENT",
      documentId: `customer:${input.customerId}:${Date.now()}`,
      requesterId: ctx.dbUser?.id ?? null, agencyId: scope.agencyId, amount: input.amount,
      payload: {
        kind: "customer", allocate: true, customerId: input.customerId, method: input.method,
        amount: input.amount, reference: input.reference ?? null, bankAccountId: input.bankAccountId ?? null,
        paidAt: paidAt?.toISOString() ?? null,
      },
    });
    if (req) {
      revalidatePath("/validation");
      return { ok: true, pending: true };
    }
    const { allocateCustomerPayment } = await import("@/lib/bulk-payments");
    const parts = await allocateCustomerPayment(scope, { ...input, paidAt });
    return { ok: true, receipts: parts.map((p) => ({ id: p.paymentId, label: p.invoice ?? "avance" })) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur lors de l'encaissement." };
  } finally {
    revalidatePath("/ventes", "layout");
    revalidatePath("/caisses", "layout");
  }
}

/** Avance client : argent reçu sans marchandise, imputé sur la prochaine facture. */
export async function registerAdvanceAction(input: {
  /** Client confirmé ; vide pour un client comptoir. */
  customerId?: string;
  buyerName?: string;
  buyerPhone?: string;
  agencyId?: string;
  method: "cash" | "bank" | "mobile_money" | "check";
  amount: number;
  reference?: string;
}): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("sales", "create") && !ctx.can("cash", "create")) return { ok: false, error: "Permission refusée pour encaisser une avance." };
  const scope = ctxFromSession(ctx, input.agencyId);
  if ("error" in scope) return { ok: false, error: scope.error };
  if (!(input.amount > 0)) return { ok: false, error: "Saisissez un montant positif." };

  try {
    const { ensureCounterCustomer, isCounterCustomer } = await import("@/lib/sales");
    let customerId = input.customerId ?? "";
    let buyer: string | null = null;
    if (!customerId) {
      const { findOrCreateCounterBuyer } = await import("@/lib/counter-buyers");
      buyer = await findOrCreateCounterBuyer(ctx.companyId!, { name: input.buyerName, phone: input.buyerPhone, agencyId: scope.agencyId });
      if (!buyer) return { ok: false, error: "Indiquez le nom du client comptoir." };
      customerId = (await ensureCounterCustomer(ctx.companyId!)).id;
    } else {
      const customer = await prisma.customer.findFirst({ where: { id: customerId, companyId: ctx.companyId! }, select: { code: true } });
      if (!customer || isCounterCustomer(customer)) return { ok: false, error: "Choisissez un client confirmé." };
    }
    const payment = { customerId, method: input.method, amount: input.amount, reference: input.reference?.trim() || undefined };
    const req = scope.direct ? null : await maybeCreateApprovalRequest({
      companyId: ctx.companyId!, documentType: "PAIEMENT",
      // Identifiant unique : une avance en attente n'en masque pas une autre.
      documentId: `customer:${customerId}:${Date.now()}`,
      requesterId: ctx.dbUser?.id ?? null, agencyId: scope.agencyId, amount: input.amount,
      payload: { kind: "customer", documentId: null, buyerId: buyer, ...payment, reference: payment.reference ?? null },
    });
    if (req) {
      revalidatePath("/validation");
      return { ok: true, pending: true };
    }
    const created = await registerCustomerPayment(scope, payment);
    if (buyer) {
      const { linkAdvanceBuyer } = await import("@/lib/advances");
      await linkAdvanceBuyer(ctx.companyId!, created.id, buyer);
    }
    revalidatePath("/ventes", "layout");
    revalidatePath("/caisses", "layout");
    return { ok: true, reference: created.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur lors de l'enregistrement de l'avance." };
  }
}

export { scopeAgencyIds };
