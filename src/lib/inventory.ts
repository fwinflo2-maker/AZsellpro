import { isService } from "@/lib/item-rules";
import { InventoryStatus, type Prisma } from "@prisma/client";
import { categoryIdByName } from "@/lib/categories";
import { prisma } from "@/lib/prisma";
import { lockRow } from "@/lib/row-lock";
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

// ─── Progression du comptage ────────────────────────────────────────────────
// Lignes réellement comptées, mémorisées dans company_settings
// (`inventory.progress.<id>`) : pas de migration de schéma.

const PROGRESS = "inventory.progress.";
type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export async function getInventoryProgress(companyId: string, inventoryId: string, db: Tx | typeof prisma = prisma): Promise<Set<string>> {
  const row = await db.companySetting.findUnique({
    where: { companyId_key: { companyId, key: PROGRESS + inventoryId } },
    select: { value: true },
  });
  return new Set(Array.isArray(row?.value) ? (row!.value as unknown[]).filter((v): v is string => typeof v === "string") : []);
}

async function writeProgress(tx: Tx, companyId: string, inventoryId: string, ids: Set<string>, userId?: string | null) {
  const key = PROGRESS + inventoryId;
  const value = [...ids];
  await tx.companySetting.upsert({
    where: { companyId_key: { companyId, key } },
    create: { companyId, key, value, updatedById: userId ?? null },
    update: { value, updatedById: userId ?? null, version: { increment: 1 } },
  });
}

/** Catégorie et ses sous-catégories. */
async function categoryWithChildren(tx: Tx, companyId: string, categoryId: string): Promise<string[]> {
  const all = await tx.itemCategory.findMany({ where: { companyId }, select: { id: true, parentId: true } });
  const out = new Set([categoryId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const c of all) if (c.parentId && out.has(c.parentId) && !out.has(c.id)) { out.add(c.id); grew = true; }
  }
  return [...out];
}

async function loadOpenInventory(tx: Tx, ctx: InventoryContext, inventoryId: string) {
  const inv = await tx.stockInventory.findFirst({
    where: { id: inventoryId, companyId: ctx.companyId, agencyId: ctx.agencyId },
    include: { lines: true, agency: true },
  });
  if (!inv) throw new Error("Inventaire introuvable.");
  if (inv.status !== InventoryStatus.DRAFT && inv.status !== InventoryStatus.COUNTED) {
    throw new Error(inv.status === InventoryStatus.VALIDATED ? "Inventaire déjà validé." : "Inventaire annulé.");
  }
  return inv;
}

// ─── Création : capture l'état théorique du stock ────────────────────────────

export async function createInventory(
  ctx: InventoryContext,
  input?: { note?: string; itemIds?: string[]; categoryId?: string | null; includeZero?: boolean },
) {
  return prisma.$transaction(async (tx) => {
    const open = await tx.stockInventory.findFirst({
      where: { companyId: ctx.companyId, agencyId: ctx.agencyId, status: { in: [InventoryStatus.DRAFT, InventoryStatus.COUNTED] } },
      select: { reference: true },
    });
    if (open) throw new Error(`L'inventaire ${open.reference} est encore en cours dans cette agence : terminez-le ou annulez-le d'abord.`);

    const categoryIds = input?.categoryId ? await categoryWithChildren(tx, ctx.companyId, input.categoryId) : null;
    const items = await tx.item.findMany({
      where: {
        companyId: ctx.companyId, isActive: true, type: "PRODUCT",
        ...(input?.itemIds?.length ? { id: { in: input.itemIds } } : {}),
        ...(categoryIds ? { categoryId: { in: categoryIds } } : {}),
      },
      select: { id: true },
    });
    const levels = await tx.stockLevel.findMany({
      where: { agencyId: ctx.agencyId, itemId: { in: items.map((i) => i.id) } },
      select: { itemId: true, quantity: true },
    });
    const qty = new Map(levels.map((l) => [l.itemId, Number(l.quantity)]));
    const includeZero = input?.includeZero ?? true;
    const selected = items.filter((i) => includeZero || (qty.get(i.id) ?? 0) !== 0);
    if (selected.length === 0) throw new Error("Aucun article à inventorier avec ces critères.");

    const reference = await nextReference(tx, ctx.companyId, "INV", ctx.agencyId);
    const inventory = await tx.stockInventory.create({
      data: {
        companyId: ctx.companyId,
        agencyId: ctx.agencyId,
        reference,
        note: input?.note?.trim() || null,
        createdById: ctx.userId ?? null,
        lines: {
          create: selected.map((i) => ({
            itemId: i.id,
            theoreticalQty: qty.get(i.id) ?? 0,
            countedQty: qty.get(i.id) ?? 0, // non compté = théorique tant que la ligne n'est pas saisie
          })),
        },
      },
    });

    await logAudit({
        companyId: ctx.companyId,
        userId: ctx.userId ?? null,
        agencyId: ctx.agencyId,
        action: "create",
        entity: "stock_inventory",
        entityId: inventory.id,
        detail: `Inventaire ${reference} créé — ${selected.length} article(s)`,
      }, tx);
    return inventory;
  });
}

