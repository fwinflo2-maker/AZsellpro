// Catégories d'articles (familles / sous-familles) : création, renommage,
// rattachement à une catégorie parente et suppression. Les noms sont uniques
// par entreprise (sans tenir compte de la casse). Toute action est auditée.

import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";

export interface CategoryRow {
  id: string;
  name: string;
  parentId: string | null;
  parentName: string | null;
  items: number;
  children: number;
}

export async function listCategories(companyId: string): Promise<CategoryRow[]> {
  const cats = await prisma.itemCategory.findMany({
    where: { companyId },
    select: { id: true, name: true, parentId: true, _count: { select: { items: true } } },
    orderBy: { name: "asc" },
  });
  const nameById = new Map(cats.map((c) => [c.id, c.name]));
  const childCount = new Map<string, number>();
  for (const c of cats) if (c.parentId) childCount.set(c.parentId, (childCount.get(c.parentId) ?? 0) + 1);
  return cats.map((c) => ({
    id: c.id,
    name: c.name,
    parentId: c.parentId,
    parentName: c.parentId ? nameById.get(c.parentId) ?? null : null,
    items: c._count.items,
    children: childCount.get(c.id) ?? 0,
  }));
}

/** Chemin lisible « Famille › Sous-famille » de chaque catégorie. */
export function categoryPaths(rows: { id: string; name: string; parentId: string | null }[]): Map<string, string> {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out = new Map<string, string>();
  for (const r of rows) {
    const parts = [r.name];
    let p = r.parentId ? byId.get(r.parentId) : undefined;
    for (let guard = 0; p && guard < 10; guard++) {
      parts.unshift(p.name);
      p = p.parentId ? byId.get(p.parentId) : undefined;
    }
    out.set(r.id, parts.join(" › "));
  }
  return out;
}

interface Ctx { companyId: string; userId?: string | null }

async function assertUniqueName(companyId: string, name: string, exceptId?: string) {
  const same = await prisma.itemCategory.findMany({ where: { companyId }, select: { id: true, name: true } });
  const clash = same.find((c) => c.id !== exceptId && c.name.trim().toLowerCase() === name.toLowerCase());
  if (clash) throw new Error(`La catégorie « ${clash.name} » existe déjà.`);
}

async function assertParent(companyId: string, parentId: string | null, selfId?: string) {
  if (!parentId) return;
  const all = await prisma.itemCategory.findMany({ where: { companyId }, select: { id: true, parentId: true } });
  const byId = new Map(all.map((c) => [c.id, c]));
  if (!byId.has(parentId)) throw new Error("Catégorie parente introuvable.");
  // Pas de boucle : la catégorie ne peut pas devenir sa propre descendante.
  let p: string | null = parentId;
  for (let guard = 0; p && guard < 50; guard++) {
    if (p === selfId) throw new Error("Une catégorie ne peut pas être rangée dans elle-même ou dans une de ses sous-catégories.");
    p = byId.get(p)?.parentId ?? null;
  }
}

export async function saveCategory(ctx: Ctx, input: { id?: string; name: string; parentId?: string | null }) {
  const name = input.name.trim().replace(/\s+/g, " ");
  if (!name) throw new Error("Le nom de la catégorie est obligatoire.");
  if (name.length > 80) throw new Error("Nom trop long (80 caractères maximum).");
  const parentId = input.parentId || null;
  await assertUniqueName(ctx.companyId, name, input.id);
  await assertParent(ctx.companyId, parentId, input.id);

  if (input.id) {
    const existing = await prisma.itemCategory.findFirst({ where: { id: input.id, companyId: ctx.companyId } });
    if (!existing) throw new Error("Catégorie introuvable.");
    await prisma.itemCategory.update({ where: { id: existing.id }, data: { name, parentId } });
    await logAudit({ companyId: ctx.companyId, userId: ctx.userId ?? null, action: "update", entity: "item_category", entityId: existing.id, detail: `Catégorie « ${existing.name} » → « ${name} »` });
    return existing.id;
  }
  const created = await prisma.itemCategory.create({ data: { companyId: ctx.companyId, name, parentId } });
  await logAudit({ companyId: ctx.companyId, userId: ctx.userId ?? null, action: "create", entity: "item_category", entityId: created.id, detail: `Catégorie « ${name} » créée` });
  return created.id;
}

/**
 * Supprime une catégorie : ses articles deviennent « sans catégorie » (ou sont
 * rattachés à `moveItemsTo`), ses sous-catégories remontent au niveau parent.
 */
export async function deleteCategory(ctx: Ctx, id: string, moveItemsTo?: string | null) {
  const cat = await prisma.itemCategory.findFirst({ where: { id, companyId: ctx.companyId } });
  if (!cat) throw new Error("Catégorie introuvable.");
  const target = moveItemsTo && moveItemsTo !== id
    ? await prisma.itemCategory.findFirst({ where: { id: moveItemsTo, companyId: ctx.companyId }, select: { id: true, name: true } })
    : null;
  const moved = await prisma.$transaction(async (tx) => {
    const r = await tx.item.updateMany({ where: { companyId: ctx.companyId, categoryId: id }, data: { categoryId: target?.id ?? null } });
    await tx.itemCategory.updateMany({ where: { companyId: ctx.companyId, parentId: id }, data: { parentId: cat.parentId } });
    await tx.itemCategory.delete({ where: { id } });
    return r.count;
  });
  await logAudit({
    companyId: ctx.companyId, userId: ctx.userId ?? null, action: "delete", entity: "item_category", entityId: id,
    detail: `Catégorie « ${cat.name} » supprimée — ${moved} article(s) ${target ? `déplacé(s) vers « ${target.name} »` : "sans catégorie"}`,
  });
  return moved;
}

/** Résout (ou crée) une catégorie par son nom — utilisé par la fiche article et l'import. */
export async function categoryIdByName(
  tx: Pick<typeof prisma, "itemCategory">,
  companyId: string,
  rawName: string | null | undefined,
): Promise<string | null> {
  const name = rawName?.trim().replace(/\s+/g, " ");
  if (!name) return null;
  const all = await tx.itemCategory.findMany({ where: { companyId }, select: { id: true, name: true } });
  const found = all.find((c) => c.name.trim().toLowerCase() === name.toLowerCase());
  if (found) return found.id;
  return (await tx.itemCategory.create({ data: { companyId, name } })).id;
}
