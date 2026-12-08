"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { parseImportFile, type ImportFormat } from "@/lib/imports";
import {
  addInventoryLine, cancelInventory, createInventory, importInventoryCounts,
  setInventoryCounts, validateInventory,
} from "@/lib/inventory";

export interface ActionResult {
  ok: boolean;
  error?: string;
  id?: string;
  message?: string;
}

type Ctx = NonNullable<Awaited<ReturnType<typeof getSessionContext>>>;

/** Contexte d'une nouvelle saisie : agence choisie si elle est dans le périmètre. */
function newCtx(ctx: Ctx, agencyId?: string | null) {
  const agencyIds = scopeAgencyIds(ctx);
  const aid = agencyId && agencyIds.includes(agencyId) ? agencyId : (ctx.agency?.id ?? agencyIds[0]);
  if (!aid) return null;
  return { companyId: ctx.companyId!, agencyId: aid, userId: ctx.dbUser?.id ?? null };
}

/** Contexte d'un inventaire existant : son agence, si elle est dans le périmètre de l'utilisateur. */
async function invCtx(ctx: Ctx, inventoryId: string) {
  const inv = await prisma.stockInventory.findFirst({
    where: { id: inventoryId, companyId: ctx.companyId!, agencyId: { in: scopeAgencyIds(ctx) } },
    select: { agencyId: true },
  });
  if (!inv) return null;
  return { companyId: ctx.companyId!, agencyId: inv.agencyId, userId: ctx.dbUser?.id ?? null };
}

function fail(e: unknown): ActionResult {
  return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
}

function refresh() {
  revalidatePath("/inventaires");
  revalidatePath("/stocks");
}

export async function createInventoryAction(input: {
  agencyId?: string | null; note?: string; categoryId?: string | null; includeZero?: boolean;
}): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("stock", "create")) return { ok: false, error: "Permission « créer » refusée sur les stocks." };
  const s = newCtx(ctx, input.agencyId);
  if (!s) return { ok: false, error: "Aucune agence dans votre périmètre." };
  try {
    const inv = await createInventory(s, { note: input.note, categoryId: input.categoryId || null, includeZero: input.includeZero });
    refresh();
    return { ok: true, id: inv.id };
  } catch (e) {
    return fail(e);
  }
}

export async function saveCountsAction(input: {
  inventoryId: string;
  counts: { lineId: string; countedQty: number }[];
  uncount?: string[];
}): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("stock", "edit")) return { ok: false, error: "Permission « modifier » refusée sur les stocks." };
  const s = await invCtx(ctx, input.inventoryId);
  if (!s) return { ok: false, error: "Inventaire introuvable." };
  try {
    await setInventoryCounts(s, input.inventoryId, input.counts, input.uncount ?? []);
    revalidatePath("/inventaires");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function addInventoryLineAction(inventoryId: string, itemId: string): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("stock", "edit")) return { ok: false, error: "Permission « modifier » refusée sur les stocks." };
  const s = await invCtx(ctx, inventoryId);
  if (!s) return { ok: false, error: "Inventaire introuvable." };
  try {
    const line = await addInventoryLine(s, inventoryId, itemId);
    revalidatePath("/inventaires");
    return { ok: true, id: line.id };
  } catch (e) {
    return fail(e);
  }
}

export async function importCountsAction(input: {
  inventoryId: string; fileName: string; format: ImportFormat; data: string;
}): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("stock", "edit")) return { ok: false, error: "Permission « modifier » refusée sur les stocks." };
  const s = await invCtx(ctx, input.inventoryId);
  if (!s) return { ok: false, error: "Inventaire introuvable." };
  try {
    const rows = parseImportFile(input.format, input.data, input.fileName);
    const res = await importInventoryCounts(s, input.inventoryId, rows);
    revalidatePath("/inventaires");
    const extra = res.unknown.length
      ? ` ${res.unknown.length} ligne(s) ignorée(s) (article absent de l'inventaire) : ${res.unknown.slice(0, 5).join(", ")}${res.unknown.length > 5 ? "…" : ""}.`
      : "";
    return { ok: true, message: `${res.updated} article(s) mis à jour depuis ${input.fileName}.${extra}` };
  } catch (e) {
    return fail(e);
  }
}

export async function validateInventoryAction(input: {
  inventoryId: string;
  counts: { lineId: string; countedQty: number }[];
  uncounted: "keep" | "zero";
}): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("stock", "validate")) return { ok: false, error: "Permission « valider » refusée sur les stocks." };
  const s = await invCtx(ctx, input.inventoryId);
  if (!s) return { ok: false, error: "Inventaire introuvable." };
  try {
    // La saisie en cours est enregistrée avant la validation (rien n'est perdu).
    if (input.counts.length > 0) {
      if (!ctx.can("stock", "edit")) return { ok: false, error: "Enregistrez d'abord le comptage (permission « modifier »)." };
      await setInventoryCounts(s, input.inventoryId, input.counts);
    }
    const res = await validateInventory(s, input.inventoryId, { uncounted: input.uncounted });
    refresh();
    return { ok: true, message: `Inventaire validé — ${res.adjustments} écart(s) intégré(s) au stock.` };
  } catch (e) {
    return fail(e);
  }
}

export async function cancelInventoryAction(inventoryId: string): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("stock", "cancel")) return { ok: false, error: "Permission « annuler » refusée sur les stocks." };
  const s = await invCtx(ctx, inventoryId);
  if (!s) return { ok: false, error: "Inventaire introuvable." };
  try {
    await cancelInventory(s, inventoryId);
    revalidatePath("/inventaires");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
