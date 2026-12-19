import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { canSeeCost, loadAgencies, loadItems } from "./data";
import { MOVEMENT_REASON_LABEL } from "./types";
import { documentRef, partiesByReference } from "@/lib/movement-party";
import { StockWindow } from "./stock-window";

export const instant = false;

export default async function StocksPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // Anciens liens (?vue=transferts / ?vue=prix) → fenêtres dédiées.
  const vue = (await searchParams).vue;
  if (vue === "transferts") redirect("/transferts");
  if (vue === "prix") redirect("/prix");
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("stock", "view")) redirect("/espace");

  const agencyIds = scopeAgencyIds(ctx);
  const cost = canSeeCost(ctx);
  const [levels, items, agencies, movements, activeTransfers] = await Promise.all([
    prisma.stockLevel.findMany({ where: { agencyId: { in: agencyIds } }, select: { itemId: true, agencyId: true, quantity: true } }),
    loadItems(ctx),
    loadAgencies(ctx),
    prisma.stockMovement.findMany({
      where: { agencyId: { in: agencyIds } },
      include: { item: { select: { sku: true, name: true } } },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
    prisma.stockTransfer.count({
      where: { companyId: ctx.companyId!, status: { notIn: ["RECEIVED", "CANCELLED"] }, OR: [{ sourceId: { in: agencyIds } }, { targetId: { in: agencyIds } }] },
    }),
  ]);
  const codeById = new Map(agencies.all.map((a) => [a.id, a.code]));
  const parties = await partiesByReference(ctx.companyId!, movements.map((m) => m.reference));

  return (
    <StockWindow
      items={items.filter((i) => i.type === "PRODUCT")}
      levels={levels.map((l) => ({ itemId: l.itemId, agencyId: l.agencyId, quantity: Number(l.quantity) }))}
      agencies={agencies.mine}
      canEdit={ctx.can("stock", "edit")}
      canCreate={ctx.can("stock", "create")}
      canSeeCost={cost}
      activeTransfers={activeTransfers}
      movements={movements.map((m) => ({
        id: m.id,
        date: m.createdAt.toISOString(),
        item: m.item.name,
        sku: m.item.sku,
        agencyCode: codeById.get(m.agencyId) ?? "—",
        direction: m.direction,
        quantity: Number(m.quantity),
        reason: m.reason ?? "",
        reasonLabel: MOVEMENT_REASON_LABEL[m.reason ?? ""] ?? (m.reason ?? "—"),
        reference: m.reference,
        party: parties.get(documentRef(m.reference)) ?? null,
      }))}
    />
  );
}
