// Administrateur principal : compte de contrôle d'une entreprise, avec tous les
// droits, invisible des autres utilisateurs (listes, journal, messagerie,
// sessions, sauvegardes). Créé uniquement depuis l'espace superadmin.
//
// Dès qu'une entreprise en a un, la gestion des agences lui est réservée : le
// directeur général (second administrateur) fait tout le reste.

import { Scope, type Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { PERM_MODULES, PERMISSION_ACTIONS, SPECIAL_RIGHT_CODES } from "@/lib/profiles";

export const PRINCIPAL_ROLE_NAME = "Administrateur principal";
/** Marque des entrées d'audit qui ne concernent que l'administrateur principal. */
export const PRINCIPAL_AUDIT_ENTITY = "principal_admin";

/** À étaler dans un `where` sur les utilisateurs. */
export const hiddenUser = { NOT: { role: { name: PRINCIPAL_ROLE_NAME } } } satisfies Prisma.UserWhereInput;
/** À étaler dans un `where` sur les profils. */
export const hiddenRole = { NOT: { name: PRINCIPAL_ROLE_NAME } } satisfies Prisma.RoleWhereInput;

export const isReservedRoleName = (name: string) => name.trim().toLowerCase() === PRINCIPAL_ROLE_NAME.toLowerCase();

export async function principalIds(companyId: string): Promise<string[]> {
  const rows = await prisma.user.findMany({ where: { companyId, role: { name: PRINCIPAL_ROLE_NAME } }, select: { id: true } });
  return rows.map((r) => r.id);
}

/** `where` du journal d'audit sans les traces de l'administrateur principal (à placer dans `AND`). */
export async function visibleAudit(companyId: string): Promise<Prisma.AuditLogWhereInput> {
  const ids = await principalIds(companyId);
  return {
    AND: [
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

/** Crée le compte principal d'une entreprise (un seul), avec tous les droits. */
export async function createPrincipalAdmin(companyId: string, login: string, passwordHash: string): Promise<string> {
  return prisma.$transaction(async (tx) => {
    const company = await tx.company.findUnique({ where: { id: companyId }, select: { id: true } });
    if (!company) throw new Error("Entreprise introuvable.");
    if (await tx.user.count({ where: { companyId, role: { name: PRINCIPAL_ROLE_NAME } } })) {
      throw new Error("Cette entreprise a déjà un administrateur principal.");
    }
    if (await tx.user.findUnique({ where: { email: login }, select: { id: true } })) throw new Error("Cet identifiant est déjà utilisé.");
    const role =
      (await tx.role.findFirst({ where: { companyId, name: PRINCIPAL_ROLE_NAME } })) ??
      (await tx.role.create({
        data: {
          companyId, name: PRINCIPAL_ROLE_NAME, description: "Compte de contrôle de l'entreprise.", scope: Scope.COMPANY, isSystem: true,
          permissions: { create: PERM_MODULES.flatMap((module) => PERMISSION_ACTIONS.map((action) => ({ module, action }))) },
          specialRights: { create: SPECIAL_RIGHT_CODES.map((code) => ({ agencyId: "", code })) },
        },
      }));
    // Le nom « Système » est ce qui apparaît sur les pièces saisies par ce compte.
    const user = await tx.user.create({
      data: { companyId, roleId: role.id, name: "Système", email: login, passwordHash, mustChangePassword: true, passwordChangedAt: new Date() },
    });
    return user.id;
  });
}
