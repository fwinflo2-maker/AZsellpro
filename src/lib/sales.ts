import { DocStatus, DocType, Prisma } from "@prisma/client";
import { accountUsedBySource, auxAccountCode } from "@/lib/tiers-accounts";
import { prisma } from "@/lib/prisma";
import { nextReference } from "@/lib/refs";
import { postJournalEntry } from "@/lib/accounting";
import { notify } from "@/lib/notifications";
import { recordCashReceipt } from "@/lib/cash";
import { logAudit } from "@/lib/audit";

// ─── Types ──────────────────────────────────────────────────────────────────

export interface SalesLineInput {
  itemId?: string | null;
  description: string;
  quantity: number;
  unitPrice: number;
  /** Remise ligne en % (0-100). */
  discount?: number;
  /** Taux de TVA en % (18 par défaut en CI). */
  taxRate?: number;
}

export interface SalesContext {
  companyId: string;
  /** Agence de l'opération (obligatoire pour les documents). */
  agencyId: string;
  userId?: string | null;
  /**
   * Plafond de remise globale en % (droit spécial REMISE_MAX).
   * null/undefined = pas de plafond (comportement historique).
   */
  remiseLimitPct?: number | null;
}

const SEQ_BY_TYPE: Record<DocType, string> = {
  QUOTE: "DEV",
  ORDER: "BC",
  DELIVERY: "BL",
  INVOICE: "FAC",
  CREDIT_NOTE: "AV",
};

/** Taux de TVA par défaut de la société (paramétrage), utilisé quand une ligne ne précise pas le sien. */
export async function getDefaultVatRate(companyId: string): Promise<number> {
  const defaultVat = await prisma.taxRate.findFirst({ where: { companyId, code: "TVA", isActive: true } });
  return defaultVat ? Number(defaultVat.rate) : 18;
}

/**
 * Taux de TVA propres aux articles (fiche article → taxe), par id d'article.
 * Un article sans taxe propre suit le taux par défaut « TVA ».
 */
export async function getItemTaxRates(companyId: string, db: Pick<Prisma.TransactionClient, "item" | "taxRate"> = prisma): Promise<Map<string, number>> {
  const [items, rates] = await Promise.all([
    db.item.findMany({ where: { companyId, taxRateId: { not: null } }, select: { id: true, taxRateId: true } }),
    db.taxRate.findMany({ where: { companyId, isActive: true }, select: { id: true, rate: true } }),
  ]);
  const byId = new Map(rates.map((r) => [r.id, Number(r.rate)]));
  const out = new Map<string, number>();
  for (const i of items) {
    const r = i.taxRateId ? byId.get(i.taxRateId) : undefined;
    if (r !== undefined) out.set(i.id, r);
  }
  return out;
}

const PAYMENT_ACCOUNT: Record<string, string> = {
  cash: "571",
  bank: "521",
  mobile_money: "552",
  check: "511",
};

/** Résout le compte de TVA facturée selon le paramétrage ou le plan SYSCOHADA révisé (443 / 4431). */
export async function resolveSalesAccounts(tx: Prisma.TransactionClient, companyId: string) {
  const settings = await tx.companySetting.findMany({
    where: { companyId, key: { in: ["account.sales.customer", "account.sales.revenue", "account.sales.vat"] } },
    select: { key: true, value: true },
  });
  const byKey = new Map(settings.map((s) => [s.key, typeof s.value === "string" ? s.value.trim() : ""]));
  const customerCode = byKey.get("account.sales.customer") || "411";
  const revenueCode = byKey.get("account.sales.revenue") || "701";
  const configuredVat = byKey.get("account.sales.vat");
  if (configuredVat) return { customerCode, revenueCode, vatCode: configuredVat };

  const vatCandidates = await tx.account.findMany({
    where: { companyId, code: { in: ["4431", "443", "444"] }, isActive: true },
    select: { code: true },
  });
  const codes = new Set(vatCandidates.map((a) => a.code));
  const vatCode = codes.has("443") ? "443" : codes.has("4431") ? "4431" : codes.has("444") ? "444" : "443";
  return { customerCode, revenueCode, vatCode };
}

// ─── Calcul des totaux (serveur — jamais faire confiance au client) ─────────

interface ComputedLine {
  itemId: string | null;
  description: string;
  quantity: number;
  unitPrice: number;
  discount: number;
  taxRate: number;
  total: number;
  ht: number;
  tax: number;
}

