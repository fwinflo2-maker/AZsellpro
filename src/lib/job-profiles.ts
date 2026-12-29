// Catalogue des profils métiers proposés à la création des utilisateurs.
// Chaque entreprise reçoit ces profils (rôles système) à l'inscription ; les
// entreprises existantes les reçoivent au démarrage du serveur (idempotent :
// un profil déjà présent sous le même nom n'est jamais modifié, ce qui
// préserve les droits ajustés par l'administrateur).

import { isGodReadOnly } from "@/lib/god-readonly";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { PERM_MODULES, PERMISSION_ACTIONS, SPECIAL_RIGHT_CODES, type PermissionAction, type PermModule, type SpecialRightCode } from "@/lib/profiles";
import { PRINCIPAL_ROLE_NAME, SECONDARY_ADMIN_ROLE_NAME } from "@/lib/principal-admin";

type Perms = Partial<Record<PermModule, PermissionAction[]>>;

export interface JobProfile {
  key: string;
  name: string;
  description: string;
  scope: "COMPANY" | "AGENCY";
  requiresTwoFactor: boolean;
  /** Le directeur d'agence peut créer ce profil pour son équipe. */
  agencyStaff: boolean;
  permissions: Perms;
  specialRights?: { code: SpecialRightCode; limit?: number }[];
}

const READ: PermissionAction[] = ["view", "print", "export"];
const OPERATE: PermissionAction[] = ["view", "create", "edit", "print", "export"];
const MANAGE: PermissionAction[] = ["view", "create", "edit", "delete", "validate", "reject", "cancel", "print", "export"];
const ALL_BUT_REOPEN: PermissionAction[] = [...MANAGE, "close"];

const SECONDARY_ADMIN_PERMISSIONS = PERM_MODULES.reduce<Perms>((permissions, module) => {
  if (module !== "administration") permissions[module] = [...PERMISSION_ACTIONS];
  return permissions;
}, {});

/** Version du catalogue : l'incrémenter pour pousser de nouveaux profils. */
export const JOB_PROFILES_VERSION = 6;

