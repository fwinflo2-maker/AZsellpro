import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { listSalesDocuments, listCustomers, listItems, getDefaultVatRate } from "@/lib/sales";
import { DocType, type Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { VentesClient } from "./ventes-client";

export const instant = false;

const STATUS_LABEL: Record<string, string> = {
  DRAFT: "Brouillon",
  VALIDATED: "Validée",
  PARTIALLY_PAID: "Partielle",
  PAID: "Payée",
  CANCELLED: "Annulée",
};

const TYPE_LABEL: Record<DocType, string> = {
  QUOTE: "Devis",
  ORDER: "Commande",
  DELIVERY: "Livraison",
  INVOICE: "Facture",
  CREDIT_NOTE: "Avoir",
};

function serialize(
  doc: Prisma.SalesDocumentGetPayload<{
    include: {
      customer: true;
      agency: true;
      lines: { select: { itemId: true; description: true; quantity: true; unitPrice: true; discount: true; taxRate: true } };
      _count: { select: { lines: true } };
    };
  }>,
) {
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
    lines: doc._count.lines,
    lineItems: doc.lines.map((l) => ({
      itemId: l.itemId,
      description: l.description,
      quantity: Number(l.quantity),
      unitPrice: Number(l.unitPrice),
      discount: Number(l.discount),
      taxRate: Number(l.taxRate),
    })),
    parentId: doc.parentId,
    createdBy: doc.createdById,
  };
}

export default async function VentesPage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("sales", "view")) redirect("/dashboard");

  const agencyIds = scopeAgencyIds(ctx);
  const [docs, customers, items, vatRate] = await Promise.all([
    listSalesDocuments(ctx.companyId!, { agencyIds, take: 200 }),
    listCustomers(ctx.companyId!),
    listItems(ctx.companyId!),
    getDefaultVatRate(ctx.companyId!),
  ]);

  const agencies = ctx.agencyIds.length
    ? await prisma.agency.findMany({ where: { id: { in: ctx.agencyIds } }, select: { id: true, name: true, code: true }, orderBy: { code: "asc" } })
    : [];

  return (
    <VentesClient
      docs={docs.map(serialize)}
      customers={customers.map((c) => ({ id: c.id, name: c.name, code: c.code }))}
      items={items.map((i) => ({ id: i.id, name: i.name, sku: i.sku, salePrice: Number(i.salePrice) }))}
      agencies={agencies}
      defaultAgencyId={ctx.agency?.id ?? agencies[0]?.id ?? ""}
      canChooseAgency={ctx.profile.scope === "all"}
      canCreate={ctx.can("sales", "create")}
      canValidate={ctx.can("sales", "validate")}
      agencyFilter={ctx.agency?.code ?? null}
      currentUserId={ctx.dbUser?.id ?? null}
      vatRate={vatRate}
    />
  );
}