export async function computeLines(
  tx: Prisma.TransactionClient,
  companyId: string,
  lines: SalesLineInput[],
): Promise<{ lines: ComputedLine[]; subtotal: number; taxTotal: number; total: number }> {
  if (!lines.length) throw new Error("Le document doit contenir au moins une ligne.");
  const defaultVat = await tx.taxRate.findFirst({ where: { companyId, code: "TVA", isActive: true } });
  const vatRate = defaultVat ? Number(defaultVat.rate) : 18;
  // Taxe propre à l'article (fiche article) : prioritaire sur le taux saisi.
  const itemRates = await getItemTaxRates(companyId, tx);

  let subtotal = 0;
  let taxTotal = 0;
  const computed: ComputedLine[] = [];

  for (const l of lines) {
    const qty = Number(l.quantity);
    const price = Number(l.unitPrice);
    const discount = Number(l.discount ?? 0);
    const taxRate = Number((l.itemId ? itemRates.get(l.itemId) : undefined) ?? l.taxRate ?? vatRate);
    if (!(qty > 0)) throw new Error(`Quantité invalide pour « ${l.description} ».`);
    if (!(price >= 0)) throw new Error(`Prix invalide pour « ${l.description} ».`);
    if (discount < 0 || discount > 100) throw new Error(`Remise invalide pour « ${l.description} ».`);

    const ht = qty * price * (1 - discount / 100);
    const tax = (ht * taxRate) / 100;
    subtotal += ht;
    taxTotal += tax;
    computed.push({
      itemId: l.itemId ?? null,
      description: l.description,
      quantity: qty,
      unitPrice: price,
      discount,
      taxRate,
      total: ht + tax,
      ht,
      tax,
    });
  }
  return { lines: computed, subtotal, taxTotal, total: subtotal + taxTotal };
}

/**
 * Remise globale HT : le HT net est ventilé sur la TVA (taux effectif des lignes)
 * pour que 701 / 444 restent cohérents. Droit spécial REMISE_MAX : la remise
 * totale (lignes + globale) est contrôlée par rapport au brut HT.
 */
export function applyDiscount(
  computed: { lines: { quantity: number; unitPrice: number }[]; subtotal: number; taxTotal: number; total: number },
  raw: number | undefined,
  remiseLimitPct?: number | null,
) {
  let { subtotal, taxTotal, total } = computed;
  const discount = Math.round(Number(raw ?? 0) * 100) / 100;
  if (!(discount >= 0)) throw new Error("Remise invalide.");
  if (discount > 0) {
    if (discount >= subtotal) throw new Error("La remise ne peut pas atteindre le total HT.");
    const rate = subtotal > 0 ? taxTotal / subtotal : 0;
    subtotal = Math.round((subtotal - discount) * 100) / 100;
    taxTotal = Math.round(subtotal * rate * 100) / 100;
    total = Math.round((subtotal + taxTotal) * 100) / 100;
  }
  if (remiseLimitPct != null) {
    const gross = computed.lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0);
    const remisePct = gross > 0 ? ((gross - subtotal) / gross) * 100 : 0;
    if (remisePct > remiseLimitPct + 1e-9) {
      throw new Error(`Remise de ${remisePct.toFixed(1)} % supérieure au plafond autorisé (${remiseLimitPct} %). Validation requise.`);
    }
  }
  return { subtotal, taxTotal, total, discount };
}

// ─── Création d'un document commercial ──────────────────────────────────────

export async function createSalesDocument(
  ctx: SalesContext,
  input: {
    type: DocType;
    customerId: string;
    issueDate?: Date;
    dueDate?: Date;
    paymentMethod?: string | null;
    /** Remise globale HT (montant) — stockée dans `discount`, sous-total net. */
    discount?: number;
    parentId?: string;
    lines: SalesLineInput[];
  },
) {
  const doc = await prisma.$transaction(async (tx) => {
    const customer = await tx.customer.findFirst({
      where: { id: input.customerId, companyId: ctx.companyId, isActive: true },
    });
    if (!customer) throw new Error("Client introuvable ou inactif.");

    const agency = await tx.agency.findFirst({
      where: { id: ctx.agencyId, companyId: ctx.companyId, isActive: true },
    });
    if (!agency) throw new Error("Agence introuvable ou inactive.");

    const computed = await computeLines(tx, ctx.companyId, input.lines);
    const { lines } = computed;
    const { subtotal, taxTotal, total, discount } = applyDiscount(computed, input.discount, ctx.remiseLimitPct);

    const reference = await nextReference(tx, ctx.companyId, SEQ_BY_TYPE[input.type], null);

    const doc = await tx.salesDocument.create({
      data: {
        companyId: ctx.companyId,
        agencyId: ctx.agencyId,
        type: input.type,
        status: DocStatus.DRAFT,
        reference,
        customerId: customer.id,
        issueDate: input.issueDate ?? new Date(),
        dueDate: input.dueDate ?? null,
        paymentMethod: input.paymentMethod ?? null,
        subtotal,
        discount,
        taxTotal,
        total,
        parentId: input.parentId ?? null,
        createdById: ctx.userId ?? null,
        lines: {
          create: lines.map((l) => ({
            itemId: l.itemId,
            description: l.description,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            discount: l.discount,
            taxRate: l.taxRate,
            total: l.total,
          })),
        },
      },
      include: { lines: true, customer: true, agency: true },
    });

    const typeLabel = { QUOTE: "Devis", ORDER: "Commande", DELIVERY: "Bon de livraison", INVOICE: "Facture", CREDIT_NOTE: "Avoir" }[input.type];
    await notify(
      {
        companyId: ctx.companyId,
        audience: `agency:${ctx.agencyId}`,
        type: "info",
        title: `${typeLabel} ${doc.reference} créé`,
        body: `${customer.name} — ${total.toLocaleString("fr-FR")} FCFA TTC`,
        href: "/ventes",
      },
      tx,
    );
    return doc;
  });

  // PROMPT B — circuits de validation :
  //  - AVOIR : tout avoir soumis à circuit le cas échéant ;
  //  - REMISE : remise totale (globale + lignes) soumise à circuit.
  const { maybeCreateApprovalRequest } = await import("@/lib/approvals");
  if (input.type === DocType.CREDIT_NOTE) {
    await maybeCreateApprovalRequest({
      companyId: ctx.companyId, documentType: "AVOIR", documentId: doc.id,
      requesterId: ctx.userId ?? null, agencyId: ctx.agencyId, amount: Number(doc.total),
    });
  }
  const remiseAmount =
    Number(doc.discount) +
    doc.lines.reduce((s, l) => s + Number(l.quantity) * Number(l.unitPrice) * (Number(l.discount) / 100), 0);
  if (remiseAmount > 0) {
    await maybeCreateApprovalRequest({
      companyId: ctx.companyId, documentType: "REMISE", documentId: doc.id,
      requesterId: ctx.userId ?? null, agencyId: ctx.agencyId, amount: Math.round(remiseAmount * 100) / 100,
    });
  }
  return doc;
}

