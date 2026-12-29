import { cookies } from "next/headers";
import { COOKIE_SESSION, verifySessionPayload } from "@/lib/auth";
import { validateUserSession } from "@/lib/security";
import type { PermModule, PermissionAction } from "@/lib/profiles";
import { permissionsToMap, can as permCan, hasSpecialRight, specialRightLimit, withinApprovalLimit, withinDiscountLimit } from "@/lib/permissions";
import { buildSessionProfile, effectivePermissions, effectiveSpecialRights, type SessionProfile, type SessionUser } from "@/lib/session-profile";
import { prisma } from "@/lib/prisma";
import type { Agency } from "@prisma/client";
import { displayRoleName, PRINCIPAL_ROLE_NAME, SECONDARY_ADMIN_ROLE_NAME } from "@/lib/principal-admin";

export const AGENCY_COOKIE = "azp_agency";

const USER_INCLUDE = {
  role: { include: { permissions: true, specialRights: true } },
  agencies: { include: { agency: true, role: { include: { permissions: true, specialRights: true } } } },
  overrides: true,
  specialRightOverrides: true,
} as const;

export interface SessionContext {
  profile: SessionProfile;
  /** Utilisateur MySQL connecté (null si le compte n'est plus en base). */
  dbUser: SessionUser | null;
  companyId: string | null;
  /** Agence courante résolue en base (null = vue consolidée / toutes agences). */
  agency: Agency | null;
  /** IDs (cuid) des agences accessibles par l'utilisateur. */
  agencyIds: string[];
  /** Agences autorisées, pour le sélecteur de l'en-tête (code + nom). */
  agencies: { id: string; code: string; name: string }[];
  /** Vérifie une permission granulaire (module × action) pour l'agence active. */
  can: (module: PermModule, action: PermissionAction) => boolean;
  /** ID de la session serveur courante (null pour les cookies hérités). */
  sessionId: string | null;
  /** Le profil exige la 2FA et l'utilisateur ne l'a pas encore activée. */
  mustSetupTwoFactor: boolean;
  /** Droits spéciaux effectifs (code → limite|null) pour l'agence active. */
  specialRights: ReadonlyMap<string, number | null>;
  /** Le droit spécial est-il accordé ? */
  hasSpecial: (code: string) => boolean;
  /** Administrateur principal (compte invisible des autres). */
  isPrincipal: boolean;
  /** Superadministrateur entré dans l'entreprise avec tous les droits. */
  godMode: boolean;
  /** Mode God sans modification : diagnostic en lecture seule. */
  readOnly: boolean;
  /** Réservé à l'administrateur principal dès que l'entreprise en a un. */
  canManageAgencies: boolean;
  /** Plafond numérique du droit spécial (null si absent ou illimité). */
  specialLimit: (code: string) => number | null;
  /** Un montant est-il couvert par le plafond APPROUVER_JUSQU_A ? */
  withinApprovalLimit: (amount: number) => boolean;
  /** Une remise en % est-elle couverte par REMISE_MAX ? */
  withinDiscountLimit: (percent: number) => boolean;
}

/**
 * Contexte de session serveur : vérifie le cookie signé, charge l'utilisateur
 * MySQL avec ses droits et résout le périmètre d'agences courant.
 * Retourne null si non authentifié ou compte suspendu.
 */
