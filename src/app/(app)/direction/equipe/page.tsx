import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { AGENCY_DIRECTOR_ROLES } from "@/lib/direction";
import { getAvatars } from "@/lib/user-avatar";
import { ensureJobProfiles, isAgencyStaffRole } from "@/lib/job-profiles";
import { DirectionTabs } from "../direction-tabs";
import { AgencyTeamClient } from "./team-client";
import { hiddenUser, visibleAudit } from "@/lib/principal-admin";

export const instant = false;

export default async function AgencyTeamPage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx?.dbUser || !ctx.companyId) redirect("/connexion");
  if (!AGENCY_DIRECTOR_ROLES.has(ctx.dbUser.role.name)) redirect("/direction/synthese");
  const agency = ctx.agency;
  if (!agency || !ctx.agencyIds.includes(agency.id)) redirect("/direction/synthese");

  await ensureJobProfiles(ctx.companyId);
  const [users, logs, roles] = await Promise.all([
    prisma.user.findMany({
      where: { companyId: ctx.companyId, agencies: { some: { agencyId: agency.id } }, ...hiddenUser },
      include: { role: { select: { name: true, scope: true } } },
      orderBy: { name: "asc" },
    }),
    prisma.auditLog.findMany({
      where: { companyId: ctx.companyId, agencyId: agency.id, ...(await visibleAudit(ctx.companyId)) },
      orderBy: { createdAt: "desc" },
      take: 40,
    }),
    prisma.role.findMany({ where: { companyId: ctx.companyId, scope: "AGENCY" }, select: { id: true, name: true, description: true, scope: true }, orderBy: { name: "asc" } }),
  ]);
  const userIds = [...new Set(logs.map((log) => log.userId).filter((id): id is string => Boolean(id)))];
  const names = userIds.length
    ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })
    : [];
  const nameById = new Map(names.map((user) => [user.id, user.name]));
  const avatars = await getAvatars(ctx.companyId, users.map((u) => u.id));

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
        roles={roles.filter((r) => isAgencyStaffRole(r.name, r.scope)).map((r) => ({ id: r.id, name: r.name, description: r.description ?? "" }))}
        users={users.map((user) => ({
          id: user.id, name: user.name, email: user.email, active: user.isActive, avatar: avatars.get(user.id) ?? null,
          roleName: user.role.name, isAgencyEmployee: isAgencyStaffRole(user.role.name, user.role.scope),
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
