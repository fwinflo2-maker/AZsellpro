import { redirect } from "next/navigation";
import { connection } from "next/server";
import type { InventoryStatus as InvStatus } from "@prisma/client";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { getInventory, getInventoryProgress, listInventories } from "@/lib/inventory";
import { categoryPaths, listCategories } from "@/lib/categories";
import { prisma } from "@/lib/prisma";
import { dateFr } from "@/lib/format";
import { canSeeCost } from "../stocks/data";
import { InventairesClient } from "./inventaires-client";

export const instant = false;

const STATUS_LABEL: Record<InvStatus, string> = {
  DRAFT: "À compter",
  COUNTED: "Comptage en cours",
  VALIDATED: "Validé",
  CANCELLED: "Annulé",
};

export default async function InventairesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("stock", "view")) redirect("/espace");

  const params = await searchParams;
  const sel = (Array.isArray(params.id) ? params.id[0] : params.id) ?? null;
  const cost = canSeeCost(ctx);

  const agencyIds = scopeAgencyIds(ctx);
  const [inventories, agencies, detail, categories, company] = await Promise.all([
    listInventories(ctx.companyId!, agencyIds, 60),
    prisma.agency.findMany({
      where: { id: { in: agencyIds }, isActive: true },
      select: { id: true, code: true, name: true },
      orderBy: { code: "asc" },
    }),
    sel ? getInventory(ctx.companyId!, agencyIds, sel) : Promise.resolve(null),
    listCategories(ctx.companyId!),
    prisma.company.findUnique({ where: { id: ctx.companyId! }, select: { name: true } }),
  ]);

  const open = detail && (detail.status === "DRAFT" || detail.status === "COUNTED");
  const [progress, addable] = await Promise.all([
    detail ? getInventoryProgress(ctx.companyId!, detail.id) : Promise.resolve(new Set<string>()),
    open
      ? prisma.item.findMany({
          where: { companyId: ctx.companyId!, isActive: true, type: "PRODUCT", id: { notIn: detail!.lines.map((l) => l.itemId) } },
          select: { id: true, sku: true, name: true, barcode: true },
          orderBy: { name: "asc" },
          take: 3000,
        })
      : Promise.resolve([]),
  ]);
  const paths = categoryPaths(categories);

  return (
    <InventairesClient
      key={detail?.id ?? "list"}
      companyName={company?.name ?? ""}
      inventories={inventories.map((i) => ({
        id: i.id,
        reference: i.reference,
        status: i.status,
        statusLabel: STATUS_LABEL[i.status],
        agency: i.agency.code,
        note: i.note,
        lines: i._count.lines,
        createdAt: dateFr(i.createdAt),
        validatedAt: i.validatedAt ? dateFr(i.validatedAt) : null,
      }))}
      detail={detail ? {
        id: detail.id,
        reference: detail.reference,
        status: detail.status,
        statusLabel: STATUS_LABEL[detail.status],
        agency: `${detail.agency.code} — ${detail.agency.name}`,
        note: detail.note,
        createdAt: dateFr(detail.createdAt),
        validatedAt: detail.validatedAt ? dateFr(detail.validatedAt) : null,
        lines: detail.lines
          .map((l) => ({
            id: l.id,
            sku: l.item.sku,
            name: l.item.name,
            barcode: l.item.barcode,
            category: l.item.category?.name ?? "Sans catégorie",
            cost: cost ? Number(l.item.purchasePrice) : 0,
            theoretical: Number(l.theoreticalQty),
            counted: Number(l.countedQty),
            isCounted: progress.has(l.id),
          }))
          .sort((a, b) => a.category.localeCompare(b.category, "fr") || a.name.localeCompare(b.name, "fr")),
      } : null}
      addable={addable.map((i) => ({ id: i.id, label: `${i.sku} · ${i.name}`, barcode: i.barcode }))}
      categories={categories.map((c) => ({ id: c.id, label: paths.get(c.id) ?? c.name })).sort((a, b) => a.label.localeCompare(b.label, "fr"))}
      agencies={agencies}
      defaultAgencyId={ctx.agency?.id ?? agencies[0]?.id ?? ""}
      showCost={cost}
      canCreate={ctx.can("stock", "create")}
      canEdit={ctx.can("stock", "edit")}
      canValidate={ctx.can("stock", "validate")}
      canCancel={ctx.can("stock", "cancel")}
    />
  );
}
