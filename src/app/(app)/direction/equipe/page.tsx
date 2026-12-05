import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { AGENCY_DIRECTOR_ROLES } from "@/lib/direction";
import { DirectionTabs } from "../direction-tabs";
import { AgencyTeamClient } from "./team-client";

export const instant = false;

export default async function AgencyTeamPage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx?.dbUser || !ctx.companyId) redirect("/connexion");
  if (!AGENCY_DIRECTOR_ROLES.has(ctx.dbUser.role.name)) redirect("/direction/synthese");
  const agency = ctx.agency;
  if (!agency || !ctx.agencyIds.includes(agency.id)) redirect("/direction/synthese");

  const [users, logs] = await Promise.all([
    prisma.user.findMany({
      where: { companyId: ctx.companyId, agencies: { some: { agencyId: agency.id } } },
      include: { role: { select: { name: true, scope: true } } },
      orderBy: { name: "asc" },
    }),
    prisma.auditLog.findMany({
      where: { companyId: ctx.companyId, agencyId: agency.id },
      orderBy: { createdAt: "desc" },
      take: 40,
    }),
  ]);
  const userIds = [...new Set(logs.map((log) => log.userId).filter((id): id is string => Boolean(id)))];
  const names = userIds.length
    ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })
    : [];
  const nameById = new Map(names.map((user) => [user.id, user.name]));

  return (
    <div className="page-stack">
      <header className="page-head">
        <div>
          <span className="eyebrow">Direction d’agence · {agency.code}</span>
          <h1>Équipe et activité</h1>
          <p>Comptes et dernières opérations enregistrées dans {agency.name}.</p>
        </div>
      </header>
      <DirectionTabs showTeam />
      <AgencyTeamClient
        agencyName={agency.name}
        currentUserId={ctx.dbUser.id}
        users={users.map((user) => ({
          id: user.id, name: user.name, email: user.email, active: user.isActive,
          roleName: user.role.name, isAgencyEmployee: user.role.scope === "AGENCY" && ["Utilisateur d’agence", "Utilisateur d'agence"].includes(user.role.name),
          lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
        }))}
        activity={logs.map((log) => ({
          id: log.id, date: log.createdAt.toISOString(), user: log.userId ? nameById.get(log.userId) ?? "Utilisateur" : "Système",
          action: log.action, entity: log.entity, detail: log.detail ?? "",
        }))}
      />
    </div>
  );
}
