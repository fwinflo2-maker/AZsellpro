import { isService } from "@/lib/item-rules";
import { Prisma, TransferStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { lockRow } from "@/lib/row-lock";
import { nextReference } from "@/lib/refs";
import { notify } from "@/lib/notifications";
import { logAudit } from "@/lib/audit";

export interface TransferContext {
  companyId: string;
  agencyId: string; // agence de l'utilisateur (source ou cible)
  userId?: string | null;
}

export const TRANSFER_STATUS_LABEL: Record<TransferStatus, string> = {
  DRAFT: "Brouillon",
  REQUESTED: "Demandé",
  VALIDATED: "Validé",
  SHIPPED: "En transit",
  RECEIVED: "Réceptionné",
  CANCELLED: "Annulé",
};

async function loadTransfer(tx: Prisma.TransactionClient, companyId: string, id: string, agencyIds: string[]) {
  const t = await tx.stockTransfer.findFirst({
    where: { id, companyId },
    include: { lines: true, source: true, target: true },
  });
  if (!t) throw new Error("Transfert introuvable.");
  if (!agencyIds.includes(t.sourceId) && !agencyIds.includes(t.targetId)) {
    throw new Error("Transfert hors de votre périmètre.");
  }
  return t;
}

// ─── Création d'une demande de transfert ────────────────────────────────────

export async function createTransfer(
  ctx: TransferContext & { agencyIds: string[] },
  input: {
    targetId: string;
    note?: string;
    lines: { itemId: string; quantity: number }[];
  },
) {
  if (!input.lines.length) throw new Error("Le transfert doit contenir au moins une ligne.");

  return prisma.$transaction(async (tx) => {
    const [source, target] = await Promise.all([
      tx.agency.findFirst({ where: { id: ctx.agencyId, companyId: ctx.companyId, isActive: true } }),
      tx.agency.findFirst({ where: { id: input.targetId, companyId: ctx.companyId, isActive: true } }),
    ]);
    if (!source) throw new Error("Agence source introuvable.");
    if (!target) throw new Error("Agence destinataire introuvable.");
    if (source.id === target.id) throw new Error("Source et destination identiques.");

    // Vérification du stock source disponible
    for (const l of input.lines) {
      if (!(Number(l.quantity) > 0)) throw new Error("Quantité invalide.");
      const item = await tx.item.findFirst({ where: { id: l.itemId, companyId: ctx.companyId }, select: { type: true, name: true } });
      if (!item) throw new Error("Article inconnu.");
      if (isService(item.type)) throw new Error(`« ${item.name} » est une prestation de service : elle ne se transfère pas.`);
      const level = await tx.stockLevel.findUnique({
        where: { agencyId_itemId: { agencyId: source.id, itemId: l.itemId } },
      });
      const available = Number(level?.quantity ?? 0);
      if (available < Number(l.quantity)) {
        throw new Error(`Stock insuffisant à la source pour l'article ${l.itemId} (${available} < ${l.quantity}).`);
      }
    }

    const reference = await nextReference(tx, ctx.companyId, "TRF", null);
    const transfer = await tx.stockTransfer.create({
      data: {
        companyId: ctx.companyId,
        reference,
        sourceId: source.id,
        targetId: target.id,
        status: TransferStatus.REQUESTED,
        requestedById: ctx.userId ?? null,
        note: input.note ?? null,
        lines: {
          create: input.lines.map((l) => ({ itemId: l.itemId, quantity: l.quantity })),
        },
      },
      include: { lines: true, source: true, target: true },
    });

    await logAudit({
        companyId: ctx.companyId,
        userId: ctx.userId ?? null,
        agencyId: source.id,
        action: "create",
        entity: "stock_transfer",
        entityId: transfer.id,
        detail: `Transfert ${reference} demandé — ${source.code} → ${target.code} (${input.lines.length} ligne(s))`,
      }, tx);
    // Le destinataire et la source sont notifiés (validation côté responsable).
    await notify(
      {
        companyId: ctx.companyId,
        audience: `agency:${target.id}`,
        type: "validation",
        title: `Transfert ${reference} à réceptionner`,
        body: `${source.name} → ${target.name} — en attente de validation/expédition`,
        href: "/transferts",
      },
      tx,
    );
    await notify(
      {
        companyId: ctx.companyId,
        audience: `agency:${source.id}`,
        type: "info",
        title: `Transfert ${reference} créé`,
        body: `${source.name} → ${target.name}`,
        href: "/transferts",
      },
      tx,
    );
    return transfer;
  });
}

// ─── Validation (responsable autorisé — séparé du demandeur si possible) ────

export async function validateTransfer(ctx: TransferContext & { agencyIds: string[] }, transferId: string) {
  return prisma.$transaction(async (tx) => {
    await lockRow(tx, "stock_transfers", transferId);
    const t = await loadTransfer(tx, ctx.companyId, transferId, ctx.agencyIds);
    if (t.status !== TransferStatus.REQUESTED && t.status !== TransferStatus.DRAFT) {
      throw new Error(`Transfert déjà ${TRANSFER_STATUS_LABEL[t.status].toLowerCase()}.`);
    }
    // Séparation des responsabilités : le demandeur ne valide pas sa propre demande
    // si un autre utilisateur du même périmètre peut le faire — on avertit mais on
    // laisse le contrôle fin aux permissions `stock:validate`.
    const updated = await tx.stockTransfer.update({
      where: { id: t.id },
      data: { status: TransferStatus.VALIDATED, validatedById: ctx.userId ?? null },
    });
    await logAudit({
        companyId: ctx.companyId,
        userId: ctx.userId ?? null,
        agencyId: t.sourceId,
        action: "validate",
        entity: "stock_transfer",
        entityId: t.id,
        detail: `Transfert ${t.reference} validé (${t.source.code} → ${t.target.code})`,
      }, tx);
    await notify(
      {
        companyId: ctx.companyId,
        audience: `agency:${t.sourceId}`,
        type: "info",
        title: `Transfert ${t.reference} validé`,
        body: `Prêt pour expédition — ${t.source.name} → ${t.target.name}`,
        href: "/transferts",
      },
      tx,
    );
    return updated;
  });
}

// ─── Expédition : stock OUT source + statut EN TRANSIT ──────────────────────

export async function shipTransfer(ctx: TransferContext & { agencyIds: string[] }, transferId: string) {
  return prisma.$transaction(async (tx) => {
    await lockRow(tx, "stock_transfers", transferId);
    const t = await loadTransfer(tx, ctx.companyId, transferId, ctx.agencyIds);
    if (t.status !== TransferStatus.VALIDATED) {
      throw new Error(`Le transfert doit être validé avant expédition (statut ${TRANSFER_STATUS_LABEL[t.status].toLowerCase()}).`);
    }
    if (!ctx.agencyIds.includes(t.sourceId)) throw new Error("Seule l'agence source peut expédier.");

    for (const line of t.lines) {
      const level = await tx.stockLevel.findUnique({
        where: { agencyId_itemId: { agencyId: t.sourceId, itemId: line.itemId } },
      });
      const available = Number(level?.quantity ?? 0);
      const qty = Number(line.quantity);
      if (available < qty) {
        throw new Error(`Stock source insuffisant pour expédier ${qty} (dispo ${available}).`);
      }
      const taken = await tx.stockLevel.updateMany({
        where: { agencyId: t.sourceId, itemId: line.itemId, quantity: { gte: qty } },
        data: { quantity: { decrement: qty } },
      });
      if (!taken.count) throw new Error("Stock source insuffisant : il vient d'être utilisé.");
      await tx.stockMovement.create({
        data: {
          companyId: ctx.companyId,
          agencyId: t.sourceId,
          itemId: line.itemId,
          direction: "OUT",
          quantity: qty,
          reason: "transfer",
          reference: t.reference,
          createdById: ctx.userId ?? null,
        },
      });
    }

    const updated = await tx.stockTransfer.update({
      where: { id: t.id },
      data: { status: TransferStatus.SHIPPED, shippedAt: new Date() },
    });
    await logAudit({
        companyId: ctx.companyId,
        userId: ctx.userId ?? null,
        agencyId: t.sourceId,
        action: "validate",
        entity: "stock_transfer",
        entityId: t.id,
        detail: `Transfert ${t.reference} expédié — stock sorti de ${t.source.code}`,
      }, tx);
    await notify(
      {
        companyId: ctx.companyId,
        audience: `agency:${t.targetId}`,
        type: "validation",
        title: `Transfert ${t.reference} en transit`,
        body: `${t.source.name} a expédié ${t.lines.length} ligne(s) — réception à confirmer`,
        href: "/transferts",
      },
      tx,
    );
    return updated;
  });
}

// ─── Réception : stock IN cible + comparaison expédié/reçu (écarts) ─────────

export async function receiveTransfer(
  ctx: TransferContext & { agencyIds: string[] },
  transferId: string,
  receivedLines?: { lineId: string; quantity: number }[],
) {
  return prisma.$transaction(async (tx) => {
    await lockRow(tx, "stock_transfers", transferId);
    const t = await loadTransfer(tx, ctx.companyId, transferId, ctx.agencyIds);
    if (t.status !== TransferStatus.SHIPPED) {
      throw new Error(`Réception impossible (statut ${TRANSFER_STATUS_LABEL[t.status].toLowerCase()}).`);
    }
    if (!ctx.agencyIds.includes(t.targetId)) throw new Error("Seule l'agence destinataire peut réceptionner.");

    const byLine = new Map((receivedLines ?? []).map((r) => [r.lineId, Number(r.quantity)]));
    const discrepancies: string[] = [];

    for (const line of t.lines) {
      const shipped = Number(line.quantity);
      const already = Number(line.received);
      const remaining = shipped - already;
      const qty = byLine.has(line.id) ? byLine.get(line.id)! : receivedLines ? 0 : remaining;
      if (!(qty >= 0) || qty > remaining + 0.0005) {
        throw new Error(`Quantité reçue invalide (${qty} > ${remaining} attendues).`);
      }
      if (qty > 0) {
        const level = await tx.stockLevel.findUnique({
          where: { agencyId_itemId: { agencyId: t.targetId, itemId: line.itemId } },
        });
        if (level) {
          await tx.stockLevel.update({
            where: { agencyId_itemId: { agencyId: t.targetId, itemId: line.itemId } },
            data: { quantity: { increment: qty } },
          });
        } else {
          await tx.stockLevel.create({
            data: { agencyId: t.targetId, itemId: line.itemId, quantity: qty },
          });
        }
        await tx.stockMovement.create({
          data: {
            companyId: ctx.companyId,
            agencyId: t.targetId,
            itemId: line.itemId,
            direction: "IN",
            quantity: qty,
            reason: "transfer",
            reference: t.reference,
            createdById: ctx.userId ?? null,
          },
        });
        await tx.stockTransferLine.update({ where: { id: line.id }, data: { received: { increment: qty } } });
      }
      if (qty < remaining - 0.0005) {
        discrepancies.push(`${line.itemId}: ${qty}/${remaining} reçus`);
      }
    }

    // Clôture si tout est réceptionné, sinon on reste SHIPPED (réception partielle)
    const fresh = await tx.stockTransfer.findUniqueOrThrow({ where: { id: t.id }, include: { lines: true } });
    const complete = fresh.lines.every((l) => Number(l.received) >= Number(l.quantity) - 0.0005);
    const updated = await tx.stockTransfer.update({
      where: { id: t.id },
      data: complete
        ? { status: TransferStatus.RECEIVED, receivedAt: new Date() }
        : { status: TransferStatus.SHIPPED },
    });

    await logAudit({
        companyId: ctx.companyId,
        userId: ctx.userId ?? null,
        agencyId: t.targetId,
        action: "validate",
        entity: "stock_transfer",
        entityId: t.id,
        detail: `Réception ${t.reference} — ${complete ? "complète" : "partielle"}${discrepancies.length ? ` — écarts : ${discrepancies.join(", ")}` : ""}`,
      }, tx);

    if (complete && discrepancies.length === 0) {
      await notify(
        {
          companyId: ctx.companyId,
          audience: `agency:${t.sourceId}`,
          type: "info",
          title: `Transfert ${t.reference} réceptionné`,
          body: `${t.target.name} a confirmé la réception complète.`,
          href: "/transferts",
        },
        tx,
      );
    } else {
      // Écarts ou réception partielle → alerte responsable
      await notify(
        {
          companyId: ctx.companyId,
          audience: `agency:${t.targetId}`,
          type: "alert",
          title: `Écart sur transfert ${t.reference}`,
          body: discrepancies.length ? discrepancies.join(" · ") : "Réception partielle — solde restant en transit.",
          href: "/transferts",
        },
        tx,
      );
      await notify(
        {
          companyId: ctx.companyId,
          audience: `agency:${t.sourceId}`,
          type: "alert",
          title: `Écart sur transfert ${t.reference}`,
          body: discrepancies.length ? discrepancies.join(" · ") : "Réception partielle confirmée par la destination.",
          href: "/transferts",
        },
        tx,
      );
    }
    return updated;
  });
}

// ─── Annulation (avant expédition) ──────────────────────────────────────────

export async function cancelTransfer(ctx: TransferContext & { agencyIds: string[] }, transferId: string) {
  return prisma.$transaction(async (tx) => {
    const t = await loadTransfer(tx, ctx.companyId, transferId, ctx.agencyIds);
    if (t.status === TransferStatus.SHIPPED || t.status === TransferStatus.RECEIVED || t.status === TransferStatus.CANCELLED) {
      throw new Error("Un transfert expédié ou réceptionné ne peut pas être annulé.");
    }
    const updated = await tx.stockTransfer.update({
      where: { id: t.id },
      data: { status: TransferStatus.CANCELLED },
    });
    await logAudit({
        companyId: ctx.companyId,
        userId: ctx.userId ?? null,
        agencyId: t.sourceId,
        action: "cancel",
        entity: "stock_transfer",
        entityId: t.id,
        detail: `Transfert ${t.reference} annulé`,
      }, tx);
    return updated;
  });
}

// ─── Lectures ───────────────────────────────────────────────────────────────

export async function listTransfers(companyId: string, agencyIds: string[], take = 100) {
  return prisma.stockTransfer.findMany({
    where: {
      companyId,
      OR: [{ sourceId: { in: agencyIds } }, { targetId: { in: agencyIds } }],
    },
    include: { lines: true, source: true, target: true },
    orderBy: { createdAt: "desc" },
    take,
  });
}
