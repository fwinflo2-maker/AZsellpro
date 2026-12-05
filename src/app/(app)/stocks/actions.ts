"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import {
  createTransfer,
  validateTransfer,
  shipTransfer,
  receiveTransfer,
  cancelTransfer,
} from "@/lib/transfers";
import { adjustStock, upsertCatalogItem, type CatalogItemInput } from "@/lib/inventory";
import { prisma } from "@/lib/prisma";
import { maybeCreateApprovalRequest, assertNoPendingApproval } from "@/lib/approvals";

export interface ActionResult {
  ok: boolean;
  error?: string;
  reference?: string;
  /** true = soumis à un circuit de validation (PROMPT B). */
  pending?: boolean;
}

function ctxScope(ctx: NonNullable<Awaited<ReturnType<typeof getSessionContext>>>, sourceId?: string) {
  const agencyIds = scopeAgencyIds(ctx);
  if (!agencyIds.length) return { error: "Aucune agence dans votre périmètre." as const };
  // Pour les transferts, l'agence « courante » doit être définie (source ou cible).
  const agencyId = sourceId && agencyIds.includes(sourceId) ? sourceId : (ctx.agency?.id ?? agencyIds[0]);
  return { companyId: ctx.companyId!, agencyId, agencyIds, userId: ctx.dbUser?.id ?? null };
}

export async function createTransferAction(input: {
  sourceId?: string;
  targetId: string;
  note?: string;
  lines: { itemId: string; quantity: number }[];
}): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("stock", "create")) return { ok: false, error: "Permission « créer » refusée sur les stocks." };
  const s = ctxScope(ctx, input.sourceId);
  if ("error" in s) return { ok: false, error: s.error };
  try {
    const t = await createTransfer(s, input);
    // PROMPT B : circuit TRANSFERT éventuel — valorisation au coût d'achat.
    const itemIds = [...new Set(input.lines.map((l) => l.itemId))];
    const items = await prisma.item.findMany({ where: { id: { in: itemIds }, companyId: ctx.companyId! }, select: { id: true, purchasePrice: true } });
    const priceOf = new Map(items.map((i) => [i.id, Number(i.purchasePrice)]));
    const amount = input.lines.reduce((sum, l) => sum + l.quantity * (priceOf.get(l.itemId) ?? 0), 0);
    const req = await maybeCreateApprovalRequest({
      companyId: ctx.companyId!, documentType: "TRANSFERT", documentId: t.id,
      requesterId: ctx.dbUser?.id ?? null, agencyId: s.agencyId, amount,
    });
    revalidatePath("/stocks");
    revalidatePath("/validation");
    return { ok: true, reference: t.reference, pending: !!req };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function validateTransferAction(id: string): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("stock", "validate")) return { ok: false, error: "Permission « valider » refusée sur les stocks." };
  const s = ctxScope(ctx);
  if ("error" in s) return { ok: false, error: s.error };
  try {
    await assertNoPendingApproval(ctx.companyId!, "TRANSFERT", id);
    await validateTransfer(s, id);
    revalidatePath("/stocks");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function shipTransferAction(id: string): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("stock", "edit")) return { ok: false, error: "Permission « modifier » refusée sur les stocks." };
  const s = ctxScope(ctx);
  if ("error" in s) return { ok: false, error: s.error };
  try {
    await shipTransfer(s, id);
    revalidatePath("/stocks");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function receiveTransferAction(id: string): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("stock", "edit")) return { ok: false, error: "Permission « modifier » refusée sur les stocks." };
  const s = ctxScope(ctx);
  if ("error" in s) return { ok: false, error: s.error };
  try {
    await receiveTransfer(s, id);
    revalidatePath("/stocks");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function adjustStockAction(input: {
  agencyId?: string;
  itemId: string;
  delta: number;
  reason: string;
}): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("stock", "edit")) return { ok: false, error: "Permission « modifier » refusée sur les stocks." };
  const agencyIds = scopeAgencyIds(ctx);
  if (!agencyIds.length) return { ok: false, error: "Aucune agence dans votre périmètre." };
  const agencyId = input.agencyId && agencyIds.includes(input.agencyId)
    ? input.agencyId
    : (ctx.agency?.id ?? agencyIds[0]);
  try {
    // PROMPT B : circuit AJUSTEMENT_STOCK éventuel — l'ajustement n'est
    // appliqué qu'après approbation (payload rejoué par le moteur).
    const item = await prisma.item.findFirst({
      where: { id: input.itemId, companyId: ctx.companyId! },
      select: { purchasePrice: true, sku: true },
    });
    const amount = Math.abs(input.delta) * Number(item?.purchasePrice ?? 0);
    const req = await maybeCreateApprovalRequest({
      companyId: ctx.companyId!, documentType: "AJUSTEMENT_STOCK", documentId: `adjust:${input.itemId}:${Date.now()}`,
      requesterId: ctx.dbUser?.id ?? null, agencyId, amount,
      payload: { itemId: input.itemId, delta: input.delta, reason: input.reason },
    });
    if (req) {
      revalidatePath("/stocks");
      revalidatePath("/validation");
      return { ok: true, pending: true };
    }
    await adjustStock(
      { companyId: ctx.companyId!, agencyId, userId: ctx.dbUser?.id ?? null },
      { itemId: input.itemId, delta: input.delta, reason: input.reason },
    );
    revalidatePath("/stocks");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function cancelTransferAction(id: string): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("stock", "cancel")) return { ok: false, error: "Permission « annuler » refusée sur les stocks." };
  const s = ctxScope(ctx);
  if ("error" in s) return { ok: false, error: s.error };
  try {
    await cancelTransfer(s, id);
    revalidatePath("/stocks");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function upsertItemAction(
  input: CatalogItemInput & { agencyId?: string },
): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  const perm = input.id ? "edit" : "create";
  if (!ctx.can("stock", perm)) {
    return { ok: false, error: `Permission « ${input.id ? "modifier" : "créer"} » refusée sur les stocks.` };
  }
  const agencyIds = scopeAgencyIds(ctx);
  if (!agencyIds.length) return { ok: false, error: "Aucune agence dans votre périmètre." };
  const agencyId = input.agencyId && agencyIds.includes(input.agencyId)
    ? input.agencyId
    : (ctx.agency?.id ?? agencyIds[0]);
  try {
    const item = await upsertCatalogItem(
      { companyId: ctx.companyId!, agencyId, userId: ctx.dbUser?.id ?? null },
      input,
    );
    revalidatePath("/stocks");
    revalidatePath("/ventes");
    revalidatePath("/achats");
    revalidatePath("/caisses/point-de-vente");
    return { ok: true, reference: item.sku };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}
