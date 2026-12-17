import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { loadAgencies, loadItems } from "../stocks/data";
import { AjustementsWindow } from "./ajustements-window";

export const instant = false;

export default async function AjustementsPage({ searchParams }: { searchParams: Promise<{ article?: string }> }) {
  const { article } = await searchParams;
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("stock", "view")) redirect("/espace");

  const agencyIds = scopeAgencyIds(ctx);
  const [items, agencies, levels, history] = await Promise.all([
    loadItems(ctx),
    loadAgencies(ctx),
    prisma.stockLevel.findMany({ where: { agencyId: { in: agencyIds } }, select: { itemId: true, agencyId: true, quantity: true } }),
    prisma.stockMovement.findMany({
      where: { agencyId: { in: agencyIds }, reason: "adjustment" },
      include: { item: { select: { sku: true, name: true } } },
      orderBy: { createdAt: "desc" },
      take: 30,
    }),
  ]);
  const codeById = new Map(agencies.all.map((a) => [a.id, a.code]));
  // « Toutes agences » : agence qui détient le plus de stock par défaut.
  const stockByAgency = new Map<string, number>();
  for (const l of levels) stockByAgency.set(l.agencyId, (stockByAgency.get(l.agencyId) ?? 0) + Number(l.quantity));
  const busiestAgency = agencies.mine.slice().sort((a, b) => (stockByAgency.get(b.id) ?? 0) - (stockByAgency.get(a.id) ?? 0))[0]?.id;

  return (
    <AjustementsWindow
      items={items.filter((i) => i.type === "PRODUCT")}
      agencies={agencies.mine}
      defaultAgencyId={ctx.agency?.id ?? busiestAgency ?? agencies.mine[0]?.id ?? ""}
      lockedAgency={!!ctx.agency}
      levels={Object.fromEntries(levels.map((l) => [`${l.agencyId}:${l.itemId}`, Number(l.quantity)]))}
      canEdit={ctx.can("stock", "edit")}
      defaultItemId={article && items.some((i) => i.id === article) ? article : ""}
      history={history.map((m) => ({
        id: m.id,
        date: m.createdAt.toISOString(),
        item: m.item.name,
        sku: m.item.sku,
        agencyCode: codeById.get(m.agencyId) ?? "—",
        direction: m.direction,
        quantity: Number(m.quantity),
        reference: m.reference,
      }))}
    />
  );
}