export async function getSessionContext(): Promise<SessionContext | null> {
  const store = await cookies();
  const token = store.get(COOKIE_SESSION)?.value;
  const payload = verifySessionPayload(token);
  if (!payload?.pid) return null;

  const dbUser = (await prisma.user.findUnique({
    where: { id: payload.pid },
    include: USER_INCLUDE,
  })) as SessionUser | null;
  if (!dbUser || !dbUser.isActive || !dbUser.companyId) return null;

  // Session serveur : révocation immédiate + expiration par inactivité
  // (PROMPT D §2). Les cookies hérités sans sid restent acceptés.
  if (payload.sid) {
    const check = await validateUserSession(payload.sid, dbUser.companyId);
    if (!check.ok) return null;
  }

  const company = await prisma.company.findFirst({
    // Le superadministrateur en mode God entre aussi dans une entreprise suspendue.
    where: { id: dbUser.companyId, ...(payload.god === true ? {} : { isActive: true }) },
    select: { id: true },
  });
  if (!company) return null;

  const profile = buildSessionProfile(dbUser);
  const companyId = company.id;
  const isPrincipal = dbUser.role.name === PRINCIPAL_ROLE_NAME;
  const isSecondaryAdmin = payload.god !== true && dbUser.role.name === SECONDARY_ADMIN_ROLE_NAME;

  // Agences autorisées : user_agencies si renseigné ; sinon toutes pour les profils COMPANY.
  const linked = dbUser.agencies.map((ua) => ua.agency).filter((a) => a.isActive);
  const allAgencies = await prisma.agency.findMany({ where: { companyId, isActive: true } });
  const agencyPool = linked.length > 0 ? linked : profile.scope === "all" ? allAgencies : [];
  const agencyIds = agencyPool.map((a) => a.id);

  // Agence courante : cookie de sélection borné au périmètre ; les profils AGENCY
  // restent toujours cantonnés à une agence (jamais de vue consolidée).
  const wantedCode = store.get(AGENCY_COOKIE)?.value;
  let agency: Agency | null = null;
  if (wantedCode && wantedCode !== "ALL" && wantedCode !== "Toutes agences") {
    agency = agencyPool.find((a) => a.code === wantedCode) ?? null;
  }
  if (profile.scope === "agency") {
    agency = agency ?? agencyPool[0] ?? null;
  }

  // Droits effectifs pour l'agence active : rôle spécifique de la ligne
  // user_agencies si renseigné, sinon rôle principal + surcharges.
  const effectivePerms = effectivePermissions(dbUser, agency?.id ?? null);
  const perms = isSecondaryAdmin
    ? new Set([...effectivePerms].filter((permission) => !permission.startsWith("administration:")))
    : effectivePerms;
  const specialRights = effectiveSpecialRights(dbUser, agency?.id ?? null);
  const ua = agency ? dbUser.agencies.find((a) => a.agencyId === agency.id) : undefined;
  if (ua?.role) profile.roleLabel = `${displayRoleName(ua.role.name)} · ${agency!.code}`;
  profile.permissions = permissionsToMap(perms);

  const can = (module: PermModule, action: PermissionAction): boolean => permCan(perms, module, action);
  const hasSpecial = (code: string): boolean => hasSpecialRight(specialRights, code);
  const specialLimit = (code: string): number | null => specialRightLimit(specialRights, code);
  const withinApproval = (amount: number): boolean => withinApprovalLimit(specialRights, amount);
  const withinDiscount = (percent: number): boolean => withinDiscountLimit(specialRights, percent);

  return {
    profile,
    dbUser,
    companyId,
    sessionId: payload.sid ?? null,
    isPrincipal,
    godMode: payload.god === true,
    readOnly: payload.god === true && payload.write !== true,
    canManageAgencies: isPrincipal || (!isSecondaryAdmin && (await prisma.user.count({ where: { companyId, isActive: true, role: { name: PRINCIPAL_ROLE_NAME } } })) === 0),
    mustSetupTwoFactor: payload.god !== true && !dbUser.totpEnabled && dbUser.role.requiresTwoFactor,
    agency,
    agencyIds,
    agencies: agencyPool.map((a) => ({ id: a.id, code: a.code, name: a.name })),
    can,
    specialRights,
    hasSpecial,
    specialLimit,
    withinApprovalLimit: withinApproval,
    withinDiscountLimit: withinDiscount,
  };
}

/** IDs d'agences à filtrer dans les requêtes : l'agence courante ou tout le périmètre. */
export function scopeAgencyIds(ctx: SessionContext): string[] {
  return ctx.agency ? [ctx.agency.id] : ctx.agencyIds;
}
