import type {
  User, Role, RolePermission, Agency, UserAgency, UserPermissionOverride,
  SpecialRight, SpecialRightOverride,
} from "@prisma/client";
import { resolvePermissions, resolveSpecialRights } from "@/lib/permissions";
import { displayRoleName } from "@/lib/principal-admin";

/** Profil sérialisé dans le cookie `azp_profile` (lu côté client par le shell). */
export interface SessionProfile {
  id: string;
  name: string;
  email: string;
  roleLabel: string;
  scope: "all" | "agency";
  agencyId?: string;
  agencyName?: string;
  permissions: Record<string, { view: boolean; actions: string[] }>;
}

export type SessionUser = User & {
  role: Role & { permissions: RolePermission[]; specialRights: SpecialRight[] };
  agencies: (UserAgency & {
    agency: Agency;
    role: (Role & { permissions: RolePermission[]; specialRights: SpecialRight[] }) | null;
  })[];
  overrides: UserPermissionOverride[];
  specialRightOverrides: SpecialRightOverride[];
};

/**
 * Droits effectifs (« module:action ») pour une agence donnée (null = vue
 * consolidée). Profil de base = rôle spécifique de la ligne user_agencies si
 * renseigné, sinon rôle principal ; puis surcharges « toutes agences » puis
 * surcharges de l'agence active.
 */
export function effectivePermissions(user: SessionUser, agencyId: string | null): Set<string> {
  const ua = agencyId ? user.agencies.find((a) => a.agencyId === agencyId) : undefined;
  const baseRole = ua?.role ?? user.role;
  return resolvePermissions(
    baseRole.permissions,
    user.overrides.filter((o) => o.agencyId === ""),
    agencyId ? user.overrides.filter((o) => o.agencyId === agencyId) : [],
  );
}

/**
 * Droits spéciaux effectifs (code → limite numérique|null) pour une agence
 * donnée — même règle de résolution que effectivePermissions : rôle spécifique
 * de la ligne user_agencies si renseigné, sinon rôle principal, puis
 * surcharges « toutes agences » puis de l'agence active.
 */
export function effectiveSpecialRights(user: SessionUser, agencyId: string | null): Map<string, number | null> {
  const ua = agencyId ? user.agencies.find((a) => a.agencyId === agencyId) : undefined;
  const baseRole = ua?.role ?? user.role;
  // Seuls les droits « toutes agences » (agencyId="") ou de l'agence active
  // s'appliquent — un droit de rôle scopé à une autre agence est ignoré.
  const roleRights = baseRole.specialRights
    .filter((s) => s.agencyId === "" || s.agencyId === agencyId)
    .map((s) => ({ code: s.code, numericLimit: s.numericLimit == null ? null : Number(s.numericLimit) }));
  const overrides = (list: SpecialRightOverride[]) =>
    list.map((o) => ({
      code: o.code,
      numericLimit: o.numericLimit == null ? null : Number(o.numericLimit),
      granted: o.granted,
    }));
  return resolveSpecialRights(
    roleRights,
    overrides(user.specialRightOverrides.filter((o) => o.agencyId === "")),
    agencyId ? overrides(user.specialRightOverrides.filter((o) => o.agencyId === agencyId)) : [],
  );
}

/**
 * Construit le profil de session depuis l'utilisateur MySQL :
 * rôle → libellé, scope (COMPANY/AGENCY), permissions groupées par module,
 * agence principale pour les profils terrain.
 */
export function buildSessionProfile(user: SessionUser): SessionProfile {
  const scope = user.role.scope === "COMPANY" ? "all" : "agency";
  const linked = user.agencies.map((ua) => ua.agency).filter((a) => a.isActive);
  const primary = linked[0];

  const byModule = new Map<string, Set<string>>();
  for (const p of user.role.permissions) {
    const set = byModule.get(p.module) ?? new Set<string>();
    set.add(p.action);
    byModule.set(p.module, set);
  }
  const permissions: SessionProfile["permissions"] = {};
  for (const [module, actions] of byModule) {
    const list = [...actions];
    permissions[module] = { view: list.includes("view") || list.length > 0, actions: list };
  }

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    roleLabel: displayRoleName(user.role.name),
    scope,
    agencyId: scope === "agency" ? primary?.code : undefined,
    agencyName: scope === "agency" ? primary?.name : undefined,
    permissions,
  };
}
