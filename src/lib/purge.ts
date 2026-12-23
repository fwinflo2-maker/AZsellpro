// Suppression sans trace visible, réservée à l'administrateur principal.
//
// Ne concerne QUE les pièces qui n'ont rien produit : devis, commandes clients,
// bons de livraison (la validation ne touche ni stock ni comptabilité), factures
// et avoirs en brouillon, commandes fournisseurs sans réception ni facture.
// Une pièce qui a mouvementé le stock, la caisse ou la comptabilité est refusée.
// Un devis, même validé et déjà transformé, se supprime : la commande ou la
// facture qui en est issue est conservée, seulement détachée.
//
// Le journal d'audit reste en ajout seul (chaînage des empreintes) : la
// suppression y est notée sous `PRINCIPAL_AUDIT_ENTITY`, et `visibleAudit` masque
// cette ligne ainsi que tout l'historique de la pièce côté entreprise.

import { DocStatus, DocType, PurchaseStatus, type Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { PRINCIPAL_AUDIT_ENTITY, PURGE_AUDIT_ACTION } from "@/lib/principal-admin";
import { ensureSalesRepTables } from "@/lib/sales-reps";
import { copyCounterLinks } from "@/lib/counter-buyers";
import { scopeAgencyIds, type SessionContext } from "@/lib/session";

export const canPurge = (ctx: SessionContext) => ctx.isPrincipal || ctx.godMode;

export type PurgeKind = "sale" | "purchase";

export interface PurgeRow {
  kind: PurgeKind;
  id: string;
  reference: string;
  label: string;
  tiers: string;
  date: Date;
  total: number;
  status: string;
  /** Raison pour laquelle la pièce ne peut pas être supprimée. */
  blocked: string | null;
  /** Pièces qui en découlent et doivent être cochées en même temps. */
  linked: string | null;
}

const FREE_TYPES: DocType[] = [DocType.QUOTE, DocType.ORDER, DocType.DELIVERY];
const FREE_PURCHASE: PurchaseStatus[] = [PurchaseStatus.DRAFT, PurchaseStatus.ORDERED, PurchaseStatus.CANCELLED];

const TYPE_LABEL: Record<DocType, string> = {
  QUOTE: "Devis", ORDER: "Commandes clients", DELIVERY: "Bons de livraison", INVOICE: "Factures en brouillon", CREDIT_NOTE: "Avoirs en brouillon",
};
const STATUS_LABEL: Record<string, string> = {
  DRAFT: "Brouillon", VALIDATED: "Validé", PARTIALLY_PAID: "Partiellement réglé", PAID: "Réglé", CANCELLED: "Annulé",
  ORDERED: "Envoyée", PARTIALLY_RECEIVED: "Reçue en partie", RECEIVED: "Reçue", INVOICED: "Facturée",
};

export async function listPurgeable(ctx: SessionContext): Promise<PurgeRow[]> {
  const companyId = ctx.companyId!;
  const agencyId = { in: scopeAgencyIds(ctx) };
  const include = { customer: { select: { name: true } }, _count: { select: { payments: true } } };
  const byType = (where: Prisma.SalesDocumentWhereInput) =>
    prisma.salesDocument.findMany({ where: { companyId, agencyId, ...where }, include, orderBy: { createdAt: "desc" }, take: 500 });
  const [groups, orders] = await Promise.all([
    Promise.all([
      byType({ type: DocType.QUOTE }),
      byType({ type: DocType.ORDER }),
      byType({ type: DocType.DELIVERY }),
      byType({ type: DocType.INVOICE, status: DocStatus.DRAFT }),
      byType({ type: DocType.CREDIT_NOTE, status: DocStatus.DRAFT }),
    ]),
    prisma.purchaseOrder.findMany({
      where: { companyId, agencyId },
      include: { supplier: { select: { name: true } }, lines: { select: { received: true } } },
      orderBy: { createdAt: "desc" },
      take: 500,
    }),
  ]);
  const docs = groups.flat();
  const listed = new Map(docs.map((d) => [d.id, d]));
  const children = docs.length
    ? await prisma.salesDocument.findMany({
        where: { companyId, parentId: { in: docs.map((d) => d.id) } },
        select: { id: true, parentId: true, reference: true },
      })
    : [];
  const childrenOf = new Map<string, typeof children>();
  for (const c of children) childrenOf.set(c.parentId!, [...(childrenOf.get(c.parentId!) ?? []), c]);

  const inspect = (id: string, seen: Set<string>): { blocked: string | null; linked: string[] } => {
    seen.add(id);
    if (listed.get(id)!._count.payments) return { blocked: "Un règlement y est rattaché", linked: [] };
    const linked: string[] = [];
    if (listed.get(id)!.type === DocType.QUOTE) return { blocked: null, linked };
    for (const c of childrenOf.get(id) ?? []) {
      if (seen.has(c.id)) continue;
      if (!listed.has(c.id)) return { blocked: `Déjà facturé ou validé : ${c.reference}`, linked: [] };
      const sub = inspect(c.id, seen);
      if (sub.blocked) return { blocked: `${c.reference} : ${sub.blocked}`, linked: [] };
      linked.push(c.reference, ...sub.linked);
    }
    return { blocked: null, linked };
  };

  return [
    ...docs.map((d): PurgeRow => {
      const { blocked, linked } = inspect(d.id, new Set());
      return {
        kind: "sale", id: d.id, reference: d.reference, label: TYPE_LABEL[d.type], tiers: d.customer.name,
        date: d.issueDate, total: Number(d.total), status: STATUS_LABEL[d.status] ?? d.status,
        blocked, linked: linked.length ? linked.join(", ") : null,
      };
    }),
    ...orders.map((o): PurgeRow => ({
      kind: "purchase", id: o.id, reference: o.reference, label: "Commandes fournisseurs", tiers: o.supplier.name,
      date: o.orderDate, total: Number(o.total), status: STATUS_LABEL[o.status] ?? o.status,
      blocked: !FREE_PURCHASE.includes(o.status) || o.lines.some((l) => Number(l.received) !== 0) ? "Déjà réceptionnée ou facturée" : null,
      linked: null,
    })),
  ];
}

type Tx = Prisma.TransactionClient;

async function eraseSurroundings(tx: Tx, companyId: string, id: string, reference: string) {
  await tx.approvalDecision.deleteMany({ where: { request: { companyId, documentId: id } } });
  await tx.approvalRequest.deleteMany({ where: { companyId, documentId: id } });
  // Espace après la référence : « BC-12 » ne doit pas emporter « BC-123 ».
  await tx.notification.deleteMany({
    where: { companyId, OR: [{ title: { contains: `${reference} ` } }, { title: { endsWith: reference } }] },
  });
}

async function purgeSale(ctx: SessionContext, id: string): Promise<string> {
  const companyId = ctx.companyId!;
  // La vendeuse et l'acheteur venaient du devis : ses suites les gardent.
  const quote = await prisma.salesDocument.findFirst({
    where: { id, companyId, type: DocType.QUOTE, agencyId: { in: scopeAgencyIds(ctx) } },
    select: { id: true },
  });
  if (quote) {
    const children = await prisma.salesDocument.findMany({ where: { companyId, parentId: id }, select: { id: true } });
    for (const child of children) await copyCounterLinks(companyId, id, child.id);
  }
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM sales_documents WHERE id = ${id} FOR UPDATE`;
    const d = await tx.salesDocument.findFirst({
      where: { id, companyId, agencyId: { in: scopeAgencyIds(ctx) } },
      include: { _count: { select: { payments: true } } },
    });
    if (!d) throw new Error("Document introuvable.");
    if (!FREE_TYPES.includes(d.type) && d.status !== DocStatus.DRAFT) {
      throw new Error(`${d.reference} est validé en comptabilité : il se corrige par un avoir.`);
    }
    const [children, entries, movements, allocations] = await Promise.all([
      tx.salesDocument.findMany({ where: { companyId, parentId: id }, select: { reference: true } }),
      tx.journalEntry.count({ where: { companyId, sourceId: id } }),
      tx.stockMovement.count({ where: { companyId, reference: d.reference } }),
      tx.$queryRaw<{ id: string }[]>`SELECT id FROM advance_allocations WHERE company_id = ${companyId} AND document_id = ${id} LIMIT 1`,
    ]);
    if (d.type === DocType.QUOTE) await tx.salesDocument.updateMany({ where: { companyId, parentId: id }, data: { parentId: null } });
    else if (children.length) throw new Error(`${d.reference} : supprimez d'abord ${children.map((c) => c.reference).join(", ")}, qui en découle.`);
    if (d._count.payments || entries || movements || allocations.length) {
      throw new Error(`${d.reference} a déjà un règlement, une écriture ou un mouvement de stock : suppression refusée.`);
    }

    await eraseSurroundings(tx, companyId, id, d.reference);
    await tx.$executeRaw`DELETE FROM sales_rep_documents WHERE document_id = ${id}`;
    await tx.$executeRaw`DELETE FROM counter_buyer_documents WHERE document_id = ${id}`;
    await tx.documentLine.deleteMany({ where: { documentId: id } });
    await tx.salesDocument.delete({ where: { id } });
    await logAudit({ companyId, userId: ctx.dbUser?.id ?? null, action: PURGE_AUDIT_ACTION, entity: PRINCIPAL_AUDIT_ENTITY, entityId: id, detail: d.reference }, tx);
    return d.reference;
  });
}

