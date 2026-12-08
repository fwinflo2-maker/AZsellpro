// Suppression des fiches et brouillons. Règle unique : on supprime ce qui n'a
// jamais servi ; ce qui a un historique est archivé, ou la suppression est
// refusée. Les pièces validées ne se suppriment jamais (avoir ou extourne).

import { DocStatus, PurchaseStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { postJournalEntry } from "@/lib/accounting";
import { OHADA_STANDARD } from "@/lib/ohada-plan";
import { ensureSalesRepTables } from "@/lib/sales-reps";
import { COUNTER_CUSTOMER_CODE } from "@/lib/sales";

export type RemovalKind = "item" | "customer" | "supplier" | "agency" | "account" | "taxRate" | "currency" | "fixedAsset" | "salesDraft" | "purchaseDraft";

export interface RemovalScope { companyId: string; agencyIds: string[]; userId?: string | null }

const any = (counts: number[]) => counts.some((n) => n > 0);
const notFound = () => new Error("Élément introuvable.");

async function trace(s: RemovalScope, entity: string, entityId: string, detail: string) {
  await logAudit({ companyId: s.companyId, userId: s.userId ?? null, agencyId: null, action: "delete", entity, entityId, detail });
}

const REMOVERS: Record<RemovalKind, (s: RemovalScope, id: string) => Promise<string>> = {
  async item(s, id) {
    const item = await prisma.item.findFirst({ where: { id, companyId: s.companyId } });
    if (!item) throw notFound();
    const used = any(await Promise.all([
      prisma.stockMovement.count({ where: { itemId: id } }),
      prisma.documentLine.count({ where: { itemId: id } }),
      prisma.purchaseOrderLine.count({ where: { itemId: id } }),
      prisma.stockTransferLine.count({ where: { itemId: id } }),
      prisma.stockInventoryLine.count({ where: { itemId: id } }),
      prisma.stockLevel.count({ where: { itemId: id, quantity: { not: 0 } } }),
    ]));
    if (used) await prisma.item.update({ where: { id }, data: { isActive: false } });
    else await prisma.$transaction([prisma.stockLevel.deleteMany({ where: { itemId: id } }), prisma.item.delete({ where: { id } })]);
    await trace(s, "item", id, `Article ${item.sku} ${used ? "archivé" : "supprimé"}`);
    return used ? `${item.name} a un historique : il est retiré des listes.` : `${item.name} supprimé.`;
  },

  async customer(s, id) {
    const c = await prisma.customer.findFirst({ where: { id, companyId: s.companyId } });
    if (!c) throw notFound();
    if (c.code === COUNTER_CUSTOMER_CODE) throw new Error("Le client comptoir est nécessaire aux ventes : il ne se supprime pas.");
    const used = any(await Promise.all([
      prisma.salesDocument.count({ where: { customerId: id } }),
      prisma.customerPayment.count({ where: { customerId: id } }),
      prisma.journalEntry.count({ where: { companyId: s.companyId, sourceType: "opening_customer", sourceId: id } }),
    ]));
    if (used) await prisma.customer.update({ where: { id }, data: { isActive: false } });
    else await prisma.customer.delete({ where: { id } });
    await trace(s, "customer", id, `Client ${c.code} ${used ? "archivé" : "supprimé"}`);
    return used ? `${c.name} a un historique : la fiche est désactivée.` : `${c.name} supprimé.`;
  },

  async supplier(s, id) {
    const f = await prisma.supplier.findFirst({ where: { id, companyId: s.companyId } });
    if (!f) throw notFound();
    const used = any(await Promise.all([
      prisma.purchaseOrder.count({ where: { supplierId: id } }),
      prisma.supplierInvoice.count({ where: { supplierId: id } }),
      prisma.supplierPayment.count({ where: { supplierId: id } }),
      prisma.journalEntry.count({ where: { companyId: s.companyId, sourceType: "opening_supplier", sourceId: id } }),
    ]));
    if (used) await prisma.supplier.update({ where: { id }, data: { isActive: false } });
    else await prisma.supplier.delete({ where: { id } });
    await trace(s, "supplier", id, `Fournisseur ${f.code} ${used ? "archivé" : "supprimé"}`);
    return used ? `${f.name} a un historique : la fiche est désactivée.` : `${f.name} supprimé.`;
  },

  async agency(s, id) {
    const a = await prisma.agency.findFirst({ where: { id, companyId: s.companyId } });
    if (!a) throw notFound();
    const used = any(await Promise.all([
      prisma.salesDocument.count({ where: { agencyId: id } }),
      prisma.purchaseOrder.count({ where: { agencyId: id } }),
      prisma.supplierInvoice.count({ where: { agencyId: id } }),
      prisma.stockMovement.count({ where: { agencyId: id } }),
      prisma.journalEntryLine.count({ where: { agencyId: id } }),
      prisma.cashSession.count({ where: { register: { agencyId: id } } }),
      prisma.bankAccount.count({ where: { agencyId: id } }),
      prisma.userAgency.count({ where: { agencyId: id } }),
      prisma.stockTransfer.count({ where: { OR: [{ sourceId: id }, { targetId: id }] } }),
      prisma.stockInventory.count({ where: { agencyId: id } }),
      prisma.agency.count({ where: { parentId: id } }),
    ]));
    const refusal = new Error("Cette agence a des utilisateurs ou de l'historique : désactivez-la plutôt.");
    if (used) throw refusal;
    if ((await prisma.agency.count({ where: { companyId: s.companyId } })) <= 1) throw new Error("L'entreprise doit garder au moins une agence.");
    await prisma.$transaction([
      prisma.cashRegister.deleteMany({ where: { agencyId: id } }),
      prisma.stockLevel.deleteMany({ where: { agencyId: id } }),
      prisma.agency.delete({ where: { id } }),
    ]).catch(() => { throw refusal; });
    await trace(s, "agency", id, `Agence ${a.code} supprimée`);
    return `Agence ${a.name} supprimée.`;
  },

  async account(s, id) {
    const a = await prisma.account.findFirst({ where: { id, companyId: s.companyId } });
    if (!a) throw notFound();
    if (OHADA_STANDARD.some(([code]) => code === a.code)) throw new Error("Compte du plan SYSCOHADA officiel : il ne se supprime pas.");
    const settings = await prisma.companySetting.findMany({
      where: { companyId: s.companyId, OR: [{ key: { startsWith: "account." } }, { key: { startsWith: "aux." } }] },
      select: { value: true },
    });
    const used = any(await Promise.all([
      prisma.journalEntryLine.count({ where: { accountId: id } }),
      prisma.account.count({ where: { parentId: id } }),
      prisma.budgetLine.count({ where: { accountId: id } }),
    ])) || settings.some((x) => x.value === a.code);
    if (used) throw new Error("Ce compte porte des écritures, des sous-comptes ou un paramétrage : suppression impossible.");
    await prisma.account.delete({ where: { id } });
    await trace(s, "account", id, `Compte ${a.code} supprimé`);
    return `Compte ${a.code} supprimé.`;
  },

  async taxRate(s, id) {
    const t = await prisma.taxRate.findFirst({ where: { id, companyId: s.companyId } });
    if (!t) throw notFound();
    if (t.code === "TVA") throw new Error("La TVA principale se modifie mais ne se supprime pas.");
    const used = (await prisma.item.count({ where: { companyId: s.companyId, taxRateId: id } })) > 0;
    if (used) await prisma.taxRate.update({ where: { id }, data: { isActive: false } });
    else await prisma.taxRate.delete({ where: { id } });
    await trace(s, "tax_rate", id, `Taxe ${t.code} ${used ? "désactivée" : "supprimée"}`);
    return used ? `Taxe ${t.code} utilisée par des articles : elle est désactivée.` : `Taxe ${t.code} supprimée.`;
  },

  async currency(s, id) {
    const c = await prisma.currency.findFirst({ where: { id, companyId: s.companyId } });
    if (!c) throw notFound();
    if (c.code === "XAF" || c.code === "XOF") throw new Error("La devise de tenue des comptes ne se supprime pas.");
    await prisma.currency.delete({ where: { id } });
    await trace(s, "currency", id, `Devise ${c.code} supprimée`);
    return `Devise ${c.code} supprimée.`;
  },

  async fixedAsset(s, id) {
    const asset = await prisma.fixedAsset.findFirst({ where: { id, companyId: s.companyId }, include: { _count: { select: { depreciations: true } } } });
    if (!asset) throw notFound();
    if (asset._count.depreciations > 0) throw new Error("Des amortissements sont déjà passés : désactivez la fiche plutôt.");
    const entry = await prisma.journalEntry.findFirst({
      where: { companyId: s.companyId, sourceType: "manual", sourceId: id },
      include: { lines: { include: { account: { select: { code: true } } } } },
    });
    await prisma.$transaction(async (tx) => {
      // Contre-passation de l'acquisition.
      if (entry) {
        await postJournalEntry(tx, {
          companyId: s.companyId, journalCode: "OD", reference: asset.code,
          label: `Annulation acquisition ${asset.label} (${asset.code})`,
          sourceType: "manual", sourceId: id, agencyId: asset.agencyId, createdById: s.userId ?? null,
          lines: entry.lines.map((l) => ({ accountCode: l.account.code, debit: Number(l.credit), credit: Number(l.debit), agencyId: l.agencyId })),
        });
      }
      await tx.fixedAsset.delete({ where: { id } });
    });
    await trace(s, "fixed_asset", id, `Immobilisation ${asset.code} supprimée`);
    return `Immobilisation ${asset.code} supprimée, acquisition contre-passée.`;
  },

  async salesDraft(s, id) {
    const d = await prisma.salesDocument.findFirst({
      where: { id, companyId: s.companyId, agencyId: { in: s.agencyIds } },
      include: { _count: { select: { payments: true } } },
    });
    if (!d) throw notFound();
    if (d.status !== DocStatus.DRAFT || d._count.payments > 0) throw new Error("Seul un brouillon se supprime ; un document validé se corrige par un avoir.");
    if (await prisma.salesDocument.count({ where: { parentId: id } })) throw new Error("Un autre document découle de celui-ci.");
    await ensureSalesRepTables();
    await prisma.$transaction(async (tx) => {
      await tx.approvalDecision.deleteMany({ where: { request: { companyId: s.companyId, documentId: id } } });
      await tx.approvalRequest.deleteMany({ where: { companyId: s.companyId, documentId: id } });
      await tx.$executeRaw`DELETE FROM sales_rep_documents WHERE document_id = ${id}`;
      await tx.$executeRaw`DELETE FROM counter_buyer_documents WHERE document_id = ${id}`;
      await tx.documentLine.deleteMany({ where: { documentId: id } });
      await tx.salesDocument.delete({ where: { id } });
    });
    await trace(s, "sales_document", id, `Brouillon ${d.reference} supprimé`);
    return `Brouillon ${d.reference} supprimé.`;
  },

  async purchaseDraft(s, id) {
    const o = await prisma.purchaseOrder.findFirst({ where: { id, companyId: s.companyId, agencyId: { in: s.agencyIds } } });
    if (!o) throw notFound();
    if (o.status !== PurchaseStatus.DRAFT) throw new Error("Seule une commande en brouillon se supprime.");
    await prisma.$transaction([
      prisma.purchaseOrderLine.deleteMany({ where: { orderId: id } }),
      prisma.purchaseOrder.delete({ where: { id } }),
    ]);
    await trace(s, "purchase_order", id, `Commande brouillon ${o.reference} supprimée`);
    return `Commande ${o.reference} supprimée.`;
  },
};

export async function removeRecord(scope: RemovalScope, kind: RemovalKind, id: string): Promise<string> {
  const remover = REMOVERS[kind];
  if (!remover) throw new Error("Suppression non prise en charge.");
  return remover(scope, id);
}
