// Comptes de démonstration pour prévisualiser l'interface par profil.
//
//   npx tsx scripts/create-demo-accounts.mts
//
// SÉCURITÉ : refuse de s'exécuter sur une base distante sauf avec
// ALLOW_REMOTE_DEMO=oui (autorisation explicite). Sur une base distante, le
// mot de passe est aléatoire (ou DEMO_PASSWORD) et n'est affiché qu'une fois.
// Idempotent : les entreprises et comptes déjà présents sont conservés.

import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { provisionCompany } from "../src/lib/onboarding";
import { PERMISSION_ACTIONS, PERM_MODULES, type PermModule, type PermissionAction } from "../src/lib/profiles";

const url = process.env.DATABASE_URL ?? "";
const isLocal = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);
if (!isLocal && process.env.ALLOW_REMOTE_DEMO !== "oui") {
  console.error("Refusé : base distante. Relancer avec ALLOW_REMOTE_DEMO=oui pour confirmer explicitement.");
  process.exit(1);
}

const prisma = new PrismaClient();
const PASSWORD = process.env.DEMO_PASSWORD
  ?? (isLocal ? "Demo-AZsell-2026!" : `Azp-${randomBytes(9).toString("base64url")}!`);
const ALL = [...PERMISSION_ACTIONS];
const OPS: PermissionAction[] = ["view", "create", "edit", "print", "export"];

interface ProfileDef {
  key: string;
  role: string;
  scope: "COMPANY" | "AGENCY";
  perms: Partial<Record<PermModule, PermissionAction[]>>;
  specials?: string[];
}

const PROFILES: ProfileDef[] = [
  { key: "admin", role: "Administrateur", scope: "COMPANY", perms: Object.fromEntries(PERM_MODULES.map((m) => [m, ALL])), specials: ["VOIR_MARGES", "VOIR_PRIX_ACHAT"] },
  {
    key: "comptable", role: "Comptable", scope: "COMPANY",
    perms: {
      accounting: ALL.filter((a) => a !== "reopen"), cash: ["view", "export", "print"], bank: ["view", "create", "edit", "export", "print"],
      tax: OPS, reports: ["view", "export", "print"], tiers: ["view"], immobilisations: OPS, sales: ["view"], purchases: ["view"],
    },
  },
  { key: "caissier", role: "Caissier", scope: "AGENCY", perms: { pos: ["view", "create", "print", "close"], cash: ["view", "create", "print", "close"], sales: ["view", "create", "print"] } },
  { key: "stock", role: "Gestionnaire de stock", scope: "AGENCY", perms: { stock: ["view", "create", "edit", "validate", "print", "export"], purchases: ["view"], reports: ["view"] } },
  { key: "commercial", role: "Commercial", scope: "AGENCY", perms: { sales: OPS, tiers: ["view", "create", "edit"], stock: ["view"] } },
];

const COMPANIES = [
  { slug: "tel", name: "Démo Téléphonie SARL", legalForm: "SARL", agencies: [{ name: "Siège Brazzaville", code: "BZV" }, { name: "Agence Pointe-Noire", code: "PNR" }] },
  { slug: "dist", name: "Démo Distribution SA", legalForm: "SA", agencies: [{ name: "Dépôt central", code: "DEP", type: "DEPOT" }, { name: "Magasin Centre-ville", code: "MAG" }] },
];

async function main() {
  const hash = await bcrypt.hash(PASSWORD, 10);
  const lines: string[] = [];

  for (const c of COMPANIES) {
    const coordEmail = `coordinateur@${c.slug}.demo`;
    let company = await prisma.company.findFirst({ where: { name: c.name } });
    if (!company) {
      const res = await provisionCompany({ companyName: c.name, legalForm: c.legalForm, adminName: `Coordinateur ${c.slug.toUpperCase()}`, adminEmail: coordEmail, adminPasswordHash: hash, agencies: c.agencies });
      company = await prisma.company.update({ where: { id: res.companyId }, data: { isActive: true, onboardingStatus: "APPROVED" } });
    }
    // Démo : pas de 2FA obligatoire, pour pouvoir naviguer immédiatement.
    await prisma.role.updateMany({ where: { companyId: company.id }, data: { requiresTwoFactor: false } });
    lines.push(`\n■ ${c.name}`, `  Coordinateur d'entreprise  ${coordEmail}`);

    const agencies = await prisma.agency.findMany({ where: { companyId: company.id }, orderBy: { code: "asc" } });

    for (const p of PROFILES) {
      let role = await prisma.role.findFirst({ where: { companyId: company.id, name: p.role } });
      if (!role) {
        role = await prisma.role.create({ data: { companyId: company.id, name: p.role, scope: p.scope, description: `Profil de démonstration — ${p.role}` } });
        await prisma.rolePermission.createMany({
          data: Object.entries(p.perms).flatMap(([module, actions]) => actions!.map((action) => ({ roleId: role!.id, module, action }))),
        });
        for (const code of p.specials ?? []) await prisma.specialRight.create({ data: { roleId: role.id, code } });
      }
      const email = `${p.key}@${c.slug}.demo`;
      if (!(await prisma.user.findUnique({ where: { email } }))) {
        const user = await prisma.user.create({
          data: { companyId: company.id, roleId: role.id, name: `${p.role} ${c.slug.toUpperCase()}`, email, passwordHash: hash, mustChangePassword: false, passwordChangedAt: new Date() },
        });
        const scope = p.scope === "AGENCY" ? agencies.slice(-1) : agencies;
        await prisma.userAgency.createMany({ data: scope.map((a) => ({ userId: user.id, agencyId: a.id })) });
      }
      lines.push(`  ${p.role.padEnd(26)} ${email}`);
    }
  }

  const saEmail = "superadmin@azsellpro.demo";
  if (!(await prisma.superAdmin.findUnique({ where: { email: saEmail } }))) {
    await prisma.superAdmin.create({ data: { name: "Superadmin démo", email: saEmail, passwordHash: await bcrypt.hash(PASSWORD, 12), isActive: true, passwordChangedAt: new Date() } });
  }
  lines.push(`\n■ Plateforme`, `  Superadmin                 ${saEmail}  (/superadmin)`);

  console.log(lines.join("\n"));
  console.log(`\nMot de passe commun : ${PASSWORD}`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
