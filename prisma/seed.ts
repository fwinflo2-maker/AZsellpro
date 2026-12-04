// Seed AZsellpro+ — données de démonstration alignées sur le cahier des charges.
// Usage : DATABASE_URL="mysql://..." npx prisma db push && npm run db:seed
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

const OHADA_ACCOUNTS: [string, string, number][] = [
  ["101", "Capital social", 1],
  ["102", "Primes liées au capital social", 1],
  ["106", "Écarts de réévaluation", 1],
  ["121", "Report à nouveau créditeur", 1],
  ["129", "Report à nouveau débiteur", 1],
  ["131", "Résultat net : bénéfice", 1],
  ["139", "Résultat net : perte", 1],
  ["16", "Emprunts et dettes assimilées", 1],
  ["21", "Immobilisations corporelles", 2],
  ["245", "Matériel de transport", 2],
  ["28", "Amortissements des immobilisations", 2],
  ["311", "Marchandises", 3],
  ["37", "Stocks de marchandises en transit", 3],
  ["401", "Fournisseurs", 4],
  ["411", "Clients", 4],
  ["419", "Clients créditeurs", 4],
  ["42", "Personnel", 4],
  ["443", "État, TVA facturée", 4],
  ["4431", "TVA facturée sur ventes", 4],
  ["444", "État, TVA due ou crédit de TVA", 4],
  ["445", "État, TVA récupérable", 4],
  ["4452", "TVA récupérable sur achats", 4],
  ["447", "État, impôts et taxes", 4],
  ["511", "Effets à encaisser", 5],
  ["52", "Banques", 5],
  ["521", "Banques locales", 5],
  ["571", "Caisse", 5],
  ["601", "Achats de marchandises", 6],
  ["604", "Achats d'études et prestations", 6],
  ["61", "Transports", 6],
  ["622", "Locations et charges locatives", 6],
  ["63", "Services extérieurs A", 6],
  ["631", "Frais bancaires", 6],
  ["64", "Impôts et taxes", 6],
  ["66", "Charges de personnel", 6],
  ["681", "Dotations aux amortissements", 6],
  ["701", "Ventes de marchandises", 7],
  ["706", "Services vendus", 7],
  ["708", "Produits des activités annexes", 7],
];

