import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { listTransfers, TRANSFER_STATUS_LABEL } from "@/lib/transfers";
import { isCashier } from "@/lib/classic-home";
import { loadAgencies, loadItems } from "../stocks/data";
import { TransfertsWindow } from "./transferts-window";

export const instant = false;

export default async function TransfertsPage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("stock", "view")) redirect("/espace");

  const agencyIds = scopeAgencyIds(ctx);
  const [transfers, items, agencies] = await Promise.all([
    listTransfers(ctx.companyId!, agencyIds, 100),
    loadItems(ctx),
    loadAgencies(ctx),
  ]);
  const itemName = new Map(items.map((i) => [i.id, i.rawName]));

  return (
    <TransfertsWindow
      transfers={transfers.map((t) => ({
        id: t.id,
        reference: t.reference,
        status: t.status,
        statusLabel: TRANSFER_STATUS_LABEL[t.status],
        source: t.source.name,
        target: t.target.name,
        sourceId: t.sourceId,
        targetId: t.targetId,
        note: t.note,
        date: t.createdAt.toISOString(),
        lines: t.lines.map((l) => ({ id: l.id, item: itemName.get(l.itemId) ?? l.itemId, quantity: Number(l.quantity), received: Number(l.received) })),
      }))}
      items={items.filter((i) => i.type === "PRODUCT")}
      sourceAgencies={agencies.mine}
      allAgencies={agencies.all}
      defaultAgencyId={ctx.agency?.id ?? agencies.mine[0]?.id ?? ""}
      myAgencyIds={agencyIds}
      canCreate={ctx.can("stock", "create") || isCashier(ctx)}
      canReceive={ctx.can("stock", "edit") || isCashier(ctx)}
      direct={isCashier(ctx)}
      canValidate={ctx.can("stock", "validate")}
      canEdit={ctx.can("stock", "edit")}
      canCancel={ctx.can("stock", "cancel")}
    />
  );
}