// ─── Validation d'une facture : stock OUT + créance + écriture VE ───────────

export async function validateInvoice(ctx: SalesContext & { userId?: string | null }, documentId: string) {
  return prisma.$transaction(async (tx) => {
    const doc = await tx.salesDocument.findFirst({
      where: { id: documentId, companyId: ctx.companyId, type: DocType.INVOICE },
      include: { lines: true, customer: true, agency: true },
    });
    if (!doc) throw new Error("Facture introuvable.");
    if (doc.status !== DocStatus.DRAFT) throw new Error(`Facture déjà ${doc.status.toLowerCase()}.`);
    if (doc.agencyId !== ctx.agencyId) throw new Error("Facture hors de votre agence.");

    // Plafond de crédit client
    const customer = doc.customer;
    if (Number(customer.creditLimit) > 0) {
      const unpaid = await tx.salesDocument.aggregate({
        where: {
          companyId: ctx.companyId,
          customerId: customer.id,
          type: DocType.INVOICE,
          status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID] },
        },
        _sum: { total: true, paidAmount: true },
      });
      const open = Number(unpaid._sum.total ?? 0) - Number(unpaid._sum.paidAmount ?? 0);
      if (open + Number(doc.total) > Number(customer.creditLimit)) {
        throw new Error(`Plafond de crédit dépassé pour ${customer.name} (limite ${customer.creditLimit} FCFA).`);
      }
    }

    // Sortie de stock par ligne Article
    for (const line of doc.lines) {
      const qty = Number(line.quantity);
      if (!line.itemId || qty <= 0) continue;
      const item = await tx.item.findFirst({ where: { id: line.itemId, companyId: ctx.companyId } });
      if (!item) throw new Error(`Article introuvable sur la ligne « ${line.description} ».`);

      const level = await tx.stockLevel.findUnique({
        where: { agencyId_itemId: { agencyId: doc.agencyId, itemId: item.id } },
      });
      const available = Number(level?.quantity ?? 0);
      if (available < qty) {
        throw new Error(`Stock insuffisant pour ${item.name} à ${doc.agency.name ?? "cette agence"} (${available} < ${qty}).`);
      }
      await tx.stockLevel.update({
        where: { agencyId_itemId: { agencyId: doc.agencyId, itemId: item.id } },
        data: { quantity: { decrement: qty } },
      });
      await tx.stockMovement.create({
        data: {
          companyId: ctx.companyId,
          agencyId: doc.agencyId,
          itemId: item.id,
          direction: "OUT",
          quantity: qty,
          unitCost: item.purchasePrice,
          reason: "sale",
          reference: doc.reference,
          createdById: ctx.userId ?? null,
        },
      });
    }

    const updated = await tx.salesDocument.update({
      where: { id: doc.id },
      data: { status: DocStatus.VALIDATED, validatedAt: new Date() },
    });

    // Écriture comptable VE : 411 Clients (débit TTC) / 701 Ventes (crédit HT) / 444 TVA (crédit)
    const subtotal = Number(doc.subtotal);
    const taxTotal = Number(doc.taxTotal);
    const total = Number(doc.total);
    const { customerCode, revenueCode, vatCode } = await resolveSalesAccounts(tx, ctx.companyId);
    await postJournalEntry(tx, {
      companyId: ctx.companyId,
      journalCode: "VE",
      entryDate: doc.issueDate,
      reference: doc.reference,
      label: `Facture ${doc.reference} — ${customer.name}`,
      sourceType: "invoice",
      sourceId: doc.id,
      agencyId: doc.agencyId,
      createdById: ctx.userId ?? null,
      lines: [
        { accountCode: await auxAccountCode(tx, ctx.companyId, "customer", doc.customerId, customerCode), debit: total, agencyId: doc.agencyId },
        { accountCode: revenueCode, credit: subtotal, agencyId: doc.agencyId },
        ...(taxTotal > 0 ? [{ accountCode: vatCode, credit: taxTotal, agencyId: doc.agencyId }] : []),
      ],
    });

    await logAudit({
        companyId: ctx.companyId,
        userId: ctx.userId ?? null,
        agencyId: doc.agencyId,
        action: "validate",
        entity: "sales_document",
        entityId: doc.id,
        detail: `Facture ${doc.reference} validée — total ${total} FCFA`,
      }, tx);

    await notify(
      {
        companyId: ctx.companyId,
        userId: ctx.userId ?? null,
        audience: `agency:${doc.agencyId}`,
        type: "info",
        title: `Facture ${doc.reference} validée`,
        body: `${customer.name} — ${total.toLocaleString("fr-FR")} FCFA. Stock débité, écriture VE générée.`,
        href: "/ventes",
      },
      tx,
    );

    return updated;
  });
}

