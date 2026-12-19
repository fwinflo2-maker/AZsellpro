"use server";

import { revalidatePath } from "next/cache";
import bcrypt from "bcryptjs";
import { AgencyType, ApprovalDocType, Prisma, Scope } from "@prisma/client";
import { getSessionContext } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { PERMISSION_ACTIONS, PERM_MODULES, isSpecialRightCode, type PermissionAction, type PermModule } from "@/lib/profiles";
import { can as permCan, resolvePermissions, validateUserDraft } from "@/lib/permissions";
import { effectivePermissions, type SessionUser } from "@/lib/session-profile";
import {
  getPasswordPolicy, validatePassword, isPasswordReused, recordPasswordHistory,
  notifySecurity, revokeAllUserSessions,
} from "@/lib/security";
import { hiddenRole, hiddenUser, isReservedRoleName } from "@/lib/principal-admin";
import { normalizeLogin } from "@/lib/login-id";

export interface AdminResult {
  ok: boolean;
  error?: string;
  /** Identifiant de l'entité créée (lecas échéant). */
  id?: string;
}

const ADMIN_PATHS = ["/administration"];

function revalidateAdmin() {
  for (const p of ADMIN_PATHS) revalidatePath(p);
}

async function requireAdmin(action: PermissionAction) {
  const ctx = await getSessionContext();
  if (!ctx) return { error: "Session expirée." as const };
  if (!ctx.can("administration", "view")) return { error: "Accès administration refusé." as const };
  if (!ctx.can("administration", action)) return { error: `Permission « ${action} » refusée sur l'administration.` as const };
  return { ctx };
}

/**
 * Périmètre « entreprise » : les réglages nationaux (profils, droits, circuits
 * génériques, délégations) sont réservés aux profils COMPANY. Un acteur à
 * périmètre agence ne peut gérer que les agences et comptes de ses agences.
 */
function companyScopeError(ctx: { profile: { scope: string } }): string | null {
  return ctx.profile.scope === "agency"
    ? "Cette action est réservée au coordinateur de l'entreprise."
    : null;
}

/** Vrai si l'utilisateur visé est rattaché à au moins une agence du périmètre. */
async function userInAgencyScope(ctx: { companyId: string | null; agencyIds: string[] }, userId: string): Promise<boolean> {
  const link = await prisma.userAgency.findFirst({
    where: { userId, agencyId: { in: ctx.agencyIds } },
    select: { id: true },
  });
  return Boolean(link);
}

// ─── Garde « dernier administrateur » ────────────────────────────────────────

const ADMIN_MODULE: PermModule = "administration";
const ADMIN_ACTION: PermissionAction = "delete";

/**
 * Ensemble des utilisateurs actifs capables d'administrer (droit
 * administration:delete sur au moins un périmètre : consolidé ou une agence).
 */
async function adminCapableUserIds(companyId: string): Promise<Set<string>> {
  const users = await prisma.user.findMany({
    where: { companyId, isActive: true, ...hiddenUser },
    include: {
      role: { include: { permissions: true } },
      agencies: { include: { role: { include: { permissions: true } } } },
      overrides: true,
    },
  });
  const ids = new Set<string>();
  for (const u of users) {
    const su = u as unknown as SessionUser;
    if (permCan(effectivePermissions(su, null), ADMIN_MODULE, ADMIN_ACTION)) { ids.add(u.id); continue; }
    for (const ua of u.agencies) {
      if (permCan(effectivePermissions(su, ua.agencyId), ADMIN_MODULE, ADMIN_ACTION)) { ids.add(u.id); break; }
    }
  }
  return ids;
}

interface AccessConfig {
  roleId: string;
  agencyIds: string[];
  /** agencyId → roleId spécifique ("" ou absent = profil principal). */
  agencyRoles?: Record<string, string>;
  /** agencyId "" = toutes les agences. */
  overrides?: { agencyId: string; module: string; action: string; granted: boolean }[];
}

/**
 * L'utilisateur visé reste-t-il administrateur après application de la
 * configuration d'accès fournie ? Utilisé pour ne jamais verrouiller le
 * dernier compte capable d'administrer.
 */
async function remainsAdminCapable(
  companyId: string,
  target: { id: string; roleId: string; agencyIds: string[]; agencyRoles: Record<string, string>; overrides: AccessConfig["overrides"] },
): Promise<boolean> {
  const roleIds = new Set<string>([target.roleId, ...Object.values(target.agencyRoles)]);
  const roles = await prisma.role.findMany({
    where: { id: { in: [...roleIds] }, OR: [{ companyId }, { companyId: null }] },
    include: { permissions: true },
  });
  const roleById = new Map(roles.map((r) => [r.id, r]));

  const overridesFor = (agencyId: string) =>
    (target.overrides ?? []).filter((o) => o.agencyId === "" || o.agencyId === agencyId);

  const hasAdmin = (baseRoleId: string | undefined, agencyId: string | null): boolean => {
    const role = baseRoleId ? roleById.get(baseRoleId) : undefined;
    if (!role) return false;
    const perms = resolvePermissions(
      role.permissions,
      overridesFor("").filter((o) => agencyId === null || o.agencyId === ""),
      agencyId ? overridesFor(agencyId).filter((o) => o.agencyId === agencyId) : [],
    );
    return permCan(perms, ADMIN_MODULE, ADMIN_ACTION);
  };

  // Périmètre consolidé (toutes agences) : rôle principal + surcharges globales.
  if (hasAdmin(target.roleId, null)) return true;
  // Chaque agence rattachée avec son rôle spécifique éventuel.
  for (const agencyId of target.agencyIds) {
    if (hasAdmin(target.agencyRoles[agencyId] ?? target.roleId, agencyId)) return true;
  }
  return false;
}

// ─── Agences ────────────────────────────────────────────────────────────────