export const JOB_PROFILES: JobProfile[] = [
  {
    key: "dg", name: "Directeur général", scope: "COMPANY", requiresTwoFactor: false, agencyStaff: false,
    description: "Pilotage de toute l'entreprise : validations, rapports, performance des équipes et administration.",
    permissions: {
      sales: ALL_BUT_REOPEN, purchases: ALL_BUT_REOPEN, stock: ALL_BUT_REOPEN, cash: ALL_BUT_REOPEN, bank: ALL_BUT_REOPEN,
      accounting: ALL_BUT_REOPEN, pos: READ, tax: ALL_BUT_REOPEN, reports: ALL_BUT_REOPEN, administration: MANAGE,
      tiers: MANAGE, immobilisations: MANAGE,
    },
    specialRights: [{ code: "VOIR_MARGES" }, { code: "VOIR_PRIX_ACHAT" }, { code: "APPROVER_JUSQU_A" }, { code: "CLOTURER_PERIODE" }],
  },
  {
    key: "admin-secondaire", name: SECONDARY_ADMIN_ROLE_NAME, scope: "COMPANY", requiresTwoFactor: false, agencyStaff: false,
    // ≤ 190 caractères : roles.description est un VARCHAR(191).
    description: "Accès complet aux opérations de l'entreprise, sans Configuration, Paramètres, Base de données ni gestion des agences. Double authentification facultative (Sécurité).",
    permissions: SECONDARY_ADMIN_PERMISSIONS,
    specialRights: SPECIAL_RIGHT_CODES.map((code) => ({ code })),
  },
  {
    key: "assistant", name: "Assistant de direction", scope: "COMPANY", requiresTwoFactor: true, agencyStaff: false,
    description: "Suivi pour la direction : consultation des ventes, achats, stocks, tiers et rapports.",
    permissions: { sales: READ, purchases: READ, stock: READ, tiers: OPERATE, reports: READ, cash: ["view"], bank: ["view"] },
  },
  {
    key: "comptable", name: "Comptable", scope: "COMPANY", requiresTwoFactor: true, agencyStaff: false,
    description: "Saisie et révision comptable SYSCOHADA, lettrage, états financiers, fiscalité et immobilisations.",
    permissions: {
      accounting: ALL_BUT_REOPEN, tax: ALL_BUT_REOPEN, immobilisations: MANAGE, reports: READ,
      bank: OPERATE, cash: READ, sales: READ, purchases: READ, stock: ["view"], tiers: OPERATE,
    },
    specialRights: [{ code: "EXTOURNER_ECRITURE" }, { code: "VOIR_MARGES" }, { code: "VOIR_PRIX_ACHAT" }],
  },
  {
    key: "tresorier", name: "Trésorier", scope: "COMPANY", requiresTwoFactor: true, agencyStaff: false,
    description: "Caisses et banques : encaissements, décaissements, virements, rapprochements et règlements fournisseurs.",
    permissions: {
      cash: ALL_BUT_REOPEN, bank: MANAGE, purchases: ["view", "create", "print", "export"], sales: ["view", "create", "print"],
      tiers: READ, accounting: READ, reports: READ,
    },
  },
  {
    key: "controleur", name: "Contrôleur de gestion", scope: "COMPANY", requiresTwoFactor: true, agencyStaff: false,
    description: "Analyse des marges, budgets et indicateurs de toutes les agences, en lecture.",
    permissions: {
      sales: READ, purchases: READ, stock: READ, cash: READ, bank: READ, accounting: READ, tax: READ,
      reports: READ, tiers: READ, immobilisations: READ,
    },
    specialRights: [{ code: "VOIR_MARGES" }, { code: "VOIR_PRIX_ACHAT" }],
  },
  {
    key: "auditeur", name: "Auditeur", scope: "COMPANY", requiresTwoFactor: true, agencyStaff: false,
    description: "Commissaire aux comptes / audit interne : consultation de tous les modules et du journal d'audit.",
    permissions: {
      sales: READ, purchases: READ, stock: READ, cash: READ, bank: READ, accounting: READ, tax: READ,
      reports: READ, tiers: READ, immobilisations: READ, administration: ["view"],
    },
    specialRights: [{ code: "VOIR_MARGES" }, { code: "VOIR_PRIX_ACHAT" }],
  },
  {
    key: "caissier", name: "Caissier", scope: "AGENCY", requiresTwoFactor: false, agencyStaff: true,
    description: "Point de vente, tickets, encaissements et clôture de la caisse de son agence.",
    permissions: {
      pos: ["view", "create", "print"], cash: ["view", "create", "close", "print"],
      sales: ["view", "create", "print"], tiers: ["view", "create"], stock: ["view"],
    },
    specialRights: [{ code: "REMISE_MAX", limit: 5 }],
  },
  {
    key: "magasinier", name: "Gestionnaire de stock", scope: "AGENCY", requiresTwoFactor: false, agencyStaff: true,
    description: "Articles, catégories, réceptions, transferts, ajustements et inventaires de son agence.",
    // Pas de validation ni suppression : les ajustements et inventaires sont validés par la direction d'agence.
    permissions: { stock: [...OPERATE, "cancel"], purchases: ["view", "print"], sales: ["view", "print"] },
  },
  {
    key: "acheteur", name: "Acheteur", scope: "AGENCY", requiresTwoFactor: false, agencyStaff: true,
    description: "Commandes et factures fournisseurs, retours achats et fiches fournisseurs de son agence.",
    permissions: { purchases: OPERATE.concat(["cancel"]), tiers: OPERATE, stock: ["view"] },
    specialRights: [{ code: "VOIR_PRIX_ACHAT" }],
  },
  {
    key: "comptable-agence", name: "Comptable d'agence", scope: "AGENCY", requiresTwoFactor: true, agencyStaff: true,
    description: "Pièces comptables, caisse et banque de son agence ; transmet au comptable de l'entreprise.",
    permissions: { accounting: OPERATE, cash: READ, bank: READ, sales: READ, purchases: READ, tiers: READ, reports: READ },
    specialRights: [{ code: "VOIR_PRIX_ACHAT" }],
  },
];

const AGENCY_STAFF_NAMES = new Set(JOB_PROFILES.filter((p) => p.agencyStaff).map((p) => p.name));

/** Ancien profil générique supprimé du catalogue. */
const LEGACY_ROLE_NAMES = ["Utilisateur d’agence", "Utilisateur d'agence", "Commercial"];

/**
 * Supprime les anciens profils (« Utilisateur d'agence », « Commercial » —
 * remplacé par le module Vendeuses) s'ils ne sont attribués à personne ;
 * sinon ils deviennent des profils personnalisés que l'administrateur réattribue.
 */
async function removeLegacyRoles(companyId: string): Promise<void> {
  const roles = await prisma.role.findMany({
    where: { companyId, name: { in: LEGACY_ROLE_NAMES } },
    select: { id: true, _count: { select: { users: true, agencyAssignments: true } } },
  });
  for (const r of roles) {
    if (r._count.users === 0 && r._count.agencyAssignments === 0) {
      await prisma.$transaction([
        prisma.rolePermission.deleteMany({ where: { roleId: r.id } }),
        prisma.specialRight.deleteMany({ where: { roleId: r.id } }),
        prisma.role.delete({ where: { id: r.id } }),
      ]);
    } else {
      await prisma.role.update({ where: { id: r.id }, data: { isSystem: false } });
    }
  }
}

/** Profils de direction générale : un seul compte par entreprise (l'administrateur). */
export const DIRECTOR_ROLE_NAMES = ["Directeur général", "Coordinateur d’entreprise", "Coordinateur d'entreprise", PRINCIPAL_ROLE_NAME];

/**
 * Entreprises déjà ouvertes : la 2FA devient facultative pour l'administrateur.
 * Une seule fois — il peut ensuite la rendre obligatoire dans Administration → Sécurité.
 */
