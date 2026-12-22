// Chargement serveur commun aux fenêtres Achats.

import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext, scopeAgencyIds, type SessionContext } from "@/lib/session";
import { listPurchaseOrders, listSupplierInvoices, listSuppliers } from "@/lib/purchases";
import { listItems } from "@/lib/sales";
import { prisma } from "@/lib/prisma";
import type { Order, SupplierInvoice } from "./types";

/** Session + droit de consultation des achats (sinon redirection). */
export async function requirePurchases(): Promise<SessionContext> {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("purchases", "view")) redirect("/espace");
  return ctx;
}

export async function loadOrders(ctx: SessionContext): Promise<Order[]> {
  const [orders, items] = await Promise.all([
    listPurchaseOrders(ctx.companyId!, { agencyIds: scopeAgencyIds(ctx), take: 150 }),
    listItems(ctx.companyId!),
  ]);
  const itemName = new Map(items.map((i) => [i.id, `${i.sku} · ${i.name}`]));
  const agencies = await prisma.agency.findMany({ where: { companyId: ctx.companyId! }, select: { id: true, name: true } });
  const agencyName = new Map(agencies.map((a) => [a.id, a.name]));
  return orders.map((o) => ({
    id: o.id,
    reference: o.reference,
    supplier: o.supplier.name,
    supplierId: o.supplierId,
    date: o.orderDate.toISOString().slice(0, 10),
    expected: o.expectedAt ? o.expectedAt.toISOString().slice(0, 10) : "—",
    total: Number(o.total),
    status: o.status,
    agency: agencyName.get(o.agencyId) ?? "—",
    lines: o.lines.map((l) => ({
      id: l.id,
      item: itemName.get(l.itemId) ?? l.itemId,
      quantity: Number(l.quantity),
      received: Number(l.received),
      unitPrice: Number(l.unitPrice),
    })),
  }));
}

export async function loadInvoices(ctx: SessionContext): Promise<SupplierInvoice[]> {
  const invoices = await listSupplierInvoices(ctx.companyId!, { agencyIds: scopeAgencyIds(ctx), take: 150 });
  return invoices.map((i) => ({
    id: i.id,
    reference: i.reference,
    supplier: i.supplier.name,
    supplierId: i.supplierId,
    agencyId: i.agencyId,
    date: i.invoiceDate.toISOString().slice(0, 10),
    dueDate: i.dueDate ? i.dueDate.toISOString().slice(0, 10) : "—",
    total: Number(i.total),
    paid: Number(i.paidAmount),
    status: i.status,
  }));
}

export async function loadOrderFormData(ctx: SessionContext) {
  const [suppliers, items, agencies] = await Promise.all([
    listSuppliers(ctx.companyId!),
    listItems(ctx.companyId!),
    ctx.agencyIds.length
      ? prisma.agency.findMany({ where: { id: { in: ctx.agencyIds } }, select: { id: true, name: true, code: true }, orderBy: { code: "asc" } })
      : Promise.resolve([]),
  ]);
  const cost = ctx.hasSpecial("VOIR_PRIX_ACHAT") || ctx.hasSpecial("VOIR_MARGES") || ctx.can("purchases", "create");
  return {
    suppliers: suppliers.filter((s) => s.isActive).map((s) => ({ id: s.id, name: s.name, code: s.code })),
    items: items.filter((i) => i.type !== "SERVICE").map((i) => ({ id: i.id, name: `${i.sku} · ${i.name}`, purchasePrice: cost ? Number(i.purchasePrice) : 0 })),
    agencies,
    defaultAgencyId: ctx.agency?.id ?? agencies[0]?.id ?? "",
    canChooseAgency: ctx.profile.scope === "all",
  };
}