/** Ajoute un article oublié (stock théorique de l'agence, ou 0). */
export async function addInventoryLine(ctx: InventoryContext, inventoryId: string, itemId: string) {
  return prisma.$transaction(async (tx) => {
    const inv = await loadOpenInventory(tx, ctx, inventoryId);
    if (inv.lines.some((l) => l.itemId === itemId)) throw new Error("Cet article est déjà dans l'inventaire.");
    const item = await tx.item.findFirst({ where: { id: itemId, companyId: ctx.companyId, isActive: true, type: "PRODUCT" }, select: { id: true } });
    if (!item) throw new Error("Article introuvable ou inactif.");
    const level = await tx.stockLevel.findUnique({ where: { agencyId_itemId: { agencyId: inv.agencyId, itemId } }, select: { quantity: true } });
    const q = Number(level?.quantity ?? 0);
    return tx.stockInventoryLine.create({ data: { inventoryId: inv.id, itemId, theoreticalQty: q, countedQty: q } });
  });
}

// ─── Saisie des quantités comptées ───────────────────────────────────────────

/**
 * Enregistre les quantités saisies. Les lignes transmises sont marquées
 * « comptées » ; `uncount` les remet « non comptées » (quantité = théorique).
 */
export async function setInventoryCounts(
  ctx: InventoryContext,
  inventoryId: string,
  counts: { lineId: string; countedQty: number }[],
  uncount: string[] = [],
) {
  return prisma.$transaction(async (tx) => {
    const inv = await loadOpenInventory(tx, ctx, inventoryId);
    const byId = new Map(inv.lines.map((l) => [l.id, l]));
    const progress = await getInventoryProgress(ctx.companyId, inv.id, tx);

    for (const c of counts) {
      const line = byId.get(c.lineId);
      if (!line) throw new Error("Ligne d'inventaire introuvable.");
      const q = Number(c.countedQty);
      if (!Number.isFinite(q) || q < 0) throw new Error("Quantité comptée invalide (nombre positif attendu).");
      if (Number(line.countedQty) !== q) {
        await tx.stockInventoryLine.update({ where: { id: c.lineId }, data: { countedQty: q } });
      }
      progress.add(c.lineId);
    }
    for (const id of uncount) {
      const line = byId.get(id);
      if (!line) continue;
      await tx.stockInventoryLine.update({ where: { id }, data: { countedQty: line.theoreticalQty } });
      progress.delete(id);
    }
    await writeProgress(tx, ctx.companyId, inv.id, progress, ctx.userId);

    return tx.stockInventory.update({
      where: { id: inv.id },
      data: { status: progress.size > 0 ? InventoryStatus.COUNTED : InventoryStatus.DRAFT },
    });
  });
}

/**
 * Comptage importé (CSV / Excel) : colonnes code article ou code-barres + quantité.
 * Les quantités d'un même article s'additionnent (plusieurs emplacements, plusieurs passages de douchette).
 */