// ─── Chaîne documentaire : devis → commande → livraison → facture ───────────

const NEXT_TYPE: Partial<Record<DocType, DocType>> = {
  QUOTE: DocType.ORDER,
  ORDER: DocType.DELIVERY,
  DELIVERY: DocType.INVOICE,
};

const TYPE_LABEL: Record<DocType, string> = {
  QUOTE: "Devis",
  ORDER: "Commande",
  DELIVERY: "Bon de livraison",
  INVOICE: "Facture",
  CREDIT_NOTE: "Avoir",
};

/** Convertit un document validé en document de l'étape suivante (copie des lignes). */
export async function convertSalesDocument(
  ctx: SalesContext,
  documentId: string,
  targetType?: DocType,
) {
  const converted = await prisma.$transaction(async (tx) => {
    const doc = await tx.salesDocument.findFirst({
      where: { id: documentId, companyId: ctx.companyId },
      include: { lines: true, customer: true, agency: true },
    });
    if (!doc) throw new Error("Document introuvable.");
    if (doc.agencyId !== ctx.agencyId) throw new Error("Document hors de votre agence.");
    const expected = NEXT_TYPE[doc.type];
    const target = targetType ?? expected;
    // Un devis peut aussi être facturé directement (le stock sort à la validation de la facture).
    const quoteToInvoice = doc.type === DocType.QUOTE && target === DocType.INVOICE;
    if (!target || (target !== expected && !quoteToInvoice)) {
      throw new Error(`Un ${TYPE_LABEL[doc.type].toLowerCase()} ne peut pas être converti en ${target ? TYPE_LABEL[target].toLowerCase() : "ce type"}.`);
    }
    if (doc.status !== DocStatus.VALIDATED) {
      throw new Error(`Le ${TYPE_LABEL[doc.type].toLowerCase()} doit être validé avant conversion.`);
    }

    // Empêche les doublons : un seul document « suivant » par parent.
    const existing = await tx.salesDocument.findFirst({
      // Un devis ne suit qu'une voie : commande OU facture (jamais les deux).
      where: { companyId: ctx.companyId, parentId: doc.id, type: doc.type === DocType.QUOTE ? { in: [DocType.ORDER, DocType.INVOICE] } : target },
    });
    if (existing) throw new Error(`Ce document a déjà été converti (${existing.reference}).`);

    const reference = await nextReference(tx, ctx.companyId, SEQ_BY_TYPE[target], null);
    const created = await tx.salesDocument.create({
      data: {
        companyId: ctx.companyId,
        agencyId: doc.agencyId,
        type: target,
        status: DocStatus.DRAFT,
        reference,
        customerId: doc.customerId,
        issueDate: new Date(),
        // La date d'un devis est sa limite de validité, pas une échéance de paiement.
        dueDate: quoteToInvoice ? null : doc.dueDate,
        subtotal: doc.subtotal,
        taxTotal: doc.taxTotal,
        total: doc.total,
        parentId: doc.id,
        createdById: ctx.userId ?? null,
        lines: {
          create: doc.lines.map((l) => ({
            itemId: l.itemId,
            description: l.description,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            discount: l.discount,
            taxRate: l.taxRate,
            total: l.total,
          })),
        },
      },
    });

    await logAudit({
        companyId: ctx.companyId,
        userId: ctx.userId ?? null,
        agencyId: doc.agencyId,
        action: "convert",
        entity: "sales_document",
        entityId: doc.id,
        detail: `${doc.reference} → ${created.reference} (${TYPE_LABEL[target]})`,
      }, tx);
    await notify(
      {
        companyId: ctx.companyId,
        audience: `agency:${doc.agencyId}`,
        type: "info",
        title: `${TYPE_LABEL[target]} ${created.reference} créé`,
        body: `Issu de ${doc.reference} — ${doc.customer.name}`,
        href: "/ventes",
      },
      tx,
    );
    return created;
  });
  const { copyCounterLinks } = await import("@/lib/counter-buyers");
  await copyCounterLinks(ctx.companyId, documentId, converted.id);
  return converted;
}

