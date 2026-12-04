import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { listInventories, getInventory } from "@/lib/inventory";
import type { InventoryStatus as InvStatus } from "@prisma/client";

const STATUS_LABEL: Record<InvStatus, string> = {
  DRAFT: "Brouillon",
  COUNTED: "Compté",
  VALIDATED: "Validé",
  CANCELLED: "Annulé",
};
import { prisma } from "@/lib/prisma";
import { dateFr } from "@/lib/format";
import { InventairesClient } from "./inventaires-client";

export const instant = false;

export default async function InventairesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("stock", "view")) redirect("/espace");

  const params = await searchParams;
  const sel = (Array.isArray(params.id) ? params.id[0] : params.id) ?? null;

  const agencyIds = scopeAgencyIds(ctx);
  const [inventories, agencies, detail] = await Promise.all([
    listInventories(ctx.companyId!, agencyIds, 60),
    prisma.agency.findMany({
      where: { id: { in: ctx.agencyIds }, isActive: true },
      select: { id: true, code: true, name: true },
      orderBy: { code: "asc" },
    }),
    sel ? getInventory(ctx.companyId!, agencyIds, sel) : Promise.resolve(null),
  ]);

  return (
    <InventairesClient
      inventories={inventories.map((i) => ({
        id: i.id,
        reference: i.reference,
        status: i.status,
        statusLabel: STATUS_LABEL[i.status],
        agency: i.agency.code,
        note: i.note,
        lines: i._count.lines,
        createdAt: dateFr(i.createdAt),
      }))}
      detail={detail ? {
        id: detail.id,
        reference: detail.reference,
        status: detail.status,
        statusLabel: STATUS_LABEL[detail.status],
        agency: detail.agency.code,
        note: detail.note,
        validatedAt: detail.validatedAt ? dateFr(detail.validatedAt) : null,
        lines: detail.lines.map((l) => ({
          id: l.id,
          sku: l.item.sku,
          name: l.item.name,
          theoretical: Number(l.theoreticalQty),
          counted: Number(l.countedQty),
        })),
      } : null}
      agencies={agencies}
      defaultAgencyId={ctx.agency?.id ?? agencies[0]?.id ?? ""}
      canCreate={ctx.can("stock", "create")}
      canEdit={ctx.can("stock", "edit")}
      canValidate={ctx.can("stock", "validate")}
      canCancel={ctx.can("stock", "cancel")}
    />
  );
}
