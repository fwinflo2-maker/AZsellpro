import { prisma } from "@/lib/prisma";
import { verifyAccessToken } from "@/lib/jwt";
import { getSessionContext, type SessionContext } from "@/lib/session";
import { buildSessionProfile, effectivePermissions, effectiveSpecialRights, type SessionUser } from "@/lib/session-profile";
import { permissionsToMap, can as permCan, hasSpecialRight, specialRightLimit, withinApprovalLimit, withinDiscountLimit } from "@/lib/permissions";
import type { PermModule, PermissionAction } from "@/lib/profiles";
import type { Agency } from "@prisma/client";
import { displayRoleName, PRINCIPAL_ROLE_NAME, SECONDARY_ADMIN_ROLE_NAME } from "@/lib/principal-admin";

const USER_INCLUDE = {
  role: { include: { permissions: true, specialRights: true } },
  agencies: { include: { agency: true, role: { include: { permissions: true, specialRights: true } } } },
  overrides: true,
  specialRightOverrides: true,
} as const;

export interface ApiAuthContext extends SessionContext {
  deviceId: string | null;
  authMode: "bearer" | "cookie";
}

export type ApiAuthResult =
  | { ok: true; ctx: ApiAuthContext }
  | { ok: false; status: number; code: string; error: string };

/**
 * Résout l'authentification unifiée pour les routes API `/api/**` :
 * 1) `Authorization: Bearer <jwt>` (client desktop Tauri 2) — vérifie l'état
 *    du Device en base (révocation immédiate) et les droits utilisateur.
 * 2) Repli sur session cookie web classique (`getSessionContext()`).
 */
export async function getApiContext(req: Request): Promise<ApiAuthResult> {
  const authHeader = req.headers.get("authorization") ?? "";
  if (authHeader.toLowerCase().startsWith("bearer ")) {
    const token = authHeader.slice(7).trim();
    const claims = verifyAccessToken(token);
    if (!claims) {
      return { ok: false, status: 401, code: "INVALID_TOKEN", error: "Jeton d'accès invalide ou expiré." };
    }

    const device = await prisma.device.findFirst({
      where: { id: claims.did, companyId: claims.cid, userId: claims.sub },
    });
    if (!device) {
      return { ok: false, status: 401, code: "DEVICE_UNKNOWN", error: "Appareil non reconnu." };
    }
    if (device.revokedAt) {
      return { ok: false, status: 403, code: "DEVICE_REVOKED", error: "Cet appareil a été révoqué par un administrateur." };
    }

    const dbUser = (await prisma.user.findUnique({
      where: { id: claims.sub },
      include: USER_INCLUDE,
    })) as SessionUser | null;
    if (!dbUser || !dbUser.isActive || dbUser.companyId !== claims.cid) {
      return { ok: false, status: 401, code: "USER_INACTIVE", error: "Compte suspendu ou introuvable." };
    }

    const company = await prisma.company.findFirst({
      where: { id: claims.cid, isActive: true },
      select: { id: true },
    });
    if (!company) {
      return { ok: false, status: 403, code: "COMPANY_INACTIVE", error: "Société désactivée." };
    }

    // Rafraîchit lastSeenAt (throttlé à 60 s pour éviter l'écriture à chaque requête).
    if (Date.now() - device.lastSeenAt.getTime() > 60_000) {
      await prisma.device.update({ where: { id: device.id }, data: { lastSeenAt: new Date() } }).catch(() => undefined);
    }

    const profile = buildSessionProfile(dbUser);
    const linked = dbUser.agencies.map((ua) => ua.agency).filter((a) => a.isActive);
    const allAgencies = await prisma.agency.findMany({ where: { companyId: company.id, isActive: true } });
    const agencyPool = linked.length > 0 ? linked : profile.scope === "all" ? allAgencies : [];
    const agencyIds = agencyPool.map((a) => a.id);

    const requestedAgencyId = req.headers.get("x-agency-id")?.trim() || device.agencyId || claims.aid;
    let agency: Agency | null = null;
    if (requestedAgencyId) {
      agency = agencyPool.find((a) => a.id === requestedAgencyId || a.code === requestedAgencyId) ?? null;
    }
    if (profile.scope === "agency") {
      agency = agency ?? agencyPool[0] ?? null;
    }

    const effectivePerms = effectivePermissions(dbUser, agency?.id ?? null);
    const isSecondaryAdmin = dbUser.role.name === SECONDARY_ADMIN_ROLE_NAME;
    const perms = isSecondaryAdmin
      ? new Set([...effectivePerms].filter((permission) => !permission.startsWith("administration:")))
      : effectivePerms;
    const specialRights = effectiveSpecialRights(dbUser, agency?.id ?? null);
    const ua = agency ? dbUser.agencies.find((a) => a.agencyId === agency.id) : undefined;
    if (ua?.role) profile.roleLabel = `${displayRoleName(ua.role.name)} · ${agency!.code}`;
    profile.permissions = permissionsToMap(perms);

    return {
      ok: true,
      ctx: {
        profile,
        dbUser,
        companyId: company.id,
        sessionId: null,
        isPrincipal: dbUser.role.name === PRINCIPAL_ROLE_NAME,
        godMode: false,
        readOnly: false,
        canManageAgencies: dbUser.role.name === PRINCIPAL_ROLE_NAME || (
          dbUser.role.name !== SECONDARY_ADMIN_ROLE_NAME &&
          (await prisma.user.count({ where: { companyId: company.id, isActive: true, role: { name: PRINCIPAL_ROLE_NAME } } })) === 0
        ),
        mustSetupTwoFactor: !dbUser.totpEnabled && dbUser.role.requiresTwoFactor,
        agency,
        agencyIds,
        agencies: agencyPool.map((a) => ({ id: a.id, code: a.code, name: a.name })),
        can: (m: PermModule, a: PermissionAction) => permCan(perms, m, a),
        specialRights,
        hasSpecial: (code: string) => hasSpecialRight(specialRights, code),
        specialLimit: (code: string) => specialRightLimit(specialRights, code),
        withinApprovalLimit: (amount: number) => withinApprovalLimit(specialRights, amount),
        withinDiscountLimit: (percent: number) => withinDiscountLimit(specialRights, percent),
        deviceId: device.id,
        authMode: "bearer",
      },
    };
  }

  const webCtx = await getSessionContext();
  if (!webCtx) {
    return { ok: false, status: 401, code: "UNAUTHENTICATED", error: "Authentification requise." };
  }
  return {
    ok: true,
    ctx: {
      ...webCtx,
      deviceId: null,
      authMode: "cookie",
    },
  };
}
