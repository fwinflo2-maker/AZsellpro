import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { listPurchaseOrders, listSupplierInvoices, listSuppliers } from "@/lib/purchases";
import { listItems } from "@/lib/sales";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { AchatsClient } from "./achats-client";

export const instant = false;

export default async function AchatsPage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("purchases", "view")) redirect("/dashboard");

  const agencyIds = scopeAgencyIds(ctx);
  const [orders, invoices, suppliers, items] = await Promise.all([
    listPurchaseOrders(ctx.companyId!, { agencyIds, take: 100 }),
    listSupplierInvoices(ctx.companyId!, { agencyIds, take: 100 }),
    listSuppliers(ctx.companyId!),
    listItems(ctx.companyId!),
  ]);

  const agencies = ctx.agencyIds.length
    ? await prisma.agency.findMany({ where: { id: { in: ctx.agencyIds } }, select: { id: true, name: true, code: true }, orderBy: { code: "asc" } })
    : [];

  const itemName = new Map(items.map((i) => [i.id, `${i.sku} · ${i.name}`]));

  const serializeOrder = (o: Prisma.PurchaseOrderGetPayload<{ include: { supplier: true; lines: true } }>) => ({
    id: o.id,
    reference: o.reference,
    supplier: o.supplier.name,
    supplierId: o.supplierId,
    date: o.orderDate.toISOString().slice(0, 10),
    expected: o.expectedAt ? o.expectedAt.toISOString().slice(0, 10) : "—",
    total: Number(o.total),
    status: o.status,
    agencyId: o.agencyId,
    lines: o.lines.map((l) => ({
      id: l.id,
      item: itemName.get(l.itemId) ?? l.itemId,
      quantity: Number(l.quantity),
      received: Number(l.received),
      unitPrice: Number(l.unitPrice),
    })),
  });

  const serializeInvoice = (i: Prisma.SupplierInvoiceGetPayload<{ include: { supplier: true; payments: true } }>) => ({
    id: i.id,
    reference: i.reference,
    supplier: i.supplier.name,
    date: i.invoiceDate.toISOString().slice(0, 10),
    dueDate: i.dueDate ? i.dueDate.toISOString().slice(0, 10) : "—",
    total: Number(i.total),
    paid: Number(i.paidAmount),
    status: i.status,
    agencyId: i.agencyId,
  });

  return (
    <AchatsClient
      orders={orders.map(serializeOrder)}
      invoices={invoices.map(serializeInvoice)}
      suppliers={suppliers.map((s) => ({ id: s.id, name: s.name, code: s.code }))}
      items={items.map((i) => ({ id: i.id, name: `${i.sku} · ${i.name}`, purchasePrice: Number(i.purchasePrice) }))}
      agencies={agencies}
      defaultAgencyId={ctx.agency?.id ?? agencies[0]?.id ?? ""}
      canChooseAgency={ctx.profile.scope === "all"}
      canCreate={ctx.can("purchases", "create")}
      canEdit={ctx.can("purchases", "edit")}
      canValidate={ctx.can("purchases", "validate")}
    />
  );
}
