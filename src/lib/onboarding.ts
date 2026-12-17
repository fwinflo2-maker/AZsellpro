import bcrypt from "bcryptjs";
import { ensureJobProfiles } from "@/lib/job-profiles";
import { prisma } from "@/lib/prisma";
import { normalizeLogin, usernameError } from "@/lib/login-id";
import { getPlatformSettings } from "@/lib/platform-settings";
import { OHADA_STANDARD } from "@/lib/ohada-plan";
import { PERMISSION_ACTIONS, PERM_MODULES } from "@/lib/profiles";

export interface OnboardingAgencyInput {
  name: string;
  code?: string;
  type?: string;
  address?: string;
  phone?: string;
}

export interface OnboardingInput {
  companyName: string;
  legalForm?: string;
  taxId?: string;
  rccm?: string;
  shareCapital?: number | null;
  address?: string;
  phone?: string;
  email?: string;
  adminName: string;
  adminEmail: string;
  adminPasswordHash: string;
  /** Agences optionnelles — la gestion courante se fait dans Administration → Agences & sites. */
  agencies?: OnboardingAgencyInput[];
  /** Téléphone de l'administrateur (directeur général). */
  adminPhone?: string;
  /** Création par le superadmin : entreprise active d'emblée, mot de passe provisoire à changer. */
  createdBySuperadmin?: boolean;
}

const AGENCY_TYPES = new Set(["AGENCE", "DEPOT", "POINT_OF_SALE"]);

function clean(value: string | undefined | null): string | null {
  const v = value?.trim();
  return v ? v : null;
}

function slugifyAgencyCode(value: string): string {
  const ascii = value.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return ascii.toUpperCase().replace(/[^A-Z0-9]+/g, "").slice(0, 4) || "SITE";
}

function uniqueAgencyCode(base: string, used: Set<string>): string {
  let code = base.slice(0, 10) || "SITE";
  let i = 2;
  while (used.has(code)) {
    const suffix = String(i);
    code = `${base.slice(0, Math.max(1, 10 - suffix.length))}${suffix}`;
    i += 1;
  }
  used.add(code);
  return code;
}

/** Validation pure — retourne le premier message d'erreur (null = OK). */
export function validateOnboarding(input: Omit<OnboardingInput, "adminPasswordHash"> & { adminPassword?: string }): string | null {
  if (!input.companyName.trim()) return "Le nom de l'entreprise est obligatoire.";
  if (!input.adminName.trim()) return "Le nom du coordinateur de l’entreprise est obligatoire.";
  const invalidLogin = usernameError(input.adminEmail);
  if (invalidLogin) return invalidLogin;
  if (!input.adminPassword || input.adminPassword.length < 12) return "Mot de passe du coordinateur : 12 caractères minimum.";
  const agencies = input.agencies ?? [];
  if (agencies.length > 10) return "Maximum 10 agences/sites par enregistrement.";
  for (let i = 0; i < agencies.length; i += 1) {
    const a = agencies[i];
    if (!a.name?.trim()) return `Agence ${i + 1} : le nom est obligatoire.`;
    if (a.type && !AGENCY_TYPES.has(a.type)) return `Agence ${i + 1} : type invalide.`;
    if (a.code && !/^[A-Za-z0-9_-]{2,10}$/.test(a.code.trim())) return `Agence ${i + 1} : code invalide (2 à 10 caractères).`;
  }
  if (input.shareCapital != null && (!Number.isFinite(input.shareCapital) || input.shareCapital < 0)) {
    return "Le capital social doit être un montant positif.";
  }
  return null;
}

/**
 * Provisionne une entreprise complète : société, rôle admin,
 * utilisateur initial, exercice, plan comptable OHADA, journaux et taxes.
 * Les agences/sites sont gérés ensuite via Administration → Agences & sites.
 */
