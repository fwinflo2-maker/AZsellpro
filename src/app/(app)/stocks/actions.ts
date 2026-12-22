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
import { adjustStock, updateItemPrices, upsertCatalogItem, type CatalogItemInput } from "@/lib/inventory";
import { prisma } from "@/lib/prisma";
import { isCashier } from "@/lib/classic-home";
import { maybeCreateApprovalRequest, assertNoPendingApproval } from "@/lib/approvals";

export interface ActionResult {
  ok: boolean;
  error?: string;
  reference?: string;
  /** true = soumis à un circuit de validation (PROMPT B). */
  pending?: boolean;
}

/** Toutes les fenêtres du domaine Stock lisent les mêmes données. */
function revalidateStock() {
  for (const p of ["/stocks", "/articles", "/transferts", "/prix", "/ajustements"]) revalidatePath(p);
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
  const cashier = isCashier(ctx);
  if (!cashier && !ctx.can("stock", "create")) return { ok: false, error: "Permission « créer » refusée sur les stocks." };
  const s = ctxScope(ctx, input.sourceId);
  if ("error" in s) return { ok: false, error: s.error };
  try {
    const t = await createTransfer(s, input);
    if (cashier) {
      // Sans circuit de validation : la marchandise part aussitôt, la destination la réceptionne.
      try {
        await validateTransfer(s, t.id);
        await shipTransfer(s, t.id);
      } catch (e) {
        await cancelTransfer(s, t.id);
        throw e;
      }
      revalidateStock();
      return { ok: true, reference: t.reference };
    }
    // PROMPT B : circuit TRANSFERT éventuel — valorisation au coût d'achat.
    const itemIds = [...new Set(input.lines.map((l) => l.itemId))];
    const items = await prisma.item.findMany({ where: { id: { in: itemIds }, companyId: ctx.companyId! }, select: { id: true, purchasePrice: true } });
    const priceOf = new Map(items.map((i) => [i.id, Number(i.purchasePrice)]));
    const amount = input.lines.reduce((sum, l) => sum + l.quantity * (priceOf.get(l.itemId) ?? 0), 0);
    const req = await maybeCreateApprovalRequest({
      companyId: ctx.companyId!, documentType: "TRANSFERT", documentId: t.id,
      requesterId: ctx.dbUser?.id ?? null, agencyId: s.agencyId, amount,
    });
    revalidateStock();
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
    revalidateStock();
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
    revalidateStock();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function receiveTransferAction(id: string): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!isCashier(ctx) && !ctx.can("stock", "edit")) return { ok: false, error: "Permission « modifier » refusée sur les stocks." };
  const s = ctxScope(ctx);
  if ("error" in s) return { ok: false, error: s.error };
  try {
    await receiveTransfer(s, id);
    revalidateStock();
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
      revalidateStock();
      revalidatePath("/validation");
      return { ok: true, pending: true };
    }
    await adjustStock(
      { companyId: ctx.companyId!, agencyId, userId: ctx.dbUser?.id ?? null },
      { itemId: input.itemId, delta: input.delta, reason: input.reason },
    );
    revalidateStock();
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
    revalidateStock();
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
    // Sans droit de voir le prix d'achat, le formulaire ne l'affiche pas :
    // on conserve la valeur existante au lieu de l'écraser par 0.
    if (input.id && !(ctx.hasSpecial("VOIR_PRIX_ACHAT") || ctx.hasSpecial("VOIR_MARGES"))) {
      const existing = await prisma.item.findFirst({ where: { id: input.id, companyId: ctx.companyId! }, select: { purchasePrice: true } });
      if (existing) input = { ...input, purchasePrice: Number(existing.purchasePrice) };
    }
    const item = await upsertCatalogItem(
      { companyId: ctx.companyId!, agencyId, userId: ctx.dbUser?.id ?? null },
      input,
    );
    revalidateStock();
    revalidatePath("/ventes");
    revalidatePath("/achats");
    revalidatePath("/caisses/point-de-vente");
    return { ok: true, reference: item.sku };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

/** Mise à jour groupée des prix (fenêtre « Mise à jour des prix »). */
export async function updatePricesAction(changes: { id: string; salePrice: number; purchasePrice?: number }[]): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("stock", "edit")) return { ok: false, error: "Permission « modifier » refusée sur les stocks." };
  const canCost = ctx.hasSpecial("VOIR_PRIX_ACHAT") || ctx.hasSpecial("VOIR_MARGES");
  const clean = changes.filter((c) => c.id && Number(c.salePrice) >= 0 && (c.purchasePrice == null || Number(c.purchasePrice) >= 0));
  if (!clean.length) return { ok: false, error: "Aucun prix modifié." };
  try {
    await updateItemPrices(
      { companyId: ctx.companyId!, agencyId: ctx.agency?.id ?? null, userId: ctx.dbUser?.id ?? null },
      clean.map((c) => ({ id: c.id, salePrice: Number(c.salePrice), purchasePrice: canCost && c.purchasePrice != null ? Number(c.purchasePrice) : undefined })),
    );
    revalidateStock();
    revalidatePath("/ventes");
    revalidatePath("/caisses/point-de-vente");
    return { ok: true, reference: String(clean.length) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}