export async function saveAgencyAction(input: {
  id?: string;
  name: string;
  code: string;
  type: "AGENCE" | "DEPOT" | "POINT_OF_SALE";
  address?: string;
  phone?: string;
  parentId?: string | null;
  managerId?: string | null;
  /** Utilisateurs existants à rattacher à l'agence (ajout uniquement). */
  userIds?: string[];
}): Promise<AdminResult> {
  const guard = await requireAdmin(input.id ? "edit" : "create");
  if ("error" in guard) return { ok: false, error: guard.error };
  const { ctx } = guard;
  if (!ctx.canManageAgencies) return { ok: false, error: "Vous n'avez pas accès à la gestion des agences." };
  const companyId = ctx.companyId!;
  const agencyScope = ctx.profile.scope === "agency";
  const name = input.name.trim();
  const code = input.code.trim().toUpperCase();
  if (!name || !code) return { ok: false, error: "Nom et code requis." };
  if (input.parentId === input.id) return { ok: false, error: "Une agence ne peut pas être sa propre agence mère." };
  if (agencyScope && !input.id) {
    return { ok: false, error: "La création d'agence est réservée au coordinateur de l'entreprise." };
  }

  try {
    // La mère et le responsable doivent appartenir à la société.
    if (input.parentId) {
      const parent = await prisma.agency.findFirst({ where: { id: input.parentId, companyId } });
      if (!parent) return { ok: false, error: "Agence mère introuvable." };
      if (agencyScope && !ctx.agencyIds.includes(parent.id)) {
        return { ok: false, error: "L'agence mère est hors de votre périmètre." };
      }
    }
    if (input.managerId) {
      const mgr = await prisma.user.findFirst({ where: { id: input.managerId, companyId, isActive: true, ...hiddenUser } });
      if (!mgr) return { ok: false, error: "Responsable introuvable ou inactif." };
      if (agencyScope && !(await userInAgencyScope(ctx, mgr.id))) {
        return { ok: false, error: "Le responsable doit appartenir à votre périmètre d'agences." };
      }
    }
    const data = {
      name,
      code,
      type: input.type as AgencyType,
      address: input.address?.trim() || null,
      phone: input.phone?.trim() || null,
      parentId: input.parentId || null,
      managerId: input.managerId || null,
    };
    let teamIds: string[] = [];
    if (input.userIds?.length) {
      const team = await prisma.user.findMany({ where: { id: { in: input.userIds }, companyId, isActive: true, role: { scope: "AGENCY" }, ...hiddenUser }, select: { id: true } });
      teamIds = team.map((u) => u.id);
      if (agencyScope) {
        for (const uid of teamIds) {
          if (!(await userInAgencyScope(ctx, uid))) return { ok: false, error: "Un utilisateur choisi est hors de votre périmètre d'agences." };
        }
      }
    }
    const attachTeam = async (agencyId: string) => {
      if (!teamIds.length) return;
      await prisma.userAgency.createMany({ data: teamIds.map((userId) => ({ userId, agencyId })), skipDuplicates: true });
    };
    if (input.id) {
      const agency = await prisma.agency.findFirst({ where: { id: input.id, companyId } });
      if (!agency) return { ok: false, error: "Agence introuvable." };
      if (agencyScope && !ctx.agencyIds.includes(agency.id)) {
        return { ok: false, error: "Cette agence est hors de votre périmètre." };
      }
      await prisma.agency.update({ where: { id: agency.id }, data });
      await attachTeam(agency.id);
      await logAudit({ companyId, userId: ctx.dbUser?.id, agencyId: agency.id, action: "update", entity: "agency", entityId: agency.id, detail: `Agence ${code} modifiée` });
    } else {
      const created = await prisma.agency.create({ data: { ...data, companyId } });
      await attachTeam(created.id);
      if (created.type !== "DEPOT") {
        await prisma.cashRegister.create({ data: { agencyId: created.id, code: "CA-01", name: `Caisse ${created.code}` } });
      }
      await logAudit({ companyId, userId: ctx.dbUser?.id, agencyId: created.id, action: "create", entity: "agency", entityId: created.id, detail: `Agence ${code} « ${name} » créée` });
    }
    revalidateAdmin();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur lors de l'enregistrement." };
  }
}