async function purgePurchase(ctx: SessionContext, id: string): Promise<string> {
  const companyId = ctx.companyId!;
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM purchase_orders WHERE id = ${id} FOR UPDATE`;
    const o = await tx.purchaseOrder.findFirst({
      where: { id, companyId, agencyId: { in: scopeAgencyIds(ctx) } },
      include: { lines: true },
    });
    if (!o) throw new Error("Commande introuvable.");
    const [entries, movements] = await Promise.all([
      tx.journalEntry.count({ where: { companyId, sourceId: id } }),
      tx.stockMovement.count({ where: { companyId, reference: o.reference } }),
    ]);
    if (!FREE_PURCHASE.includes(o.status) || o.lines.some((l) => Number(l.received) !== 0) || entries || movements) {
      throw new Error(`${o.reference} a déjà été réceptionnée ou facturée : suppression refusée.`);
    }

    await eraseSurroundings(tx, companyId, id, o.reference);
    await tx.purchaseOrderLine.deleteMany({ where: { orderId: id } });
    await tx.purchaseOrder.delete({ where: { id } });
    await logAudit({ companyId, userId: ctx.dbUser?.id ?? null, action: PURGE_AUDIT_ACTION, entity: PRINCIPAL_AUDIT_ENTITY, entityId: id, detail: o.reference }, tx);
    return o.reference;
  });
}

/** Supprime les pièces choisies. Plusieurs passes : une pièce fille libère sa pièce d'origine. */
export async function purgeRecords(ctx: SessionContext, targets: { kind: PurgeKind; id: string }[]) {
  if (!canPurge(ctx) || !ctx.companyId) throw new Error("Réservé à l'administrateur principal.");
  await ensureSalesRepTables();
  const done: string[] = [];
  let remaining = targets.slice(0, 500);
  let errors: string[] = [];
  while (remaining.length) {
    const failed: typeof remaining = [];
    errors = [];
    for (const t of remaining) {
      try {
        done.push(await (t.kind === "purchase" ? purgePurchase(ctx, t.id) : purgeSale(ctx, t.id)));
      } catch (e) {
        failed.push(t);
        errors.push(e instanceof Error ? e.message : "Suppression impossible.");
      }
    }
    if (failed.length === remaining.length) break;
    remaining = failed;
  }
  return { done, errors };
}
