// Types partagés de l'écran « Utilisateurs et droits » — sérialisés depuis la page serveur.

export interface AgencyRef {
  id: string;
  code: string;
  name: string;
}

export interface UserAgencyRow {
  id: string;
  code: string;
  name: string;
  /** Profil spécifique à cette agence — null = profil principal du compte. */
  roleId: string | null;
  roleName: string | null;
}

export interface PermissionOverrideRow {
  /** "" = toutes les agences. */
  agencyId: string;
  module: string;
  action: string;
  granted: boolean;
}

/** Droit spécial d'un profil (table special_rights). */
export interface RoleSpecialRightRow {
  /** "" = toutes les agences. */
  agencyId: string;
  code: string;
  numericLimit: number | null;
}

/** Surcharge de droit spécial d'un utilisateur (table special_right_overrides). */
export interface UserSpecialRightRow {
  /** "" = toutes les agences. */
  agencyId: string;
  code: string;
  numericLimit: number | null;
  granted: boolean;
}

export interface UserRow {
  id: string;
  /** Photo de profil (data-URI) — null si aucune. */
  avatar?: string | null;
  name: string;
  email: string;
  roleId: string;
  roleName: string;
  roleScope: string;
  mustChangePassword: boolean;
  agencies: UserAgencyRow[];
  overrides: PermissionOverrideRow[];
  specialRights: UserSpecialRightRow[];
  isActive: boolean;
  lastLoginAt: string | null;
  allowedHoursStart: string | null;
  allowedHoursEnd: string | null;
  allowedIps: string[];
}

export interface RoleRow {
  id: string;
  name: string;
  description: string | null;
  scope: string;
  users: number;
  agencyAssignments: number;
  isSystem: boolean;
  grants: string[]; // "module:action"
  specialRights: RoleSpecialRightRow[];
}

export type AgencyOption = AgencyRef;

export interface AgencyRow {
  id: string;
  name: string;
  code: string;
  type: string;
  typeLabel: string;
  address: string;
  phone: string;
  isActive: boolean;
  users: number;
  caisses: number;
  documents: number;
}

export interface SensitiveRow {
  id: string;
  user: string;
  action: string;
  detail: string;
  agency: string;
  at: string;
}

export interface AuditLogRow {
  id: string;
  date: string;
  user: string;
  agency: string;
  action: string;
  entity: string;
  entityId: string;
  detail: string;
}

export interface AdminPerms {
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canExport: boolean;
}

/** Brouillon d'accès édité dans la fiche utilisateur (état local du sheet). */
export interface AccessDraft {
  roleId: string;
  /** Agencies explicitement rattachées — vide = toutes les agences. */
  agencyIds: string[];
  /** agencyId → roleId spécifique ("" = profil principal). */
  agencyRoles: Record<string, string>;
  /** Surcharges en cours d'édition — agencyId "" = toutes agences. */
  overrides: PermissionOverrideRow[];
  /** Surcharges de droits spéciaux en cours d'édition — agencyId "" = toutes agences. */
  specialRights: UserSpecialRightRow[];
}
