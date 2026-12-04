// Résolution des droits effectifs — pur et sans dépendance Prisma/Next.
// Source de vérité : tables roles / role_permissions / user_agencies /
// user_permission_overrides (voir prisma/schema.prisma).
//
// Règle de résolution pour un utilisateur et une agence donnée :
//   1. Profil de base : le rôle spécifique de la ligne user_agencies si renseigné,
//      sinon le rôle principal du compte (users.role_id).
//   2. Surcharges : user_permission_overrides — d'abord celles « toutes agences »
//      (agency_id = ""), puis celles de l'agence active. granted=true ajoute le
//      droit, granted=false le retire.
//   3. Vue consolidée (aucune agence sélectionnée) : rôle principal + surcharges
//      « toutes agences » uniquement.

import type { PermissionAction, PermModule } from "@/lib/profiles";

export interface PermissionGrant {
  module: string;
  action: string;
}

export interface PermissionOverride extends PermissionGrant {
  granted: boolean;
}

/** Clé canonique « module:action » utilisée dans les Sets de droits. */
export function permKey(module: string, action: string): string {
  return `${module}:${action}`;
}

/**
 * Calcule l'ensemble des droits effectifs (« module:action ») à partir du profil
 * de base et des surcharges. Fonction pure — couverte par tests unitaires.
 */
export function resolvePermissions(
  base: PermissionGrant[],
  globalOverrides: PermissionOverride[] = [],
  agencyOverrides: PermissionOverride[] = [],
): Set<string> {
  const perms = new Set<string>();
  for (const g of base) perms.add(permKey(g.module, g.action));
  for (const o of [...globalOverrides, ...agencyOverrides]) {
    const key = permKey(o.module, o.action);
    if (o.granted) perms.add(key);
    else perms.delete(key);
  }
  return perms;
}

/** Vérifie un droit dans un ensemble résolu par resolvePermissions. */
export function can(perms: ReadonlySet<string>, module: PermModule, action: PermissionAction): boolean {
  return perms.has(permKey(module, action));
}

// ─── Droits spéciaux (PROMPT A) ──────────────────────────────────────────────

export interface SpecialRightGrant {
  code: string;
  /** Plafond numérique (FCFA pour APPROUVER_JUSQU_A, % pour REMISE_MAX) — null = sans limite. */
  numericLimit?: number | null;
}

export interface SpecialRightOverride extends SpecialRightGrant {
  granted: boolean;
}

/**
 * Résout les droits spéciaux effectifs : droits du profil de base, puis
 * surcharges « toutes agences » puis surcharges de l'agence active.
 * granted=true ajoute/remplace le droit (numericLimit de la surcharge fait
 * foi), granted=false le retire. Retourne Map<code, limite|null>.
 */
export function resolveSpecialRights(
  base: SpecialRightGrant[],
  globalOverrides: SpecialRightOverride[] = [],
  agencyOverrides: SpecialRightOverride[] = [],
): Map<string, number | null> {
  const rights = new Map<string, number | null>();
  for (const g of base) rights.set(g.code, g.numericLimit ?? null);
  for (const o of [...globalOverrides, ...agencyOverrides]) {
    if (o.granted) rights.set(o.code, o.numericLimit ?? null);
    else rights.delete(o.code);
  }
  return rights;
}

/** Le droit spécial est-il accordé ? */
export function hasSpecialRight(rights: ReadonlyMap<string, number | null>, code: string): boolean {
  return rights.has(code);
}

/** Plafond numérique du droit (null si absent ou sans limite). */
export function specialRightLimit(rights: ReadonlyMap<string, number | null>, code: string): number | null {
  return rights.get(code) ?? null;
}

/**
 * Une approbation de `amount` est-elle couverte par le plafond
 * APPROUVER_JUSQU_A ? Sans droit spécial, le plafond du module s'applique
 * (comportement historique) → true. Avec droit sans limite → true.
 */
export function withinApprovalLimit(rights: ReadonlyMap<string, number | null>, amount: number): boolean {
  const limit = rights.get("APPROVER_JUSQU_A");
  if (limit === undefined) return true; // droit absent : pas de plafond spécial
  if (limit === null) return true;      // droit accordé sans limite
  return amount <= limit;
}

/**
 * Une remise de `percent` % est-elle couverte par REMISE_MAX ?
 * Sans droit spécial → true (comportement historique). Avec droit → percent ≤ limite.
 */
export function withinDiscountLimit(rights: ReadonlyMap<string, number | null>, percent: number): boolean {
  const limit = rights.get("REMISE_MAX");
  if (limit === undefined || limit === null) return true;
  return percent <= limit;
}

/**
 * Convertit un ensemble de droits en la structure attendue par le cookie
 * `azp_profile` : { module: { view, actions[] } }.
 */
export function permissionsToMap(perms: ReadonlySet<string>): Record<string, { view: boolean; actions: string[] }> {
  const byModule = new Map<string, Set<string>>();
  for (const key of perms) {
    const [module, action] = key.split(":");
    if (!module || !action) continue;
    const set = byModule.get(module) ?? new Set<string>();
    set.add(action);
    byModule.set(module, set);
  }
  const out: Record<string, { view: boolean; actions: string[] }> = {};
  for (const [module, actions] of byModule) {
    const list = [...actions];
    out[module] = { view: list.includes("view") || list.length > 0, actions: list };
  }
  return out;
}

// ─── Validation des saisies utilisateur (pur — réutilisé par les actions) ────

export interface UserDraftInput {
  name: string;
  email: string;
  password?: string;
  roleId: string;
  agencyIds: string[];
}

export interface UserDraftError {
  field: "name" | "email" | "password" | "roleId" | "agencyIds";
  message: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Valide le brouillon de création/édition d'utilisateur. Retourne les erreurs. */
export function validateUserDraft(input: UserDraftInput, opts: { requirePassword: boolean }): UserDraftError[] {
  const errors: UserDraftError[] = [];
  if (!input.name.trim()) errors.push({ field: "name", message: "Le nom complet est obligatoire." });
  const email = input.email.trim().toLowerCase();
  if (!email) errors.push({ field: "email", message: "L'adresse email est obligatoire." });
  else if (!EMAIL_RE.test(email)) errors.push({ field: "email", message: "Adresse email invalide." });
  if (opts.requirePassword) {
    if (!input.password || input.password.length < 8) {
      errors.push({ field: "password", message: "Mot de passe temporaire requis (8 caractères min.)." });
    }
  } else if (input.password && input.password.length < 8) {
    errors.push({ field: "password", message: "8 caractères minimum." });
  }
  if (!input.roleId) errors.push({ field: "roleId", message: "Un profil de droits est requis." });
  return errors;
}

/** Génère un mot de passe temporaire lisible (ex. « Azs-7Kq2-9XmP »). */
export function generateTempPassword(length = 12): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => alphabet[b % alphabet.length]).join("");
}
