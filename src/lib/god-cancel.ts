// Annulation / suppression de pièces validées (administrateurs et mode God).
// Le stock et la comptabilité sont contre-passés (jamais effacés) et chaque
// opération est tracée au journal d'audit.

import { DocStatus, DocType, PurchaseStatus, type Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { assertCheckNotDeposited } from "@/lib/check-deposits";
import { syncPaymentBank } from "@/lib/bank-payments";
import { logAudit } from "@/lib/audit";
import { postJournalEntry } from "@/lib/accounting";
import { getCertification } from "@/lib/sfec";
import { advanceUsed, linkAdvanceBuyer } from "@/lib/advances";
import { ensureSalesRepTables } from "@/lib/sales-reps";
import { canEditValidated, moveStock } from "@/lib/admin-invoice-edit";
import { partyKey } from "@/lib/cash-accounts";
import { adjustClosedSession, posted, receiptMovement, supplierMovement } from "@/lib/admin-corrections";
import { scopeAgencyIds, type SessionContext } from "@/lib/session";

type Tx = Prisma.TransactionClient;

const round = (n: number) => Math.round(n * 100) / 100;

/** Toute suppression d'une opération enregistrée : administrateur (secondaire compris), avec contre-passation. */
function adminGuard(ctx: SessionContext) {
  if (!canEditValidated(ctx)) throw new Error("Seul l'administrateur peut supprimer une opération enregistrée.");
}
const scope = (ctx: SessionContext) => ({ companyId: ctx.companyId!, agencyId: { in: scopeAgencyIds(ctx) } });

/** Passe l'écriture inverse de tout ce qui est comptabilisé pour une pièce, à sa date. */
async function reverse(tx: Tx, p: { companyId: string; agencyId: string; userId: string | null; sourceType: string; sourceId: string; reference: string | null; label: string }) {
  const { net, last } = await posted(tx, p.companyId, p.sourceType, p.sourceId);
  const lines = [...net].filter(([, v]) => Math.abs(v) >= 0.005)
    .map(([accountCode, v]) => ({ accountCode, debit: v < 0 ? round(-v) : 0, credit: v > 0 ? round(v) : 0, agencyId: p.agencyId }));
  if (!last || !lines.length) return;
  await postJournalEntry(tx, {
    companyId: p.companyId, agencyId: p.agencyId, createdById: p.userId, sourceType: p.sourceType, sourceId: p.sourceId,
    reference: p.reference, journalCode: last.journal.code, entryDate: last.entryDate, label: p.label.slice(0, 190), lines,
  });
}

// ─── Documents de vente ──────────────────────────────────────────────────────

export async function cancelSalesDocument(ctx: SessionContext, id: string, motif = ctx.godMode ? "Mode God" : "Administrateur"): Promise<string> {
  adminGuard(ctx);
  const companyId = ctx.companyId!;
  const userId = ctx.dbUser?.id ?? null;
  const d = await prisma.salesDocument.findFirst({ where: { id, ...scope(ctx) } });
  if (!d) throw new Error("Document introuvable.");
  if (d.status === DocStatus.CANCELLED) throw new Error("Document déjà annulé.");
  if (d.type === DocType.CREDIT_NOTE) throw new Error("Un avoir ne s'annule pas.");
  if ((await getCertification(companyId, id))?.status === "certified") throw new Error("Facture certifiée SFEC : elle ne s'annule que par un avoir.");
  if (await prisma.salesDocument.count({ where: { parentId: id, status: { not: DocStatus.CANCELLED } } })) {
    throw new Error("Annulez d'abord le document qui découle de celui-ci (facture, livraison ou avoir).");
  }
  await ensureSalesRepTables();
  const received = (await prisma.customerPayment.findMany({ where: { companyId, documentId: id, amount: { gt: 0 } }, select: { id: true } })).map((p) => p.id);

  await prisma.$transaction(async (tx) => {
    const locked = await tx.salesDocument.updateMany({
      where: { id, status: d.status, paidAmount: d.paidAmount },
      data: { status: DocStatus.CANCELLED, paidAmount: 0 },
    });
    if (!locked.count) throw new Error("Ce document vient d'être modifié : rouvrez-le.");

    if (d.type === DocType.INVOICE && d.status !== DocStatus.DRAFT) {
      await moveStock(tx, { companyId, agencyId: d.agencyId, reference: d.reference, date: d.issueDate, oldDate: d.issueDate, lines: [], userId });
      await reverse(tx, { companyId, agencyId: d.agencyId, userId, sourceType: "invoice", sourceId: id, reference: d.reference, label: `Annulation ${d.reference}` });
      // Les avances imputées redeviennent disponibles.
      await tx.$executeRaw`DELETE FROM advance_allocations WHERE company_id = ${companyId} AND document_id = ${id}`;
    }
    // L'argent encaissé n'est pas perdu : il devient une avance du client.
    await tx.customerPayment.updateMany({ where: { id: { in: received } }, data: { documentId: null } });

    await logAudit({
      companyId, userId, agencyId: d.agencyId, action: "delete", entity: "sales_document", entityId: id,
      detail: `${motif} : ${d.reference} annulé — ${Number(d.total)} FCFA`,
    }, tx);
  }, { timeout: 30_000 });

  // Comptoir : les avances ainsi créées restent rattachées à leur acheteur.
  const buyers = await prisma.$queryRaw<{ buyer_id: string }[]>`
    SELECT buyer_id FROM counter_buyer_documents WHERE company_id = ${companyId} AND document_id = ${id}`;
  if (buyers[0]) for (const p of received) await linkAdvanceBuyer(companyId, p, buyers[0].buyer_id);
  return `${d.reference} annulé.${Number(d.paidAmount) > 0 ? " Le montant encaissé est devenu une avance du client : supprimez le règlement s'il n'a jamais été reçu." : ""}`;
}

// ─── Avoirs validés ──────────────────────────────────────────────────────────

/** Annule un avoir validé : marchandise ressortie, écriture contre-passée, imputation retirée de la facture. */
export async function removeCreditNote(ctx: SessionContext, id: string, { visible = false } = {}): Promise<string> {
  adminGuard(ctx);
  const companyId = ctx.companyId!;
  const userId = ctx.dbUser?.id ?? null;
  const d = await prisma.salesDocument.findFirst({ where: { id, type: DocType.CREDIT_NOTE, ...scope(ctx) } });
  if (!d) throw new Error("Avoir introuvable.");
  if (d.status === DocStatus.DRAFT || d.status === DocStatus.CANCELLED) throw new Error(`${d.reference} n'est pas un avoir validé.`);
  if ((await getCertification(companyId, id))?.status === "certified") throw new Error(`${d.reference} est certifié SFEC : il ne s'annule pas.`);
  if (Number(d.paidAmount) > 0 || (await prisma.customerPayment.count({ where: { companyId, documentId: id } }))) {
    throw new Error(`${d.reference} a déjà été remboursé : il ne s'annule pas.`);
  }

  await prisma.$transaction(async (tx) => {
    // Verrou : ni remboursé ni modifié depuis sa lecture.
    const locked = await tx.salesDocument.updateMany({
      where: { id, status: d.status, paidAmount: d.paidAmount },
      data: { status: DocStatus.CANCELLED },
    });
    if (!locked.count) throw new Error("Cet avoir vient d'être modifié : rouvrez-le.");

    const returns = await tx.stockMovement.findMany({
      where: { companyId, agencyId: d.agencyId, reference: d.reference, reason: "credit_note", direction: "IN" },
    });
    for (const m of returns) {
      const taken = await tx.stockLevel.updateMany({
        where: { agencyId: d.agencyId, itemId: m.itemId, quantity: { gte: m.quantity } },
        data: { quantity: { decrement: m.quantity } },
      });
      if (!taken.count) {
        const item = await tx.item.findUnique({ where: { id: m.itemId }, select: { name: true } });
        throw new Error(`Stock insuffisant pour ${item?.name ?? "un article"} : la marchandise retournée est déjà ressortie.`);
      }
      await tx.stockMovement.create({
        data: { companyId, agencyId: d.agencyId, itemId: m.itemId, direction: "OUT", quantity: m.quantity, unitCost: m.unitCost, reason: "credit_note", reference: d.reference, createdById: userId, createdAt: m.createdAt },
      });
    }

    const applied = await tx.customerPayment.findMany({ where: { companyId, method: "avoir", reference: d.reference, customerId: d.customerId } });
    for (const p of applied) {
      await tx.customerPayment.delete({ where: { id: p.id } });
      if (!p.documentId) continue;
      const invoice = await tx.salesDocument.findUniqueOrThrow({ where: { id: p.documentId } });
      const paid = Math.max(0, round(Number(invoice.paidAmount) - Number(p.amount)));
      await tx.salesDocument.update({ where: { id: invoice.id }, data: { paidAmount: paid, status: paid > 0.005 ? DocStatus.PARTIALLY_PAID : DocStatus.VALIDATED } });
    }

    await reverse(tx, { companyId, agencyId: d.agencyId, userId, sourceType: "credit_note", sourceId: id, reference: d.reference, label: `Annulation avoir ${d.reference}` });
    await logAudit({
      companyId, userId: visible ? null : userId, agencyId: d.agencyId, action: "delete", entity: "sales_document", entityId: id,
      detail: `Avoir ${d.reference} annulé — ${Number(d.total)} FCFA`,
    }, tx);
  }, { timeout: 30_000 });
  return d.reference;
}

// ─── Règlements ──────────────────────────────────────────────────────────────

/** `visible` : la ligne d'audit reste au journal de l'entreprise, sans nom de compte (`visibleAudit` masque l'administrateur principal). */
export async function removeCustomerPayment(ctx: SessionContext, id: string, { visible = false } = {}): Promise<string> {
  adminGuard(ctx);
  const companyId = ctx.companyId!;
  const userId = ctx.dbUser?.id ?? null;
  const p = await prisma.customerPayment.findFirst({ where: { id, ...scope(ctx) }, include: { customer: true, document: true } });
  if (!p) throw new Error("Règlement introuvable.");
  await ensureSalesRepTables();
  const amount = Number(p.amount);
  if (amount <= 0) throw new Error("Un remboursement client ne se supprime pas.");
  if (p.method === "avoir") throw new Error("Imputation d'un avoir : supprimez l'avoir lui-même.");
  if (!p.documentId && (await advanceUsed(companyId, p.id)) > 0.005) throw new Error("Cette avance a déjà servi : annulez d'abord la facture.");

  await prisma.$transaction(async (tx) => {
    await assertCheckNotDeposited(tx, companyId, p.id);
    if (p.method === "cash") {
      const m = await receiptMovement(tx, p);
      if (!m) throw new Error("Mouvement de caisse de ce règlement introuvable.");
      await tx.cashMovement.delete({ where: { id: m.id } });
      await adjustClosedSession(tx, { companyId, userId }, m.sessionId, -amount);
    }
    const gone = await tx.customerPayment.deleteMany({ where: { id: p.id, amount: p.amount } });
    if (!gone.count) throw new Error("Ce règlement vient d'être modifié : rouvrez-le.");
    await tx.$executeRaw`DELETE FROM advance_buyers WHERE company_id = ${companyId} AND payment_id = ${p.id}`;
    if (p.documentId) {
      const doc = await tx.salesDocument.findUniqueOrThrow({ where: { id: p.documentId } });
      const paid = Math.max(0, round(Number(doc.paidAmount) - amount));
      await tx.salesDocument.update({ where: { id: doc.id }, data: { paidAmount: paid, status: paid > 0.005 ? DocStatus.PARTIALLY_PAID : DocStatus.VALIDATED } });
    }
    await reverse(tx, { companyId, agencyId: p.agencyId, userId, sourceType: "payment", sourceId: p.id, reference: p.reference, label: `Annulation paiement ${p.customer.name}` });
    await syncPaymentBank(tx, { companyId, agencyId: p.agencyId, sourceType: "payment", sourceId: p.id, label: `Règlement ${p.customer.name}`, date: p.paidAt });
    await logAudit({
      companyId, userId: visible ? null : userId, agencyId: p.agencyId, action: "delete", entity: "customer_payment", entityId: p.id,
      detail: `Règlement supprimé — ${amount} FCFA — ${p.customer.name}`,
    }, tx);
  }, { timeout: 30_000 });
  return "Règlement supprimé.";
}

export async function removeSupplierPayment(ctx: SessionContext, id: string, { visible = false } = {}): Promise<string> {
  adminGuard(ctx);
  const companyId = ctx.companyId!;
  const userId = ctx.dbUser?.id ?? null;
  const p = await prisma.supplierPayment.findFirst({ where: { id, ...scope(ctx) }, include: { supplier: true, invoice: true } });
  if (!p) throw new Error("Règlement introuvable.");
  const amount = Number(p.amount);

  await prisma.$transaction(async (tx) => {
    const gone = await tx.supplierPayment.deleteMany({ where: { id: p.id, amount: p.amount } });
    if (!gone.count) throw new Error("Ce paiement vient d'être modifié : rouvrez-le.");
    if (p.method === "cash") {
      const m = await supplierMovement(tx, companyId, p);
      if (m) {
        await tx.cashMovement.delete({ where: { id: m.id } });
        await adjustClosedSession(tx, { companyId, userId }, m.sessionId, amount);
      }
    }
    if (p.invoiceId) {
      const inv = await tx.supplierInvoice.findUniqueOrThrow({ where: { id: p.invoiceId } });
      const paid = Math.max(0, round(Number(inv.paidAmount) - amount));
      await tx.supplierInvoice.update({ where: { id: inv.id }, data: { paidAmount: paid, status: paid > 0.005 ? "PARTIAL" : "UNPAID" } });
    }
    await reverse(tx, { companyId, agencyId: p.agencyId, userId, sourceType: "supplier_payment", sourceId: p.id, reference: p.reference, label: `Annulation paiement fournisseur ${p.supplier.name}` });
    await syncPaymentBank(tx, { companyId, agencyId: p.agencyId, sourceType: "supplier_payment", sourceId: p.id, label: `Paiement ${p.supplier.name}`, date: p.paidAt });
    await logAudit({
      companyId, userId: visible ? null : userId, agencyId: p.agencyId, action: "delete", entity: "supplier_payment", entityId: p.id,
      detail: `Paiement fournisseur supprimé — ${amount} FCFA — ${p.supplier.name}`,
    }, tx);
  }, { timeout: 30_000 });
  return "Paiement fournisseur supprimé.";
}

// ─── Facture fournisseur ─────────────────────────────────────────────────────

export async function removeSupplierInvoice(ctx: SessionContext, id: string): Promise<string> {
  adminGuard(ctx);
  const companyId = ctx.companyId!;
  const userId = ctx.dbUser?.id ?? null;
  const inv = await prisma.supplierInvoice.findFirst({ where: { id, ...scope(ctx) }, include: { _count: { select: { payments: true } } } });
  if (!inv) throw new Error("Facture introuvable.");
  if (inv._count.payments || Number(inv.paidAmount) > 0) throw new Error("Supprimez d'abord les paiements de cette facture.");

  // La facture ne garde pas le lien vers sa commande : on la retrouve par son total reçu.
  const { resolvePurchaseAccounts } = await import("@/lib/purchases");
  const codes = await resolvePurchaseAccounts(prisma, companyId);
  const ht = round((await posted(prisma, companyId, "supplier_invoice", inv.id)).net.get(codes.expenseCode) ?? 0);
  const orders = (await prisma.purchaseOrder.findMany({
    where: { companyId, agencyId: inv.agencyId, supplierId: inv.supplierId, status: PurchaseStatus.INVOICED },
    include: { lines: true },
  })).filter((o) => Math.abs(o.lines.reduce((s, l) => s + Number(l.received || l.quantity) * Number(l.unitPrice), 0) - ht) < 1);
  const order = orders.length === 1 ? orders[0] : null;

  await prisma.$transaction(async (tx) => {
    await reverse(tx, { companyId, agencyId: inv.agencyId, userId, sourceType: "supplier_invoice", sourceId: inv.id, reference: inv.reference, label: `Annulation facture ${inv.reference}` });
    await tx.supplierInvoice.delete({ where: { id: inv.id } });
    if (order) {
      const all = order.lines.every((l) => Number(l.received) >= Number(l.quantity) - 0.0005);
      await tx.purchaseOrder.update({ where: { id: order.id }, data: { status: all ? PurchaseStatus.RECEIVED : PurchaseStatus.PARTIALLY_RECEIVED } });
    }
    await logAudit({
      companyId, userId, agencyId: inv.agencyId, action: "delete", entity: "supplier_invoice", entityId: inv.id,
      detail: `${ctx.godMode ? "Mode God" : "Administrateur"} : facture fournisseur ${inv.reference} supprimée — ${Number(inv.total)} FCFA`,
    }, tx);
  }, { timeout: 30_000 });
  return `Facture ${inv.reference} supprimée.${order ? ` La commande ${order.reference} peut être refacturée.` : " La commande liée reste marquée « facturée »."}`;
}

// ─── Mouvement de caisse manuel ──────────────────────────────────────────────

export async function removeCashMovement(ctx: SessionContext, id: string): Promise<string> {
  adminGuard(ctx);
  const companyId = ctx.companyId!;
  const userId = ctx.dbUser?.id ?? null;
  const m = await prisma.cashMovement.findFirst({
    where: { id, session: { register: { agency: { companyId, id: { in: scopeAgencyIds(ctx) } } } } },
    include: { session: { include: { register: true } } },
  });
  if (!m) throw new Error("Mouvement introuvable.");
  const entry = await posted(prisma, companyId, ["cash_expense", "cash_receipt"], m.id);
  if (!entry.last) throw new Error("Ce mouvement vient d'une autre opération : supprimez le règlement ou annulez le versement.");
  const agencyId = m.session.register.agencyId;

  await prisma.$transaction(async (tx) => {
    await reverse(tx, { companyId, agencyId, userId, sourceType: entry.last!.sourceType!, sourceId: m.id, reference: m.reference, label: `Annulation mouvement de caisse — ${m.reason ?? ""}` });
    await tx.cashMovement.delete({ where: { id: m.id } });
    await tx.companySetting.deleteMany({ where: { companyId, key: partyKey(m.id) } });
    await adjustClosedSession(tx, { companyId, userId }, m.sessionId, m.direction === "OUT" ? Number(m.amount) : -Number(m.amount));
    await logAudit({
      companyId, userId, agencyId, action: "delete", entity: "cash_movement", entityId: m.id,
      detail: `Mouvement supprimé — ${Number(m.amount)} FCFA — ${m.reason ?? ""}`,
    }, tx);
  }, { timeout: 30_000 });
  return "Mouvement de caisse supprimé.";
}
