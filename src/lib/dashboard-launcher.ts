import {
  ArrowLeftRight,
  BadgeDollarSign,
  Banknote,
  BookOpen,
  Boxes,
  Building2,
  Calculator,
  ClipboardList,
  FileBarChart,
  FileText,
  HandCoins,
  Landmark,
  Layers,
  ListChecks,
  Package,
  PieChart,
  Receipt,
  Repeat2,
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

/**
 * Lanceur d'écrans du tableau de bord — inspired de l'accueil ERP « GePhone »
 * (grille d'icônes), mais **généralisé** : aucun écran n'est lié à une famille
 * de produits particulière (pas de notion d'IMEI/téléphone). Chaque tuile
 * pointe vers un processus métier réel de l'application.
 */
export interface LauncherTile {
  /** Clé stable (tests, analytics). */
  key: string;
  label: string;
  href: string;
  icon: LucideIcon;
  /** Permission(s) requise(s) — union : une seule suffit. */
  perm?: PermModule[];
  /** Regroupe les tuiles dans la grille (colonnes de lecture). */
  group: "operations" | "finance" | "analyse";
  /** Description courte affichée en infobulle. */
  hint: string;
}

export const LAUNCHER_TILES: LauncherTile[] = [
  // ─── Opérations ──────────────────────────────────────────────────────────
  { key: "purchase", label: "Achats", href: "/achats", icon: ShoppingCart, perm: ["purchases"], group: "operations", hint: "Commandes, réceptions, factures fournisseurs" },
  { key: "purchase-return", label: "Retour fournisseur", href: "/achats", icon: Repeat2, perm: ["purchases"], group: "operations", hint: "Retours d'articles au fournisseur" },
  { key: "sale-order", label: "Commandes clients", href: "/ventes", icon: ClipboardList, perm: ["sales"], group: "operations", hint: "Devis et commandes clients" },
  { key: "sale-invoice", label: "Facture client", href: "/ventes/factures/nouvelle", icon: FileText, perm: ["sales"], group: "operations", hint: "Émettre une facture de vente" },
  { key: "sale-return", label: "Avoir client", href: "/ventes", icon: ArrowLeftRight, perm: ["sales"], group: "operations", hint: "Avoirs et retours clients" },
  { key: "transfer", label: "Transfert", href: "/transferts", icon: Truck, perm: ["stock"], group: "operations", hint: "Transferts inter-agences" },
  { key: "stock", label: "Stock", href: "/stocks", icon: Boxes, perm: ["stock"], group: "operations", hint: "Niveaux, mouvements et valorisations" },
  { key: "inventory", label: "Inventaire", href: "/inventaires", icon: ListChecks, perm: ["stock"], group: "operations", hint: "Inventaires physiques" },
  { key: "pos", label: "Point de vente", href: "/caisses/point-de-vente", icon: Store, perm: ["pos"], group: "operations", hint: "Caisse comptoir et tickets" },
  { key: "items", label: "Articles", href: "/stocks", icon: Package, perm: ["stock"], group: "operations", hint: "Catalogue produits et services" },
  { key: "supplier", label: "Fournisseurs", href: "/tiers", icon: Building2, perm: ["tiers", "purchases"], group: "operations", hint: "Fiches fournisseurs" },
  { key: "customer", label: "Clients", href: "/tiers", icon: Users, perm: ["tiers", "sales"], group: "operations", hint: "Fiches clients et prospects" },

  // ─── Finance ─────────────────────────────────────────────────────────────
  { key: "cash-payment", label: "Paiement caisse", href: "/caisses", icon: Banknote, perm: ["cash"], group: "finance", hint: "Décaissements et sorties de caisse" },
  { key: "bank-payment", label: "Paiement bancaire", href: "/banque", icon: BadgeDollarSign, perm: ["bank"], group: "finance", hint: "Virements et paiements bancaires" },
  { key: "party-payment", label: "Paiement tiers", href: "/tiers", icon: HandCoins, perm: ["tiers", "purchases"], group: "finance", hint: "Règlement fournisseurs / clients" },
  { key: "cash-received", label: "Encaissement", href: "/caisses", icon: Wallet, perm: ["cash"], group: "finance", hint: "Encaissements et règlements clients" },
  { key: "bank-received", label: "Encaissement bancaire", href: "/banque", icon: Landmark, perm: ["bank"], group: "finance", hint: "Dépôts et crédits bancaires" },
  { key: "cash-banks", label: "Caisses & banques", href: "/caisses-banque", icon: Wallet, perm: ["cash", "bank"], group: "finance", hint: "Trésorerie consolidée" },
  { key: "receivable-payable", label: "Créances / dettes", href: "/direction/creances-dettes", icon: Scale, perm: ["reports"], group: "finance", hint: "Suivi des encours clients et fournisseurs" },
  { key: "immobilisations", label: "Immobilisations", href: "/immobilisations", icon: Layers, perm: ["immobilisations", "accounting"], group: "finance", hint: "Fiches et amortissements" },
  { key: "fiscalite", label: "Fiscalité", href: "/fiscalite", icon: Calculator, perm: ["tax"], group: "finance", hint: "TVA, retenues et déclarations" },

  // ─── Analyse ─────────────────────────────────────────────────────────────
  { key: "ledger", label: "Grand livre", href: "/comptabilite", icon: BookOpen, perm: ["accounting"], group: "analyse", hint: "Écritures et journaux" },
  { key: "trial-balance", label: "Balance", href: "/comptabilite/dsf/balance", icon: Scale, perm: ["accounting"], group: "analyse", hint: "Balance des comptes" },
  { key: "profit-loss", label: "Compte de résultat", href: "/comptabilite/dsf/cr", icon: PieChart, perm: ["accounting"], group: "analyse", hint: "Compte de résultat OHADA" },
  { key: "cash-flow", label: "Flux de trésorerie", href: "/comptabilite/dsf/tft", icon: Landmark, perm: ["accounting"], group: "analyse", hint: "État des flux de trésorerie" },
  { key: "net-sales", label: "Ventes nettes", href: "/rapports", icon: Receipt, perm: ["reports"], group: "analyse", hint: "Chiffre d'affaires consolidé" },
  { key: "gross-profit", label: "Marge brute", href: "/rapports", icon: PieChart, perm: ["reports"], group: "analyse", hint: "Marge commerciale par article" },
  { key: "aging", label: "Balance âgée", href: "/direction/creances-dettes", icon: FileBarChart, perm: ["reports"], group: "analyse", hint: "Âge des créances" },
  { key: "expenses", label: "Charges", href: "/comptabilite", icon: Calculator, perm: ["accounting"], group: "analyse", hint: "Charges de la période" },
  { key: "validation", label: "Validations", href: "/validation", icon: ClipboardList, perm: ["sales", "purchases", "stock", "cash", "accounting"], group: "analyse", hint: "Opérations en attente de décision" },
  { key: "reports", label: "Rapports", href: "/rapports", icon: FileBarChart, perm: ["reports"], group: "analyse", hint: "États financiers et exports" },
  { key: "settings", label: "Paramétrage", href: "/administration/parametrage", icon: Settings2, perm: ["administration"], group: "analyse", hint: "Paramètres de l'entreprise" },
];

export const LAUNCHER_GROUP_LABEL: Record<LauncherTile["group"], string> = {
  operations: "Opérations",
  finance: "Finance",
  analyse: "Analyse & pilotage",
};

/** Tuiles visibles selon les droits de l'utilisateur (union de permissions). */
export function visibleLauncherTiles(can: (module: PermModule, action: "view") => boolean): LauncherTile[] {
  return LAUNCHER_TILES.filter((t) => !t.perm || t.perm.some((p) => can(p, "view")));
}
