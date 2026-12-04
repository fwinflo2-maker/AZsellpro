import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { listRegisters, listSessions } from "@/lib/cash";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { CaissesClient } from "./caisses-client";

export const instant = false;

export default async function CaissesPage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("cash", "view")) redirect("/dashboard");

  const agencyIds = scopeAgencyIds(ctx);
  const [registers, sessions, agencies] = await Promise.all([
    listRegisters(ctx.companyId!, agencyIds),
    listSessions(agencyIds, 50),
    prisma.agency.findMany({ where: { id: { in: ctx.agencyIds }, isActive: true }, select: { id: true, name: true, code: true }, orderBy: { code: "asc" } }),
  ]);

  const serializeSession = (s: Prisma.CashSessionGetPayload<{ include: { register: { include: { agency: true } }; movements: true } }>) => {
    const ins = s.movements.filter((m) => m.direction === "IN").reduce((a, m) => a + Number(m.amount), 0);
    const outs = s.movements.filter((m) => m.direction === "OUT").reduce((a, m) => a + Number(m.amount), 0);
    const theoretical = Number(s.openingAmount) + ins - outs;
    return {
      id: s.id,
      register: s.register.name,
      registerId: s.registerId,
      agency: s.register.agency.name,
      agencyCode: s.register.agency.code,
      openedAt: s.openedAt.toISOString(),
      closedAt: s.closedAt ? s.closedAt.toISOString() : null,
      opening: Number(s.openingAmount),
      theoretical: s.theoreticalAmount != null ? Number(s.theoreticalAmount) : theoretical,
      closing: s.closingAmount != null ? Number(s.closingAmount) : null,
      variance: s.variance != null ? Number(s.variance) : null,
      status: s.status,
      ins,
      outs,
      movements: s.movements.map((m) => ({
        id: m.id,
        time: m.createdAt.toISOString().slice(11, 16),
        direction: m.direction,
        amount: Number(m.amount),
        reason: m.reason,
        reference: m.reference,
      })),
    };
  };

  return (
    <CaissesClient
      registers={registers.map((r) => ({ id: r.id, name: r.name, code: r.code, agency: r.agency.name, agencyId: r.agencyId }))}
      sessions={sessions.map(serializeSession)}
      agencies={agencies}
      defaultAgencyId={ctx.agency?.id ?? agencies[0]?.id ?? ""}
      canCreate={ctx.can("cash", "create")}
      canClose={ctx.can("cash", "close")}
    />
  );
}
