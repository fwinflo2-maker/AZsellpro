// Chargement serveur commun aux fenêtres de la caisse coffre.

import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { canUseCoffre, ensureCoffre } from "@/lib/coffre";
import { listCashTransfers } from "@/lib/cash-transfers";
import { movementAccounts, movementParties, operatorNames } from "@/lib/cash-accounts";

export async function loadCoffre() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx?.companyId) redirect("/connexion");
  if (!canUseCoffre(ctx)) redirect("/espace");
  const coffre = await ensureCoffre(ctx.companyId, ctx.dbUser?.id);
  if (!ctx.agencyIds.includes(coffre.agencyId)) redirect("/espace");

  const [session, sums, movements, allTransfers] = await Promise.all([
    prisma.cashSession.findUniqueOrThrow({ where: { id: coffre.sessionId }, select: { openingAmount: true } }),
    prisma.cashMovement.groupBy({ by: ["direction"], where: { sessionId: coffre.sessionId }, _sum: { amount: true } }),
    prisma.cashMovement.findMany({ where: { sessionId: coffre.sessionId }, orderBy: { createdAt: "desc" }, take: 40 }),
    listCashTransfers(ctx.companyId, ctx.agencyIds),
  ]);
  const total = (direction: string) => Number(sums.find((s) => s.direction === direction)?._sum.amount ?? 0);
  const pending = allTransfers.filter((t) => t.status === "pending");
  const [accounts, names, parties] = await Promise.all([
    movementAccounts(ctx.companyId, movements),
    operatorNames(movements.map((m) => m.createdById)),
    movementParties(ctx.companyId, movements.map((m) => m.id)),
  ]);
  return {
    ctx,
    coffre,
    balance: Math.round((Number(session.openingAmount) + total("IN") - total("OUT")) * 100) / 100,
    movements: movements.map((m) => ({ id: m.id, at: m.createdAt.toISOString(), direction: m.direction, amount: Number(m.amount), reason: m.reason, reference: m.reference,
      account: accounts.has(m.id) ? `${accounts.get(m.id)!.code} — ${accounts.get(m.id)!.label}` : "—",
      by: (m.createdById && names.get(m.createdById)) || "—",
      party: parties.get(m.id) ?? "",
    })),
    /** Recettes des agences en route vers le coffre. */
    incoming: pending.filter((t) => t.destination === "head_office"),
    /** Sorties du coffre dont la réception (banque ou agence) n'est pas encore confirmée. */
    outgoing: pending.filter((t) => t.sessionId === coffre.sessionId),
  };
}
