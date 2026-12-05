import { prisma } from "@/lib/prisma";
import { nextReference } from "@/lib/refs";
import { logAudit } from "@/lib/audit";

export interface TiersContext {
  companyId: string;
  userId?: string | null;
}

export interface TiersInput {
  kind: "customer" | "supplier";
  code?: string;
  name: string;
  type?: string; // CUSTOMER | PROSPECT (clients)
  phone?: string;
  email?: string;
  address?: string;
  creditLimit?: number;
  paymentTermsDays?: number;
}

export async function listTiers(companyId: string) {
  const [customers, suppliers] = await Promise.all([
    prisma.customer.findMany({
      where: { companyId },
      include: { _count: { select: { documents: true, payments: true } } },
      orderBy: { name: "asc" },
    }),
    prisma.supplier.findMany({
      where: { companyId },
      include: { _count: { select: { supplierInvoices: true, payments: true, purchaseOrders: true } } },
      orderBy: { name: "asc" },
    }),
  ]);
  return { customers, suppliers };
}

export async function upsertTiers(ctx: TiersContext, input: TiersInput, id?: string) {
  const name = input.name.trim();
  if (!name) throw new Error("Nom obligatoire.");
  let code = (input.code ?? "").trim().toUpperCase();

  if (input.kind === "customer") {
    if (id) {
      const existing = await prisma.customer.findFirst({
        where: { id, companyId: ctx.companyId },
        select: { id: true, code: true },
      });
      if (!existing) throw new Error("Client introuvable.");
      if (!code) code = existing.code;
    } else if (!code) {
      code = await nextReference(prisma, ctx.companyId, "CLI", null, "{prefix}-{number:4}");
    }

    const data = {
      code,
      name,
      type: input.type ?? "CUSTOMER",
      phone: input.phone ?? null,
      email: input.email ?? null,
      address: input.address ?? null,
      creditLimit: input.creditLimit ?? 0,
      paymentTermsDays: input.paymentTermsDays ?? 30,
    };
    const row = id
      ? await prisma.customer.update({ where: { id }, data })
      : await prisma.customer.create({ data: { ...data, companyId: ctx.companyId } });
    await audit(ctx, "customer", row.id, id ? `Fiche client ${code} modifiée` : `Fiche client ${code} créée`);
    return row;
  }

  if (id) {
    const existing = await prisma.supplier.findFirst({
      where: { id, companyId: ctx.companyId },
      select: { id: true, code: true },
    });
    if (!existing) throw new Error("Fournisseur introuvable.");
    if (!code) code = existing.code;
  } else if (!code) {
    code = await nextReference(prisma, ctx.companyId, "FRN", null, "{prefix}-{number:4}");
  }

  const data = {
    code,
    name,
    phone: input.phone ?? null,
    email: input.email ?? null,
    address: input.address ?? null,
    paymentTermsDays: input.paymentTermsDays ?? 30,
  };
  const row = id
    ? await prisma.supplier.update({ where: { id }, data })
    : await prisma.supplier.create({ data: { ...data, companyId: ctx.companyId } });
  await audit(ctx, "supplier", row.id, id ? `Fiche fournisseur ${code} modifiée` : `Fiche fournisseur ${code} créée`);
  return row;
}

export async function setTiersActive(ctx: TiersContext, kind: "customer" | "supplier", id: string, isActive: boolean) {
  if (kind === "customer") {
    const existing = await prisma.customer.findFirst({ where: { id, companyId: ctx.companyId }, select: { id: true, code: true } });
    if (!existing) throw new Error("Client introuvable.");
    const row = await prisma.customer.update({ where: { id: existing.id }, data: { isActive } });
    await audit(ctx, "customer", existing.id, `Client ${row.code} ${isActive ? "réactivé" : "désactivé"}`);
    return row;
  }
  const existing = await prisma.supplier.findFirst({ where: { id, companyId: ctx.companyId }, select: { id: true, code: true } });
  if (!existing) throw new Error("Fournisseur introuvable.");
  const row = await prisma.supplier.update({ where: { id: existing.id }, data: { isActive } });
  await audit(ctx, "supplier", existing.id, `Fournisseur ${row.code} ${isActive ? "réactivé" : "désactivé"}`);
  return row;
}

async function audit(ctx: TiersContext, entity: string, entityId: string, detail: string) {
  await logAudit({
    companyId: ctx.companyId,
    userId: ctx.userId ?? null,
    action: "update",
    entity,
    entityId,
    detail,
  });
}
