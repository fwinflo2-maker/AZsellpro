// Ventes et prix au-dessous du prix d'achat : détection et « vu » par utilisateur.

import { DocStatus, DocType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { isBelowCost } from "@/lib/item-rules";
import { notify } from "@/lib/notifications";
import { getWorkspaceHome } from "@/lib/workspaces";
import type { SessionContext } from "@/lib/session";

export interface BelowCostInput {
  /** Lignes d'une vente (prix unitaire HT, remise en %). */
  lines?: { itemId?: string | null; unitPrice: number; quantity?: number; discount?: number }[];
  /** Remise globale HT de la vente. */
  discount?: number;
  /** Fiches articles en cours de saisie ; un prix absent reprend celui de la fiche. */
  items?: { id?: string; name?: string; salePrice?: number; purchasePrice?: number }[];
  /** Lignes d'une commande fournisseur. */
  purchases?: { itemId: string; unitPrice: number }[];
}

/** Noms des articles concernés. Aucun montant : tous les profils ne voient pas le coût. */
export async function findBelowCost(companyId: string, input: BelowCostInput): Promise<string[]> {
  const ids = [
    ...(input.lines ?? []).map((l) => l.itemId),
    ...(input.items ?? []).map((i) => i.id),
    ...(input.purchases ?? []).map((l) => l.itemId),
  ].filter((id): id is string => Boolean(id));
  const items = await prisma.item.findMany({
    where: { companyId, id: { in: [...new Set(ids)] } },
    select: { id: true, name: true, salePrice: true, purchasePrice: true },
  });
  const byId = new Map(items.map((i) => [i.id, i]));
  const names = new Set<string>();

  const gross = (input.lines ?? []).reduce((s, l) => s + (l.quantity ?? 1) * l.unitPrice * (1 - (l.discount ?? 0) / 100), 0);
  const keep = gross > 0 ? Math.max(0, gross - (input.discount ?? 0)) / gross : 1;
  for (const l of input.lines ?? []) {
    const item = l.itemId ? byId.get(l.itemId) : undefined;
    if (item && isBelowCost(l.unitPrice * (1 - (l.discount ?? 0) / 100) * keep, Number(item.purchasePrice))) names.add(item.name);
  }
  for (const i of input.items ?? []) {
    const item = i.id ? byId.get(i.id) : undefined;
    const sale = i.salePrice ?? Number(item?.salePrice ?? 0);
    const cost = i.purchasePrice ?? Number(item?.purchasePrice ?? 0);
    if (isBelowCost(sale, cost)) names.add(i.name ?? item?.name ?? "Article");
  }
  for (const l of input.purchases ?? []) {
    const item = byId.get(l.itemId);
    // Un article sans prix de vente n'est pas encore tarifé.
    if (item && Number(item.salePrice) > 0 && isBelowCost(Number(item.salePrice), l.unitPrice)) names.add(item.name);
  }
  return [...names];
}

export interface BelowCostSale {
  id: string;
  reference: string;
  date: string;
  customer: string;
  seller: string;
  /** Vente faite par l'utilisateur connecté : c'est à lui de corriger. */
  mine: boolean;
  total: number;
  /** Le vendeur a confirmé son prix (affiché à la direction). */
  confirmedBySeller: boolean;
  /** Toutes les lignes de la facture ; `flagged` = vendue sous le prix d'achat. */
  lines: { id: string; name: string; quantity: number; unitPrice: number; discount: number; flagged: boolean }[];
}

const seenKey = (userId: string) => `alert.below_cost.seen.${userId}`;

async function seenIds(companyId: string, userId: string): Promise<string[]> {
  const row = await prisma.companySetting.findFirst({ where: { companyId, key: seenKey(userId) }, select: { value: true } });
  return Array.isArray(row?.value) ? row.value.filter((v): v is string => typeof v === "string") : [];
}

export async function markSaleSeen(companyId: string, userId: string, documentId: string) {
  const value = [...new Set([...(await seenIds(companyId, userId)), documentId])].slice(-500);
  const key = seenKey(userId);
  await prisma.companySetting.upsert({
    where: { companyId_key: { companyId, key } },
    create: { companyId, key, value },
    update: { value },
  });
}

/**
 * Factures des 90 derniers jours vendues au-dessous du prix d'achat, pas encore
 * marquées « vu ». Le coût retenu est celui de la sortie de stock, sinon celui de la fiche.
 */
export async function belowCostSales(p: {
  companyId: string;
  userId: string;
  agencyIds: string[];
  /** Direction et administrateurs : toutes les ventes ; sinon les siennes. */
  all: boolean;
}): Promise<BelowCostSale[]> {
  const since = new Date(Date.now() - 90 * 86_400_000);
  const docs = await prisma.salesDocument.findMany({
    where: {
      companyId: p.companyId,
      agencyId: { in: p.agencyIds },
      type: DocType.INVOICE,
      status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID, DocStatus.PAID] },
      createdAt: { gte: since },
      ...(p.all ? {} : { createdById: p.userId }),
    },
    select: {
      id: true, reference: true, issueDate: true, createdById: true, total: true, subtotal: true, discount: true,
      customer: { select: { name: true } },
      creator: { select: { name: true } },
      lines: { select: { id: true, itemId: true, description: true, quantity: true, unitPrice: true, discount: true, item: { select: { name: true, purchasePrice: true } } } },
    },
    orderBy: { createdAt: "desc" },
  });
  if (!docs.length) return [];
  const moves = await prisma.stockMovement.findMany({
    where: { companyId: p.companyId, reason: "sale", direction: "OUT", createdAt: { gte: since }, reference: { in: docs.map((d) => d.reference) } },
    select: { reference: true, itemId: true, unitCost: true },
  });
  const costs = new Map(moves.map((m) => [`${m.reference}|${m.itemId}`, Number(m.unitCost ?? 0)]));
  const seen = new Set(await seenIds(p.companyId, p.userId));
  const confirmations = p.all
    ? await prisma.companySetting.findMany({
        where: { companyId: p.companyId, key: { in: [...new Set(docs.map((d) => seenKey(d.createdById ?? "")))] } },
        select: { key: true, value: true },
      })
    : [];
  const confirmed = new Map(confirmations.map((c) => [c.key, Array.isArray(c.value) ? c.value : []]));

  return docs.flatMap((d) => {
    if (seen.has(d.id)) return [];
    const net = Number(d.subtotal);
    const keep = net > 0 ? net / (net + Number(d.discount)) : 1;
    const lines = d.lines.map((l) => ({
      id: l.id,
      name: l.item?.name ?? l.description,
      quantity: Number(l.quantity),
      unitPrice: Number(l.unitPrice),
      discount: Number(l.discount),
      flagged: Boolean(l.item) && isBelowCost(
        Number(l.unitPrice) * (1 - Number(l.discount) / 100) * keep,
        costs.get(`${d.reference}|${l.itemId}`) || Number(l.item!.purchasePrice),
      ),
    }));
    if (!lines.some((l) => l.flagged)) return [];
    return [{
      id: d.id,
      reference: d.reference,
      date: d.issueDate.toISOString().slice(0, 10),
      customer: d.customer.name,
      seller: d.creator?.name ?? "—",
      mine: d.createdById === p.userId,
      total: Number(d.total),
      confirmedBySeller: Boolean(confirmed.get(seenKey(d.createdById ?? ""))?.includes(d.id)),
      lines,
    }];
  });
}

/** Prévient la direction et les comptes administrateurs de ce qui a été décidé sur une vente signalée. */
export async function notifyDirection(companyId: string, actorId: string, documentId: string, title: string, body: string) {
  const users = await prisma.user.findMany({
    where: { companyId, isActive: true, id: { not: actorId } },
    select: { id: true, role: { select: { name: true } } },
  });
  for (const u of users) {
    const role = getWorkspaceHome({ profile: { roleLabel: u.role.name } } as SessionContext).role;
    if (role !== "admin" && role !== "dg") continue;
    await notify({ companyId, userId: u.id, type: "alert", title, body, href: `/documents/${documentId}` });
  }
}
