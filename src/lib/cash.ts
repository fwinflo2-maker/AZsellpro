import { Prisma, SessionStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { notify } from "@/lib/notifications";
import { logAudit } from "@/lib/audit";

export interface CashContext {
  companyId: string;
  agencyId: string;
  userId?: string | null;
}

export const PAYMENT_METHOD_LABEL: Record<string, string> = {
  cash: "Espèces",
  bank: "Banque",
  mobile_money: "Mobile Money",
  check: "Chèque",
  avoir: "Avoir",
};

async function findOpenSession(tx: Prisma.TransactionClient, registerId: string) {
  return tx.cashSession.findFirst({
    where: { registerId, status: SessionStatus.OPEN },
    orderBy: { openedAt: "desc" },
  });
}

// ─── Ouverture de session ───────────────────────────────────────────────────

export async function openCashSession(
  ctx: CashContext,
  input: { registerId: string; openingAmount: number },
) {
  if (!(input.openingAmount >= 0)) throw new Error("Fond de caisse invalide.");

  return prisma.$transaction(async (tx) => {
    const register = await tx.cashRegister.findFirst({
      where: { id: input.registerId, agencyId: ctx.agencyId, isActive: true },
      include: { agency: true },
    });
    if (!register) throw new Error("Caisse introuvable pour cette agence.");

    const existing = await findOpenSession(tx, register.id);
    if (existing) throw new Error("Une session est déjà ouverte sur cette caisse.");

    const session = await tx.cashSession.create({
      data: {
        registerId: register.id,
        openedById: ctx.userId!,
        openingAmount: input.openingAmount,
        status: SessionStatus.OPEN,
      },
    });
    await logAudit({
        companyId: ctx.companyId,
        userId: ctx.userId ?? null,
        agencyId: ctx.agencyId,
        action: "create",
        entity: "cash_session",
        entityId: session.id,
        detail: `Session caisse ouverte — ${register.name} — fond ${input.openingAmount} FCFA`,
      }, tx);
    return session;
  });
}

// ─── Mouvement de caisse (décaissement autorisé, entrée manuelle) ───────────

export async function addCashMovement(
  ctx: CashContext,
  input: {
    sessionId: string;
    direction: "IN" | "OUT";
    amount: number;
    reason?: string;
    reference?: string;
  },
) {
  if (!(input.amount > 0)) throw new Error("Montant invalide.");
  if (input.direction === "OUT" && !input.reason?.trim()) {
    throw new Error("Un motif est obligatoire pour un décaissement.");
  }

  return prisma.$transaction(async (tx) => {
    const session = await tx.cashSession.findFirst({
      where: { id: input.sessionId },
      include: { register: true },
    });
    if (!session) throw new Error("Session introuvable.");
    if (session.register.agencyId !== ctx.agencyId) throw new Error("Session hors de votre agence.");
    if (session.status !== SessionStatus.OPEN) throw new Error("Session déjà clôturée.");

    const movement = await tx.cashMovement.create({
      data: {
        sessionId: session.id,
        direction: input.direction,
        amount: input.amount,
        reason: input.reason ?? null,
        reference: input.reference ?? null,
        createdById: ctx.userId ?? null,
      },
    });
    await logAudit({
        companyId: ctx.companyId,
        userId: ctx.userId ?? null,
        agencyId: ctx.agencyId,
        action: "create",
        entity: "cash_movement",
        entityId: movement.id,
        detail: `${input.direction === "IN" ? "Entrée" : "Sortie"} caisse ${input.amount} FCFA — ${input.reason ?? ""}`,
      }, tx);
    return movement;
  });
}

// ─── Enregistrement d'un encaissement espèces dans la session ouverte ───────
// Appelé par le workflow de vente quand le paiement est en espèces et qu'une
// session est ouverte sur une caisse de l'agence.

export async function recordCashReceipt(
  tx: Prisma.TransactionClient,
  ctx: { companyId: string; agencyId: string; userId?: string | null },
  input: { amount: number; reference?: string; reason?: string },
) {
  // Plusieurs caisses possibles par agence : on rattache à la première caisse
  // ayant une session ouverte (et non à la première caisse active, qui peut
  // n'avoir aucune session).
  const registers = await tx.cashRegister.findMany({
    where: { agencyId: ctx.agencyId, isActive: true },
    orderBy: { code: "asc" },
  });
  for (const register of registers) {
    const session = await findOpenSession(tx, register.id);
    if (!session) continue;
    return tx.cashMovement.create({
      data: {
        sessionId: session.id,
        direction: "IN",
        amount: input.amount,
        reason: input.reason ?? "Encaissement vente",
        reference: input.reference ?? null,
        createdById: ctx.userId ?? null,
      },
    });
  }
  return null;
}

// ─── Clôture : solde théorique, comptage physique, écart ────────────────────

export async function closeCashSession(
  ctx: CashContext & { agencyIds?: string[] },
  input: { sessionId: string; countedAmount: number; note?: string },
) {
  return prisma.$transaction(async (tx) => {
    const session = await tx.cashSession.findFirst({
      where: { id: input.sessionId },
      include: { register: { include: { agency: true } }, movements: true },
    });
    if (!session) throw new Error("Session introuvable.");
    if (session.register.agencyId !== ctx.agencyId) throw new Error("Session hors de votre agence.");
    if (session.status !== SessionStatus.OPEN) throw new Error("Session déjà clôturée.");

    let ins = 0;
    let outs = 0;
    for (const m of session.movements) {
      const amt = Number(m.amount);
      if (m.direction === "IN") ins += amt;
      else outs += amt;
    }
    const theoretical = Number(session.openingAmount) + ins - outs;
    const variance = Number(input.countedAmount) - theoretical;

    const updated = await tx.cashSession.update({
      where: { id: session.id },
      data: {
        status: SessionStatus.CLOSED,
        closedAt: new Date(),
        closedById: ctx.userId ?? null,
        closingAmount: input.countedAmount,
        theoreticalAmount: theoretical,
        variance,
      },
    });

    await logAudit({
        companyId: ctx.companyId,
        userId: ctx.userId ?? null,
        agencyId: ctx.agencyId,
        action: "close",
        entity: "cash_session",
        entityId: session.id,
        detail: `Clôture ${session.register.name} — théorique ${theoretical} / compté ${input.countedAmount} / écart ${variance} FCFA`,
      }, tx);

    if (Math.abs(variance) > 0.005) {
      await notify(
        {
          companyId: ctx.companyId,
          audience: `agency:${ctx.agencyId}`,
          type: "alert",
          title: `Écart de caisse ${variance > 0 ? "+" : ""}${variance.toLocaleString("fr-FR")} FCFA`,
          body: `${session.register.name} — théorique ${theoretical.toLocaleString("fr-FR")} / compté ${Number(input.countedAmount).toLocaleString("fr-FR")}${input.note ? ` — ${input.note}` : ""}`,
          href: "/caisses",
        },
        tx,
      );
    }
    return updated;
  });
}

// ─── Lectures ───────────────────────────────────────────────────────────────

export async function listRegisters(companyId: string, agencyIds: string[]) {
  return prisma.cashRegister.findMany({
    where: { agencyId: { in: agencyIds }, isActive: true },
    include: { agency: true },
    orderBy: { code: "asc" },
  });
}

export async function listSessions(agencyIds: string[], take = 50) {
  return prisma.cashSession.findMany({
    where: { register: { agencyId: { in: agencyIds } } },
    include: {
      register: { include: { agency: true } },
      movements: { orderBy: { createdAt: "asc" } },
      _count: { select: { movements: true } },
    },
    orderBy: { openedAt: "desc" },
    take,
  });
}
