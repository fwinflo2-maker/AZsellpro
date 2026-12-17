import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { getAvatars } from "@/lib/user-avatar";
import { DIRECTOR_ROLE_NAMES, ensureJobProfiles } from "@/lib/job-profiles";
import { UtilisateursTabs } from "./utilisateurs-tabs";
import { AdminTabs } from "../admin-tabs";
import { hiddenRole, hiddenUser, SECONDARY_ADMIN_ROLE_NAME } from "@/lib/principal-admin";

export const instant = false;

export default async function UtilisateursPage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("administration", "view")) redirect("/dashboard");
  const companyId = ctx.companyId!;

  // Périmètre agence : comptes et journaux limités aux agences autorisées,
  // profils limités aux profils à périmètre agence.
  const agencyScope = ctx.profile.scope === "agency";
  const userScope = agencyScope
    ? { role: { scope: "AGENCY" as const }, agencies: { some: { agencyId: { in: ctx.agencyIds } } } }
    : {};
  const agencyFilter = agencyScope ? { id: { in: ctx.agencyIds } } : {};
  const roleFilter = agencyScope ? { scope: "AGENCY" as const } : {};

  // Les profils métiers (comptable, caissier, commercial…) sont toujours proposés.
  await ensureJobProfiles(companyId);
  const [users, roles, agencies] = await Promise.all([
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
      where: { companyId, ...agencyFilter, isActive: true },
      orderBy: { code: "asc" },
      select: { id: true, code: true, name: true },
    }),
  ]);

  const avatars = await getAvatars(companyId, users.map((u) => u.id));

  const userRows = users.map((u) => ({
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
  }));

  // Compte administrateur : proposé à l'administrateur principal (ou signalé à
  // la direction tant qu'aucun compte principal n'existe).
  const secondaryRole = roles.find((r) => r.name === SECONDARY_ADMIN_ROLE_NAME);
  const noPrincipal = !ctx.isPrincipal && ctx.canManageAgencies && !!ctx.dbUser && DIRECTOR_ROLE_NAMES.includes(ctx.dbUser.role.name);
  const adminAccount = secondaryRole && (ctx.isPrincipal || noPrincipal)
    ? { isPrincipal: ctx.isPrincipal, roleId: secondaryRole.id, holders: userRows.filter((u) => u.roleId === secondaryRole.id) }
    : undefined;

  return (
    <div className="page-stack erp-home" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <AdminTabs />
      <UtilisateursTabs
        currentUserId={ctx.dbUser?.id ?? ""}
        users={userRows}
        adminAccount={adminAccount}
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
        agencies={agencies}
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
