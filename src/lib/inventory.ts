import { InventoryStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { nextReference } from "@/lib/refs";
import { notify } from "@/lib/notifications";
import { logAudit } from "@/lib/audit";

/**
 * Inventaires physiques (PROMPT 9 §3/§4) : création d'un inventaire qui
 * capture les quantités théoriques, saisie des quantités comptées,
 * validation → ajustements de stock (StockMovement motif « inventory »).
 */

export interface InventoryContext {
  companyId: string;
  agencyId: string;
  userId?: string | null;
}

// ─── Création : capture l'état théorique du stock ────────────────────────────

export async function createInventory(ctx: InventoryContext, input?: { note?: string; itemIds?: string[] }) {
  return prisma.$transaction(async (tx) => {
    const reference = await nextReference(tx, ctx.companyId, "INV", ctx.agencyId);

    const levels = await tx.stockLevel.findMany({
      where: {
        agencyId: ctx.agencyId,
        ...(input?.itemIds?.length ? { itemId: { in: input.itemIds } } : {}),
      },
      include: { item: { select: { name: true, sku: true } } },
    });

    const inventory = await tx.stockInventory.create({
      data: {
        companyId: ctx.companyId,
        agencyId: ctx.agencyId,
        reference,
        note: input?.note ?? null,
        createdById: ctx.userId ?? null,
        lines: {
          create: levels.map((l) => ({
            itemId: l.itemId,
            theoreticalQty: l.quantity,
            countedQty: l.quantity, // pré-rempli = théorique ; l'utilisateur corrige
          })),
        },
      },
      include: { lines: { include: {} } },
    });

    await logAudit({
        companyId: ctx.companyId,
        userId: ctx.userId ?? null,
        agencyId: ctx.agencyId,
        action: "create",
        entity: "stock_inventory",
        entityId: inventory.id,
        detail: `Inventaire ${reference} créé — ${levels.length} article(s)`,
      }, tx);
    return inventory;
  });
}

// ─── Saisie des quantités comptées ───────────────────────────────────────────

export async function setInventoryCounts(
  ctx: InventoryContext,
  inventoryId: string,
  counts: { lineId: string; countedQty: number }[],
) {
  return prisma.$transaction(async (tx) => {
    const inv = await tx.stockInventory.findFirst({
      where: { id: inventoryId, companyId: ctx.companyId, agencyId: ctx.agencyId },
      include: { lines: true },
    });
    if (!inv) throw new Error("Inventaire introuvable.");
    if (inv.status !== InventoryStatus.DRAFT && inv.status !== InventoryStatus.COUNTED) {
      throw new Error(`Inventaire déjà ${inv.status.toLowerCase()}.`);
    }

    const byId = new Map(inv.lines.map((l) => [l.id, l]));
    for (const c of counts) {
      const line = byId.get(c.lineId);
      if (!line) throw new Error("Ligne d'inventaire introuvable.");
      if (!(Number(c.countedQty) >= 0)) throw new Error("Quantité comptée invalide.");
      await tx.stockInventoryLine.update({
        where: { id: c.lineId },
        data: { countedQty: c.countedQty },
      });
    }

    const updated = await tx.stockInventory.update({
      where: { id: inv.id },
      data: { status: InventoryStatus.COUNTED },
    });
    return updated;
  });
}

// ─── Validation : ajuste les stocks sur les écarts ──────────────────────────

export async function validateInventory(ctx: InventoryContext, inventoryId: string) {
  return prisma.$transaction(async (tx) => {
    const inv = await tx.stockInventory.findFirst({
      where: { id: inventoryId, companyId: ctx.companyId, agencyId: ctx.agencyId },
      include: { lines: true, agency: true },
    });
    if (!inv) throw new Error("Inventaire introuvable.");
    if (inv.status !== InventoryStatus.DRAFT && inv.status !== InventoryStatus.COUNTED) {
      throw new Error(`Inventaire déjà ${inv.status.toLowerCase()}.`);
    }

    let adjustments = 0;
    for (const line of inv.lines) {
      const diff = Number(line.countedQty) - Number(line.theoreticalQty);
      if (Math.abs(diff) < 0.0005) continue;

      // Ajustement du niveau de stock
      await tx.stockLevel.upsert({
        where: { agencyId_itemId: { agencyId: inv.agencyId, itemId: line.itemId } },
        update: { quantity: { increment: diff } },
        create: { agencyId: inv.agencyId, itemId: line.itemId, quantity: diff },
      });

      await tx.stockMovement.create({
        data: {
          companyId: ctx.companyId,
          agencyId: inv.agencyId,
          itemId: line.itemId,
          direction: diff > 0 ? "IN" : "OUT",
          quantity: Math.abs(diff),
          reason: "inventory",
          reference: inv.reference,
          createdById: ctx.userId ?? null,
        },
      });
      adjustments++;
    }

    const updated = await tx.stockInventory.update({
      where: { id: inv.id },
      data: { status: InventoryStatus.VALIDATED, validatedAt: new Date() },
    });

    await logAudit({
        companyId: ctx.companyId,
        userId: ctx.userId ?? null,
        agencyId: ctx.agencyId,
        action: "validate",
        entity: "stock_inventory",
        entityId: inv.id,
        detail: `Inventaire ${inv.reference} validé — ${adjustments} ajustement(s) de stock`,
      }, tx);

    if (adjustments > 0) {
      await notify(
        {
          companyId: ctx.companyId,
          audience: `agency:${ctx.agencyId}`,
          type: "alert",
          title: `Inventaire ${inv.reference} — ${adjustments} écart(s) ajusté(s)`,
          body: `${inv.agency.code} — quantités réelles intégrées au stock`,
          href: "/inventaires",
        },
        tx,
      );
    }
    return updated;
  });
}

export async function cancelInventory(ctx: InventoryContext, inventoryId: string) {
  return prisma.$transaction(async (tx) => {
    const inv = await tx.stockInventory.findFirst({
      where: { id: inventoryId, companyId: ctx.companyId, agencyId: ctx.agencyId },
    });
    if (!inv) throw new Error("Inventaire introuvable.");
    if (inv.status === InventoryStatus.VALIDATED) throw new Error("Un inventaire validé ne peut pas être annulé.");
    const updated = await tx.stockInventory.update({
      where: { id: inv.id },
      data: { status: InventoryStatus.CANCELLED },
    });
    await logAudit({
        companyId: ctx.companyId,
        userId: ctx.userId ?? null,
        agencyId: ctx.agencyId,
        action: "cancel",
        entity: "stock_inventory",
        entityId: inv.id,
        detail: `Inventaire ${inv.reference} annulé`,
      }, tx);
    return updated;
  });
}

// ─── Ajustement manuel de stock (hors inventaire) ────────────────────────────

export async function adjustStock(
  ctx: InventoryContext,
  input: { itemId: string; delta: number; reason: string },
) {
  const delta = Number(input.delta);
  if (!Number.isFinite(delta) || Math.abs(delta) < 0.0005) {
    throw new Error("Quantité d'ajustement invalide (delta nul).");
  }
  if (!input.reason?.trim()) throw new Error("Le motif de l'ajustement est obligatoire.");

  return prisma.$transaction(async (tx) => {
    const item = await tx.item.findFirst({
      where: { id: input.itemId, companyId: ctx.companyId, isActive: true },
    });
    if (!item) throw new Error("Article introuvable ou inactif.");

    const level = await tx.stockLevel.findUnique({
      where: { agencyId_itemId: { agencyId: ctx.agencyId, itemId: item.id } },
    });
    const next = Number(level?.quantity ?? 0) + delta;
    if (next < 0) {
      throw new Error(`Ajustement impossible : le stock deviendrait négatif (${next}).`);
    }

    await tx.stockLevel.upsert({
      where: { agencyId_itemId: { agencyId: ctx.agencyId, itemId: item.id } },
      update: { quantity: next },
      create: { agencyId: ctx.agencyId, itemId: item.id, quantity: next },
    });

    await tx.stockMovement.create({
      data: {
        companyId: ctx.companyId,
        agencyId: ctx.agencyId,
        itemId: item.id,
        direction: delta > 0 ? "IN" : "OUT",
        quantity: Math.abs(delta),
        reason: "adjustment",
        reference: input.reason.trim().slice(0, 80),
        createdById: ctx.userId ?? null,
      },
    });

    await logAudit({
        companyId: ctx.companyId,
        userId: ctx.userId ?? null,
        agencyId: ctx.agencyId,
        action: "adjust",
        entity: "stock_level",
        entityId: item.id,
        detail: `Ajustement ${item.sku} — ${delta > 0 ? "+" : ""}${delta} — ${input.reason.trim()}`,
      }, tx);
    return { itemId: item.id, quantity: next };
  });
}

// ─── Lectures ────────────────────────────────────────────────────────────────

export async function listInventories(companyId: string, agencyIds: string[], take = 50) {
  return prisma.stockInventory.findMany({
    where: { companyId, agencyId: { in: agencyIds } },
    include: {
      agency: { select: { code: true } },
      lines: { include: { item: { select: { sku: true, name: true } } } },
      _count: { select: { lines: true } },
    },
    orderBy: { createdAt: "desc" },
    take,
  });
}

export async function getInventory(companyId: string, agencyIds: string[], id: string) {
  return prisma.stockInventory.findFirst({
    where: { id, companyId, agencyId: { in: agencyIds } },
    include: {
      agency: { select: { code: true, name: true } },
      lines: { include: { item: { select: { sku: true, name: true } } } },
    },
  });
}

export async function listInventoryLinesDetail(inventoryIds: string[]) {
  return prisma.stockInventoryLine.findMany({
    where: { inventoryId: { in: inventoryIds } },
  });
}

// ─── Catalogue articles ─────────────────────────────────────────────────────

export interface CatalogItemInput {
  id?: string;
  sku?: string;
  barcode?: string | null;
  name: string;
  description?: string | null;
  type?: "PRODUCT" | "SERVICE";
  categoryName?: string | null;
  purchasePrice: number;
  salePrice: number;
  minStock?: number;
  initialQty?: number;
}

export async function upsertCatalogItem(ctx: InventoryContext, input: CatalogItemInput) {
  const name = input.name.trim();
  if (!name) throw new Error("Le nom de l'article est obligatoire.");
  const purchasePrice = Number(input.purchasePrice);
  const salePrice = Number(input.salePrice);
  const minStock = Math.max(0, Number(input.minStock ?? 0));
  if (!(purchasePrice >= 0) || !(salePrice >= 0)) throw new Error("Prix invalide.");

  return prisma.$transaction(async (tx) => {
    let categoryId: string | null = null;
    const catName = input.categoryName?.trim();
    if (catName) {
      const existingCat = await tx.itemCategory.findFirst({
        where: { companyId: ctx.companyId, name: catName },
      });
      categoryId = existingCat
        ? existingCat.id
        : (await tx.itemCategory.create({ data: { companyId: ctx.companyId, name: catName } })).id;
    }

    let sku = (input.sku ?? "").trim().toUpperCase();
    if (input.id) {
      const existing = await tx.item.findFirst({ where: { id: input.id, companyId: ctx.companyId } });
      if (!existing) throw new Error("Article introuvable.");
      if (!sku) sku = existing.sku;
      const dup = await tx.item.findFirst({ where: { companyId: ctx.companyId, sku, id: { not: existing.id } } });
      if (dup) throw new Error(`Le SKU « ${sku} » est déjà utilisé.`);

      const updated = await tx.item.update({
        where: { id: existing.id },
        data: {
          sku,
          barcode: input.barcode?.trim() || null,
          name,
          description: input.description?.trim() || null,
          type: input.type === "SERVICE" ? "SERVICE" : "PRODUCT",
          categoryId,
          purchasePrice,
          salePrice,
          minStock,
        },
      });
      await logAudit({
        companyId: ctx.companyId,
        userId: ctx.userId ?? null,
        agencyId: ctx.agencyId,
        action: "update",
        entity: "item",
        entityId: updated.id,
        detail: `Article ${sku} « ${name} » modifié (PV ${salePrice} FCFA)`,
      }, tx);
      return updated;
    }

    if (!sku) {
      sku = await nextReference(tx, ctx.companyId, "ART", null, "{prefix}-{number:5}");
    }
    const dup = await tx.item.findFirst({ where: { companyId: ctx.companyId, sku } });
    if (dup) throw new Error(`Le SKU « ${sku} » existe déjà.`);

    const created = await tx.item.create({
      data: {
        companyId: ctx.companyId,
        sku,
        barcode: input.barcode?.trim() || null,
        name,
        description: input.description?.trim() || null,
        type: input.type === "SERVICE" ? "SERVICE" : "PRODUCT",
        categoryId,
        purchasePrice,
        salePrice,
        minStock,
      },
    });

    const initialQty = Math.max(0, Number(input.initialQty ?? 0));
    if (ctx.agencyId) {
      await tx.stockLevel.upsert({
        where: { agencyId_itemId: { agencyId: ctx.agencyId, itemId: created.id } },
        update: { quantity: { increment: initialQty } },
        create: { agencyId: ctx.agencyId, itemId: created.id, quantity: initialQty },
      });
      if (initialQty > 0) {
        await tx.stockMovement.create({
          data: {
            companyId: ctx.companyId,
            agencyId: ctx.agencyId,
            itemId: created.id,
            direction: "IN",
            quantity: initialQty,
            unitCost: purchasePrice,
            reason: "initial",
            reference: `INIT-${sku}`,
            createdById: ctx.userId ?? null,
          },
        });
      }
    }

    await logAudit({
      companyId: ctx.companyId,
      userId: ctx.userId ?? null,
      agencyId: ctx.agencyId,
      action: "create",
      entity: "item",
      entityId: created.id,
      detail: `Article ${sku} « ${name} » créé${initialQty > 0 ? ` (stock initial ${initialQty})` : ""}`,
    }, tx);
    return created;
  });
}

export { InventoryStatus };
