// Modification d'un brouillon (document de vente ou commande fournisseur).
// Seul un brouillon se modifie : il n'a encore ni écriture, ni stock, ni paiement.
// Les demandes de validation déjà faites sont annulées puis refaites sur le
// nouveau montant, pour qu'un accord ne couvre jamais un contenu différent.

import { assertPurchaseLines } from "@/lib/item-rules";
import { DocStatus, DocType, PurchaseStatus, type Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { maybeCreateApprovalRequest } from "@/lib/approvals";
import { applyDiscount, computeLines, getDefaultVatRate, getItemTaxRates, isCounterCustomer } from "@/lib/sales";
import { getCentimesRate } from "@/lib/centimes";
import { documentCentimes } from "@/lib/vat-congo";
import { scopeAgencyIds, type SessionContext } from "@/lib/session";
import { canEditValidated, correctInvoice } from "@/lib/admin-invoice-edit";
import { correctPurchaseOrder } from "@/lib/admin-corrections";

export type DraftKind = "sales" | "purchase";

export interface DraftLine { itemId: string; description: string; quantity: string; unitPrice: string; discount: string; taxRate: number | null }
export interface DraftForm {
  reference: string;
  title: string;
  partyLabel: string;
  partyId: string;
  parties: { id: string; label: string }[];
  partyLocked: string | null;
  /** Message affiché quand l'administrateur corrige un document déjà validé. */
  warning?: string;
  /** Administrateur ou mode God : le document peut être annulé. */
  canCancel?: boolean;
  date: string;
  dueDate: string;
  discount: string;
  lines: DraftLine[];
  items: { id: string; label: string; name: string; price: number; taxRate: number }[];
  /** Ventes : centimes additionnels en % de la TVA. */
  centimesRate?: number;
}
export interface DraftInput { partyId: string; date: string; dueDate: string; discount: string; lines: DraftLine[] }

const TITLES: Record<DocType, string> = { QUOTE: "Devis", ORDER: "Commande client", DELIVERY: "Bon de livraison", INVOICE: "Facture", CREDIT_NOTE: "Avoir" };
const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "");
const toDate = (s: string) => {
  if (!s) return null;
  const d = new Date(`${s}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) throw new Error("Date invalide.");
  return d;
};
const decimal = (s: string) => Number(String(s).replace(",", ".") || 0);

function guard(ctx: SessionContext, kind: DraftKind) {
  const area = kind === "sales" ? "sales" : "purchases";
  if (!ctx.can(area, "edit") && !ctx.can(area, "create")) throw new Error("Votre profil ne permet pas de modifier ce brouillon.");
}

async function salesDraft(ctx: SessionContext, id: string) {
  const d = await prisma.salesDocument.findFirst({
    where: { id, companyId: ctx.companyId!, agencyId: { in: scopeAgencyIds(ctx) } },
    include: { lines: true, customer: true, _count: { select: { payments: true } } },
  });
  if (!d) throw new Error("Document introuvable.");
  if (d.status === DocStatus.CANCELLED) throw new Error("Document annulé : il ne se modifie pas.");
  if ((d.status !== DocStatus.DRAFT || d._count.payments > 0) && !canEditValidated(ctx)) throw new Error("Seul un brouillon se modifie ; un document validé se corrige par un avoir ou par l'administrateur.");
  if (d.type === DocType.CREDIT_NOTE) throw new Error("Un avoir en brouillon se supprime puis se refait depuis la facture.");
  if (await prisma.salesDocument.count({ where: { parentId: id } })) throw new Error("Un autre document découle de celui-ci.");
  return d;
}

async function purchaseDraft(ctx: SessionContext, id: string) {
  const o = await prisma.purchaseOrder.findFirst({
    where: { id, companyId: ctx.companyId!, agencyId: { in: scopeAgencyIds(ctx) } },
    include: { lines: true },
  });
  if (!o) throw new Error("Commande introuvable.");
  if (o.status === PurchaseStatus.CANCELLED) throw new Error("Commande annulée : elle ne se modifie pas.");
  if (o.status !== PurchaseStatus.DRAFT && !canEditValidated(ctx)) throw new Error("Seule une commande en brouillon se modifie.");
  return o;
}

export async function loadDraft(ctx: SessionContext, kind: DraftKind, id: string): Promise<DraftForm> {
  guard(ctx, kind);
  const companyId = ctx.companyId!;
  const [items, rates, defaultVat] = await Promise.all([
    prisma.item.findMany({ where: { companyId }, orderBy: { name: "asc" } }),
    getItemTaxRates(companyId),
    getDefaultVatRate(companyId),
  ]);
  const options = (price: "salePrice" | "purchasePrice", used: Set<string>) => items
    .filter((i) => (i.isActive && (price === "salePrice" || i.type !== "SERVICE")) || used.has(i.id))
    .map((i) => ({ id: i.id, label: `${i.sku} — ${i.name}`, name: i.name, price: Number(i[price]), taxRate: rates.get(i.id) ?? defaultVat }));

  if (kind === "sales") {
    const d = await salesDraft(ctx, id);
    const locked = isCounterCustomer(d.customer)
      ? "Vente au client comptoir : pour changer de client, supprimez le brouillon et refaites-le."
      : d.parentId ? "Ce document vient d'un document précédent : le client reste le même." : null;
    const customers = await prisma.customer.findMany({ where: { companyId, OR: [{ isActive: true }, { id: d.customerId }] }, orderBy: { name: "asc" } });
    return {
      reference: d.reference,
      canCancel: canEditValidated(ctx),
      centimesRate: d.status === DocStatus.DRAFT ? await getCentimesRate(companyId) : rateOfDocument(d),
      title: `${TITLES[d.type]} ${d.reference}`,
      partyLabel: "Client",
      partyId: d.customerId,
      parties: customers.filter((c) => c.id === d.customerId || !isCounterCustomer(c)).map((c) => ({ id: c.id, label: c.name })),
      partyLocked: locked,
      warning: d.status === DocStatus.DRAFT ? undefined
        : d.type === DocType.INVOICE
          ? "Facture validée : le stock et la comptabilité seront corrigés à la date choisie. Les règlements déjà enregistrés gardent leur date."
          : "Document validé : la correction est tracée dans le journal d'audit.",
      date: iso(d.issueDate),
      dueDate: iso(d.dueDate),
      discount: String(Number(d.discount)),
      lines: d.lines.map((l) => ({ itemId: l.itemId ?? "", description: l.description, quantity: String(Number(l.quantity)), unitPrice: String(Number(l.unitPrice)), discount: String(Number(l.discount)), taxRate: Number(l.taxRate) })),
      items: options("salePrice", new Set(d.lines.map((l) => l.itemId ?? ""))),
    };
  }

  const o = await purchaseDraft(ctx, id);
  const suppliers = await prisma.supplier.findMany({ where: { companyId, OR: [{ isActive: true }, { id: o.supplierId }] }, orderBy: { name: "asc" } });
  const names = new Map(items.map((i) => [i.id, i.name]));
  return {
    reference: o.reference,
    title: `Commande fournisseur ${o.reference}`,
    partyLabel: "Fournisseur",
    partyId: o.supplierId,
    parties: suppliers.map((s) => ({ id: s.id, label: s.name })),
    partyLocked: null,
    warning: o.status === PurchaseStatus.DRAFT ? undefined : "Commande déjà envoyée : le stock reçu et le coût d'achat seront corrigés à la date choisie. La facture fournisseur se modifie à part.",
    date: iso(o.orderDate),
    dueDate: iso(o.expectedAt),
    discount: "0",
    lines: o.lines.map((l) => ({ itemId: l.itemId, description: names.get(l.itemId) ?? "", quantity: String(Number(l.quantity)), unitPrice: String(Number(l.unitPrice)), discount: "0", taxRate: null })),
    items: options("purchasePrice", new Set(o.lines.map((l) => l.itemId))),
  };
}

/** Taux des centimes déjà porté par une pièce (0 si aucun). */
function rateOfDocument(d: { total: unknown; subtotal: unknown; taxTotal: unknown }) {
  return Number(d.taxTotal) > 0 ? (documentCentimes(d) / Number(d.taxTotal)) * 100 : 0;
}

async function dropApprovals(tx: Prisma.TransactionClient, companyId: string, documentId: string) {
  await tx.approvalDecision.deleteMany({ where: { request: { companyId, documentId } } });
  await tx.approvalRequest.deleteMany({ where: { companyId, documentId } });
}

async function checkItems(companyId: string, ids: string[]) {
  const unique = [...new Set(ids.filter(Boolean))];
  if ((await prisma.item.count({ where: { companyId, id: { in: unique } } })) !== unique.length) throw new Error("Article inconnu.");
}

export async function saveDraft(ctx: SessionContext, kind: DraftKind, id: string, input: DraftInput): Promise<string> {
  guard(ctx, kind);
  const companyId = ctx.companyId!;
  const userId = ctx.dbUser?.id ?? null;
  if (!input.lines?.length) throw new Error("Le document doit contenir au moins une ligne.");
  await checkItems(companyId, input.lines.map((l) => l.itemId));
  const date = toDate(input.date);
  if (!date) throw new Error("La date est obligatoire.");

  if (kind === "sales") {
    const d = await salesDraft(ctx, id);
    // Une échéance ne précède jamais la date de la pièce.
    const due = toDate(input.dueDate);
    const dueDate = due && due < date ? date : due;
    if (input.partyId !== d.customerId) {
      const next = await prisma.customer.findFirst({ where: { id: input.partyId, companyId, isActive: true } });
      if (!next) throw new Error("Client introuvable ou inactif.");
      if (d.parentId || isCounterCustomer(d.customer) || isCounterCustomer(next)) throw new Error("Le client de ce document ne peut pas être changé.");
    }
    const result = await prisma.$transaction(async (tx) => {
      const computed = await computeLines(tx, companyId, input.lines.map((l) => ({
        itemId: l.itemId || null, description: l.description.trim() || "Ligne", quantity: decimal(l.quantity),
        unitPrice: decimal(l.unitPrice), discount: decimal(l.discount), taxRate: l.taxRate ?? undefined,
      })), d.status === DocStatus.DRAFT ? {} : { centimesRate: rateOfDocument(d) });
      const totals = applyDiscount(computed, decimal(input.discount), ctx.specialLimit("REMISE_MAX"));
      if (d.type === DocType.INVOICE && d.status !== DocStatus.DRAFT) return { totals, computed };
      // Verrou : le document ne doit pas avoir changé d'état au moment d'écrire.
      const locked = await tx.salesDocument.updateMany({
        where: { id: d.id, status: d.status },
        data: { customerId: input.partyId, issueDate: date, dueDate, subtotal: totals.subtotal, discount: totals.discount, taxTotal: totals.taxTotal, total: totals.total },
      });
      if (!locked.count) throw new Error("Ce document vient de changer d'état : rouvrez-le.");
      await tx.documentLine.deleteMany({ where: { documentId: d.id } });
      await tx.documentLine.createMany({
        data: computed.lines.map((l) => ({ documentId: d.id, itemId: l.itemId, description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, discount: l.discount, taxRate: l.taxRate, total: l.total })),
      });
      await dropApprovals(tx, companyId, d.id);
      await logAudit({ companyId, userId, agencyId: d.agencyId, action: "update", entity: "sales_document", entityId: d.id, detail: `${d.status === DocStatus.DRAFT ? "Brouillon" : "Document validé"} ${d.reference} modifié — ${totals.total} FCFA TTC` }, tx);
      return { totals, computed };
    });
    if (d.status !== DocStatus.DRAFT) {
      if (d.type !== DocType.INVOICE) return `${d.reference} modifié.`;
      return correctInvoice(ctx, d.id, { customerId: input.partyId, date, dueDate, lines: result.computed.lines, totals: result.totals });
    }
    const remise = result.totals.discount + result.computed.lines.reduce((s, l) => s + l.quantity * l.unitPrice * (l.discount / 100), 0);
    const direct = d.type === DocType.INVOICE && ctx.can("sales", "validate") && ctx.withinApprovalLimit(result.totals.total);
    if (remise > 0 && !direct) {
      await maybeCreateApprovalRequest({ companyId, documentType: "REMISE", documentId: d.id, requesterId: userId, agencyId: d.agencyId, amount: Math.round(remise * 100) / 100 });
    }
    return `${d.reference} modifié.`;
  }

  const o = await purchaseDraft(ctx, id);
  const supplier = await prisma.supplier.findFirst({ where: { id: input.partyId, companyId, OR: [{ isActive: true }, { id: o.supplierId }] } });
  if (!supplier) throw new Error("Fournisseur introuvable ou inactif.");
  const lines = input.lines.map((l) => ({ itemId: l.itemId, quantity: decimal(l.quantity), unitPrice: decimal(l.unitPrice) }));
  for (const l of lines) {
    if (!l.itemId) throw new Error("Choisissez l'article de chaque ligne.");
    if (!(l.quantity > 0)) throw new Error("Quantité invalide.");
    if (!(l.unitPrice >= 0)) throw new Error("Prix invalide.");
  }
  if (o.status !== PurchaseStatus.DRAFT) {
    return correctPurchaseOrder(ctx, o.id, { supplierId: supplier.id, date, expectedAt: toDate(input.dueDate), lines });
  }
  const total = lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0);
  await prisma.$transaction(async (tx) => {
    await assertPurchaseLines(tx, companyId, lines);
    const locked = await tx.purchaseOrder.updateMany({
      where: { id: o.id, status: PurchaseStatus.DRAFT },
      data: { supplierId: supplier.id, orderDate: date, expectedAt: toDate(input.dueDate), total },
    });
    if (!locked.count) throw new Error("Cette commande vient d'être envoyée.");
    await tx.purchaseOrderLine.deleteMany({ where: { orderId: o.id } });
    await tx.purchaseOrderLine.createMany({ data: lines.map((l) => ({ ...l, orderId: o.id })) });
    await dropApprovals(tx, companyId, o.id);
    await logAudit({ companyId, userId, agencyId: o.agencyId, action: "update", entity: "purchase_order", entityId: o.id, detail: `Commande brouillon ${o.reference} modifiée — ${total} FCFA HT` }, tx);
  });
  await maybeCreateApprovalRequest({ companyId, documentType: "COMMANDE_ACHAT", documentId: o.id, requesterId: userId, agencyId: o.agencyId, amount: total });
  return `Commande ${o.reference} modifiée.`;
}