export async function importInventoryCounts(ctx: InventoryContext, inventoryId: string, rows: string[][]) {
  if (rows.length < 2) throw new Error("Fichier vide : une ligne d'en-tête puis une ligne par article.");
  const norm = (v: string) => v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const head = rows[0].map(norm);
  const find = (...names: string[]) => head.findIndex((h) => names.includes(h));
  const codeCol = find("code", "sku", "reference", "ref", "codearticle", "arref", "article");
  const barCol = find("codebarre", "codebarres", "barcode", "ean", "gencod");
  const qtyCol = find("quantite", "qte", "qty", "quantitecomptee", "compte", "stock");
  if (qtyCol < 0 || (codeCol < 0 && barCol < 0)) {
    throw new Error("En-têtes attendus : « code » (ou « code_barre ») et « quantite ».");
  }

  return prisma.$transaction(async (tx) => {
    const inv = await loadOpenInventory(tx, ctx, inventoryId);
    const items = await tx.item.findMany({
      where: { id: { in: inv.lines.map((l) => l.itemId) } },
      select: { id: true, sku: true, barcode: true },
    });
    const bySku = new Map(items.map((i) => [i.sku.toLowerCase(), i.id]));
    const byBar = new Map(items.filter((i) => i.barcode).map((i) => [i.barcode!.toLowerCase(), i.id]));
    const lineByItem = new Map(inv.lines.map((l) => [l.itemId, l.id]));

    const totals = new Map<string, number>();
    const unknown: string[] = [];
    rows.slice(1).forEach((r, idx) => {
      const code = (codeCol >= 0 ? r[codeCol] : "")?.trim() ?? "";
      const bar = (barCol >= 0 ? r[barCol] : "")?.trim() ?? "";
      if (!code && !bar) return;
      const itemId = (bar && byBar.get(bar.toLowerCase())) || (code && (bySku.get(code.toLowerCase()) || byBar.get(code.toLowerCase())));
      const q = Number(String(r[qtyCol] ?? "").replace(/\s/g, "").replace(",", "."));
      if (!itemId) { unknown.push(`ligne ${idx + 2} (${code || bar})`); return; }
      if (!Number.isFinite(q) || q < 0) throw new Error(`Ligne ${idx + 2} : quantité invalide.`);
      const lineId = lineByItem.get(itemId)!;
      totals.set(lineId, (totals.get(lineId) ?? 0) + q);
    });

    const progress = await getInventoryProgress(ctx.companyId, inv.id, tx);
    for (const [lineId, q] of totals) {
      await tx.stockInventoryLine.update({ where: { id: lineId }, data: { countedQty: q } });
      progress.add(lineId);
    }
    await writeProgress(tx, ctx.companyId, inv.id, progress, ctx.userId);
    if (totals.size > 0) await tx.stockInventory.update({ where: { id: inv.id }, data: { status: InventoryStatus.COUNTED } });
    return { updated: totals.size, unknown };
  });
}

// ─── Validation : ajuste les stocks sur les écarts ──────────────────────────

/**
 * `uncounted` : sort des articles non comptés — « keep » (stock théorique
 * conservé, aucun écart) ou « zero » (article non trouvé → stock à 0).
 */
