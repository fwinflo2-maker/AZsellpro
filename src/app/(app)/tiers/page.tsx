import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext } from "@/lib/session";
import { listTiers } from "@/lib/tiers";
import { TiersClient } from "./tiers-client";

export const instant = false;

export default async function TiersPage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  const canView = ctx.can("tiers", "view") || ctx.can("sales", "view") || ctx.can("purchases", "view");
  if (!canView) redirect("/dashboard");

  const { customers, suppliers } = await listTiers(ctx.companyId!);
  const canCreate = ctx.can("tiers", "create") || ctx.can("sales", "create") || ctx.can("purchases", "create");
  const canEdit = ctx.can("tiers", "edit") || ctx.can("sales", "edit") || ctx.can("purchases", "edit");

  return (
    <TiersClient
      customers={customers.map((c) => ({
        id: c.id, code: c.code, name: c.name, type: c.type,
        phone: c.phone, email: c.email, address: c.address,
        creditLimit: Number(c.creditLimit), paymentTermsDays: c.paymentTermsDays,
        isActive: c.isActive, docs: c._count.documents, payments: c._count.payments,
      }))}
      suppliers={suppliers.map((s) => ({
        id: s.id, code: s.code, name: s.name,
        phone: s.phone, email: s.email, address: s.address,
        paymentTermsDays: s.paymentTermsDays, isActive: s.isActive,
        invoices: s._count.supplierInvoices, orders: s._count.purchaseOrders, payments: s._count.payments,
      }))}
      canCreate={canCreate}
      canEdit={canEdit}
    />
  );
}
