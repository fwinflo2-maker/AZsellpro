// Chargement serveur commun aux fenêtres Caisse.

import { settleWaitingCounterReturns } from "@/lib/counter-refunds";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import type { Prisma } from "@prisma/client";
import { getSessionContext, scopeAgencyIds, type SessionContext } from "@/lib/session";
import { listRegisters, listSessions } from "@/lib/cash";
import { movementAccounts, movementParties, operatorNames, type AccountRef } from "@/lib/cash-accounts";

export interface CashMovement {
  id: string; time: string; direction: string; amount: number; reason: string | null; reference: string | null;
  /** « 6053 — Carburant… » et nom de la personne qui a saisi. */
  account: string; by: string; party: string;
}
export interface CashSession {
  id: string; register: string; registerId: string; agency: string; agencyId: string;
  openedAt: string; closedAt: string | null;
  opening: number; theoretical: number; closing: number | null; variance: number | null;
  status: string; ins: number; outs: number; movements: CashMovement[];
  /** Envoyé à la caisse coffre / en banque à la clôture, et ce qui reste dans la caisse. */
  sent: number; remaining: number;
}
export interface CashRegister { id: string; name: string; agency: string }

export async function requireCash(): Promise<SessionContext> {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("cash", "view")) redirect("/espace");
  return ctx;
}

type SessionPayload = Prisma.CashSessionGetPayload<{ include: { register: { include: { agency: true } }; movements: true } }>;

function serialize(s: SessionPayload, accounts: Map<string, AccountRef>, names: Map<string, string>, parties: Map<string, string>): CashSession {
  const ins = s.movements.filter((m) => m.direction === "IN").reduce((a, m) => a + Number(m.amount), 0);
  const outs = s.movements.filter((m) => m.direction === "OUT").reduce((a, m) => a + Number(m.amount), 0);
  // À la clôture, le versement sort de la caisse après le calcul du théorique (conservé sur la session).
  const computed = Number(s.openingAmount) + ins - outs;
  const sent = s.status === "CLOSED" && s.theoreticalAmount != null ? Math.round((Number(s.theoreticalAmount) - computed) * 100) / 100 : 0;
  return {
    id: s.id,
    sent,
    remaining: s.closingAmount != null ? Math.round((Number(s.closingAmount) - sent) * 100) / 100 : computed,
    register: s.register.name,
    registerId: s.registerId,
    agency: s.register.agency.name,
    agencyId: s.register.agencyId,
    openedAt: s.openedAt.toISOString(),
    closedAt: s.closedAt ? s.closedAt.toISOString() : null,
    opening: Number(s.openingAmount),
    theoretical: s.theoreticalAmount != null ? Number(s.theoreticalAmount) : Number(s.openingAmount) + ins - outs,
    closing: s.closingAmount != null ? Number(s.closingAmount) : null,
    variance: s.variance != null ? Number(s.variance) : null,
    status: s.status,
    ins,
    outs: outs - sent,
    movements: s.movements.map((m) => ({
      id: m.id,
      time: m.createdAt.toISOString(),
      direction: m.direction,
      amount: Number(m.amount),
      reason: m.reason,
      reference: m.reference,
      account: accounts.has(m.id) ? `${accounts.get(m.id)!.code} — ${accounts.get(m.id)!.label}` : "",
      by: (m.createdById && names.get(m.createdById)) || "",
      party: parties.get(m.id) ?? "",
    })),
  };
}

export async function loadCash(ctx: SessionContext): Promise<{ sessions: CashSession[]; registers: CashRegister[] }> {
  const agencyIds = scopeAgencyIds(ctx);
  await settleWaitingCounterReturns({ companyId: ctx.companyId!, agencyIds, userId: ctx.dbUser?.id });
  const [registers, sessions] = await Promise.all([listRegisters(ctx.companyId!, agencyIds), listSessions(agencyIds, 50)]);
  const movements = sessions.flatMap((s) => s.movements);
  const [accounts, names, parties] = await Promise.all([
    movementAccounts(ctx.companyId!, movements),
    operatorNames(movements.map((m) => m.createdById)),
    movementParties(ctx.companyId!, movements.map((m) => m.id)),
  ]);
  return {
    sessions: sessions.map((s) => serialize(s, accounts, names, parties)),
    registers: registers.map((r) => ({ id: r.id, name: r.name, agency: r.agency.name })),
  };
}
