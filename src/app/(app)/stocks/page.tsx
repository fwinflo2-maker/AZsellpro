import { redirect } from "next/navigation";
import { connection } from "next/server";
import { InventoryStatus } from "@prisma/client";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { listTransfers, TRANSFER_STATUS_LABEL } from "@/lib/transfers";
import { listItems } from "@/lib/sales";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { StocksClient } from "./stocks-client";

export const instant = false;

const INV_STATUS_LABEL: Record<string, string> = {
  DRAFT: "Brouillon",
  COUNTED: "Compté",
  VALIDATED: "Validé",
  CANCELLED: "Annulé",
};

const MOVEMENT_REASON_LABEL: Record<string, string> = {
  sale: "Vente",
  purchase: "Achat",
  purchase_return: "Retour fournisseur",
  credit_note: "Avoir client",
  transfer: "Transfert",
  inventory: "Inventaire",
  adjustment: "Ajustement",
  initial: "Stock initial",
};

export default async function StocksPage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("stock", "view")) redirect("/dashboard");

  const agencyIds = scopeAgencyIds(ctx);
  const [levels, transfers, items, agencies, movements, openInventory, lastInventory] = await Promise.all([
    prisma.stockLevel.findMany({
      where: { agencyId: { in: agencyIds } },
      include: { item: true, agency: true },
      orderBy: { item: { name: "asc" } },
    }),
    listTransfers(ctx.companyId!, agencyIds, 100),
    listItems(ctx.companyId!),
    // Source : agences du périmètre ; destination : toutes les agences actives.
    Promise.all([
      prisma.agency.findMany({ where: { id: { in: agencyIds }, isActive: true }, select: { id: true, name: true, code: true }, orderBy: { code: "asc" } }),
      prisma.agency.findMany({ where: { companyId: ctx.companyId!, isActive: true }, select: { id: true, name: true, code: true }, orderBy: { code: "asc" } }),
    ]),
    prisma.stockMovement.findMany({
      where: { agencyId: { in: agencyIds } },
      include: { item: { select: { sku: true, name: true } } },
      orderBy: { createdAt: "desc" },
      take: 40,
    }),
    prisma.stockInventory.findFirst({
      where: {
        companyId: ctx.companyId!,
        agencyId: { in: agencyIds },
        status: { in: [InventoryStatus.DRAFT, InventoryStatus.COUNTED] },
      },
      include: { agency: { select: { code: true } } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.stockInventory.findFirst({
      where: { companyId: ctx.companyId!, agencyId: { in: agencyIds }, status: InventoryStatus.VALIDATED },
      orderBy: { validatedAt: "desc" },
      select: { reference: true, validatedAt: true },
    }),
  ]);
  const [myAgencies, allAgencies] = agencies;

  const agencyCodeById = new Map(allAgencies.map((a) => [a.id, a.code]));

  const canSeeCost = ctx.hasSpecial("VOIR_PRIX_ACHAT") || ctx.hasSpecial("VOIR_MARGES");

  const serializeLevel = (l: Prisma.StockLevelGetPayload<{ include: { item: true; agency: true } }>) => ({
    id: l.id,
    itemId: l.itemId,
    agencyId: l.agencyId,
    item: l.item.name,
    sku: l.item.sku,
    agency: l.agency.name,
    agencyCode: l.agency.code,
    quantity: Number(l.quantity),
    minStock: Number(l.item.minStock),
    salePrice: Number(l.item.salePrice),
    purchasePrice: canSeeCost ? Number(l.item.purchasePrice) : 0,
  });

  const serializeTransfer = (t: Prisma.StockTransferGetPayload<{ include: { lines: true; source: true; target: true } }>) => ({
    id: t.id,
    reference: t.reference,
    status: t.status,
    statusLabel: TRANSFER_STATUS_LABEL[t.status],
    source: t.source.name,
    sourceCode: t.source.code,
    target: t.target.name,
    targetCode: t.target.code,
    sourceId: t.sourceId,
    targetId: t.targetId,
    note: t.note,
    requestedBy: t.requestedById,
    lines: t.lines.map((l) => ({
      id: l.id,
      itemId: l.itemId,
      item: items.find((i) => i.id === l.itemId)?.name ?? l.itemId,
      quantity: Number(l.quantity),
      received: Number(l.received),
    })),
  });

  return (
    <StocksClient
      levels={levels.map(serializeLevel)}
      transfers={transfers.map(serializeTransfer)}
      items={items.map((i) => ({
        id: i.id,
        name: `${i.sku} · ${i.name}`,
        rawName: i.name,
        sku: i.sku,
        barcode: i.barcode,
        categoryName: i.category?.name ?? "",
        type: i.type === "SERVICE" ? "SERVICE" : "PRODUCT",
        purchasePrice: canSeeCost ? Number(i.purchasePrice) : 0,
        salePrice: Number(i.salePrice),
        minStock: Number(i.minStock),
      }))}
      agencies={allAgencies}
      stockAgencies={myAgencies}
      sourceAgencies={myAgencies}
      defaultAgencyId={ctx.agency?.id ?? myAgencies[0]?.id ?? ""}
      canChooseAgency={ctx.profile.scope === "all"}
      canCreate={ctx.can("stock", "create")}
      canValidate={ctx.can("stock", "validate")}
      canEdit={ctx.can("stock", "edit")}
      canCancel={ctx.can("stock", "cancel")}
      canSeeCost={canSeeCost}
      myAgencyIds={agencyIds}
      movements={movements.map((m) => ({
        id: m.id,
        date: m.createdAt.toISOString(),
        item: m.item.name,
        sku: m.item.sku,
        agencyCode: agencyCodeById.get(m.agencyId) ?? "—",
        direction: m.direction,
        quantity: Number(m.quantity),
        reason: m.reason ?? "",
        reasonLabel: MOVEMENT_REASON_LABEL[m.reason ?? ""] ?? (m.reason ?? "—"),
        reference: m.reference,
      }))}
      nextInventory={
        openInventory
          ? {
              reference: openInventory.reference,
              agencyCode: openInventory.agency.code,
              statusLabel: INV_STATUS_LABEL[openInventory.status] ?? openInventory.status,
              createdAt: openInventory.createdAt.toISOString(),
            }
          : lastInventory?.validatedAt
            ? {
                reference: lastInventory.reference,
                agencyCode: "",
                statusLabel: "Dernier validé",
                createdAt: lastInventory.validatedAt.toISOString(),
              }
            : null
      }
    />
  );
}