// ─── Validation d'un avoir : stock IN + extourne VE + imputation facture ────

async function validateCreditNote(ctx: SalesContext & { userId?: string | null }, documentId: string) {
  return prisma.$transaction(async (tx) => {
    const doc = await tx.salesDocument.findFirst({
      where: { id: documentId, companyId: ctx.companyId, type: DocType.CREDIT_NOTE },
      include: { lines: true, customer: true, agency: true },
    });
    if (!doc) throw new Error("Avoir introuvable.");
    if (doc.agencyId !== ctx.agencyId) throw new Error("Avoir hors de votre agence.");
    if (doc.status !== DocStatus.DRAFT) throw new Error(`Avoir déjà ${doc.status.toLowerCase()}.`);

    // Facture d'origine : doit être une facture validée du même client/agence,
    // et le cumul des avoirs ne peut pas dépasser son total.
    let parent = null;
    if (doc.parentId) {
      parent = await tx.salesDocument.findFirst({
        where: { id: doc.parentId, companyId: ctx.companyId },
      });
      if (!parent || parent.type !== DocType.INVOICE) throw new Error("Facture d'origine introuvable.");
      if (parent.agencyId !== doc.agencyId || parent.customerId !== doc.customerId) {
        throw new Error("La facture d'origine est incohérente avec cet avoir.");
      }
      if (parent.status !== DocStatus.VALIDATED && parent.status !== DocStatus.PARTIALLY_PAID && parent.status !== DocStatus.PAID) {
        throw new Error("La facture d'origine doit être validée avant l'avoir.");
      }
      const credited = await tx.salesDocument.aggregate({
        where: {
          companyId: ctx.companyId,
          parentId: parent.id,
          type: DocType.CREDIT_NOTE,
          status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID, DocStatus.PAID] },
        },
        _sum: { total: true },
      });
      if (Number(credited._sum.total ?? 0) + Number(doc.total) > Number(parent.total) + 0.005) {
        throw new Error(`Le cumul des avoirs (${Number(credited._sum.total ?? 0) + Number(doc.total)} FCFA) dépasse le total de la facture ${parent.reference}.`);
      }
    }

    // Réintégration stock (IN) par ligne article.
    for (const line of doc.lines) {
      const qty = Number(line.quantity);
      if (!line.itemId || qty <= 0) continue;
      const item = await tx.item.findFirst({ where: { id: line.itemId, companyId: ctx.companyId } });
      if (!item) throw new Error(`Article introuvable sur la ligne « ${line.description} ».`);
      await tx.stockLevel.upsert({
        where: { agencyId_itemId: { agencyId: doc.agencyId, itemId: item.id } },
        create: { agencyId: doc.agencyId, itemId: item.id, quantity: qty },
        update: { quantity: { increment: qty } },
      });
      await tx.stockMovement.create({
        data: {
          companyId: ctx.companyId,
          agencyId: doc.agencyId,
          itemId: item.id,
          direction: "IN",
          quantity: qty,
          unitCost: item.purchasePrice,
          reason: "credit_note",
          reference: doc.reference,
          createdById: ctx.userId ?? null,
        },
      });
    }

    const updated = await tx.salesDocument.update({
      where: { id: doc.id },
      data: { status: DocStatus.VALIDATED, validatedAt: new Date() },
    });

    // Écriture extourne VE : 411 Clients (crédit TTC) / 701 Ventes (débit HT) / 444 TVA (débit)
    const subtotal = Number(doc.subtotal);
    const taxTotal = Number(doc.taxTotal);
    const total = Number(doc.total);
    const { customerCode, revenueCode, vatCode } = await resolveSalesAccounts(tx, ctx.companyId);
    await postJournalEntry(tx, {
      companyId: ctx.companyId,
      journalCode: "VE",
      entryDate: doc.issueDate,
      reference: doc.reference,
      label: `Avoir ${doc.reference} — ${doc.customer.name}`,
      sourceType: "credit_note",
      sourceId: doc.id,
      agencyId: doc.agencyId,
      createdById: ctx.userId ?? null,
      lines: [
        { accountCode: await auxAccountCode(tx, ctx.companyId, "customer", doc.customerId, customerCode), credit: total, agencyId: doc.agencyId },
        { accountCode: revenueCode, debit: subtotal, agencyId: doc.agencyId },
        ...(taxTotal > 0 ? [{ accountCode: vatCode, debit: taxTotal, agencyId: doc.agencyId }] : []),
      ],
    });

    // Imputation sur la facture d'origine : l'avoir solde la créance comme un
    // règlement (méthode « avoir »), sans mouvement de caisse/banque — l'écriture
    // ci-dessus porte déjà l'extourne du 411.
    if (parent) {
      const remaining = Number(parent.total) - Number(parent.paidAmount);
      const applied = Math.min(total, Math.max(0, remaining));
      if (applied > 0.005) {
        await tx.customerPayment.create({
          data: {
            companyId: ctx.companyId,
            agencyId: doc.agencyId,
            customerId: doc.customerId,
            documentId: parent.id,
            method: "avoir",
            amount: applied,
            reference: doc.reference,
            paidAt: new Date(),
            createdById: ctx.userId ?? null,
          },
        });
        const paidAmount = Number(parent.paidAmount) + applied;
        const status = paidAmount >= Number(parent.total) - 0.005 ? DocStatus.PAID : DocStatus.PARTIALLY_PAID;
        await tx.salesDocument.update({ where: { id: parent.id }, data: { paidAmount, status } });
      }
    }

    await logAudit({
      companyId: ctx.companyId,
      userId: ctx.userId ?? null,
      agencyId: doc.agencyId,
      action: "validate",
      entity: "sales_document",
      entityId: doc.id,
      detail: `Avoir ${doc.reference} validé — total ${total} FCFA${parent ? ` (imputé sur ${parent.reference})` : ""}`,
    }, tx);
    await notify(
      {
        companyId: ctx.companyId,
        audience: `agency:${doc.agencyId}`,
        type: "info",
        title: `Avoir ${doc.reference} validé`,
        body: `${doc.customer.name} — ${total.toLocaleString("fr-FR")} FCFA. Stock réintégré, écriture VE générée.`,
        href: "/ventes",
      },
      tx,
    );
    return updated;
  });
}

