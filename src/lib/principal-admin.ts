// Administrateur principal : compte de contrôle d'une entreprise, avec tous les
// droits, invisible des autres utilisateurs (listes, journal, messagerie,
// sessions, sauvegardes). Créé uniquement depuis l'espace superadmin.
//
// Dès qu'une entreprise en a un, la gestion des agences lui est réservée : le
// directeur général (second administrateur) fait tout le reste.

import { Scope, type Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { PERM_MODULES, PERMISSION_ACTIONS, SPECIAL_RIGHT_CODES } from "@/lib/profiles";
import { usernameError } from "@/lib/login-id";

export const PRINCIPAL_ROLE_NAME = "Administrateur principal";
export const SECONDARY_ADMIN_ROLE_NAME = "Administrateur secondaire";
export const displayRoleName = (name: string) => name === SECONDARY_ADMIN_ROLE_NAME ? "Administrateur" : name;
/** Marque des entrées d'audit qui ne concernent que l'administrateur principal. */
export const PRINCIPAL_AUDIT_ENTITY = "principal_admin";
/** Action d'audit d'une pièce supprimée par l'administrateur principal (`lib/purge.ts`) : son historique est masqué. */
export const PURGE_AUDIT_ACTION = "purge";

/** À étaler dans un `where` sur les utilisateurs. */
export const hiddenUser = { NOT: { role: { name: PRINCIPAL_ROLE_NAME } } } satisfies Prisma.UserWhereInput;
/** À étaler dans un `where` sur les profils. */
export const hiddenRole = { NOT: { name: PRINCIPAL_ROLE_NAME } } satisfies Prisma.RoleWhereInput;

export const isReservedRoleName = (name: string) =>
  [PRINCIPAL_ROLE_NAME, SECONDARY_ADMIN_ROLE_NAME].some((reserved) => name.trim().toLowerCase() === reserved.toLowerCase());

export async function principalIds(companyId: string): Promise<string[]> {
  const rows = await prisma.user.findMany({ where: { companyId, role: { name: PRINCIPAL_ROLE_NAME } }, select: { id: true } });
  return rows.map((r) => r.id);
}

/** `where` du journal d'audit sans les traces de l'administrateur principal (à placer dans `AND`). */
export async function visibleAudit(companyId: string): Promise<Prisma.AuditLogWhereInput> {
  const accounts = await prisma.user.findMany({ where: { companyId, role: { name: PRINCIPAL_ROLE_NAME } }, select: { id: true, email: true } });
  const purged = await prisma.auditLog.findMany({ where: { companyId, entity: PRINCIPAL_AUDIT_ENTITY, action: PURGE_AUDIT_ACTION }, select: { entityId: true } });
  const ids = [...accounts.map((a) => a.id), ...purged.flatMap((p) => (p.entityId ? [p.entityId] : []))];
  return {
    AND: [
      // Les connexions sont tracées sans identifiant d'utilisateur, avec le login en tête du détail.
      ...accounts.map((a) => ({ NOT: { action: { in: ["login", "login_failed"] }, detail: { startsWith: a.email } } })),
      { entity: { not: PRINCIPAL_AUDIT_ENTITY } },
      ...(ids.length
        ? [
            { OR: [{ userId: null }, { userId: { notIn: ids } }] },
            { OR: [{ entityId: null }, { entityId: { notIn: ids } }] },
          ]
        : []),
    ],
  };
}

async function ensurePrincipalRole(tx: Prisma.TransactionClient, companyId: string, requiresTwoFactor: boolean) {
  return (
    (await tx.role.findFirst({ where: { companyId, name: PRINCIPAL_ROLE_NAME } })) ??
    (await tx.role.create({
      data: {
        companyId, name: PRINCIPAL_ROLE_NAME, description: "Compte de contrôle de l'entreprise.", scope: Scope.COMPANY, isSystem: true,
        requiresTwoFactor,
        permissions: { create: PERM_MODULES.flatMap((module) => PERMISSION_ACTIONS.map((action) => ({ module, action }))) },
        specialRights: { create: SPECIAL_RIGHT_CODES.map((code) => ({ agencyId: "", code })) },
      },
    }))
  );
}

/** Fait d'un compte existant l'administrateur principal de son entreprise. */
export async function promoteToPrincipal(companyId: string, userId: string): Promise<void> {
  const user = await prisma.user.findFirstOrThrow({ where: { id: userId, companyId }, select: { role: { select: { requiresTwoFactor: true } } } });
  await prisma.$transaction(async (tx) => {
    const role = await ensurePrincipalRole(tx, companyId, user.role.requiresTwoFactor);
    await tx.user.update({ where: { id: userId }, data: { roleId: role.id } });
    // Aucune restriction héritée ne doit réduire ses droits.
    await tx.userAgency.updateMany({ where: { userId }, data: { roleId: null } });
    await tx.userPermissionOverride.deleteMany({ where: { userId } });
    await tx.specialRightOverride.deleteMany({ where: { userId } });
  });
}

const PROMOTION_KEY = "security.principal_promoted";

/**
 * Entreprises déjà enregistrées : leur administrateur actuel devient
 * l'administrateur principal (même identifiant, même mot de passe). Une seule
 * fois ; l'ancien profil de chacun est conservé pour pouvoir revenir en arrière.
 */
export async function promoteCurrentAdmins(): Promise<number> {
  if (await prisma.platformSetting.findUnique({ where: { key: PROMOTION_KEY }, select: { key: true } })) return 0;
  const { DIRECTOR_ROLE_NAMES } = await import("@/lib/job-profiles");
  const companies = await prisma.company.findMany({ select: { id: true } });
  const done: Record<string, { userId: string; previousRoleId: string }> = {};
  for (const { id: companyId } of companies) {
    if (await prisma.user.count({ where: { companyId, role: { name: PRINCIPAL_ROLE_NAME } } })) continue;
    // L'administrateur actuel : le plus ancien compte actif de direction ou d'administration.
    const admin = await prisma.user.findFirst({
      where: {
        companyId, isActive: true,
        role: { scope: Scope.COMPANY, OR: [{ name: { in: DIRECTOR_ROLE_NAMES } }, { permissions: { some: { module: "administration", action: "delete" } } }] },
      },
      orderBy: { createdAt: "asc" },
      select: { id: true, roleId: true },
    });
    if (!admin) continue;
    await promoteToPrincipal(companyId, admin.id);
    done[companyId] = { userId: admin.id, previousRoleId: admin.roleId };
  }
  await prisma.platformSetting.create({ data: { key: PROMOTION_KEY, value: done } });
  return Object.keys(done).length;
}

/** Crée le compte principal d'une entreprise (un seul), avec tous les droits. */
export async function createPrincipalAdmin(companyId: string, login: string, passwordHash: string): Promise<string> {
  const invalidLogin = usernameError(login);
  if (invalidLogin) throw new Error(invalidLogin);
  return prisma.$transaction(async (tx) => {
    const company = await tx.company.findUnique({ where: { id: companyId }, select: { id: true } });
    if (!company) throw new Error("Entreprise introuvable.");
    if (await tx.user.count({ where: { companyId, role: { name: PRINCIPAL_ROLE_NAME } } })) {
      throw new Error("Cette entreprise a déjà un administrateur principal.");
    }
    if (await tx.user.findUnique({ where: { email: login }, select: { id: true } })) throw new Error("Cet identifiant est déjà utilisé.");
    const role = await ensurePrincipalRole(tx, companyId, false);
    // Le nom « Système » est ce qui apparaît sur les pièces saisies par ce compte.
    const user = await tx.user.create({
      data: { companyId, roleId: role.id, name: "Système", email: login, passwordHash, mustChangePassword: true, passwordChangedAt: new Date() },
    });
    return user.id;
  });
}

/** Administrateur principal ou secondaire : il choisit lui-même sa caisse, rien n'est présélectionné. */
export const picksOwnRegister = (ctx: { isPrincipal: boolean; dbUser?: { role: { name: string } } | null }) =>
  ctx.isPrincipal || ctx.dbUser?.role.name === SECONDARY_ADMIN_ROLE_NAME;