export async function provisionCompany(input: OnboardingInput): Promise<{ companyId: string; userId: string; agencyCount: number }> {
  const adminEmail = normalizeLogin(input.adminEmail);
  const invalidLogin = usernameError(adminEmail);
  if (invalidLogin) throw new Error(invalidLogin);
  const existing = await prisma.user.findUnique({ where: { email: adminEmail }, select: { id: true } });
  if (existing) throw new Error("EMAIL_USED");

  const settings = await getPlatformSettings();
  const usedCodes = new Set<string>();
  const agencies = (input.agencies ?? []).map((a, index) => {
    const name = a.name.trim();
    const explicit = clean(a.code)?.toUpperCase() ?? null;
    const base = explicit ? explicit.replace(/[^A-Z0-9_-]/g, "").slice(0, 10) || slugifyAgencyCode(name) : slugifyAgencyCode(name);
    const code = uniqueAgencyCode(base || `SITE${index + 1}`, usedCodes);
    return {
      name,
      code,
      type: (a.type && AGENCY_TYPES.has(a.type) ? a.type : "AGENCE") as "AGENCE" | "DEPOT" | "POINT_OF_SALE",
      address: clean(a.address),
      phone: clean(a.phone),
    };
  });

  const year = new Date().getFullYear();
  const accounts = [...new Map(OHADA_STANDARD.map(([code, label, cls]) => [code, { code, label, class: cls }])).values()];

  return prisma.$transaction(async (tx) => {
    const company = await tx.company.create({
      data: {
        name: input.companyName.trim(),
        legalForm: clean(input.legalForm),
        taxId: clean(input.taxId),
        rccm: clean(input.rccm),
        shareCapital: input.shareCapital ?? null,
        address: clean(input.address),
        phone: clean(input.phone),
        email: clean(input.email),
        currency: settings.defaultCurrency,
        country: settings.defaultCountry,
        isActive: Boolean(input.createdBySuperadmin),
        onboardingStatus: input.createdBySuperadmin ? "APPROVED" : "PENDING",
      },
    });

    // Une entreprise démarre avec deux profils de direction. Le premier
    // compte inscrit devient coordinateur, mais reste bloqué jusqu’à validation.
    const roleDefinitions = [
      {
        key: "director",
        name: "Directeur d’agence",
        description: "Responsable de son agence et de ses utilisateurs.",
        scope: "AGENCY" as const,
        actions: PERMISSION_ACTIONS.filter((action) => action !== "reopen"),
      },
      {
        key: "coordinator",
        name: "Coordinateur d’entreprise",
        description: "Administrateur de l’entreprise (directeur général) : supervise toutes les agences.",
        scope: "COMPANY" as const,
        actions: [...PERMISSION_ACTIONS],
      },
    ];
    const roles = new Map<string, { id: string }>();
    for (const definition of roleDefinitions) {
      const role = await tx.role.create({
        data: {
          companyId: company.id,
          name: definition.name,
          description: definition.description,
          scope: definition.scope,
          isSystem: true,
          // L'administrateur n'est pas forcé de configurer la 2FA à sa première connexion.
          requiresTwoFactor: definition.key !== "coordinator",
        },
      });
      roles.set(definition.key, role);
      await tx.rolePermission.createMany({
        data: PERM_MODULES
          .filter((module) => definition.key === "coordinator" || module !== "administration")
          .flatMap((module) => definition.actions.map((action) => ({ roleId: role.id, module, action }))),
      });
    }
    const admin = roles.get("coordinator");
    if (admin) await tx.specialRight.create({ data: { roleId: admin.id, code: "VOIR_PRIX_ACHAT" } });
    // Profils métiers (comptable, caissier, magasinier…).
    await ensureJobProfiles(company.id, tx);
    const coordinatorRole = roles.get("coordinator");
    if (!coordinatorRole) throw new Error("COORDINATOR_ROLE_CREATE_FAILED");

    const user = await tx.user.create({
      data: {
        companyId: company.id,
        roleId: coordinatorRole.id,
        name: input.adminName.trim(),
        email: adminEmail,
        passwordHash: input.adminPasswordHash,
        phone: clean(input.adminPhone),
        mustChangePassword: Boolean(input.createdBySuperadmin),
        passwordChangedAt: new Date(),
      },
    });

    for (const agency of agencies) {
      const created = await tx.agency.create({ data: { ...agency, companyId: company.id } });
      if (agency.type !== "DEPOT") {
        await tx.cashRegister.create({
          data: { agencyId: created.id, code: "CA-01", name: `Caisse ${created.code}` },
        });
      }
    }

    await tx.fiscalYear.create({
      data: {
        companyId: company.id,
        label: `Exercice ${year}`,
        startDate: new Date(`${year}-01-01T00:00:00.000Z`),
        endDate: new Date(`${year}-12-31T00:00:00.000Z`),
        status: "OPEN",
      },
    });

    await tx.taxRate.createMany({
      data: [
        { companyId: company.id, code: "TVA", label: "TVA sur ventes — 18 %", rate: 18, type: "VAT" },
        { companyId: company.id, code: "TVA18B", label: "TVA sur achats — 18 %", rate: 18, type: "VAT" },
        { companyId: company.id, code: "EXO", label: "Exonéré de TVA", rate: 0, type: "VAT" },
        { companyId: company.id, code: "RS", label: "Retenue à la source", rate: 5, type: "WITHHOLDING" },
      ],
    });

    await tx.account.createMany({ data: accounts.map((a) => ({ ...a, companyId: company.id })) });

    await tx.journal.createMany({
      data: [
        { companyId: company.id, code: "VE", label: "Ventes", type: "sales" },
        { companyId: company.id, code: "AC", label: "Achats", type: "purchases" },
        { companyId: company.id, code: "BQ", label: "Banque", type: "bank" },
        { companyId: company.id, code: "CA", label: "Caisse", type: "cash" },
        { companyId: company.id, code: "OD", label: "Opérations diverses", type: "general" },
      ],
    });

    await tx.documentSequence.createMany({
      data: ["FAC", "DEV", "BC", "BL", "BRC", "BR", "AC", "TR", "AJ", "INV"].map((docType) => ({
        companyId: company.id,
        agencyId: "",
        docType,
        prefix: docType,
        nextNumber: 1,
        padding: 5,
        pattern: "{prefix}-{year}-{number}",
        lastResetYear: year,
      })),
    });

    return { companyId: company.id, userId: user.id, agencyCount: agencies.length };
  }, { maxWait: 10000, timeout: 60000 });
}

export async function hashOnboardingPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}