async function main() {
  console.log("Seed AZsellpro+…");

  const company = await prisma.company.upsert({
    where: { id: "seed-company" },
    update: {},
    create: {
      id: "seed-company",
      name: "Groupe AZ Distribution",
      legalForm: "SA",
      taxId: "CI-ABJ-2020-B-12345",
      address: "Abidjan, Cocody — Rue des Jardins",
      phone: "+225 27 22 00 00 00",
      email: "contact@azdistribution.ci",
      currency: "XOF",
      country: "CI",
    },
  });

  const agencyDefs = [
    { code: "AGA", name: "Agence A — Plateau", type: "AGENCE" as const },
    { code: "AGB", name: "Agence B — Marcory", type: "AGENCE" as const },
    { code: "DEP", name: "Dépôt central", type: "DEPOT" as const },
    { code: "PDV", name: "Point de vente — Centre", type: "POINT_OF_SALE" as const },
  ];
  const agencies = [];
  for (const a of agencyDefs) {
    agencies.push(
      await prisma.agency.upsert({
        where: { companyId_code: { companyId: company.id, code: a.code } },
        update: {},
        create: { companyId: company.id, ...a },
      })
    );
  }

  // Caisses rattachées aux agences de vente (PROMPT 9 §5)
  for (const a of agencies) {
    await prisma.cashRegister.upsert({
      where: { agencyId_code: { agencyId: a.id, code: "CA-01" } },
      update: {},
      create: { agencyId: a.id, code: "CA-01", name: `Caisse ${a.code}` },
    });
  }

  // ─── Profils v1.1 (matrice « profils et privilèges ») ────────────────────
  // Actions de la matrice : V=voir, C=créer, M=modifier, S=supprimer,
  // X=exporter/imprimer, Val=valider/clôturer (inclut rejeter).
  const V = ["view"];
  const C = ["create"];
  const M = ["edit"];
  const S = ["delete"];
  const X = ["export", "print"];
  const VAL = ["validate", "reject", "close"];
  const ALL_ACTIONS = ["view", "create", "edit", "delete", "validate", "reject", "cancel", "export", "print", "close", "reopen"];
  const ALL_MODULES = ["sales", "purchases", "stock", "cash", "bank", "accounting", "pos", "tax", "reports", "administration", "tiers", "immobilisations"];

  const V_X = [...V, ...X];
  const V_C = [...V, ...C];
  const V_C_M = [...V, ...C, ...M];
  const V_C_M_X = [...V, ...C, ...M, ...X];
  const V_C_M_VAL = [...V, ...C, ...M, ...VAL];
  const V_X_VAL = [...V, ...X, ...VAL];

  // Éclatement des 8 colonnes de la matrice vers les modules internes :
  // POS suit la colonne « Caisse / Précaisse » ; Fiscalité, Immobilisations
  // et Rapports suivent la colonne « Compta ». `print` est accordé avec le
  // POS dès que `view` existe (ticket/lecture), et `edit` dès que `create`
  // existe (brouillon de ticket).
  function profileModules(cols: {
    sales?: string[]; purchases?: string[]; stock?: string[]; cash?: string[];
    bank?: string[]; tiers?: string[]; accounting?: string[]; administration?: string[];
  }): Record<string, string[]> {
    const modules: Record<string, string[]> = {};
    const put = (k: string, v?: string[]) => { if (v?.length) modules[k] = [...new Set(v)]; };
    put("sales", cols.sales); put("purchases", cols.purchases); put("stock", cols.stock);
    put("cash", cols.cash); put("bank", cols.bank); put("tiers", cols.tiers);
    put("accounting", cols.accounting);
    put("tax", cols.accounting); put("immobilisations", cols.accounting); put("reports", cols.accounting);
    put("administration", cols.administration);
    if (cols.cash) {
      const pos = [...cols.cash];
      if (pos.includes("view")) pos.push("print");
      if (pos.includes("create")) pos.push("edit");
      put("pos", pos);
    }
    return modules;
  }

  const VIEW_ONLY = ["view", "export", "print"];
  const VIEW_PRINT = ["view", "print"];

  interface SpecialSeed { code: string; numericLimit?: number }
  interface RoleDef { id: string; name: string; scope: "COMPANY" | "AGENCY"; modules: Record<string, string[]>; special?: SpecialSeed[]; requiresTwoFactor?: boolean }
  const ROLE_DEFS: RoleDef[] = [
    // Admin entreprise — tout sur Ventes/Achats/Stocks/Tiers ; lecture sur
    // Caisse/Compta ; gestion des utilisateurs, agences et profils.
    { id: "seed-role-admin", name: "Administrateur", scope: "COMPANY", requiresTwoFactor: true,
      modules: profileModules({
        sales: ALL_ACTIONS, purchases: ALL_ACTIONS, stock: ALL_ACTIONS, tiers: ALL_ACTIONS,
        cash: V, bank: V, accounting: V, administration: [...V, ...C, ...M, ...S],
      }),
      special: ["APPROVER_JUSQU_A", "REMISE_MAX", "VOIR_MARGES", "VOIR_PRIX_ACHAT", "EXTOURNER_ECRITURE", "CLOTURER_PERIODE", "ROUVRIR_PERIODE", "ANNULER_TICKET"].map((code) => ({ code })) },
    // Direction générale — V,X,Val sur Ventes/Achats/Compta ; V,X ailleurs.
    { id: "seed-role-dg", name: "Directeur général", scope: "COMPANY", requiresTwoFactor: true,
      modules: profileModules({
        sales: V_X_VAL, purchases: V_X_VAL, stock: V_X, cash: V_X, bank: V_X,
        tiers: V_X, accounting: V_X_VAL, administration: V,
      }),
      special: [{ code: "VOIR_MARGES" }, { code: "VOIR_PRIX_ACHAT" }] },
    // Directeur d'agence — opérationnel sur son agence : V,C,M,Val sur le flux ;
    // V,Val sur la caisse ; V sur banque/compta et sur les utilisateurs de son agence.
    { id: "seed-role-resp", name: "Responsable d'agence", scope: "AGENCY",
      modules: profileModules({
        sales: V_C_M_VAL, purchases: V_C_M_VAL, stock: V_C_M_VAL, cash: [...V, ...VAL],
        bank: V, tiers: V_C_M, accounting: V, administration: V,
      }) },
    // Responsable commercial — ventes complètes hors suppression, tiers.
    { id: "seed-role-respcommercial", name: "Responsable commercial", scope: "AGENCY",
      modules: profileModules({
        sales: V_C_M_X, purchases: V, stock: V, cash: V, tiers: V_C_M,
      }),
      special: [{ code: "REMISE_MAX", numericLimit: 15 }] },
    // Commercial / Vendeur — saisit ses pièces (restriction « ses pièces »
    // portée par le périmètre d'agence, pas par la matrice).
    { id: "seed-role-commercial", name: "Commercial", scope: "AGENCY",
      modules: profileModules({
        sales: V_C_M, stock: V, tiers: V_C,
      }),
      special: [{ code: "REMISE_MAX", numericLimit: 5 }] },
    // Responsable achats — achats complets hors validation, tiers fournisseurs.
    { id: "seed-role-respachats", name: "Responsable des achats", scope: "COMPANY",
      modules: profileModules({
        sales: V, purchases: V_C_M_X, stock: V, tiers: V_C_M,
      }),
      special: [{ code: "APPROVER_JUSQU_A", numericLimit: 2000000 }, { code: "VOIR_PRIX_ACHAT" }] },
    // Magasinier — stock (mouvements, inventaires) + réceptions en lecture.
    { id: "seed-role-stock", name: "Gestionnaire de stock", scope: "AGENCY",
      modules: { sales: V, purchases: V, stock: V_C_M } },
    // Caissier — encaissements et sa caisse uniquement.
    { id: "seed-role-caisse", name: "Caissier", scope: "AGENCY",
      modules: profileModules({ sales: V, cash: V_C, tiers: V }) },
    // Trésorier — caisse et banque avec validation et clôture (rapprochements).
    { id: "seed-role-tresorerie", name: "Responsable trésorerie", scope: "COMPANY",
      modules: profileModules({
        sales: V, purchases: V, cash: V_C_M_VAL, bank: V_C_M_VAL, tiers: V, accounting: V,
      }),
      special: [{ code: "APPROVER_JUSQU_A", numericLimit: 5000000 }] },
    // Comptable — saisie comptable ; tout le reste en lecture. Droits
    // spéciaux de clôture/extourne réservés au Chef comptable (séparation
    // des tâches, règle de sécurité v1.1).
    { id: "seed-role-compta", name: "Comptable", scope: "COMPANY",
      modules: profileModules({
        sales: V, purchases: V, stock: V, cash: V, bank: V, tiers: V, accounting: V_C_M_X,
      }) },
    // Chef comptable / DAF — compta complète (clôture, états SYSCOHADA),
    // validation banque ; droits de clôture/extourne et prix d'achat.
    { id: "seed-role-chefcompta", name: "Chef comptable", scope: "COMPANY", requiresTwoFactor: true,
      modules: profileModules({
        sales: V_X, purchases: V_X, stock: V, cash: V, bank: [...V, ...VAL],
        tiers: V, accounting: ALL_ACTIONS,
      }),
      special: ["CLOTURER_PERIODE", "ROUVRIR_PERIODE", "EXTOURNER_ECRITURE", "VOIR_PRIX_ACHAT"].map((code) => ({ code })) },
    // Auditeur — lecture + export partout, journal d'audit (admin en lecture).
    // Fusion v1.1 : absorbe l'ancien « Contrôleur de gestion » (mêmes droits
    // de lecture + VOIR_MARGES / VOIR_PRIX_ACHAT).
    { id: "seed-role-auditeur", name: "Auditeur", scope: "COMPANY",
      modules: profileModules({
        sales: V_X, purchases: V_X, stock: V_X, cash: V_X, bank: V_X,
        tiers: V_X, accounting: V_X, administration: V,
      }),
      special: [{ code: "VOIR_MARGES" }, { code: "VOIR_PRIX_ACHAT" }] },
    // Lecture seule — consultation de tous les modules métier, aucun droit
    // d'écriture ni d'administration. Utilisable en dérogation par agence.
    { id: "seed-role-lecture", name: "Lecture seule", scope: "COMPANY",
      modules: profileModules({
        sales: V, purchases: V, stock: V, cash: V, bank: V, tiers: V, accounting: V,
      }) },
    // ─── Profils opérationnels complémentaires ─────────────────────────────
    // Superviseur de caisse — contrôle des sessions et tickets, sans saisie.
    { id: "seed-role-supercaisse", name: "Superviseur de caisse", scope: "AGENCY",
      modules: {
        sales: V, cash: ["view", "export", "print", "validate", "close"],
        pos: ["view", "print"], tiers: V,
      },
      special: [{ code: "ANNULER_TICKET" }, { code: "APPROVER_JUSQU_A", numericLimit: 1000000 }] },
    // Agent de recouvrement — relances et suivi des créances clients.
    { id: "seed-role-recouvrement", name: "Agent de recouvrement", scope: "COMPANY",
      modules: {
        sales: V, cash: V,
        tiers: ["view", "create", "edit", "export", "print"],
      } },
    // Responsable logistique — pilotage des stocks et réceptions fournisseurs.
    { id: "seed-role-logistique", name: "Responsable logistique", scope: "COMPANY",
      modules: {
        sales: V, tiers: V,
        stock: ["view", "create", "edit", "validate", "export", "print"],
        purchases: ["view", "edit", "export", "print"],
      } },
    // Acheteur, Assistant de direction et Contrôleur de gestion : supprimés
    // de la base v1.1 — couverts par « Responsable achats », « Auditeur »
    // (qui absorbe les droits marges/prix d'achat du contrôleur) et les
    // profils restants (doublons).
  ];

  const roleById = new Map<string, string>();
  for (const def of ROLE_DEFS) {
    const r = await prisma.role.upsert({
      where: { id: def.id },
      update: { name: def.name, scope: def.scope, requiresTwoFactor: def.requiresTwoFactor ?? false },
      create: { id: def.id, companyId: company.id, name: def.name, scope: def.scope, isSystem: true, requiresTwoFactor: def.requiresTwoFactor ?? false },
    });
    roleById.set(def.id, r.id);
    // Permissions du profil : réconciliation complète (la matrice v1.1 fait
    // foi — les droits en trop sont retirés, les manquants ajoutés).
    await prisma.rolePermission.deleteMany({ where: { roleId: r.id } });
    const perms = Object.entries(def.modules).flatMap(([module, actions]) =>
      actions.map((action) => ({ roleId: r.id, module, action }))
    );
    if (perms.length) await prisma.rolePermission.createMany({ data: perms });

    // Droits spéciaux du profil (idempotent : remplacement complet).
    await prisma.specialRight.deleteMany({ where: { roleId: r.id } });
    if (def.special?.length) {
      await prisma.specialRight.createMany({
        data: def.special.map((s) => ({ roleId: r.id, code: s.code, numericLimit: s.numericLimit ?? null })),
      });
    }
  }
  const passwordHash = await bcrypt.hash("azsellpro2026", 10);

  // Compte de supervision plateforme — gestion des entreprises/agences uniquement.
  await prisma.superAdmin.upsert({
    where: { email: "superadmin@azsellpro.ci" },
    update: { name: "Superadmin AZsellpro", isActive: true },
    create: {
      name: "Superadmin AZsellpro",
      email: "superadmin@azsellpro.ci",
      passwordHash: await bcrypt.hash("Azsellpro2026!", 10),
      isActive: true,
    },
  });

  const agencyByCode = new Map(agencies.map((a) => [a.code, a.id]));
  // 8 utilisateurs démo — un par profil officiel (PROMPT MAÎTRE §5)
  const USER_DEFS: { email: string; name: string; roleId: string; agencyCodes?: string[] }[] = [
    { email: "admin@azsellpro.ci", name: "Administrateur AZ", roleId: "seed-role-admin", agencyCodes: ["AGA", "AGB", "DEP", "PDV"] },
    { email: "dg@azsellpro.ci", name: "Directeur Général", roleId: "seed-role-dg", agencyCodes: ["AGA", "AGB", "DEP", "PDV"] },
    { email: "resp.agence.a@azsellpro.ci", name: "Koffi N'Guessan", roleId: "seed-role-resp", agencyCodes: ["AGA"] },
    { email: "resp.agence.b@azsellpro.ci", name: "Mariam Koné", roleId: "seed-role-resp", agencyCodes: ["AGB"] },
    { email: "comptable@azsellpro.ci", name: "Jean-Marc Zadi", roleId: "seed-role-compta", agencyCodes: ["AGA", "AGB", "DEP", "PDV"] },
    { email: "caissier.a@azsellpro.ci", name: "Awa Traoré", roleId: "seed-role-caisse", agencyCodes: ["AGA"] },
    { email: "caissier.b@azsellpro.ci", name: "Serge Bamba", roleId: "seed-role-caisse", agencyCodes: ["AGB"] },
    { email: "stock@azsellpro.ci", name: "Fatou Diabaté", roleId: "seed-role-stock", agencyCodes: ["DEP"] },
    { email: "acheteur@azsellpro.ci", name: "Nadia Ouattara", roleId: "seed-role-respachats", agencyCodes: ["DEP"] },
    { email: "commercial.a@azsellpro.ci", name: "Yao Kouassi", roleId: "seed-role-commercial", agencyCodes: ["AGA"] },
    // ─── PROMPT A : 10 profils supplémentaires ────────────────────────────
    { email: "auditeur@azsellpro.ci", name: "Auditeur Interne", roleId: "seed-role-auditeur", agencyCodes: ["AGA", "AGB", "DEP", "PDV"] },
    { email: "chef.comptable@azsellpro.ci", name: "Chef Comptable", roleId: "seed-role-chefcompta", agencyCodes: ["AGA", "AGB", "DEP", "PDV"] },
    { email: "tresorerie@azsellpro.ci", name: "Responsable Trésorerie", roleId: "seed-role-tresorerie", agencyCodes: ["AGA", "AGB", "DEP", "PDV"] },
    { email: "superviseur.caisse@azsellpro.ci", name: "Superviseur de Caisse", roleId: "seed-role-supercaisse", agencyCodes: ["AGA"] },
    { email: "resp.achats@azsellpro.ci", name: "Responsable des Achats", roleId: "seed-role-respachats", agencyCodes: ["AGA", "AGB", "DEP", "PDV"] },
    { email: "resp.commercial@azsellpro.ci", name: "Responsable Commercial", roleId: "seed-role-respcommercial", agencyCodes: ["AGA"] },
    { email: "recouvrement@azsellpro.ci", name: "Agent de Recouvrement", roleId: "seed-role-recouvrement", agencyCodes: ["AGA", "AGB", "DEP", "PDV"] },
    { email: "controle.gestion@azsellpro.ci", name: "Contrôleur de Gestion", roleId: "seed-role-auditeur", agencyCodes: ["AGA", "AGB", "DEP", "PDV"] },
    { email: "logistique@azsellpro.ci", name: "Responsable Logistique", roleId: "seed-role-logistique", agencyCodes: ["AGA", "AGB", "DEP", "PDV"] },
    { email: "assistant.dg@azsellpro.ci", name: "Assistant de Direction", roleId: "seed-role-auditeur", agencyCodes: ["AGA", "AGB", "DEP", "PDV"] },
  ];
  for (const u of USER_DEFS) {
    const user = await prisma.user.upsert({
      where: { email: u.email },
      update: { name: u.name, roleId: roleById.get(u.roleId) },
      create: {
        companyId: company.id,
        roleId: roleById.get(u.roleId)!,
        name: u.name,
        email: u.email,
        passwordHash,
      },
    });
    const links = (u.agencyCodes ?? []).map((code) => agencyByCode.get(code)).filter(Boolean) as string[];
    if (links.length) {
      await prisma.userAgency.createMany({
        data: links.map((agencyId) => ({ userId: user.id, agencyId })),
        skipDuplicates: true,
      });
    }
  }

  await prisma.fiscalYear.upsert({
    where: { id: "seed-fy-2026" },
    update: {},
    create: {
      id: "seed-fy-2026",
      companyId: company.id,
      label: "Exercice 2026",
      startDate: new Date("2026-01-01"),
      endDate: new Date("2026-12-31"),
      status: "OPEN",
    },
  });

  for (const [code, label, rate, type] of [
    ["TVA", "TVA sur ventes — 18 %", 18, "VAT"],
    ["TVA18B", "TVA sur achats — 18 %", 18, "VAT"],
    ["RS", "Retenue à la source", 5, "WITHHOLDING"],
  ] as const) {
    await prisma.taxRate.upsert({
      where: { companyId_code: { companyId: company.id, code } },
      update: {},
      create: { companyId: company.id, code, label, rate, type },
    });
  }

  const cat = await prisma.itemCategory.upsert({
    where: { id: "seed-cat-alim" },
    update: {},
    create: { id: "seed-cat-alim", companyId: company.id, name: "Alimentation" },
  });
  const unit = await prisma.unit.upsert({
    where: { companyId_code: { companyId: company.id, code: "U" } },
    update: {},
    create: { companyId: company.id, code: "U", label: "Unité" },
  });

  const itemDefs = [
    ["ART-A", "Article A", 3200, 5000],
    ["ART-B", "Article B", 2800, 4500],
    ["ART-C", "Article C", 1400, 2500],
    ["ART-D", "Article D", 700, 1200],
    ["ART-E", "Article E", 4200, 8000],
    ["ART-F", "Article F", 1900, 3500],
  ] as const;
  const items = [];
  for (const [sku, name, purchasePrice, salePrice] of itemDefs) {
    items.push(
      await prisma.item.upsert({
        where: { companyId_sku: { companyId: company.id, sku } },
        update: {},
        create: {
          companyId: company.id, categoryId: cat.id, unitId: unit.id,
          sku, name, purchasePrice, salePrice, minStock: 15, barcode: `619${sku.slice(-3)}`,
        },
      })
    );
  }

  for (const [i, item] of items.entries()) {
    for (const [j, agency] of agencies.entries()) {
      const qty = [48, 32, 40, 0, 12, 20, 30, 25, 20, 95, 70, 45][i * 4 + j] ?? 10;
      await prisma.stockLevel.upsert({
        where: { agencyId_itemId: { agencyId: agency.id, itemId: item.id } },
        update: { quantity: qty },
        create: { agencyId: agency.id, itemId: item.id, quantity: qty },
      });
    }
  }

  for (const [code, label, cls] of OHADA_ACCOUNTS) {
    const exists = await prisma.account.findFirst({ where: { companyId: company.id, code } });
    if (!exists) {
      await prisma.account.create({ data: { companyId: company.id, code, label, class: cls } });
    }
  }

  for (const [code, label, type] of [
    ["VE", "Ventes", "sales"],
    ["AC", "Achats", "purchases"],
    ["BQ", "Banque", "bank"],
    ["CA", "Caisse", "cash"],
    ["OD", "Opérations diverses", "general"],
  ] as const) {
    const exists = await prisma.journal.findFirst({ where: { companyId: company.id, code } });
    if (!exists) await prisma.journal.create({ data: { companyId: company.id, code, label, type } });
  }

  for (const [code, name] of [["CL-001", "Client exemple SARL"], ["CL-002", "Distribution Horizon"], ["CL-003", "Market Plus CI"]] as const) {
    const exists = await prisma.customer.findFirst({ where: { companyId: company.id, code } });
    if (!exists) {
      await prisma.customer.create({
        data: { companyId: company.id, code, name, creditLimit: 5000000, paymentTermsDays: 30 },
      });
    }
  }
  for (const [code, name] of [["FR-001", "Fournisseur Alpha"], ["FR-002", "Global Foods"]] as const) {
    const exists = await prisma.supplier.findFirst({ where: { companyId: company.id, code } });
    if (!exists) {
      await prisma.supplier.create({ data: { companyId: company.id, code, name, paymentTermsDays: 30 } });
    }
  }

  for (const [docType, prefix] of [["FAC", "FAC"], ["DEV", "DEV"], ["BC", "BC"], ["BL", "BL"], ["BR", "AV"]] as const) {
    const exists = await prisma.documentSequence.findFirst({ where: { companyId: company.id, docType, agencyId: "" } });
    if (!exists) {
      await prisma.documentSequence.create({
        data: { companyId: company.id, docType, prefix, nextNumber: 1, pattern: "{prefix}-{year}-{number}" },
      });
    }
  }

  // ─── PROMPT B : circuits de validation par défaut ─────────────────────────
  // Étapes ordonnées ; la bande [minAmount, maxAmount] détermine lesquelles
  // s'appliquent. Les seuils sont cumulés : un montant élevé traverse
  // plusieurs niveaux (ex. commande > 2 M FCFA : achats puis direction).
  const FLOW_DEFS: {
    id: string; name: string; documentType: string; agencyId?: string;
    escalationHours?: number;
    steps: { minAmount: number; maxAmount?: number | null; roleKey: string; requiredCount?: number }[];
  }[] = [
    {
      id: "seed-flow-achats", name: "Commandes fournisseurs", documentType: "COMMANDE_ACHAT",
      steps: [
        { minAmount: 0, roleKey: "seed-role-respachats" },
        { minAmount: 2000000, roleKey: "seed-role-dg" },
      ],
    },
    {
      id: "seed-flow-stock", name: "Ajustements de stock", documentType: "AJUSTEMENT_STOCK",
      steps: [{ minAmount: 0, roleKey: "seed-role-logistique" }],
    },
    {
      id: "seed-flow-transfert", name: "Transferts inter-agences", documentType: "TRANSFERT",
      steps: [{ minAmount: 0, roleKey: "seed-role-logistique" }],
    },
    {
      id: "seed-flow-caisse", name: "Clôtures de caisse", documentType: "CLOTURE_CAISSE",
      steps: [{ minAmount: 0, roleKey: "seed-role-supercaisse" }],
    },
    {
      id: "seed-flow-paiement", name: "Paiements", documentType: "PAIEMENT",
      steps: [
        { minAmount: 0, roleKey: "seed-role-tresorerie" },
        { minAmount: 10000000, roleKey: "seed-role-chefcompta" },
      ],
    },
    {
      id: "seed-flow-remise", name: "Remises commerciales", documentType: "REMISE",
      steps: [{ minAmount: 0, roleKey: "seed-role-respcommercial" }],
    },
    {
      id: "seed-flow-avoir", name: "Avoirs", documentType: "AVOIR",
      steps: [{ minAmount: 0, roleKey: "seed-role-chefcompta" }],
    },
  ];
  for (const f of FLOW_DEFS) {
    const flow = await prisma.approvalFlow.upsert({
      where: { id: f.id },
      update: { name: f.name, documentType: f.documentType as never, escalationHours: f.escalationHours ?? 48 },
      create: {
        id: f.id, companyId: company.id, name: f.name,
        documentType: f.documentType as never, agencyId: f.agencyId ?? "",
        escalationHours: f.escalationHours ?? 48,
      },
    });
    await prisma.approvalStep.deleteMany({ where: { flowId: flow.id } });
    await prisma.approvalStep.createMany({
      data: f.steps.map((s, i) => ({
        flowId: flow.id, order: i + 1,
        minAmount: s.minAmount, maxAmount: s.maxAmount ?? null,
        approverRoleId: roleById.get(s.roleKey)!,
        requiredCount: s.requiredCount ?? 1,
      })),
    });
  }

  console.log("Seed terminé ✔");
  console.log(`  Société : ${company.name}`);
  console.log(`  Agences : ${agencies.map((a) => a.code).join(", ")}`);
  console.log(`  Admin   : admin@azsellpro.ci / azsellpro2026`);
  console.log(`  Superadmin : superadmin@azsellpro.ci / Azsellpro2026!`);
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(() => prisma.$disconnect());