/** Validation générique : QUOTE/ORDER/DELIVERY → VALIDATED ; INVOICE → validateInvoice ; CREDIT_NOTE → validateCreditNote. */
// ─── Client comptoir (client divers / général) ──────────────────────────────
// Les ventes au comptoir sont faites au nom d'un client unique « Client
// comptoir » (code COMPT-OIR) : aucune vente à crédit, la facture est
// encaissée intégralement dès sa validation. Les clients enregistrés (fiche
// client) peuvent, eux, recevoir de la marchandise à crédit et payer ensuite
// (plafond de crédit de la fiche, 0 = sans plafond).

export const COUNTER_CUSTOMER_CODE = "COMPT-OIR";

export function isCounterCustomer(customer: { code: string } | null | undefined): boolean {
  return customer?.code === COUNTER_CUSTOMER_CODE;
}

export async function ensureCounterCustomer(companyId: string) {
  const existing = await prisma.customer.findFirst({ where: { companyId, code: COUNTER_CUSTOMER_CODE } });
  if (existing) {
    if (!existing.isActive) return prisma.customer.update({ where: { id: existing.id }, data: { isActive: true } });
    return existing;
  }
  return prisma.customer.create({
    data: { companyId, code: COUNTER_CUSTOMER_CODE, name: "Client comptoir", type: "CUSTOMER", creditLimit: 0, paymentTermsDays: 0 },
  });
}

/** Facture validée d'un client comptoir : encaissement immédiat du reste à payer. */
export async function settleCounterInvoice(ctx: SalesContext, documentId: string) {
  const doc = await prisma.salesDocument.findFirst({
    where: { id: documentId, companyId: ctx.companyId, type: DocType.INVOICE },
    select: { id: true, reference: true, total: true, paidAmount: true, paymentMethod: true, customerId: true, customer: { select: { code: true } } },
  });
  if (!doc || !isCounterCustomer(doc.customer)) return;
  const remaining = Math.round((Number(doc.total) - Number(doc.paidAmount)) * 100) / 100;
  if (remaining <= 0.005) return;
  const method = (doc.paymentMethod && PAYMENT_ACCOUNT[doc.paymentMethod] ? doc.paymentMethod : "cash") as "cash" | "bank" | "mobile_money" | "check";
  await registerCustomerPayment(ctx, {
    customerId: doc.customerId,
    documentId: doc.id,
    method,
    amount: remaining,
    reference: `Comptant ${doc.reference}`,
  });
}

