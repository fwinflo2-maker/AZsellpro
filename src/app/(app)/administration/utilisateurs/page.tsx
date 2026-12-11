import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { getAvatars } from "@/lib/user-avatar";
import { ensureJobProfiles } from "@/lib/job-profiles";
import { UtilisateursTabs } from "./utilisateurs-tabs";
import { AdminTabs } from "../admin-tabs";
import { hiddenRole, hiddenUser, visibleAudit } from "@/lib/principal-admin";

export const instant = false;

const SENSITIVE_ACTIONS = [
  "create", "update", "delete", "suspend", "reactivate", "deactivate",
  "validate", "cancel", "close", "login_failed", "reset_password",
];

const TYPE_LABEL: Record<string, string> = { AGENCE: "Agence", DEPOT: "Dépôt", POINT_OF_SALE: "Point de vente" };

export default async function UtilisateursPage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("administration", "view")) redirect("/dashboard");
  const companyId = ctx.companyId!;

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  // Périmètre agence : comptes et journaux limités aux agences autorisées,
  // profils limités aux profils à périmètre agence.
  const agencyScope = ctx.profile.scope === "agency";
  const userScope = agencyScope
    ? { role: { scope: "AGENCY" as const }, agencies: { some: { agencyId: { in: ctx.agencyIds } } } }
    : {};
  const agencyFilter = agencyScope ? { id: { in: ctx.agencyIds } } : {};
  const logScope = agencyScope ? { agencyId: { in: ctx.agencyIds } } : {};
  const roleFilter = agencyScope ? { scope: "AGENCY" as const } : {};
  const audit = await visibleAudit(companyId);

  // Les profils métiers (comptable, caissier, commercial…) sont toujours proposés.
  await ensureJobProfiles(companyId);
  const [users, roles, agencies, activeUsers, disabledUsers, loginsToday, sensitiveLogs, auditLogs, allUsers, allAgencies] = await Promise.all([
    prisma.user.findMany({
      where: { companyId, ...userScope, ...hiddenUser },
      include: {
        role: { select: { id: true, name: true, scope: true } },
        agencies: {
          include: {
            agency: { select: { id: true, code: true, name: true, isActive: true } },
            role: { select: { id: true, name: true } },
          },
        },
        overrides: true,
        specialRightOverrides: true,
      },
      orderBy: { name: "asc" },
    }),
    prisma.role.findMany({
      where: { OR: [{ companyId }, { companyId: null }], ...roleFilter, ...hiddenRole },
      include: {
        permissions: true,
        specialRights: true,
        _count: { select: { users: true, agencyAssignments: true } },
      },
      orderBy: { name: "asc" },
    }),
    prisma.agency.findMany({
      where: { companyId, ...agencyFilter },
      orderBy: { code: "asc" },
      include: { _count: { select: { userAgencies: true, cashRegisters: true, documents: true } } },
    }),
    prisma.user.count({ where: { companyId, isActive: true, ...userScope, ...hiddenUser } }),
    prisma.user.count({ where: { companyId, isActive: false, ...userScope, ...hiddenUser } }),
    prisma.auditLog.count({ where: { companyId, action: "login", createdAt: { gte: today }, ...logScope, ...audit } }),
    prisma.auditLog.findMany({
      where: { companyId, action: { in: SENSITIVE_ACTIONS }, ...logScope, ...audit },
      orderBy: { createdAt: "desc" },
      take: 12,
    }),
    prisma.auditLog.findMany({
      where: { companyId, ...logScope, ...audit },
      orderBy: { createdAt: "desc" },
      take: 300,
    }),
    prisma.user.findMany({ where: { companyId, ...userScope, ...hiddenUser }, select: { id: true, name: true, email: true } }),
    prisma.agency.findMany({ where: { companyId, ...agencyFilter }, select: { id: true, code: true, name: true } }),
  ]);

  const userName = new Map(allUsers.map((u) => [u.id, `${u.name} (${u.email})`]));
  const agencyCode = new Map(allAgencies.map((a) => [a.id, a.code]));
  const agencyName = new Map(allAgencies.map((a) => [a.id, a.name]));
  const avatars = await getAvatars(companyId, users.map((u) => u.id));

  return (
    <div className="page-stack erp-home" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <AdminTabs />
      <UtilisateursTabs
        currentUserId={ctx.dbUser?.id ?? ""}
        kpis={{ active: activeUsers, disabled: disabledUsers, loginsToday }}
        users={users.map((u) => ({
          id: u.id,
          avatar: avatars.get(u.id) ?? null,
          name: u.name,
          email: u.email,
          roleId: u.roleId,
          roleName: u.role.name,
          roleScope: u.role.scope,
          mustChangePassword: u.mustChangePassword,
          agencies: u.agencies
            .filter((ua) => ua.agency.isActive)
            .map((ua) => ({
              id: ua.agency.id,
              code: ua.agency.code,
              name: ua.agency.name,
              roleId: ua.roleId,
              roleName: ua.role?.name ?? null,
            })),
          overrides: u.overrides.map((o) => ({
            agencyId: o.agencyId, module: o.module, action: o.action, granted: o.granted,
          })),
          specialRights: u.specialRightOverrides.map((s) => ({
            agencyId: s.agencyId, code: s.code, numericLimit: s.numericLimit != null ? Number(s.numericLimit) : null, granted: s.granted,
          })),
          isActive: u.isActive,
          lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString().slice(0, 16).replace("T", " ") : null,
          allowedHoursStart: u.allowedHoursStart,
          allowedHoursEnd: u.allowedHoursEnd,
          allowedIps: Array.isArray(u.allowedIps) ? (u.allowedIps as string[]) : [],
        }))}
        roles={roles.map((r) => ({
          id: r.id,
          name: r.name,
          description: r.description,
          scope: r.scope,
          users: r._count.users,
          agencyAssignments: r._count.agencyAssignments,
          isSystem: r.isSystem,
          grants: r.permissions.map((p) => `${p.module}:${p.action}`),
          specialRights: r.specialRights.map((s) => ({
            agencyId: s.agencyId, code: s.code, numericLimit: s.numericLimit != null ? Number(s.numericLimit) : null,
          })),
        }))}
        agenciesActive={agencies.filter((a) => a.isActive).map((a) => ({ id: a.id, code: a.code, name: a.name }))}
        agencies={agencies.map((a) => ({
          id: a.id,
          name: a.name,
          code: a.code,
          type: a.type,
          typeLabel: TYPE_LABEL[a.type] ?? a.type,
          address: a.address ?? "",
          phone: a.phone ?? "",
          isActive: a.isActive,
          users: a._count.userAgencies,
          caisses: a._count.cashRegisters,
          documents: a._count.documents,
        }))}
        sensitive={sensitiveLogs.map((a) => ({
          id: a.id,
          user: (a.userId && userName.get(a.userId)) ?? "Système",
          action: a.action,
          detail: a.detail ?? a.entity ?? "—",
          agency: a.agencyId ? agencyCode.get(a.agencyId) ?? "—" : "Siège",
          at: a.createdAt.toISOString().slice(0, 16).replace("T", " "),
        }))}
        auditLogs={auditLogs.map((l) => ({
          id: l.id,
          date: l.createdAt.toISOString().slice(0, 19).replace("T", " "),
          user: l.userId ? (userName.get(l.userId) ?? l.userId.slice(0, 8)) : "Système",
          agency: l.agencyId ? (agencyName.get(l.agencyId) ?? agencyCode.get(l.agencyId) ?? "—") : "—",
          action: l.action,
          entity: l.entity,
          entityId: l.entityId ?? "",
          detail: l.detail ?? "",
        }))}
        perms={{
          canCreate: ctx.can("administration", "create"),
          canEdit: ctx.can("administration", "edit"),
          canDelete: ctx.can("administration", "delete"),
          canExport: ctx.can("administration", "export"),
        }}
      />
    </div>
  );
}