export async function validateInventory(ctx: InventoryContext, inventoryId: string, opts?: { uncounted?: "keep" | "zero" }) {
  return prisma.$transaction(async (tx) => {
    await lockRow(tx, "stock_inventories", inventoryId);
    const inv = await loadOpenInventory(tx, ctx, inventoryId);
    const progress = await getInventoryProgress(ctx.companyId, inv.id, tx);
    const zero = opts?.uncounted === "zero";

    let adjustments = 0;
    for (const line of inv.lines) {
      const counted = !progress.has(line.id) && zero ? 0 : Number(line.countedQty);
      if (counted !== Number(line.countedQty)) {
        await tx.stockInventoryLine.update({ where: { id: line.id }, data: { countedQty: counted } });
      }
      const diff = counted - Number(line.theoreticalQty);
      if (Math.abs(diff) < 0.0005) continue;

      // Ajustement du niveau de stock (incrément : les ventes faites pendant le comptage restent prises en compte)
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
        detail: `Inventaire ${inv.reference} validé — ${adjustments} ajustement(s) de stock${zero ? " (non comptés mis à 0)" : ""}`,
      }, tx);

    if (adjustments > 0) {
      await notify(
        {
          companyId: ctx.companyId,
          audience: `agency:${ctx.agencyId}`,
          type: "alert",
          title: `Inventaire ${inv.reference} — ${adjustments} écart(s) ajusté(s)`,
          body: `${inv.agency.code} — quantités réelles intégrées au stock`,
          href: `/inventaires?id=${inv.id}`,
        },
        tx,
      );
    }
    return { ...updated, adjustments };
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
    await tx.$queryRaw`SELECT id FROM stock_levels WHERE agency_id = ${ctx.agencyId} AND item_id = ${input.itemId} FOR UPDATE`;
    const item = await tx.item.findFirst({
      where: { id: input.itemId, companyId: ctx.companyId, isActive: true },
    });
    if (!item) throw new Error("Article introuvable ou inactif.");
    if (isService(item.type)) throw new Error("Une prestation de service n'a pas de stock à ajuster.");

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
      lines: { include: { item: { select: { sku: true, name: true, barcode: true, purchasePrice: true, category: { select: { name: true } } } } } },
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
  /** Taxe propre à l'article (paramétrage → taxes). null = taux TVA par défaut ; undefined = inchangé. */
  taxRateId?: string | null;
  /**
   * Taux de TVA saisi librement (0 = exonéré). Prioritaire sur `taxRateId` :
   * la taxe correspondante (code `EXO` ou `TVA<taux>`) est retrouvée ou créée
   * dans le référentiel de l'entreprise pour garder un paramétrage unique.
   */
  customVatRate?: number | null;
  /** Applique aussi la taxe retenue à tous les articles de la même catégorie. */
  applyTaxToCategory?: boolean;
}

/** Retrouve (ou crée) la taxe TVA de vente correspondant à un taux libre. */
export async function vatRateIdForRate(tx: Prisma.TransactionClient, companyId: string, rawRate: number): Promise<string> {
  const rate = Math.round(Number(rawRate) * 100) / 100;
  if (!(rate >= 0) || rate > 100) throw new Error("Taux de TVA invalide (0 à 100 %).");
  const existing = await tx.taxRate.findFirst({
    where: { companyId, type: "VAT", isActive: true, rate, NOT: { code: "TVA18B" } },
    orderBy: { code: "asc" },
    select: { id: true },
  });
  if (existing) return existing.id;
  const code = rate === 0 ? "EXO" : `TVA${String(rate).replace(".", "_")}`;
  const label = rate === 0 ? "Exonéré de TVA" : `TVA ${String(rate).replace(".", ",")} %`;
  const byCode = await tx.taxRate.findFirst({ where: { companyId, code }, select: { id: true } });
  if (byCode) {
    await tx.taxRate.update({ where: { id: byCode.id }, data: { rate, type: "VAT", isActive: true } });
    return byCode.id;
  }
  const created = await tx.taxRate.create({ data: { companyId, code, label, rate, type: "VAT" } });
  return created.id;
}

export async function upsertCatalogItem(ctx: InventoryContext, input: CatalogItemInput) {
  const name = input.name.trim();
  if (!name) throw new Error("Le nom de l'article est obligatoire.");
  const purchasePrice = Number(input.purchasePrice);
  const salePrice = Number(input.salePrice);
  const service = isService(input.type);
  const minStock = service ? 0 : Math.max(0, Number(input.minStock ?? 0));
  if (!(purchasePrice >= 0) || !(salePrice >= 0)) throw new Error("Prix invalide.");

  return prisma.$transaction(async (tx) => {
    // Catégorie : retrouvée sans tenir compte de la casse, créée si nouvelle.
    const categoryId = await categoryIdByName(tx, ctx.companyId, input.categoryName);
    let taxRateId: string | null | undefined = input.taxRateId;
    if (input.customVatRate != null && input.customVatRate !== undefined) {
      taxRateId = await vatRateIdForRate(tx, ctx.companyId, input.customVatRate);
    } else if (taxRateId) {
      const t = await tx.taxRate.findFirst({ where: { id: taxRateId, companyId: ctx.companyId, type: "VAT" }, select: { id: true } });
      if (!t) throw new Error("Taxe introuvable.");
    } else if (taxRateId === "") taxRateId = null;

    let sku = (input.sku ?? "").trim().toUpperCase();
    if (input.id) {
      const existing = await tx.item.findFirst({ where: { id: input.id, companyId: ctx.companyId } });
      if (!existing) throw new Error("Article introuvable.");
      if (!sku) sku = existing.sku;
      const dup = await tx.item.findFirst({ where: { companyId: ctx.companyId, sku, id: { not: existing.id } } });
      if (dup) throw new Error(`Le SKU « ${sku} » est déjà utilisé.`);

      if (service && !isService(existing.type) && (await tx.stockLevel.count({ where: { itemId: existing.id, quantity: { not: 0 } } }))) {
        throw new Error(`« ${existing.name} » a encore du stock : ramenez-le à zéro avant d'en faire une prestation de service.`);
      }

      const updated = await tx.item.update({
        where: { id: existing.id },
        data: {
          sku,
          barcode: input.barcode?.trim() || null,
          name,
          // Champ absent du formulaire → description conservée.
          description: input.description === undefined ? undefined : (input.description?.trim() || null),
          type: input.type === "SERVICE" ? "SERVICE" : "PRODUCT",
          categoryId,
          purchasePrice,
          salePrice,
          minStock,
          taxRateId,
        },
      });
      let propagated = 0;
      if (input.applyTaxToCategory && categoryId && taxRateId !== undefined) {
        const r = await tx.item.updateMany({
          where: { companyId: ctx.companyId, categoryId, id: { not: updated.id } },
          data: { taxRateId },
        });
        propagated = r.count;
      }
      await logAudit({
        companyId: ctx.companyId,
        userId: ctx.userId ?? null,
        agencyId: ctx.agencyId,
        action: "update",
        entity: "item",
        entityId: updated.id,
        detail: `Article ${sku} « ${name} » modifié (PV ${salePrice} FCFA)${propagated ? ` — TVA appliquée à ${propagated} autre(s) article(s) de la catégorie` : ""}`,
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
        taxRateId: taxRateId ?? null,
      },
    });

    const initialQty = Math.max(0, Number(input.initialQty ?? 0));
    // Une prestation de service n'a pas de fiche de stock.
    if (ctx.agencyId && !service) {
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

/** Mise à jour des prix de plusieurs articles (une écriture d'audit par article modifié). */
export async function updateItemPrices(
  ctx: { companyId: string; agencyId: string | null; userId?: string | null },
  changes: { id: string; salePrice: number; purchasePrice?: number }[],
) {
  return prisma.$transaction(async (tx) => {
    let count = 0;
    for (const c of changes) {
      const existing = await tx.item.findFirst({ where: { id: c.id, companyId: ctx.companyId } });
      if (!existing) continue;
      const sameSale = Number(existing.salePrice) === c.salePrice;
      const samePurchase = c.purchasePrice == null || Number(existing.purchasePrice) === c.purchasePrice;
      if (sameSale && samePurchase) continue;
      await tx.item.update({
        where: { id: existing.id },
        data: { salePrice: c.salePrice, ...(c.purchasePrice != null ? { purchasePrice: c.purchasePrice } : {}) },
      });
      await logAudit({
        companyId: ctx.companyId,
        userId: ctx.userId ?? null,
        agencyId: ctx.agencyId,
        action: "update",
        entity: "item",
        entityId: existing.id,
        detail: `Prix ${existing.sku} : PV ${Number(existing.salePrice)} → ${c.salePrice} FCFA${c.purchasePrice != null && !samePurchase ? ` · PA ${Number(existing.purchasePrice)} → ${c.purchasePrice} FCFA` : ""}`,
      }, tx);
      count++;
    }
    return count;
  });
}

export { InventoryStatus };