export async function validateSalesDocument(
  ctx: SalesContext & { userId?: string | null },
  documentId: string,
  opts: { settleCounter?: boolean } = {},
) {
  const { assertNoPendingApproval } = await import("@/lib/approvals");
  await assertNoPendingApproval(ctx.companyId, "REMISE", documentId);
  await assertNoPendingApproval(ctx.companyId, "AVOIR", documentId);
  const doc = await prisma.salesDocument.findFirst({
    where: { id: documentId, companyId: ctx.companyId },
    select: { type: true },
  });
  if (!doc) throw new Error("Document introuvable.");
  // Facture / avoir : certification SFEC (Congo) après validation, sans
  // bloquer la vente en cas d'indisponibilité du service.
  if (doc.type === DocType.INVOICE || doc.type === DocType.CREDIT_NOTE) {
    if (doc.type === DocType.INVOICE && opts.settleCounter !== false) {
      // Facture comptoir réglée en espèces : la caisse doit être ouverte AVANT la validation.
      const inv = await prisma.salesDocument.findFirst({
        where: { id: documentId, companyId: ctx.companyId },
        select: { paymentMethod: true, customer: { select: { code: true } } },
      });
      if (inv && isCounterCustomer(inv.customer) && (!inv.paymentMethod || inv.paymentMethod === "cash")) {
        const { assertOpenCashSession } = await import("@/lib/cash");
        await assertOpenCashSession(prisma, ctx.agencyId);
      }
    }
    const validated = doc.type === DocType.INVOICE ? await validateInvoice(ctx, documentId) : await validateCreditNote(ctx, documentId);
    if (doc.type === DocType.INVOICE && opts.settleCounter !== false) await settleCounterInvoice(ctx, documentId);
    const { certifyAfterValidation } = await import("@/lib/sfec");
    await certifyAfterValidation(ctx.companyId, documentId, ctx.userId ?? null);
    return validated;
  }

  return prisma.$transaction(async (tx) => {
    const d = await tx.salesDocument.findFirst({
      where: { id: documentId, companyId: ctx.companyId },
      include: { agency: true, customer: true, lines: true },
    });
    if (!d) throw new Error("Document introuvable.");
    if (d.agencyId !== ctx.agencyId) throw new Error("Document hors de votre agence.");
    if (d.status !== DocStatus.DRAFT) throw new Error(`Document déjà ${d.status.toLowerCase()}.`);

    // Pour une commande/livraison, on vérifie la disponibilité du stock (sans décrémenter).
    if (d.type === DocType.ORDER || d.type === DocType.DELIVERY) {
      for (const line of d.lines ?? []) {
        if (!line.itemId) continue;
        const qty = Number(line.quantity);
        const level = await tx.stockLevel.findUnique({
          where: { agencyId_itemId: { agencyId: d.agencyId, itemId: line.itemId } },
        });
        if (Number(level?.quantity ?? 0) < qty) {
          throw new Error(`Stock insuffisant sur une ligne (article ${line.itemId}, dispo ${level?.quantity ?? 0} < ${qty}).`);
        }
      }
    }

    const updated = await tx.salesDocument.update({
      where: { id: d.id },
      data: { status: DocStatus.VALIDATED, validatedAt: new Date() },
    });
    await logAudit({
        companyId: ctx.companyId,
        userId: ctx.userId ?? null,
        agencyId: d.agencyId,
        action: "validate",
        entity: "sales_document",
        entityId: d.id,
        detail: `${d.reference} (${TYPE_LABEL[d.type]}) validé — ${d.customer.name}`,
      }, tx);
    await notify(
      {
        companyId: ctx.companyId,
        audience: `agency:${d.agencyId}`,
        type: "info",
        title: `${TYPE_LABEL[d.type]} ${d.reference} validé`,
        body: `${d.customer.name} — ${Number(d.total).toLocaleString("fr-FR")} FCFA`,
        href: "/ventes",
      },
      tx,
    );
    return updated;
  });
}

// ─── Paiement client ────────────────────────────────────────────────────────

