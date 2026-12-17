// Factures en double : même client, même acheteur, même agence, même date et
// mêmes lignes. L'original est conservé ; chaque autre exemplaire est supprimé
// (brouillon) ou annulé avec contre-passation du stock et de l'écriture (validé).

import { DocStatus, DocType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { documentBuyerMap } from "@/lib/counter-buyers";
import { cancelSalesDocument, removeCustomerPayment } from "@/lib/god-cancel";
import { discardFailedDraft } from "@/lib/sales";
import { scopeAgencyIds, type SessionContext } from "@/lib/session";

export interface DuplicateInvoice {
  id: string;
  reference: string;
  draft: boolean;
  createdAt: Date;
  paid: number;
  /** Saisie moins d'un quart d'heure après l'original, ou restée en brouillon : double très probable. */
  likely: boolean;
}

export interface DuplicateGroup {
  customer: string;
  date: Date;
  total: number;
  original: DuplicateInvoice;
  copies: DuplicateInvoice[];
}

export async function findDuplicateInvoices(ctx: SessionContext): Promise<DuplicateGroup[]> {
  const companyId = ctx.companyId!;
  const docs = await prisma.salesDocument.findMany({
    where: { companyId, agencyId: { in: scopeAgencyIds(ctx) }, type: DocType.INVOICE, status: { not: DocStatus.CANCELLED } },
    select: {
      id: true, reference: true, status: true, agencyId: true, customerId: true, parentId: true,
      issueDate: true, createdAt: true, total: true, paidAmount: true,
      customer: { select: { name: true } },
      lines: { select: { itemId: true, description: true, quantity: true, unitPrice: true, discount: true } },
    },
    orderBy: [{ createdAt: "asc" }, { reference: "asc" }],
  });
  const buyers = await documentBuyerMap(docs.map((d) => d.id));

  const groups = new Map<string, typeof docs>();
  for (const d of docs) {
    const lines = d.lines
      .map((l) => [l.itemId ?? l.description, Number(l.quantity), Number(l.unitPrice), Number(l.discount)].join("x"))
      .sort().join(";");
    const buyer = buyers.get(d.id)?.name.trim().toLocaleLowerCase("fr") ?? "";
    const key = [d.agencyId, d.customerId, buyer, d.parentId ?? "", d.issueDate.toISOString().slice(0, 10), Number(d.total), lines].join("|");
    groups.set(key, [...(groups.get(key) ?? []), d]);
  }

  const followed = new Set((await prisma.salesDocument.findMany({
    where: { companyId, parentId: { in: docs.map((d) => d.id) }, status: { not: DocStatus.CANCELLED } },
    select: { parentId: true },
  })).map((d) => d.parentId));

  return [...groups.values()].filter((g) => g.length > 1).map((g) => {
    // L'original : celle qui a un avoir ou une suite, sinon la première validée, sinon la première saisie.
    const first = g.find((d) => followed.has(d.id)) ?? g.find((d) => d.status !== DocStatus.DRAFT) ?? g[0];
    const view = (d: (typeof g)[number]): DuplicateInvoice => ({
      id: d.id, reference: d.reference, draft: d.status === DocStatus.DRAFT, createdAt: d.createdAt, paid: Number(d.paidAmount),
      likely: d.status === DocStatus.DRAFT || Math.abs(d.createdAt.getTime() - first.createdAt.getTime()) <= 15 * 60_000,
    });
    const buyer = buyers.get(first.id)?.name;
    return {
      customer: buyer ? `${buyer} (comptoir)` : first.customer.name,
      date: first.issueDate,
      total: Number(first.total),
      original: view(first),
      copies: g.filter((d) => d.id !== first.id).map(view),
    };
  }).sort((a, b) => b.date.getTime() - a.date.getTime());
}

/** Supprime les exemplaires choisis ; seuls des doubles reconnus sont acceptés. */
export async function removeDuplicateInvoices(ctx: SessionContext, ids: string[], removePayments: boolean): Promise<{ done: string[]; errors: string[] }> {
  const companyId = ctx.companyId!;
  const wanted = new Set(ids);
  const copies = (await findDuplicateInvoices(ctx)).flatMap((g) => g.copies).filter((c) => wanted.has(c.id));
  // Droit de l'administrateur vérifié par l'appelant : l'annulation s'applique.
  const admin = { ...ctx, godMode: true };
  const done: string[] = [];
  const errors: string[] = [];

  for (const copy of copies) {
    try {
      if (copy.draft) {
        await prisma.approvalDecision.deleteMany({ where: { request: { companyId, documentId: copy.id } } });
        await prisma.approvalRequest.deleteMany({ where: { companyId, documentId: copy.id } });
        await discardFailedDraft(companyId, copy.id);
        if (await prisma.salesDocument.count({ where: { id: copy.id } })) throw new Error("le brouillon n'a pas pu être supprimé.");
        await logAudit({ companyId, userId: ctx.dbUser?.id ?? null, action: "delete", entity: "sales_document", entityId: copy.id, detail: `Facture en double : brouillon ${copy.reference} supprimé` });
      } else {
        const payments = removePayments
          ? await prisma.customerPayment.findMany({ where: { companyId, documentId: copy.id, amount: { gt: 0 } }, select: { id: true } })
          : [];
        await cancelSalesDocument(admin, copy.id, "Facture en double");
        for (const p of payments) await removeCustomerPayment(admin, p.id);
      }
      done.push(copy.reference);
    } catch (e) {
      errors.push(`${copy.reference} : ${e instanceof Error ? e.message : "erreur"}`);
    }
  }
  return { done, errors };
}