export async function relaxAdminTwoFactor(): Promise<number> {
  const key = "security.admin_2fa_optional";
  if (await prisma.platformSetting.findUnique({ where: { key }, select: { key: true } })) return 0;
  const r = await prisma.role.updateMany({ where: { name: { in: DIRECTOR_ROLE_NAMES } }, data: { requiresTwoFactor: false } });
  await prisma.platformSetting.create({ data: { key, value: true } });
  return r.count;
}

/**
 * L'administrateur doit voir et modifier les prix d'achat : droit ajouté une fois
 * aux entreprises déjà ouvertes (il manquait au profil « Coordinateur »).
 */
export async function grantAdminPurchasePrices(): Promise<number> {
  const key = "security.admin_purchase_prices";
  if (await prisma.platformSetting.findUnique({ where: { key }, select: { key: true } })) return 0;
  const roles = await prisma.role.findMany({ where: { name: { in: DIRECTOR_ROLE_NAMES } }, select: { id: true } });
  const r = await prisma.specialRight.createMany({ data: roles.map((role) => ({ roleId: role.id, code: "VOIR_PRIX_ACHAT" })), skipDuplicates: true });
  await prisma.platformSetting.create({ data: { key, value: true } });
  return r.count;
}

/** Profils que le directeur d'agence peut attribuer à son équipe. */
export function isAgencyStaffRole(name: string, scope: string): boolean {
  return scope === "AGENCY" && AGENCY_STAFF_NAMES.has(name);
}

type Tx = Prisma.TransactionClient;

/** Crée les profils métiers manquants d'une entreprise. Retourne le nombre créé. */
export async function ensureJobProfiles(companyId: string, tx?: Tx): Promise<number> {
  if (await isGodReadOnly()) return 0;
  const db = tx ?? prisma;
  const existing = await db.role.findMany({ where: { companyId }, select: { name: true } });
  const have = new Set(existing.map((r) => r.name.replace(/[’‘]/g, "'").toLowerCase()));
  let created = 0;
  for (const p of JOB_PROFILES) {
    if (have.has(p.name.replace(/[’‘]/g, "'").toLowerCase())) continue;
    const role = await db.role.create({
      data: { companyId, name: p.name, description: p.description, scope: p.scope, isSystem: true, requiresTwoFactor: p.requiresTwoFactor },
    });
    const perms = Object.entries(p.permissions).flatMap(([module, actions]) =>
      [...new Set(actions)].map((action) => ({ roleId: role.id, module, action })),
    );
    if (perms.length) await db.rolePermission.createMany({ data: perms, skipDuplicates: true });
    if (p.specialRights?.length) {
      await db.specialRight.createMany({
        data: p.specialRights.map((s) => ({ roleId: role.id, code: s.code, numericLimit: s.limit ?? null })),
        skipDuplicates: true,
      });
    }
    created++;
  }
  return created;
}

/**
 * Aligne les droits des profils système existants sur le catalogue (une fois par
 * version). Les profils personnalisés (non système) ne sont jamais touchés.
 */
async function syncSystemProfiles(companyId: string): Promise<void> {
  const norm = (n: string) => n.replace(/[’‘]/g, "'").toLowerCase();
  const roles = await prisma.role.findMany({ where: { companyId, isSystem: true }, select: { id: true, name: true } });
  for (const p of JOB_PROFILES) {
    const role = roles.find((r) => norm(r.name) === norm(p.name));
    if (!role) continue;
    const perms = Object.entries(p.permissions).flatMap(([module, actions]) =>
      [...new Set(actions)].map((action) => ({ roleId: role.id, module, action })),
    );
    await prisma.$transaction([
      prisma.role.update({ where: { id: role.id }, data: { description: p.description, scope: p.scope, requiresTwoFactor: p.requiresTwoFactor } }),
      prisma.rolePermission.deleteMany({ where: { roleId: role.id } }),
      prisma.rolePermission.createMany({ data: perms, skipDuplicates: true }),
      prisma.specialRight.deleteMany({ where: { roleId: role.id } }),
      prisma.specialRight.createMany({
        data: (p.specialRights ?? []).map((s) => ({ roleId: role.id, code: s.code, numericLimit: s.limit ?? null })),
        skipDuplicates: true,
      }),
    ]);
  }
}

/** Démarrage serveur : complète le catalogue de toutes les entreprises (une fois par version). */
export async function migrateJobProfiles(): Promise<{ companies: number; created: number }> {
  const key = "profiles.catalog_version";
  const companies = await prisma.company.findMany({ select: { id: true } });
  const done = await prisma.companySetting.findMany({ where: { key }, select: { companyId: true, value: true } });
  const upToDate = new Set(done.filter((d) => Number(d.value) >= JOB_PROFILES_VERSION).map((d) => d.companyId));
  let created = 0, touched = 0;
  for (const c of companies) {
    if (upToDate.has(c.id)) continue;
    created += await ensureJobProfiles(c.id);
    await syncSystemProfiles(c.id);
    await removeLegacyRoles(c.id);
    await prisma.companySetting.upsert({
      where: { companyId_key: { companyId: c.id, key } },
      create: { companyId: c.id, key, value: JOB_PROFILES_VERSION },
      update: { value: JOB_PROFILES_VERSION },
    });
    touched++;
  }
  return { companies: touched, created };
}