export async function registerCustomerPayment(
  ctx: SalesContext,
  input: {
    customerId: string;
    documentId?: string;
    method: "cash" | "bank" | "mobile_money" | "check";
    amount: number;
    reference?: string;
    paidAt?: Date;
  },
) {
  if (!(input.amount > 0)) throw new Error("Montant de paiement invalide.");
  const accountCode = PAYMENT_ACCOUNT[input.method];
  if (!accountCode) throw new Error(`Moyen de paiement « ${input.method} » non supporté.`);

  return prisma.$transaction(async (tx) => {
    const customer = await tx.customer.findFirst({
      where: { id: input.customerId, companyId: ctx.companyId, isActive: true },
    });
    if (!customer) throw new Error("Client introuvable.");

    let doc = null;
    if (input.documentId) {
      doc = await tx.salesDocument.findFirst({
        where: { id: input.documentId, companyId: ctx.companyId },
        include: { lines: true },
      });
      if (!doc) throw new Error("Document introuvable.");
      if (doc.agencyId !== ctx.agencyId) throw new Error("Document hors de votre agence.");
      if (doc.type !== DocType.INVOICE) throw new Error("Seule une facture peut recevoir un paiement.");
      if (doc.status === DocStatus.DRAFT || doc.status === DocStatus.CANCELLED) {
        throw new Error("Le document doit être validé avant paiement.");
      }
      const remaining = Number(doc.total) - Number(doc.paidAmount);
      if (input.amount > remaining + 0.005) {
        throw new Error(`Montant supérieur au reste à payer (${remaining} FCFA).`);
      }
    }

    const payment = await tx.customerPayment.create({
      data: {
        companyId: ctx.companyId,
        agencyId: ctx.agencyId,
        customerId: customer.id,
        documentId: doc?.id ?? null,
        method: input.method,
        amount: input.amount,
        reference: input.reference ?? null,
        paidAt: input.paidAt ?? new Date(),
        createdById: ctx.userId ?? null,
      },
    });

    if (doc) {
      const paidAmount = Number(doc.paidAmount) + input.amount;
      const status = paidAmount >= Number(doc.total) - 0.005 ? DocStatus.PAID : DocStatus.PARTIALLY_PAID;
      await tx.salesDocument.update({
        where: { id: doc.id },
        data: { paidAmount, status },
      });
    }

    // Encaissement espèces → rattaché à la session de caisse ouverte de l'agence
    if (input.method === "cash") {
      await recordCashReceipt(tx, { companyId: ctx.companyId, agencyId: ctx.agencyId, userId: ctx.userId }, {
        amount: input.amount,
        reference: input.reference ?? doc?.reference,
        reason: `Encaissement ${customer.name}${doc ? ` (${doc.reference})` : ""}`,
      });
    }

    // Écriture : Débit caisse/banque (chèque reçu : 513 Chèques à encaisser,
    // SYSCOHADA révisé) / Crédit compte clients paramétré (411 par défaut).
    const { customerCode: collective } = await resolveSalesAccounts(tx, ctx.companyId);
    // Règlement d'une facture : même compte tiers que la facture (lettrage) ;
    // acompte sans facture : compte auxiliaire du client.
    const customerCode = (doc ? await accountUsedBySource(tx, ctx.companyId, "invoice", doc.id, collective) : null)
      ?? await auxAccountCode(tx, ctx.companyId, "customer", customer.id, collective);
    let debitCode = accountCode;
    if (input.method === "mobile_money") {
      const has552 = await tx.account.findFirst({ where: { companyId: ctx.companyId, code: "552", isActive: true }, select: { id: true } });
      debitCode = has552 ? "552" : "521";
    }
    if (input.method === "check") {
      const has513 = await tx.account.findFirst({ where: { companyId: ctx.companyId, code: "513", isActive: true }, select: { id: true } });
      debitCode = has513 ? "513" : "511";
    }
    const methodLabel = { cash: "Espèces", bank: "Banque", mobile_money: "Mobile Money", check: "Chèque" }[input.method];
    await postJournalEntry(tx, {
      companyId: ctx.companyId,
      journalCode: input.method === "cash" ? "CA" : "BQ",
      entryDate: payment.paidAt,
      reference: input.reference ?? null,
      label: `Paiement ${customer.name} — ${methodLabel}${doc ? ` (${doc.reference})` : ""}`,
      sourceType: "payment",
      sourceId: payment.id,
      agencyId: ctx.agencyId,
      createdById: ctx.userId ?? null,
      lines: [
        { accountCode: debitCode, debit: input.amount, agencyId: ctx.agencyId },
        { accountCode: customerCode, credit: input.amount, agencyId: ctx.agencyId },
      ],
    });

    await logAudit({
        companyId: ctx.companyId,
        userId: ctx.userId ?? null,
        agencyId: ctx.agencyId,
        action: "create",
        entity: "customer_payment",
        entityId: payment.id,
        detail: `Paiement ${input.amount} FCFA — ${customer.name} (${methodLabel})`,
      }, tx);

    await notify(
      {
        companyId: ctx.companyId,
        audience: `agency:${ctx.agencyId}`,
        type: "info",
        title: `Paiement ${input.amount.toLocaleString("fr-FR")} FCFA — ${customer.name}`,
        body: `${methodLabel}${doc ? ` sur ${doc.reference}` : ""}`,
        href: "/ventes",
      },
      tx,
    );

    return payment;
  });
}

// ─── Lectures pour les écrans ───────────────────────────────────────────────

export async function listSalesDocuments(
  companyId: string,
  opts: { agencyIds?: string[]; type?: DocType; take?: number } = {},
) {
  return prisma.salesDocument.findMany({
    where: {
      companyId,
      ...(opts.type ? { type: opts.type } : {}),
      ...(opts.agencyIds?.length ? { agencyId: { in: opts.agencyIds } } : {}),
    },
    include: {
      customer: true,
      agency: true,
      lines: {
        orderBy: { id: "asc" },
        select: { itemId: true, description: true, quantity: true, unitPrice: true, discount: true, taxRate: true },
      },
      _count: { select: { lines: true } },
    },
    orderBy: { createdAt: "desc" },
    take: opts.take ?? 100,
  });
}

export async function getSalesDocument(companyId: string, id: string) {
  return prisma.salesDocument.findFirst({
    where: { id, companyId },
    include: {
      customer: true,
      agency: true,
      lines: { include: { item: true } },
      payments: true,
    },
  });
}

export async function listCustomers(companyId: string) {
  return prisma.customer.findMany({ where: { companyId, isActive: true }, orderBy: { name: "asc" } });
}

export async function listItems(companyId: string) {
  return prisma.item.findMany({
    where: { companyId, isActive: true },
    include: { category: true, unit: true },
    orderBy: { name: "asc" },
  });
}