export async function toggleAgencyAction(id: string, activate: boolean): Promise<AdminResult> {
  const guard = await requireAdmin(activate ? "edit" : "delete");
  if ("error" in guard) return { ok: false, error: guard.error };
  const { ctx } = guard;
  try {
    if (!ctx.canManageAgencies) return { ok: false, error: "Vous n'avez pas accès à la gestion des agences." };
    const agency = await prisma.agency.findFirst({ where: { id, companyId: ctx.companyId! } });
    if (!agency) return { ok: false, error: "Agence introuvable." };
    if (ctx.profile.scope === "agency" && !ctx.agencyIds.includes(agency.id)) {
      return { ok: false, error: "Cette agence est hors de votre périmètre." };
    }
    await prisma.agency.update({ where: { id }, data: { isActive: activate } });
    await logAudit({
      companyId: ctx.companyId!, userId: ctx.dbUser?.id, agencyId: id,
      action: activate ? "reactivate" : "deactivate", entity: "agency", entityId: id,
      detail: `Agence ${agency.code} ${activate ? "réactivée" : "désactivée"}`,
    });
    revalidateAdmin();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

// ─── Utilisateurs ───────────────────────────────────────────────────────────

export async function saveUserAction(input: {
  id?: string;
  name: string;
  email: string;
  password?: string;
  roleId: string;
  agencyIds: string[];
  /** agencyId → roleId spécifique à cette agence (absent = profil principal). */
  agencyRoles?: Record<string, string>;
  /** Surcharges de droits — agencyId "" = toutes les agences. */
  overrides?: { agencyId: string; module: string; action: string; granted: boolean }[];
  /** Surcharges de droits spéciaux — agencyId "" = toutes les agences. */
  specialRights?: { agencyId: string; code: string; numericLimit?: number | null; granted: boolean }[];
  /** Restrictions de connexion optionnelles (PROMPT D §4). */
  allowedHoursStart?: string | null;
  allowedHoursEnd?: string | null;
  allowedIps?: string[];
}): Promise<AdminResult> {
  const guard = await requireAdmin(input.id ? "edit" : "create");
  if ("error" in guard) return { ok: false, error: guard.error };
  const { ctx } = guard;
  const companyId = ctx.companyId!;

  const draftErrors = validateUserDraft(
    { name: input.name, email: input.email, password: input.password, roleId: input.roleId, agencyIds: input.agencyIds },
    { requirePassword: !input.id, requireUsername: !input.id },
  );
  if (draftErrors.length) return { ok: false, error: draftErrors[0].message };
  const name = input.name.trim();
  const email = normalizeLogin(input.email);

  try {
    const role = await prisma.role.findFirst({ where: { id: input.roleId, OR: [{ companyId }, { companyId: null }], ...hiddenRole } });
    if (!role) return { ok: false, error: "Profil introuvable." };

    if (role.scope === "AGENCY" && !input.agencyIds.length) {
      return { ok: false, error: "Ce profil est limité à des agences : rattachez au moins une agence." };
    }

    // Un seul compte de direction générale par entreprise : l'administrateur.
    const { DIRECTOR_ROLE_NAMES } = await import("@/lib/job-profiles");
    if (role.companyId && DIRECTOR_ROLE_NAMES.includes(role.name)) {
      const other = await prisma.user.findFirst({
        where: { companyId, id: input.id ? { not: input.id } : undefined, role: { name: { in: DIRECTOR_ROLE_NAMES } }, ...hiddenUser },
        select: { name: true },
      });
      if (other) return { ok: false, error: `Il ne peut y avoir qu'un seul directeur général : ce profil est déjà attribué à ${other.name}.` };
    }

    // Périmètre agence : seuls des comptes « Utilisateur d'agence » rattachés
    // aux agences autorisées peuvent être gérés depuis ce niveau.
    const agencyScope = ctx.profile.scope === "agency";
    if (agencyScope) {
      if (role.scope !== "AGENCY") {
        return { ok: false, error: "Vous ne pouvez gérer que des comptes à périmètre agence." };
      }
      if (!input.agencyIds.length || input.agencyIds.some((aid) => !ctx.agencyIds.includes(aid))) {
        return { ok: false, error: "Les agences attribuées doivent appartenir à votre périmètre." };
      }
      if (Object.keys(input.agencyRoles ?? {}).some((aid) => aid !== "" && !ctx.agencyIds.includes(aid))) {
        return { ok: false, error: "Rattachement d'agence hors de votre périmètre." };
      }
      if ((input.overrides ?? []).some((o) => o.agencyId === "")) {
        return { ok: false, error: "Les surcharges de droits globales sont réservées au coordinateur." };
      }
      if ((input.specialRights ?? []).some((s) => s.agencyId === "")) {
        return { ok: false, error: "Les droits spéciaux globaux sont réservés au coordinateur." };
      }
    }

    // Valide les rôles spécifiques par agence et les surcharges.
    const agencyRoles = input.agencyRoles ?? {};
    const specificRoleIds = [...new Set(Object.values(agencyRoles).filter(Boolean))];
    const specificRoles = specificRoleIds.length
      ? await prisma.role.findMany({ where: { id: { in: specificRoleIds }, OR: [{ companyId }, { companyId: null }], ...hiddenRole }, select: { id: true } })
      : [];
    const validRoleIds = new Set([role.id, ...specificRoles.map((r) => r.id)]);
    for (const rid of Object.values(agencyRoles)) {
      if (rid && !validRoleIds.has(rid)) return { ok: false, error: "Profil d'agence inconnu." };
    }

    const validAgencyIds = (
      await prisma.agency.findMany({ where: { id: { in: input.agencyIds }, companyId, isActive: true }, select: { id: true } })
    ).map((a) => a.id);
    const validAgencySet = new Set(validAgencyIds);
    for (const aid of Object.keys(agencyRoles)) {
      if (aid !== "" && !validAgencySet.has(aid)) return { ok: false, error: "Agence de rattachement invalide." };
    }

    const validModules = new Set<string>(PERM_MODULES);
    const validActions = new Set<string>(PERMISSION_ACTIONS);
    const overrides = (input.overrides ?? []).filter(
      (o) => (o.agencyId === "" || validAgencySet.has(o.agencyId)) && validModules.has(o.module) && validActions.has(o.action),
    );
    const specialRights = (input.specialRights ?? []).filter(
      (s) => (s.agencyId === "" || validAgencySet.has(s.agencyId)) && isSpecialRightCode(s.code),
    );

    // Restrictions de connexion : horaires "HH:MM" et liste d'IP (CIDR non géré,
    // préfixe "x.y.*" accepté — voir checkLoginRestrictions).
    const hhmm = /^([01]?\d|2[0-3]):[0-5]\d$/;
    const hoursStart = input.allowedHoursStart?.trim() || null;
    const hoursEnd = input.allowedHoursEnd?.trim() || null;
    if ((hoursStart && !hhmm.test(hoursStart)) || (hoursEnd && !hhmm.test(hoursEnd))) {
      return { ok: false, error: "Horaires au format HH:MM (ex. 08:00)." };
    }
    if ((hoursStart == null) !== (hoursEnd == null)) {
      return { ok: false, error: "Définissez les deux bornes horaires ou aucune." };
    }
    const allowedIps = (input.allowedIps ?? []).map((s) => s.trim()).filter(Boolean).slice(0, 50);

    // Politique de mots de passe (PROMPT D §3) : longueur, complexité,
    // historique des anciens mots de passe interdits.
    const policy = await getPasswordPolicy(companyId);
    if (input.password) {
      const perr = validatePassword(input.password, policy);
      if (perr) return { ok: false, error: perr };
      if (input.id && (await isPasswordReused(input.id, input.password, policy.historyCount))) {
        return { ok: false, error: `Ce mot de passe a déjà été utilisé (historique des ${policy.historyCount} derniers).` };
      }
    }
    const restrictionData = {
      allowedHoursStart: hoursStart,
      allowedHoursEnd: hoursEnd,
      allowedIps: allowedIps.length ? allowedIps : Prisma.DbNull,
    };

    if (input.id) {
      const user = await prisma.user.findFirst({
        where: { id: input.id, companyId, ...hiddenUser },
        include: { overrides: true, specialRightOverrides: true, role: { select: { scope: true } } },
      });
      if (!user) return { ok: false, error: "Utilisateur introuvable." };
      if (agencyScope) {
        if (user.role.scope !== "AGENCY" || !(await userInAgencyScope(ctx, user.id))) {
          return { ok: false, error: "Ce compte est hors de votre périmètre d'agences." };
        }
      }

      // Garde dernier administrateur : si l'utilisateur est le seul capable
      // d'administrer, la nouvelle configuration doit conserver ce droit.
      const admins = await adminCapableUserIds(companyId);
      if (admins.has(user.id) && admins.size <= 1) {
        const stillAdmin = await remainsAdminCapable(companyId, {
          id: user.id,
          roleId: role.id,
          agencyIds: validAgencyIds,
          agencyRoles: Object.fromEntries(Object.entries(agencyRoles).filter(([k, v]) => validAgencySet.has(k) && v)),
          overrides,
        });
        if (!stillAdmin) {
          return { ok: false, error: "Opération impossible : c'est le dernier compte administrateur. Nommez d'abord un autre administrateur." };
        }
      }

      const data: Record<string, unknown> = { name, email, roleId: role.id, ...restrictionData };
      // Tout mot de passe défini par un admin est temporaire → changement forcé.
      let newHash: string | null = null;
      if (input.password) {
        newHash = await bcrypt.hash(input.password, 10);
        data.passwordHash = newHash;
        data.mustChangePassword = true;
        data.passwordChangedAt = new Date();
      }
      await prisma.$transaction(async (tx) => {
        await tx.user.update({ where: { id: user.id }, data });
        await tx.userAgency.deleteMany({ where: { userId: user.id } });
        if (validAgencyIds.length) {
          await tx.userAgency.createMany({
            data: validAgencyIds.map((agencyId) => ({
              userId: user.id,
              agencyId,
              roleId: agencyRoles[agencyId] || null,
            })),
          });
        }
        await tx.userPermissionOverride.deleteMany({ where: { userId: user.id } });
        if (overrides.length) {
          await tx.userPermissionOverride.createMany({
            data: overrides.map((o) => ({ userId: user.id, ...o })),
          });
        }
        await tx.specialRightOverride.deleteMany({ where: { userId: user.id } });
        if (specialRights.length) {
          await tx.specialRightOverride.createMany({
            data: specialRights.map((s) => ({
              userId: user.id,
              agencyId: s.agencyId,
              code: s.code,
              numericLimit: s.numericLimit ?? null,
              granted: s.granted,
            })),
          });
        }
      });
      const before = {
        roleId: user.roleId,
        overrides: user.overrides.map((o) => `${o.agencyId}|${o.module}:${o.action}=${o.granted}`).sort(),
        specialRights: user.specialRightOverrides.map((s) => `${s.agencyId}|${s.code}=${s.granted}${s.numericLimit != null ? `≤${s.numericLimit}` : ""}`).sort(),
      };
      const after = {
        roleId: role.id,
        overrides: overrides.map((o) => `${o.agencyId}|${o.module}:${o.action}=${o.granted}`).sort(),
        specialRights: specialRights.map((s) => `${s.agencyId}|${s.code}=${s.granted}${s.numericLimit != null ? `≤${s.numericLimit}` : ""}`).sort(),
      };
      await logAudit({
        companyId, userId: ctx.dbUser?.id, action: "update", entity: "user", entityId: user.id,
        detail: `Utilisateur ${email} modifié — droits avant/après : ${JSON.stringify({ avant: before, après: after })}`,
      });
      if (newHash) await recordPasswordHistory(user.id, newHash, policy.historyCount);
      // Alerte sécurité : modification des droits d'un compte (PROMPT D §7).
      if (JSON.stringify(before) !== JSON.stringify(after)) {
        await notifySecurity(companyId, "rights_change", "Droits utilisateur modifiés", `Les droits de ${email} ont été modifiés par ${ctx.dbUser?.email ?? "un admin"}.`);
      }
    } else {
      if (!input.password || input.password.length < 8) return { ok: false, error: "Mot de passe requis (8 caractères min.)." };
      const exists = await prisma.user.findUnique({ where: { email } });
      if (exists) return { ok: false, error: "Cet identifiant est déjà utilisé." };
      const user = await prisma.user.create({
        data: {
          companyId,
          roleId: role.id,
          name,
          email,
          passwordHash: await bcrypt.hash(input.password, 10),
          mustChangePassword: true,
          passwordChangedAt: new Date(),
          ...restrictionData,
          agencies: {
            create: validAgencyIds.map((agencyId) => ({ agencyId, roleId: agencyRoles[agencyId] || null })),
          },
          overrides: { create: overrides.map((o) => o) },
          specialRightOverrides: {
            create: specialRights.map((s) => ({
              agencyId: s.agencyId,
              code: s.code,
              numericLimit: s.numericLimit ?? null,
              granted: s.granted,
            })),
          },
        },
      });
      await logAudit({ companyId, userId: ctx.dbUser?.id, action: "create", entity: "user", entityId: user.id, detail: `Utilisateur ${email} créé (${role.name})` });
    }
    revalidateAdmin();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur lors de l'enregistrement." };
  }
}

export async function toggleUserAction(id: string, activate: boolean): Promise<AdminResult> {
  const guard = await requireAdmin(activate ? "edit" : "delete");
  if ("error" in guard) return { ok: false, error: guard.error };
  const { ctx } = guard;
  try {
    const user = await prisma.user.findFirst({
      where: { id, companyId: ctx.companyId!, ...hiddenUser },
      include: { role: { select: { scope: true } } },
    });
    if (!user) return { ok: false, error: "Utilisateur introuvable." };
    if (user.id === ctx.dbUser?.id) return { ok: false, error: "Vous ne pouvez pas suspendre votre propre compte." };
    if (ctx.profile.scope === "agency" && (user.role.scope !== "AGENCY" || !(await userInAgencyScope(ctx, user.id)))) {
      return { ok: false, error: "Ce compte est hors de votre périmètre d'agences." };
    }
    if (!activate) {
      const admins = await adminCapableUserIds(ctx.companyId!);
      if (admins.has(user.id) && admins.size <= 1) {
        return { ok: false, error: "Impossible de désactiver le dernier compte administrateur. Nommez d'abord un autre administrateur." };
      }
    }
    await prisma.user.update({ where: { id }, data: { isActive: activate } });
    await logAudit({
      companyId: ctx.companyId!, userId: ctx.dbUser?.id,
      action: activate ? "reactivate" : "suspend", entity: "user", entityId: id,
      detail: `Utilisateur ${user.email} ${activate ? "réactivé" : "suspendu"}`,
    });
    revalidateAdmin();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function deleteUserAction(id: string): Promise<AdminResult> {
  const guard = await requireAdmin("delete");
  if ("error" in guard) return { ok: false, error: guard.error };
  const { ctx } = guard;
  const companyId = ctx.companyId!;
  try {
    const user = await prisma.user.findFirst({
      where: { id, companyId, ...hiddenUser },
      include: { role: { select: { scope: true } } },
    });
    if (!user) return { ok: false, error: "Utilisateur introuvable." };
    if (user.id === ctx.dbUser?.id) return { ok: false, error: "Vous ne pouvez pas supprimer votre propre compte." };
    if (ctx.profile.scope === "agency" && (user.role.scope !== "AGENCY" || !(await userInAgencyScope(ctx, user.id)))) {
      return { ok: false, error: "Ce compte est hors de votre périmètre d'agences." };
    }
    const admins = await adminCapableUserIds(companyId);
    if (admins.has(user.id) && admins.size <= 1) {
      return { ok: false, error: "Impossible de supprimer le dernier compte administrateur. Nommez d'abord un autre administrateur." };
    }

    await prisma.$transaction(async (tx) => {
      await tx.agency.updateMany({ where: { companyId, managerId: user.id }, data: { managerId: null } });
      await tx.salesDocument.updateMany({ where: { companyId, createdById: user.id }, data: { createdById: null } });
      await tx.delegation.deleteMany({ where: { companyId, OR: [{ fromUserId: user.id }, { toUserId: user.id }] } });
      await tx.user.delete({ where: { id: user.id } });
    });

    await logAudit({
      companyId,
      userId: ctx.dbUser?.id,
      action: "delete",
      entity: "user",
      entityId: id,
      detail: `Employé ${user.name} (${user.email}) supprimé définitivement`,
    });
    revalidateAdmin();
    revalidatePath("/administration/utilisateurs");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur lors de la suppression." };
  }
}

export async function resetPasswordAction(id: string, password: string): Promise<AdminResult> {
  const guard = await requireAdmin("edit");
  if ("error" in guard) return { ok: false, error: guard.error };
  const { ctx } = guard;
  try {
    const user = await prisma.user.findFirst({
      where: { id, companyId: ctx.companyId!, ...hiddenUser },
      include: { role: { select: { scope: true } } },
    });
    if (!user) return { ok: false, error: "Utilisateur introuvable." };
    if (ctx.profile.scope === "agency" && (user.role.scope !== "AGENCY" || !(await userInAgencyScope(ctx, user.id)))) {
      return { ok: false, error: "Ce compte est hors de votre périmètre d'agences." };
    }
    const policy = await getPasswordPolicy(ctx.companyId!);
    const perr = validatePassword(password, policy);
    if (perr) return { ok: false, error: perr };
    if (await isPasswordReused(id, password, policy.historyCount)) {
      return { ok: false, error: `Ce mot de passe a déjà été utilisé (historique des ${policy.historyCount} derniers).` };
    }
    const hash = await bcrypt.hash(password, 10);
    // Le mot de passe choisi par l'admin est temporaire : changement forcé à la connexion.
    await prisma.user.update({
      where: { id },
      data: { passwordHash: hash, mustChangePassword: true, passwordChangedAt: new Date() },
    });
    await recordPasswordHistory(id, hash, policy.historyCount);
    // Réinitialisation = compromettre possible : toutes les sessions sont révoquées.
    await revokeAllUserSessions(id);
    await logAudit({ companyId: ctx.companyId!, userId: ctx.dbUser?.id, action: "update", entity: "user", entityId: id, detail: `Mot de passe réinitialisé pour ${user.email} — sessions révoquées` });
    revalidateAdmin();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

// ─── Permissions (matrice rôles × modules × actions) ────────────────────────

export async function saveRolePermissionsAction(roleId: string, grants: { module: string; action: string }[]): Promise<AdminResult> {
  const guard = await requireAdmin("edit");
  if ("error" in guard) return { ok: false, error: guard.error };
  const { ctx } = guard;
  const scopeErr = companyScopeError(ctx);
  if (scopeErr) return { ok: false, error: scopeErr };

  const validModules = new Set<string>(PERM_MODULES);
  const validActions = new Set<string>(PERMISSION_ACTIONS);
  const clean = grants.filter((g) => validModules.has(g.module) && validActions.has(g.action));

  try {
    const role = await prisma.role.findFirst({ where: { id: roleId, OR: [{ companyId: ctx.companyId! }, { companyId: null }], ...hiddenRole } });
    if (!role) return { ok: false, error: "Profil introuvable." };
    if (role.isSystem) {
      return { ok: false, error: `Le profil système « ${role.name} » n'est pas modifiable — dupliquez-le pour créer une variante.` };
    }
    const before = await prisma.rolePermission.findMany({ where: { roleId: role.id } });
    const beforeKeys = before.map((p) => `${p.module}:${p.action}`).sort();
    await prisma.$transaction(async (tx) => {
      await tx.rolePermission.deleteMany({ where: { roleId: role.id } });
      if (clean.length) {
        await tx.rolePermission.createMany({
          data: clean.map((g) => ({ roleId: role.id, module: g.module, action: g.action })),
        });
      }
    });
    const afterKeys = clean.map((g) => `${g.module}:${g.action}`).sort();
    await logAudit({
      companyId: ctx.companyId!, userId: ctx.dbUser?.id, action: "update", entity: "role", entityId: role.id,
      detail: `Permissions du profil « ${role.name} » mises à jour — avant/après : ${JSON.stringify({ avant: beforeKeys, après: afterKeys })}`,
    });
    if (JSON.stringify(beforeKeys) !== JSON.stringify(afterKeys)) {
      await notifySecurity(ctx.companyId!, "rights_change", "Permissions d'un profil modifiées", `Les droits du profil « ${role.name} » ont été réécrits par ${ctx.dbUser?.email ?? "un admin"}.`);
    }
    revalidateAdmin();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

/**
 * Bascule des droits précis sur un rôle (matrice de l'écran Utilisateurs).
 * Ne touche que les couples module/action fournis — les autres droits du rôle
 * (impression, clôture, réouverture…) sont préservés.
 */
export async function toggleRoleGrantsAction(
  roleId: string,
  toggles: { module: string; action: string; granted: boolean }[],
): Promise<AdminResult> {
  const guard = await requireAdmin("edit");
  if ("error" in guard) return { ok: false, error: guard.error };
  const { ctx } = guard;
  const scopeErr = companyScopeError(ctx);
  if (scopeErr) return { ok: false, error: scopeErr };

  const validModules = new Set<string>(PERM_MODULES);
  const validActions = new Set<string>(PERMISSION_ACTIONS);
  const clean = toggles.filter((t) => validModules.has(t.module) && validActions.has(t.action));
  if (!clean.length) return { ok: true };

  try {
    const role = await prisma.role.findFirst({ where: { id: roleId, OR: [{ companyId: ctx.companyId! }, { companyId: null }], ...hiddenRole } });
    if (!role) return { ok: false, error: "Profil introuvable." };
    if (role.isSystem) {
      return { ok: false, error: `Le profil système « ${role.name} » n'est pas modifiable — dupliquez-le pour créer une variante.` };
    }

    const before = await prisma.rolePermission.findMany({
      where: { roleId: role.id, agencyId: null, OR: clean.map((t) => ({ module: t.module, action: t.action })) },
      select: { module: true, action: true },
    });
    const beforeKeys = before.map((p) => `${p.module}:${p.action}`).sort();

    await prisma.$transaction(async (tx) => {
      const toGrant = clean.filter((t) => t.granted);
      const toRevoke = clean.filter((t) => !t.granted);
      if (toRevoke.length) {
        await tx.rolePermission.deleteMany({
          where: { roleId: role.id, agencyId: null, OR: toRevoke.map((t) => ({ module: t.module, action: t.action })) },
        });
      }
      if (toGrant.length) {
        await tx.rolePermission.createMany({
          data: toGrant.map((t) => ({ roleId: role.id, module: t.module, action: t.action })),
          skipDuplicates: true,
        });
      }
    });
    const grantedKeys = clean.filter((t) => t.granted).map((t) => `${t.module}:${t.action}`).sort();
    const revokedKeys = clean.filter((t) => !t.granted).map((t) => `${t.module}:${t.action}`).sort();
    await logAudit({
      companyId: ctx.companyId!, userId: ctx.dbUser?.id, action: "update", entity: "role", entityId: role.id,
      detail: `Droits du profil « ${role.name} » ajustés — avant : ${JSON.stringify(beforeKeys)} ; accordés : ${JSON.stringify(grantedKeys)} ; retirés : ${JSON.stringify(revokedKeys)}`,
    });
    const afterKeys = [...new Set([...beforeKeys.filter((k) => !revokedKeys.includes(k)), ...grantedKeys])].sort();
    if (JSON.stringify(beforeKeys) !== JSON.stringify(afterKeys)) {
      await notifySecurity(ctx.companyId!, "rights_change", "Droits d'un profil modifiés", `Des droits du profil « ${role.name} » ont été accordés ou retirés par ${ctx.dbUser?.email ?? "un admin"}.`);
    }
    revalidateAdmin();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

// ─── Profils (rôles) : création, duplication, suppression ───────────────────

export async function saveRoleAction(input: {
  id?: string;
  name: string;
  description?: string;
  scope: "COMPANY" | "AGENCY";
}): Promise<AdminResult> {
  const guard = await requireAdmin(input.id ? "edit" : "create");
  if ("error" in guard) return { ok: false, error: guard.error };
  const { ctx } = guard;
  const scopeErr = companyScopeError(ctx);
  if (scopeErr) return { ok: false, error: scopeErr };
  const companyId = ctx.companyId!;
  const name = input.name.trim();
  if (!name) return { ok: false, error: "Le nom du profil est obligatoire." };
  if (isReservedRoleName(name)) return { ok: false, error: "Ce nom de profil est réservé." };
  if (input.scope !== "COMPANY" && input.scope !== "AGENCY") return { ok: false, error: "Périmètre invalide." };

  try {
    if (input.id) {
      const role = await prisma.role.findFirst({ where: { id: input.id, OR: [{ companyId }, { companyId: null }], ...hiddenRole } });
      if (!role) return { ok: false, error: "Profil introuvable." };
      if (role.isSystem) {
        return { ok: false, error: `Le profil système « ${role.name} » n'est pas modifiable — dupliquez-le pour créer une variante.` };
      }
      await prisma.role.update({
        where: { id: role.id },
        data: { name, description: input.description?.trim() || null, scope: input.scope as Scope },
      });
      await logAudit({ companyId, userId: ctx.dbUser?.id, action: "update", entity: "role", entityId: role.id, detail: `Profil « ${name} » modifié` });
    } else {
      const role = await prisma.role.create({
        data: { companyId, name, description: input.description?.trim() || null, scope: input.scope as Scope },
      });
      await logAudit({ companyId, userId: ctx.dbUser?.id, action: "create", entity: "role", entityId: role.id, detail: `Profil « ${name} » créé` });
      revalidateAdmin();
      return { ok: true, id: role.id };
    }
    revalidateAdmin();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

/** Duplique un profil (permissions incluses) en profil personnalisé. */
export async function duplicateRoleAction(roleId: string, name?: string): Promise<AdminResult> {
  const guard = await requireAdmin("create");
  if ("error" in guard) return { ok: false, error: guard.error };
  const { ctx } = guard;
  const scopeErr = companyScopeError(ctx);
  if (scopeErr) return { ok: false, error: scopeErr };
  const companyId = ctx.companyId!;

  try {
    const source = await prisma.role.findFirst({
      where: { id: roleId, OR: [{ companyId }, { companyId: null }], ...hiddenRole },
      include: { permissions: true, specialRights: true },
    });
    if (!source) return { ok: false, error: "Profil introuvable." };
    const newName = (name?.trim() || `${source.name} (copie)`).slice(0, 120);
    if (isReservedRoleName(newName)) return { ok: false, error: "Ce nom de profil est réservé." };
    const copy = await prisma.role.create({
      data: {
        companyId,
        name: newName,
        description: source.description ? `${source.description} — copie de « ${source.name} »` : `Copie de « ${source.name} »`,
        scope: source.scope,
        isSystem: false,
        permissions: {
          create: source.permissions.map((p) => ({ module: p.module, action: p.action, agencyId: p.agencyId })),
        },
        specialRights: {
          create: source.specialRights.map((s) => ({
            agencyId: s.agencyId, code: s.code, numericLimit: s.numericLimit,
          })),
        },
      },
    });
    await logAudit({ companyId, userId: ctx.dbUser?.id, action: "create", entity: "role", entityId: copy.id, detail: `Profil « ${newName} » dupliqué depuis « ${source.name} »` });
    revalidateAdmin();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

/** Supprime un profil personnalisé — refusé s'il est système ou encore utilisé. */
export async function deleteRoleAction(roleId: string): Promise<AdminResult> {
  const guard = await requireAdmin("delete");
  if ("error" in guard) return { ok: false, error: guard.error };
  const { ctx } = guard;
  const scopeErr = companyScopeError(ctx);
  if (scopeErr) return { ok: false, error: scopeErr };
  const companyId = ctx.companyId!;

  try {
    const role = await prisma.role.findFirst({
      where: { id: roleId, OR: [{ companyId }, { companyId: null }], ...hiddenRole },
      include: { _count: { select: { users: true, agencyAssignments: true } } },
    });
    if (!role) return { ok: false, error: "Profil introuvable." };
    if (role.isSystem) {
      return { ok: false, error: `Le profil système « ${role.name} » ne peut pas être supprimé.` };
    }
    const used = role._count.users + role._count.agencyAssignments;
    if (used > 0) {
      return { ok: false, error: `« ${role.name} » est encore utilisé (${used} rattachement(s)) — réaffectez les utilisateurs avant de supprimer.` };
    }
    await prisma.role.delete({ where: { id: role.id } });
    await logAudit({ companyId, userId: ctx.dbUser?.id, action: "delete", entity: "role", entityId: role.id, detail: `Profil « ${role.name} » supprimé` });
    revalidateAdmin();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

// ─── Droits spéciaux (PROMPT A) ──────────────────────────────────────────────

export interface SpecialRightInput {
  /** "" = toutes les agences. */
  agencyId: string;
  code: string;
  numericLimit?: number | null;
}

/**
 * Remplace les droits spéciaux d'un profil. Les profils système sont en
 * lecture seule (dupliquez pour créer une variante) — comme les permissions.
 */
export async function saveRoleSpecialRightsAction(
  roleId: string,
  rights: SpecialRightInput[],
): Promise<AdminResult> {
  const guard = await requireAdmin("edit");
  if ("error" in guard) return { ok: false, error: guard.error };
  const { ctx } = guard;
  const scopeErr = companyScopeError(ctx);
  if (scopeErr) return { ok: false, error: scopeErr };

  const clean = rights.filter((r) => isSpecialRightCode(r.code));
  for (const r of clean) {
    if (r.numericLimit != null && (!Number.isFinite(r.numericLimit) || r.numericLimit < 0)) {
      return { ok: false, error: `Plafond invalide pour « ${r.code} ».` };
    }
  }

  try {
    const role = await prisma.role.findFirst({
      where: { id: roleId, OR: [{ companyId: ctx.companyId! }, { companyId: null }], ...hiddenRole },
      include: { specialRights: true },
    });
    if (!role) return { ok: false, error: "Profil introuvable." };
    if (role.isSystem) {
      return { ok: false, error: `Le profil système « ${role.name} » n'est pas modifiable — dupliquez-le pour créer une variante.` };
    }

    const before = role.specialRights
      .map((s) => `${s.agencyId}|${s.code}${s.numericLimit != null ? `≤${s.numericLimit}` : ""}`)
      .sort();

    await prisma.$transaction(async (tx) => {
      await tx.specialRight.deleteMany({ where: { roleId: role.id } });
      if (clean.length) {
        await tx.specialRight.createMany({
          data: clean.map((r) => ({
            roleId: role.id,
            agencyId: r.agencyId || "",
            code: r.code,
            numericLimit: r.numericLimit ?? null,
          })),
        });
      }
    });
    const after = clean
      .map((r) => `${r.agencyId || ""}|${r.code}${r.numericLimit != null ? `≤${r.numericLimit}` : ""}`)
      .sort();
    await logAudit({
      companyId: ctx.companyId!, userId: ctx.dbUser?.id, action: "update", entity: "role", entityId: role.id,
      detail: `Droits spéciaux du profil « ${role.name} » — avant : ${JSON.stringify(before)} ; après : ${JSON.stringify(after)}`,
    });
    revalidateAdmin();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

// ─── Circuits de validation (PROMPT B) ─────────────────────────────────────

const APPROVAL_DOC_TYPES = new Set<string>(Object.values(ApprovalDocType));

export interface ApprovalStepInput {
  order: number;
  minAmount: number;
  maxAmount?: number | null;
  approverRoleId: string;
  requiredCount: number;
}

/** Crée ou remplace un circuit de validation (étapes par seuil de montant). */
export async function saveApprovalFlowAction(input: {
  id?: string;
  name: string;
  documentType: string;
  agencyId?: string;
  escalationHours?: number;
  active?: boolean;
  steps: ApprovalStepInput[];
}): Promise<AdminResult> {
  const guard = await requireAdmin(input.id ? "edit" : "create");
  if ("error" in guard) return { ok: false, error: guard.error };
  const { ctx } = guard;
  const scopeErr = companyScopeError(ctx);
  if (scopeErr) return { ok: false, error: scopeErr };
  const companyId = ctx.companyId!;
  const name = input.name.trim();
  if (!name) return { ok: false, error: "Le nom du circuit est obligatoire." };
  if (!APPROVAL_DOC_TYPES.has(input.documentType)) return { ok: false, error: "Type de document inconnu." };

  const agencyId = input.agencyId?.trim() || "";
  if (agencyId) {
    const ag = await prisma.agency.findFirst({ where: { id: agencyId, companyId }, select: { id: true } });
    if (!ag) return { ok: false, error: "Agence introuvable." };
  }

  const steps = input.steps
    .filter((s) => s.approverRoleId && Number(s.minAmount) >= 0)
    .map((s, i) => ({
      order: s.order || i + 1,
      minAmount: Math.max(0, Number(s.minAmount) || 0),
      maxAmount: s.maxAmount != null && Number(s.maxAmount) > 0 ? Number(s.maxAmount) : null,
      approverRoleId: s.approverRoleId,
      requiredCount: Math.max(1, Math.min(10, Math.round(Number(s.requiredCount) || 1))),
    }))
    .sort((a, b) => a.order - b.order)
    .map((s, i) => ({ ...s, order: i + 1 }));
  if (!steps.length) return { ok: false, error: "Au moins une étape avec un profil valideur est requise." };

  // Les profils validateurs doivent exister.
  const roleIds = [...new Set(steps.map((s) => s.approverRoleId))];
  const roles = await prisma.role.findMany({
    where: { id: { in: roleIds }, OR: [{ companyId }, { companyId: null }] },
    select: { id: true },
  });
  if (roles.length !== roleIds.length) return { ok: false, error: "Un profil valideur est inconnu." };
  for (const s of steps) {
    if (s.maxAmount != null && s.maxAmount < s.minAmount) {
      return { ok: false, error: `Étape ${s.order} : plafond inférieur au seuil minimum.` };
    }
  }

  try {
    const escalationHours = Math.max(1, Math.min(720, Math.round(Number(input.escalationHours) || 48)));
    if (input.id) {
      const flow = await prisma.approvalFlow.findFirst({ where: { id: input.id, companyId } });
      if (!flow) return { ok: false, error: "Circuit introuvable." };
      await prisma.$transaction(async (tx) => {
        await tx.approvalStep.deleteMany({ where: { flowId: flow.id } });
        await tx.approvalStep.createMany({
          data: steps.map((s) => ({ flowId: flow.id, ...s })),
        });
        await tx.approvalFlow.update({
          where: { id: flow.id },
          data: {
            name, documentType: input.documentType as ApprovalDocType,
            agencyId, escalationHours, active: input.active ?? true,
          },
        });
      });
      await logAudit({
        companyId, userId: ctx.dbUser?.id, action: "update", entity: "approval_flow", entityId: flow.id,
        detail: `Circuit « ${name} » (${input.documentType}) mis à jour — ${steps.length} étape(s)`,
      });
    } else {
      const flow = await prisma.approvalFlow.create({
        data: {
          companyId, name, documentType: input.documentType as ApprovalDocType,
          agencyId, escalationHours, active: input.active ?? true,
          steps: { create: steps.map((s) => s) },
        },
      });
      await logAudit({
        companyId, userId: ctx.dbUser?.id, action: "create", entity: "approval_flow", entityId: flow.id,
        detail: `Circuit « ${name} » (${input.documentType}) créé — ${steps.length} étape(s)`,
      });
      revalidateAdmin();
      return { ok: true, id: flow.id };
    }
    revalidateAdmin();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function toggleApprovalFlowAction(id: string, active: boolean): Promise<AdminResult> {
  const guard = await requireAdmin(active ? "edit" : "delete");
  if ("error" in guard) return { ok: false, error: guard.error };
  const { ctx } = guard;
  const scopeErr = companyScopeError(ctx);
  if (scopeErr) return { ok: false, error: scopeErr };
  try {
    const flow = await prisma.approvalFlow.findFirst({ where: { id, companyId: ctx.companyId! } });
    if (!flow) return { ok: false, error: "Circuit introuvable." };
    await prisma.approvalFlow.update({ where: { id }, data: { active } });
    await logAudit({
      companyId: ctx.companyId!, userId: ctx.dbUser?.id,
      action: active ? "reactivate" : "deactivate", entity: "approval_flow", entityId: id,
      detail: `Circuit « ${flow.name} » ${active ? "activé" : "désactivé"}`,
    });
    revalidateAdmin();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function deleteApprovalFlowAction(id: string): Promise<AdminResult> {
  const guard = await requireAdmin("delete");
  if ("error" in guard) return { ok: false, error: guard.error };
  const { ctx } = guard;
  const scopeErr = companyScopeError(ctx);
  if (scopeErr) return { ok: false, error: scopeErr };
  try {
    const flow = await prisma.approvalFlow.findFirst({
      where: { id, companyId: ctx.companyId! },
      include: { _count: { select: { requests: true } } },
    });
    if (!flow) return { ok: false, error: "Circuit introuvable." };
    if (flow._count.requests > 0) {
      return { ok: false, error: `« ${flow.name} » a déjà ${flow._count.requests} demande(s) — désactivez-le plutôt que le supprimer.` };
    }
    await prisma.approvalFlow.delete({ where: { id } });
    await logAudit({ companyId: ctx.companyId!, userId: ctx.dbUser?.id, action: "delete", entity: "approval_flow", entityId: id, detail: `Circuit « ${flow.name} » supprimé` });
    revalidateAdmin();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

/** « Test à blanc » : circuit et étapes qui s'appliqueraient à un montant. */
export async function previewApprovalFlowAction(input: {
  documentType: string;
  agencyId?: string;
  amount: number;
}): Promise<{ ok: boolean; error?: string; preview?: unknown }> {
  const guard = await requireAdmin("view");
  if ("error" in guard) return { ok: false, error: guard.error };
  const { ctx } = guard;
  const { previewApprovalFlow } = await import("@/lib/approvals");
  const preview = await previewApprovalFlow(
    ctx.companyId!, input.documentType as ApprovalDocType, input.agencyId ?? "", Number(input.amount) || 0,
  );
  return { ok: true, preview };
}

/** Délégation temporaire de validation (PROMPT B). */
export async function saveDelegationAction(input: {
  id?: string;
  fromUserId: string;
  toUserId: string;
  startsAt: string;
  endsAt: string;
  flowIds?: string;
}): Promise<AdminResult> {
  const guard = await requireAdmin("create");
  if ("error" in guard) return { ok: false, error: guard.error };
  const { ctx } = guard;
  const scopeErr = companyScopeError(ctx);
  if (scopeErr) return { ok: false, error: scopeErr };
  const { createDelegation } = await import("@/lib/approvals");
  const res = await createDelegation(ctx, input);
  if (res.ok) revalidateAdmin();
  return res.ok ? { ok: true, id: res.id } : { ok: false, error: res.error };
}

export async function deleteDelegationAction(id: string): Promise<AdminResult> {
  const guard = await requireAdmin("delete");
  if ("error" in guard) return { ok: false, error: guard.error };
  const { ctx } = guard;
  const scopeErr = companyScopeError(ctx);
  if (scopeErr) return { ok: false, error: scopeErr };
  const { deleteDelegation } = await import("@/lib/approvals");
  const res = await deleteDelegation(ctx, id);
  if (res.ok) revalidateAdmin();
  return res;
}
