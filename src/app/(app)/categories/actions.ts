"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/session";
import { deleteCategory, saveCategory } from "@/lib/categories";

type Result = { ok: boolean; error?: string; message?: string };

async function manager() {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return null;
  if (!ctx.can("stock", "view") || !(ctx.can("stock", "create") || ctx.can("stock", "edit"))) return null;
  return { companyId: ctx.companyId, userId: ctx.dbUser?.id ?? null };
}

function refresh() {
  revalidatePath("/categories");
  revalidatePath("/articles");
  revalidatePath("/stocks");
}

export async function saveCategoryAction(input: { id?: string; name: string; parentId?: string | null }): Promise<Result> {
  const ctx = await manager();
  if (!ctx) return { ok: false, error: "Droit de création ou de modification du stock requis." };
  try {
    await saveCategory(ctx, input);
    refresh();
    return { ok: true, message: input.id ? "Catégorie modifiée." : `Catégorie « ${input.name.trim()} » créée.` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Enregistrement impossible." };
  }
}

export async function deleteCategoryAction(id: string, moveItemsTo: string | null): Promise<Result> {
  const ctx = await getSessionContext();
  if (!ctx?.companyId || !ctx.can("stock", "view") || !(ctx.can("stock", "delete") || ctx.can("stock", "edit"))) {
    return { ok: false, error: "Droit de suppression ou de modification du stock requis." };
  }
  try {
    const moved = await deleteCategory({ companyId: ctx.companyId, userId: ctx.dbUser?.id ?? null }, id, moveItemsTo);
    refresh();
    return { ok: true, message: `Catégorie supprimée (${moved} article(s) réaffecté(s)).` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Suppression impossible." };
  }
}
