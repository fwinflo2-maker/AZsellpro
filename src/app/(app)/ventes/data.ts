// Chargement serveur commun aux fenêtres Ventes.

import { redirect } from "next/navigation";
import { getCentimesRate } from "@/lib/centimes";
import { connection } from "next/server";
import { DocType, type Prisma } from "@prisma/client";
import { getSessionContext, scopeAgencyIds, type SessionContext } from "@/lib/session";
import { listSalesDocuments, listCustomers, listItems, getDefaultVatRate, getItemTaxRates } from "@/lib/sales";
import { prisma } from "@/lib/prisma";
import type { SalesDoc } from "./types";
import { ensureCounterCustomer, isCounterCustomer } from "@/lib/sales";

const STATUS_LABEL: Record<string, string> = {
  DRAFT: "Brouillon", VALIDATED: "Validée", PARTIALLY_PAID: "Partielle", PAID: "Payée", CANCELLED: "Annulée",
};
export const TYPE_LABEL: Record<DocType, string> = {
  QUOTE: "Devis", ORDER: "Commande", DELIVERY: "Livraison", INVOICE: "Facture", CREDIT_NOTE: "Avoir",
};

export async function requireSales(): Promise<SessionContext> {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("sales", "view")) redirect("/espace");
  return ctx;
}

type DocPayload = Prisma.SalesDocumentGetPayload<{
  include: {
    customer: true;
    agency: true;
    lines: { select: { itemId: true; description: true; quantity: true; unitPrice: true; discount: true; taxRate: true } };
  };
}>;

function serialize(doc: DocPayload): SalesDoc {
  return {
    id: doc.id,
    reference: doc.reference,
    type: doc.type,
    typeLabel: TYPE_LABEL[doc.type],
    customer: doc.customer.name,
    customerId: doc.customerId,
    date: doc.issueDate.toISOString().slice(0, 10),
    dueDate: doc.dueDate ? doc.dueDate.toISOString().slice(0, 10) : "—",
    total: Number(doc.total),
    paid: Number(doc.paidAmount),
    status: STATUS_LABEL[doc.status] ?? doc.status,
    statusKey: doc.status,
    agency: doc.agency.name,
    agencyId: doc.agencyId,
    agencyCode: doc.agency.code,
    lineItems: doc.lines.map((l) => ({
      itemId: l.itemId,
      description: l.description,
      quantity: Number(l.quantity),
      unitPrice: Number(l.unitPrice),
      discount: Number(l.discount),
      taxRate: Number(l.taxRate),
    })),
    parentId: doc.parentId,
  };
}

/** Documents du périmètre (agence courante si l'utilisateur est rattaché à une agence). */
export async function loadDocs(ctx: SessionContext): Promise<SalesDoc[]> {
  const docs = await listSalesDocuments(ctx.companyId!, { agencyIds: scopeAgencyIds(ctx), take: 250 });
  // Vente au comptoir : le nom de l'acheteur remplace « Client comptoir » dans les listes.
  const { documentBuyerMap } = await import("@/lib/counter-buyers");
  const buyers = await documentBuyerMap(docs.map((d) => d.id));
  const list = docs.map((d) => {
    const row = serialize(d);
    const buyer = buyers.get(d.id);
    return buyer ? { ...row, customer: `${buyer.name} (comptoir)` } : row;
  });
  return ctx.agency ? list.filter((d) => d.agencyId === ctx.agency!.id) : list;
}

export async function loadDocFormData(ctx: SessionContext) {
  await ensureCounterCustomer(ctx.companyId!);
  const { listCounterBuyers } = await import("@/lib/counter-buyers");
  const counterBuyers = await listCounterBuyers(ctx.companyId!);
  const [customers, items, vatRate, agencies, itemTax] = await Promise.all([
    listCustomers(ctx.companyId!),
    listItems(ctx.companyId!),
    getDefaultVatRate(ctx.companyId!),
    ctx.agencyIds.length
      ? prisma.agency.findMany({ where: { id: { in: ctx.agencyIds } }, select: { id: true, name: true, code: true }, orderBy: { code: "asc" } })
      : Promise.resolve([]),
    getItemTaxRates(ctx.companyId!),
  ]);
  return {
    customers: [...customers]
      .sort((a, b) => Number(isCounterCustomer(b)) - Number(isCounterCustomer(a)))
      .map((c) => ({ id: c.id, name: c.name, code: c.code, isCounter: isCounterCustomer(c) })),
    counterBuyers: counterBuyers.map((b) => ({ id: b.id, name: b.name, phone: b.phone })),
    items: items.map((i) => ({ id: i.id, name: i.name, sku: i.sku, salePrice: Number(i.salePrice), taxRate: itemTax.get(i.id) ?? null })),
    vatRate,
    centimesRate: await getCentimesRate(ctx.companyId!),
    agencies,
    defaultAgencyId: ctx.agency?.id ?? agencies[0]?.id ?? "",
    canChooseAgency: ctx.profile.scope === "all",
  };
}
