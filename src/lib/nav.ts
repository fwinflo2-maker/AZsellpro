import {
  Briefcase,
  CheckCircle2,
  BarChart3,
  Boxes,
  Building2,
  Calculator,
  FileText,
  Landmark,
  LayoutDashboard,
  Package,
  Scale,
  Settings2,
  ShoppingCart,
  Store,
  Truck,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";

import type { PermModule } from "@/lib/profiles";

/** Correspondance écran de navigation → module de permission (union = n'importe lequel suffit). */
const PERM_MAP: Record<string, PermModule[]> = {
  ventes: ["sales"],
  pos: ["pos"],
  achats: ["purchases"],
  stocks: ["stock"],
  caisses: ["cash"],
  banque: ["bank"],
  tiers: ["tiers", "sales", "purchases"],
  comptabilite: ["accounting"],
  immobilisations: ["immobilisations", "accounting"],
  fiscalite: ["tax"],
  rapports: ["reports"],
  administration: ["administration"],
};

export type ModuleKey =
  | "espace"
  | "dashboard"
  | "validation"
  | "ventes"
  | "pos"
  | "achats"
  | "stocks"
  | "caisses"
  | "banque"
  | "tiers"
  | "comptabilite"
  | "immobilisations"
  | "fiscalite"
  | "rapports"
  | "direction"
  | "administration";

export interface ModuleMeta {
  key: ModuleKey;
  href: string;
  label: string;
  caption: string;
  icon: LucideIcon;
  group: "principal" | "gestion" | "finance" | "pilotage" | "admin";
  description: string;
  actions?: string[];
  /** Modules de permission requis (union) — absent = visible par tout utilisateur connecté. */
  perm?: PermModule[];
}

export const MODULES: ModuleMeta[] = [
  {
    key: "espace",
    href: "/espace",
    label: "Mon espace",
    caption: "Tableau de bord de votre profil",
    icon: LayoutDashboard,
    group: "principal",
    description: "Indicateurs et files de travail adaptés à votre rôle et à votre périmètre d'agences.",
  },
  {
    key: "dashboard",
    href: "/dashboard",
    label: "Supervision",
    caption: "Vue consolidée du réseau",
    icon: LayoutDashboard,
    group: "principal",
    description: "Indicateurs clés, performance par agence et alertes en temps réel.",
    perm: ["reports"],
  },
  {
    key: "validation",
    href: "/validation",
    label: "Centre de validation",
    caption: "Opérations en attente de décision",
    icon: CheckCircle2,
    group: "principal",
    description: "File centralisée des opérations soumises à validation : documents commerciaux, transferts de stock, commandes fournisseurs et clôtures de caisse.",
    actions: ["Valider une opération"],
    perm: ["sales", "purchases", "stock", "cash", "accounting"],
  },
  {
    key: "ventes",
    perm: PERM_MAP["ventes"],
    href: "/ventes",
    label: "Ventes & facturation",
    caption: "Devis, commandes, livraisons, factures, avoirs",
    icon: FileText,
    group: "gestion",
    description: "Cycle commercial complet : devis → commande → livraison → facture, avec contrôle du plafond de crédit et comptabilisation automatique.",
    actions: ["Nouveau devis", "Nouvelle facture"],
  },
  {
    key: "pos",
    perm: PERM_MAP["pos"],
    href: "/pos",
    label: "Point de vente",
    caption: "Caisse comptoir, ticket, encaissement",
    icon: Store,
    group: "gestion",
    description: "Interface tactile de caisse : scan code-barres, encaissement espèces / Mobile Money / chèque, tickets en attente, clôture de caisse.",
    actions: ["Ouvrir la caisse"],
  },
  {
    key: "achats",
    perm: PERM_MAP["achats"],
    href: "/achats",
    label: "Achats",
    caption: "Demandes, commandes, réceptions, factures fournisseurs",
    icon: ShoppingCart,
    group: "gestion",
    description: "Demandes d'achat, commandes fournisseurs, réceptions totales ou partielles, factures et retours.",
    actions: ["Nouvelle demande", "Commande fournisseur"],
  },
  {
    key: "stocks",
    perm: PERM_MAP["stocks"],
    href: "/stocks",
    label: "Stocks",
    caption: "Niveaux par agence, transferts, inventaires",
    icon: Boxes,
    group: "gestion",
    description: "Stock par agence et dépôt, valorisation au coût moyen pondéré, transferts tracés, inventaires et alertes de rupture.",
    actions: ["Nouvel inventaire", "Nouveau transfert"],
  },
  {
    key: "caisses",
    perm: PERM_MAP["caisses"],
    href: "/caisses",
    label: "Caisses & précaisse",
    caption: "Sessions, encaissements, écarts",
    icon: Wallet,
    group: "gestion",
    description: "Ouverture et clôture de caisse, encaissements et décaissements, avances, soldes théorique et physique.",
    actions: ["Nouvelle opération", "Clôturer la caisse"],
  },
  {
    key: "banque",
    perm: PERM_MAP["banque"],
    href: "/banque",
    label: "Banque & trésorerie",
    caption: "Comptes, virements, rapprochement",
    icon: Landmark,
    group: "finance",
    description: "Comptes bancaires multiples, virements, rapprochement bancaire, trésorerie par agence.",
    actions: ["Nouveau virement"],
  },
  {
    key: "tiers",
    perm: PERM_MAP["tiers"],
    href: "/tiers",
    label: "Clients & fournisseurs",
    caption: "CRM, créances, dettes, lettrage",
    icon: Users,
    group: "finance",
    description: "Fiches clients et prospects, plafonds de crédit, relances, comptes tiers, lettrage et relevés.",
    actions: ["Nouveau client", "Nouveau fournisseur"],
  },
  {
    key: "comptabilite",
    perm: PERM_MAP["comptabilite"],
    href: "/comptabilite",
    label: "Comptabilité",
    caption: "SYSCOHADA — journaux, grand livre, balance",
    icon: Calculator,
    group: "finance",
    description: "Plan comptable OHADA, écritures automatiques, journaux, grand livre, balance, liasse DSF (bilan, compte de résultat, flux de trésorerie, notes annexes).",
    actions: ["Nouvelle écriture", "Clôturer l'exercice"],
  },
  {
    key: "immobilisations",
    perm: PERM_MAP["immobilisations"],
    href: "/immobilisations",
    label: "Immobilisations",
    caption: "Fiches, amortissements, cessions",
    icon: Package,
    group: "finance",
    description: "Fiches immobilisations, amortissements linéaire et dégressif, cessions et plus-values.",
    actions: ["Nouvelle immobilisation"],
  },
  {
    key: "fiscalite",
    perm: PERM_MAP["fiscalite"],
    href: "/fiscalite",
    label: "Fiscalité",
    caption: "TVA, retenues, déclarations",
    icon: Scale,
    group: "finance",
    description: "TVA collectée et déductible, retenues à la source, acomptes et piste d'audit.",
    actions: ["Déclaration TVA"],
  },
  {
    key: "direction",
    href: "/direction/synthese",
    label: "Direction générale",
    caption: "Pilotage consolidé multi-agences",
    icon: Briefcase,
    group: "pilotage",
    description: "Espace direction : synthèse consolidée, comparaison des agences, validations, trésorerie, créances et dettes, stocks, alertes et rapports.",
    perm: ["reports"],
  },
  {
    key: "rapports",
    perm: PERM_MAP["rapports"],
    href: "/rapports",
    label: "Rapports",
    caption: "États financiers, exports PDF / Excel",
    icon: BarChart3,
    group: "pilotage",
    description: "États financiers OHADA, journaux, grand livre, balance, relevés de comptes, exports PDF et Excel.",
    actions: ["Générer un rapport"],
  },
  {
    key: "administration",
    perm: PERM_MAP["administration"],
    href: "/administration",
    label: "Administration",
    caption: "Agences, utilisateurs, droits, paramétrage",
    icon: Settings2,
    group: "admin",
    description: "Entreprises, agences et points de vente, utilisateurs et permissions, numérotations, circuits de validation.",
    actions: ["Nouvelle agence", "Nouvel utilisateur"],
  },
];

export const NAV_GROUPS: { key: ModuleMeta["group"]; label: string }[] = [
  { key: "principal", label: "Vue d'ensemble" },
  { key: "gestion", label: "Gestion quotidienne" },
  { key: "finance", label: "Finance & comptabilité" },
  { key: "pilotage", label: "Pilotage" },
  { key: "admin", label: "Administration" },
];

export const EXTRA_NAV: { href: string; label: string; icon: LucideIcon; perm: PermModule[] }[] = [
  { href: "/inventaires", label: "Inventaires", icon: Truck, perm: ["stock"] },
  { href: "/caisses-banque", label: "Caisses & banque", icon: Landmark, perm: ["cash", "bank"] },
];

export function getModule(href: string): ModuleMeta | undefined {
  return MODULES.find((m) => m.href === href);
}

export { Building2 };
