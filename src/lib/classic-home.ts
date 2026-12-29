// Interface « classique » (bureau Windows) : menu supérieur, bandeau de
// recherche, raccourcis latéraux, colonne d'indicateurs et grille de tuiles.
//
// Toutes les entrées sont déclarées ICI, une seule fois, avec leur règle
// d'accès. Le filtrage se fait côté serveur (layout + page d'accueil) : un
// utilisateur ne reçoit jamais une entrée qu'il n'a pas le droit d'ouvrir.
// Les pages cibles gardent leurs propres gardes `ctx.can()` — ce filtrage
// n'est qu'un miroir d'affichage.

import { DocStatus, DocType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { scopeAgencyIds, type SessionContext } from "@/lib/session";
import { canAccessDirection, canViewPerformance } from "@/lib/direction";
import { getWorkspaceHome } from "@/lib/workspaces";
import { salesMetrics } from "@/lib/sales-metrics";
import { tiersLedger } from "@/lib/tiers-ledger";
import { canSeeTiersBalance } from "@/lib/tiers-balance";
import { syncStockVariation } from "@/lib/stock-accounting";
import { internalTransferReferences } from "@/lib/cash-transfers";
import { canResetData } from "@/lib/data-reset";
import { canUseCoffre } from "@/lib/coffre";
import { canSeePieces } from "@/lib/accounting-piece";
import { SECONDARY_ADMIN_ROLE_NAME } from "@/lib/principal-admin";
import { DIRECTOR_ROLE_NAMES } from "@/lib/job-profiles";

/** Clés d'icônes — résolues côté client par `components/classic/icons.tsx`. */
export type ClassicIcon =
  | "purchase" | "purchaseOrders" | "purchaseInvoices" | "purchaseReturn" | "supplier" | "partyPay"
  | "danger" | "orders" | "quote" | "delivery" | "invoice" | "salesDocs" | "saleReturn" | "customer" | "partyIn" | "pos"
  | "netSales" | "grossProfit"
  | "item" | "categories" | "stock" | "inventory" | "adjustments" | "transfer" | "price" | "priceList"
  | "cashPay" | "cashIn" | "cashSessions" | "cashQuery" | "bankPay" | "bankIn" | "bankTransfer" | "bankAccounts" | "cashBank"
  | "dayBook" | "ledger" | "trialBalance" | "lettrage" | "recPay" | "aging" | "expenses" | "profitLoss"
  | "bilan" | "flux" | "dsf" | "assets" | "tax" | "accounts"
  | "dashboard" | "supervision" | "direction" | "trophy" | "reports" | "validation"
  | "admin" | "agencies" | "users" | "security" | "circuits" | "settings" | "branding" | "imports" | "database" | "audit"
  | "profile" | "twofa" | "bell" | "refresh" | "exit" | "company" | "desktop" | "activity" | "pending"
  | "chat" | "docs" | "stats";

export interface ClassicLink {
  id: string;
  label: string;
  href: string;
  icon: ClassicIcon;
}

export interface ClassicMenu {
  label: string;
  items: (ClassicLink | "sep")[];
}

type Rule = (ctx: SessionContext) => string | null;

/** Règle simple : le droit (module, action) donne accès à `href`. */
const need = (module: Parameters<SessionContext["can"]>[0], href: string, action: Parameters<SessionContext["can"]>[1] = "view"): Rule =>
  (ctx) => (ctx.can(module, action) ? href : null);

/** Premier lien accessible parmi plusieurs règles (repli métier). */
const first = (...rules: Rule[]): Rule => (ctx) => {
  for (const r of rules) {
    const href = r(ctx);
    if (href) return href;
  }
  return null;
};

/** Marges / prix d'achat : droit spécial VOIR_MARGES, ou rôle de pilotage. */
export function seesMargins(ctx: SessionContext): boolean {
  if (ctx.hasSpecial("VOIR_MARGES")) return true;
  const role = getWorkspaceHome(ctx).role;
  return role === "admin" || role === "dg";
}

export function canInterrogateCash(ctx: SessionContext): boolean {
  const role = getWorkspaceHome(ctx).role;
  return (role === "admin" || role === "dg" || role === "compta") &&
    ctx.can("cash", "view") &&
    ctx.can("sales", "view");
}

/** Profil caissière : interface volontairement réduite (vente, encaissement, caisse). */
export function isCashier(ctx: SessionContext): boolean {
  if (ctx.godMode) return false;
  const role = getWorkspaceHome(ctx).role;
  if (role === "caisse") return true;
  // Profil renommé : un profil sans nom reconnu qui encaisse mais n'a aucun droit
  // de comptabilité, banque, achats, stock en écriture ni administration est une caissière.
  return role === "generic"
    && ctx.can("cash", "view") && ctx.can("cash", "create")
    && !ctx.can("accounting", "view") && !ctx.can("bank", "view") && !ctx.can("purchases", "view")
    && !ctx.can("administration", "view") && !ctx.can("stock", "edit") && !ctx.can("reports", "view");
}

const isSecondaryAdmin = (ctx: SessionContext): boolean =>
  !ctx.godMode && ctx.dbUser?.role.name === SECONDARY_ADMIN_ROLE_NAME;

/** Comptes du portail client : administrateurs (principal, secondaire) et direction. */
export const canManageClientAccounts = (ctx: SessionContext): boolean =>
  !!ctx.companyId && (ctx.isPrincipal || ctx.godMode || DIRECTOR_ROLE_NAMES.includes(ctx.dbUser?.role.name ?? "") || isSecondaryAdmin(ctx));

/** Tuiles retirées du profil caissière. */
const CASHIER_HIDDEN_TILES = new Set([
  "sale-orders", "net-sales", "supplier", "item", "categories", "price-list", "stock", "rec-pay", "aging",
  "inventory", "adjustments", "update-prices", "purchase", "purchase-return",
  "cash-received",
]);
/** Entrées de menu retirées du profil caissière (dans les menus conservés). */
const CASHIER_HIDDEN_ITEMS = new Set([
  "pos", "sales-duplicates", "cash-query", "cash-ledger", "rec-clients", "st-client", "relances", "sfec",
  "sales-all", "t-st-client", "t-st-supplier", "st-bank", "t-pieces", "st-cash", "st-safe", "st-transfers",
  "my-security", "notifications", "sale-delivery",
]);
/** Seuls menus visibles pour la caissière. */
const CASHIER_MENUS = new Set(["Commandes", "Ventes", "Retours ventes", "Transferts", "Trésorerie", "Paramètres"]);

interface TileDef { id: string; label: string; icon: ClassicIcon; rule: Rule }

// ─── Grille de tuiles (même ordre que l'écran d'origine : 4 colonnes) ─────────
// Colonnes 1-2 : gestion commerciale et stocks — colonnes 3-4 : trésorerie et
// comptabilité. Chaque rangée contient 2 tuiles « gestion » + 2 « finance ».

// Chaque tuile ouvre SA fenêtre : une fonction = une page, sans onglets ni
// fenêtre surgissante. Les fenêtres de saisie affichent directement leur
// formulaire (Articles, Clients, Transferts…) ; sans droit de création, la
// fenêtre reste en consultation.
const OPS_TILES: TileDef[] = [
  { id: "purchase", label: "Achats", icon: "purchase", rule: first(need("purchases", "/achats/nouvelle-commande", "create"), need("purchases", "/achats")) },
  { id: "purchase-return", label: "Retours achats", icon: "purchaseReturn", rule: (ctx) => (ctx.can("purchases", "view") && (ctx.can("purchases", "edit") || ctx.can("purchases", "validate")) ? "/achats/retours" : null) },
  { id: "sale-orders", label: "Commandes clients", icon: "orders", rule: first(need("sales", "/ventes/commandes/nouvelle", "create"), need("sales", "/ventes?tab=ORDER")) },
  { id: "sale-invoice", label: "Facture de vente", icon: "invoice", rule: first(need("sales", "/ventes/factures/nouvelle", "create"), need("sales", "/ventes?tab=INVOICE")) },
  // Caissière : le devis / proforma remplace les commandes et livraisons.
  { id: "sale-quote-cashier", label: "Proforma / Devis", icon: "quote", rule: (ctx) => (isCashier(ctx) && ctx.can("sales", "create") ? "/ventes/devis/nouveau" : null) },
  { id: "sale-return", label: "Retours ventes", icon: "saleReturn", rule: (ctx) => (ctx.can("sales", "view") && ctx.can("sales", "create") ? "/ventes/avoirs" : null) },
  { id: "transfer", label: "Transferts", icon: "transfer", rule: need("stock", "/transferts") },
  { id: "supplier", label: "Fournisseurs", icon: "supplier", rule: first(need("tiers", "/fournisseurs"), need("purchases", "/fournisseurs")) },
  { id: "customer", label: "Clients", icon: "customer", rule: first(need("tiers", "/clients"), need("sales", "/clients")) },
  { id: "client-accounts", label: "Comptes clients", icon: "users", rule: (ctx) => (canManageClientAccounts(ctx) ? "/comptes-clients" : null) },
  { id: "item", label: "Articles", icon: "item", rule: need("stock", "/articles") },
  { id: "categories", label: "Catégories d'articles", icon: "categories", rule: need("stock", "/categories") },
  { id: "update-prices", label: "Mise à jour des prix", icon: "price", rule: need("stock", "/prix", "edit") },
  { id: "price-list", label: "Liste des prix de vente", icon: "priceList", rule: first(need("stock", "/stocks/rapports/liste-prix-vente"), need("sales", "/stocks/rapports/liste-prix-vente"), need("pos", "/stocks/rapports/liste-prix-vente")) },
  { id: "stock", label: "Stock", icon: "stock", rule: need("stock", "/stocks") },
  { id: "inventory", label: "Inventaires", icon: "inventory", rule: need("stock", "/inventaires") },
  { id: "adjustments", label: "Modifier le stock", icon: "adjustments", rule: (ctx) => (ctx.can("stock", "view") && ctx.can("stock", "edit") ? "/ajustements" : null) },
  { id: "sales-reps", label: "Vendeuses (commerciales)", icon: "trophy", rule: (ctx) => (canViewPerformance(ctx) ? "/vendeuses" : null) },
  { id: "custom-reports", label: "États & rapports", icon: "reports", rule: (ctx) => (ctx.can("reports", "view") || canViewPerformance(ctx) ? "/rapports/etats" : null) },
  { id: "net-sales", label: "Ventes et marges", icon: "netSales", rule: first(need("reports", "/rapports"), need("sales", "/ventes?tab=INVOICE")) },
];

const FIN_TILES: TileDef[] = [
  { id: "cash-safe", label: "Caisse coffre", icon: "cashBank", rule: (ctx) => (canUseCoffre(ctx) ? "/caisse-coffre" : null) },
  { id: "cash-payment", label: "Décaissement espèces", icon: "cashPay", rule: (ctx) => (ctx.can("cash", "view") && ctx.can("cash", "create") ? "/caisses/decaissement" : null) },
  { id: "cash-transfer", label: "Transfert de fonds (coffre / caisse)", icon: "bankTransfer", rule: (ctx) => (ctx.can("cash", "view") && (ctx.can("cash", "create") || ctx.can("accounting", "create") || ctx.can("accounting", "validate") || ctx.can("bank", "create")) ? "/caisses/decaissement?type=versement" : null) },
  { id: "bank-payment", label: "Paiement banque", icon: "bankPay", rule: (ctx) => (ctx.can("bank", "view") && ctx.can("bank", "create") ? "/banque/paiement" : null) },
  // Accès direct depuis le tableau de bord : Paramétrage est masqué à l'administrateur secondaire.
  { id: "new-bank", label: "Créer une banque", icon: "bankAccounts", rule: (ctx) => (ctx.can("bank", "view") && ctx.can("bank", "create") ? "/banque/nouveau-compte" : null) },
  { id: "party-payment", label: "Règlement fournisseur", icon: "partyPay", rule: (ctx) => (ctx.can("purchases", "view") && (ctx.can("cash", "create") || ctx.can("bank", "create")) ? "/achats/reglements" : null) },
  { id: "cash-received", label: "Encaissement espèces", icon: "cashIn", rule: (ctx) => (ctx.can("cash", "view") && ctx.can("cash", "create") ? "/caisses/encaissement" : null) },
  { id: "cash-advance", label: "Avance client", icon: "partyIn", rule: (ctx) => (ctx.can("cash", "view") && ctx.can("cash", "create") ? "/caisses/encaissement?type=avance" : null) },
    { id: "party-received", label: "Règlement client", icon: "partyIn", rule: (ctx) => (ctx.can("sales", "view") && ctx.can("sales", "create") ? "/ventes/reglements" : null) },
  { id: "day-book", label: "Journal de gestion", icon: "stats", rule: first(need("reports", "/statistiques"), need("accounting", "/statistiques")) },
  { id: "ledger", label: "Grand livre", icon: "ledger", rule: need("accounting", "/comptabilite/grand-livre") },
  // Balance tiers (débit / crédit / solde) et balance âgée : comptabilité, tiers, ventes ou achats.
  { id: "rec-pay", label: "Créances / Dettes", icon: "recPay", rule: (ctx) => (canSeeTiersBalance(ctx, "customer") || canSeeTiersBalance(ctx, "supplier") ? "/creances-dettes" : null) },
  { id: "aging", label: "Balance âgée", icon: "aging", rule: (ctx) => (canSeeTiersBalance(ctx, "customer") || canSeeTiersBalance(ctx, "supplier") ? "/balance-agee" : null) },
  { id: "trial-balance", label: "Balance générale", icon: "trialBalance", rule: need("accounting", "/comptabilite/balance") },
  { id: "profit-loss", label: "Compte de résultat", icon: "profitLoss", rule: first(need("accounting", "/comptabilite/resultat"), (ctx) => (seesMargins(ctx) && ctx.can("reports", "view") ? "/rapports" : null)) },
];

function resolve(defs: TileDef[], ctx: SessionContext): ClassicLink[] {
  const out: ClassicLink[] = [];
  for (const d of defs) {
    if (isCashier(ctx) && CASHIER_HIDDEN_TILES.has(d.id)) continue;
    const href = d.rule(ctx);
    if (href) out.push({ id: d.id, label: d.label, icon: d.icon, href });
  }
  return out;
}

export function classicTiles(ctx: SessionContext): { ops: ClassicLink[]; fin: ClassicLink[] } {
  // Ordre alphabétique dans chaque catégorie (l'ordre personnalisé s'applique ensuite).
  const byLabel = (a: ClassicLink, b: ClassicLink) => a.label.localeCompare(b.label, "fr");
  return { ops: resolve(OPS_TILES, ctx).sort(byLabel), fin: resolve(FIN_TILES, ctx).sort(byLabel) };
}

// ─── Menu supérieur ──────────────────────────────────────────────────────────

const L = (id: string, label: string, icon: ClassicIcon, rule: Rule): TileDef => ({ id, label, icon, rule });
const rptRule = (ctx: SessionContext, etat: string) => (ctx.can("reports", "view") || canViewPerformance(ctx) ? `/rapports/etats?etat=${etat}` : null);
const T = (id: string) => [...OPS_TILES, ...FIN_TILES].find((t) => t.id === id)!;

const MENU_DEFS: { label: string; secondaryAdminHidden?: boolean; items: (TileDef | "sep")[] }[] = [
  {
    label: "Achats",
    items: [
      { ...T("purchase"), label: "Nouvelle commande fournisseur" },
      L("purchase-orders", "Commandes fournisseurs", "purchaseOrders", need("purchases", "/achats")),
      L("purchase-invoices", "Factures fournisseurs", "purchaseInvoices", need("purchases", "/achats/factures")),
      T("party-payment"), "sep", T("supplier"),
      L("st-supplier", "Relevé de compte fournisseur", "ledger", (ctx) => (canSeeTiersBalance(ctx, "supplier") ? "/releves?type=fournisseur" : null)),
      L("rec-suppliers", "Balance fournisseurs (débit / crédit)", "recPay", (ctx) => (canSeeTiersBalance(ctx, "supplier") ? "/creances-dettes?type=fournisseurs" : null)),
    ],
  },
  { label: "Retours achats", items: [T("purchase-return")] },
  {
    label: "Stock",
    items: [
      T("stock"), T("item"), T("categories"), T("inventory"), T("adjustments"), "sep", T("update-prices"), T("price-list"),
      "sep",
      L("rpt-sorties", "Rapport des sorties de stock", "reports", need("stock", "/stocks/rapports/sorties")),
      L("rpt-par-date", "Rapport des mouvements par date", "dayBook", need("stock", "/stocks/rapports/par-date")),
      L("rpt-fiche-stock", "Fiche de stock (grand livre article)", "ledger", need("stock", "/stocks/rapports/fiche-stock")),
      L("rpt-anciennete", "Ancienneté du stock", "aging", need("stock", "/stocks/rapports/anciennete")),
      L("rpt-avec-pa", "État du stock avec prix d'achat", "stock", (ctx) => (ctx.can("stock", "view") && (ctx.hasSpecial("VOIR_PRIX_ACHAT") || ctx.hasSpecial("VOIR_MARGES")) ? "/stocks/rapports/avec-prix-achat" : null)),
      L("rpt-sans-pa", "État du stock sans prix d'achat", "stock", need("stock", "/stocks/rapports/sans-prix-achat")),
      L("rpt-besoins", "Fiche de besoins (réapprovisionnement)", "purchaseOrders", need("stock", "/stocks/rapports/fiche-besoins")),
    ],
  },
  { label: "Transferts", items: [T("transfer")] },
  {
    label: "Commandes",
    items: [
      { ...T("sale-orders"), label: "Nouvelle commande client" },
      L("sale-quote", "Nouveau devis / proforma", "quote", need("sales", "/ventes/devis/nouveau", "create")),
      L("sale-delivery", "Nouveau bon de livraison", "delivery", need("sales", "/ventes/livraisons/nouvelle", "create")),
    ],
  },
  { label: "Ventes", items: [T("sale-invoice"), L("sales-all", "Documents de vente", "salesDocs", need("sales", "/ventes")), L("pos", "Point de vente", "pos", need("pos", "/pos")), L("sales-duplicates", "Factures en double", "salesDocs", (ctx) => (["admin", "dg"].includes(getWorkspaceHome(ctx).role) ? "/ventes/doublons" : null)), L("cash-query", "Journal de ventes", "cashQuery", (ctx) => (canInterrogateCash(ctx) ? "/caisses/interrogation?vue=ventes" : null)), "sep", T("customer"), T("client-accounts"), T("party-received"), L("rec-clients", "Balance clients (débit / crédit)", "recPay", (ctx) => (canSeeTiersBalance(ctx, "customer") ? "/creances-dettes?type=clients" : null)), L("st-client", "Relevé de compte client", "ledger", (ctx) => (canSeeTiersBalance(ctx, "customer") ? "/releves?type=client" : null)), L("relances", "Relances clients", "aging", (ctx) => (canSeeTiersBalance(ctx, "customer") ? "/relances" : null)), L("sfec", "Facturation certifiée (SFEC)", "invoice", need("sales", "/facturation-certifiee"))] },
  { label: "Retours ventes", items: [T("sale-return")] },
  {
    label: "Trésorerie",
    items: [
      T("cash-safe"), L("cash-sessions", "Sessions de caisse", "cashSessions", need("cash", "/caisses")), L("cash-ledger", "Interrogation de caisse", "cashQuery", (ctx) => (canInterrogateCash(ctx) ? "/caisses/interrogation" : null)), T("cash-received"), T("cash-advance"), T("cash-payment"), T("cash-transfer"), "sep",
      L("bank-receipt", "Autre entrée en banque", "bankIn", need("bank", "/banque/encaissement", "create")), T("bank-payment"), L("bank-checks", "Remise de chèques", "bankIn", need("bank", "/banque/remise-cheques")), L("bank-transfer", "Virement entre comptes", "bankTransfer", need("bank", "/banque/virement", "create")),
      L("bank-accounts", "Comptes bancaires & rapprochement", "bankAccounts", need("bank", "/banque")), "sep",
      L("t-st-client", "Relevé de compte client", "ledger", (ctx) => (canSeeTiersBalance(ctx, "customer") ? "/releves?type=client" : null)),
      L("t-st-supplier", "Relevé de compte fournisseur", "ledger", (ctx) => (canSeeTiersBalance(ctx, "supplier") ? "/releves?type=fournisseur" : null)),
      L("st-bank", "Relevé de compte banque", "ledger", (ctx) => (ctx.can("bank", "view") ? "/releves?type=banque" : null)),
      L("t-pieces", "Pièces comptables (caisse, banque)", "docs", (ctx) => (canSeePieces(ctx) ? "/pieces-comptables" : null)),
      L("st-cash", "Relevé de compte caisse", "ledger", (ctx) => (ctx.can("cash", "view") ? "/releves?type=caisse" : null)),
      L("st-safe", "Relevé de la caisse coffre", "ledger", (ctx) => (canUseCoffre(ctx) ? "/releves?type=coffre" : null)),
      L("st-transfers", "Relevé des transferts de fonds", "ledger", (ctx) => (ctx.can("cash", "view") ? "/releves?type=transferts" : null)),
    ],
  },
  {
    label: "Comptabilité",
    items: [
      L("stats", "Journal de gestion & statistiques", "stats", first(need("reports", "/statistiques"), need("accounting", "/statistiques"))), "sep",
      L("pieces", "Pièces comptables (aperçu et PDF)", "docs", (ctx) => (canSeePieces(ctx) ? "/pieces-comptables" : null)),
      L("saisie", "Saisie d'écritures", "dayBook", need("accounting", "/comptabilite/saisie", "create")),
      L("journal-compta", "Journal comptable", "dayBook", need("accounting", "/comptabilite/journal")), T("ledger"), T("trial-balance"), L("lettrage", "Lettrage des tiers", "lettrage", need("accounting", "/comptabilite/lettrage")), "sep",
      T("profit-loss"), L("bilan-simple", "Bilan", "bilan", need("accounting", "/comptabilite/bilan")),
      L("flux", "Flux de trésorerie", "flux", need("accounting", "/comptabilite/flux")),
      L("bilan", "Liasse DSF", "dsf", need("accounting", "/comptabilite/dsf")),
      L("smt", "Système minimal de trésorerie (SMT)", "cashBank", need("accounting", "/comptabilite/smt")), "sep",
      T("rec-pay"), T("aging"), L("assets", "Immobilisations", "assets", first(need("immobilisations", "/immobilisations"), need("accounting", "/immobilisations"))),
      L("tax", "Fiscalité / TVA", "tax", need("tax", "/fiscalite")),
    ],
  },
  {
    label: "Rapports",
    items: [
      T("custom-reports"),
      L("r-comparatif", "Comparatif des performances", "grossProfit", (ctx) => (seesMargins(ctx) ? rptRule(ctx, "comparatif-performances") : null)),
      L("r-direction", "Rapports de direction", "direction", (ctx) => (canAccessDirection(ctx) ? "/direction/rapports" : null)),
      L("r-direction-agences", "Comparatif des agences (direction)", "agencies", (ctx) => (canAccessDirection(ctx) ? "/direction/agences" : null)),
      L("r-direction-tresorerie", "Trésorerie (direction)", "cashBank", (ctx) => (canAccessDirection(ctx) ? "/direction/tresorerie" : null)),
      L("r-direction-stocks", "Stocks (direction)", "stock", (ctx) => (canAccessDirection(ctx) ? "/direction/stocks" : null)),
      "sep",
      L("r-releve-ventes", "Relevé des ventes", "ledger", (ctx) => (ctx.can("sales", "view") ? "/releves?type=ventes" : null)),
      L("r-releve-achats", "Relevé des achats", "ledger", (ctx) => (ctx.can("purchases", "view") ? "/releves?type=achats" : null)),
      "sep",
      L("r-vendeuse", "Ventes par vendeuse", "trophy", (ctx) => rptRule(ctx, "ventes-vendeuse")),
      L("r-vendeuse-detail", "Détail des ventes d'une vendeuse", "salesDocs", (ctx) => rptRule(ctx, "ventes-vendeuse-detail")),
      L("r-objectifs", "Objectifs journaliers et écarts", "trophy", (ctx) => rptRule(ctx, "objectifs-jour")),
      L("r-atteinte", "Atteinte des objectifs (synthèse)", "trophy", (ctx) => rptRule(ctx, "atteinte-objectifs")),
      L("r-objectifs-produits", "Objectifs par produit", "item", (ctx) => rptRule(ctx, "objectifs-produits")), "sep",
      L("r-article", "Ventes par article", "item", (ctx) => rptRule(ctx, "ventes-article")),
      L("r-agence", "Ventes par agence (boutique)", "agencies", (ctx) => rptRule(ctx, "ventes-agence")),
      L("r-categorie", "Ventes par catégorie", "categories", (ctx) => rptRule(ctx, "ventes-categorie")),
      L("r-mois", "Chiffre d'affaires par mois", "stats", (ctx) => rptRule(ctx, "ventes-mois")),
      L("r-marge-mois", "Marge par mois", "grossProfit", (ctx) => (seesMargins(ctx) ? rptRule(ctx, "marge-mois") : null)),
      L("r-journal", "Journal des ventes", "dayBook", (ctx) => rptRule(ctx, "journal-ventes")), "sep",
      L("r-achats-stats", "Statistiques d'achats par mois", "stats", (ctx) => (ctx.can("purchases", "view") ? rptRule(ctx, "achats-statistiques") : null)),
      L("r-achats-fournisseur", "Achats par fournisseur", "purchase", (ctx) => (ctx.can("purchases", "view") ? rptRule(ctx, "achats-fournisseur") : null)),
      L("r-achats-article", "Achats par article", "item", (ctx) => (ctx.can("purchases", "view") ? rptRule(ctx, "achats-article") : null)),
      L("r-achats-categorie", "Achats par catégorie", "item", (ctx) => (ctx.can("purchases", "view") ? rptRule(ctx, "achats-categorie") : null)),
      L("r-achats-journal", "Journal des achats", "dayBook", (ctx) => (ctx.can("purchases", "view") ? rptRule(ctx, "journal-achats") : null)),
      L("r-achats-commandes", "État des commandes fournisseurs", "purchaseOrders", (ctx) => (ctx.can("purchases", "view") ? rptRule(ctx, "commandes-fournisseurs") : null)),
      L("r-achats-reglements", "Règlements fournisseurs", "partyPay", (ctx) => (ctx.can("purchases", "view") ? rptRule(ctx, "reglements-fournisseurs") : null)), "sep",
      L("r-etat-articles", "État des articles", "stock", (ctx) => rptRule(ctx, "etat-articles")),
      L("r-mouvements", "Mouvements des stocks", "inventory", (ctx) => rptRule(ctx, "mouvements-stock")),
      L("r-transferts", "État des transferts", "transfer", (ctx) => rptRule(ctx, "transferts")), "sep",
      L("r-brouillard", "Brouillard de caisse", "cashSessions", (ctx) => rptRule(ctx, "brouillard-caisse")),
      L("r-caisse", "Caisse (sessions)", "cashIn", (ctx) => rptRule(ctx, "sessions-caisse")),
      L("r-reglements-clients", "Règlements clients", "partyIn", (ctx) => rptRule(ctx, "reglements-clients")), "sep",
      L("r-stats-clients", "Statistiques clients", "customer", (ctx) => rptRule(ctx, "stats-clients")),
      L("r-marge-client", "Marge par client", "grossProfit", (ctx) => (seesMargins(ctx) ? rptRule(ctx, "marge-client") : null)),
      L("r-liste-clients", "Liste des clients (relances)", "customer", (ctx) => rptRule(ctx, "liste-clients")), "sep",
      L("r-exploitation", "Compte d'exploitation", "profitLoss", (ctx) => (seesMargins(ctx) ? rptRule(ctx, "compte-exploitation") : null)),
      L("r-differentiel", "Tableau d'exploitation différentiel", "grossProfit", (ctx) => (seesMargins(ctx) ? rptRule(ctx, "exploitation-differentiel") : null)),
      L("r-seuil", "Seuil de rentabilité et point mort", "profitLoss", (ctx) => (seesMargins(ctx) ? rptRule(ctx, "seuil-rentabilite") : null)),
      L("r-bilan", "Bilan (situation à une date)", "bilan", (ctx) => (seesMargins(ctx) ? rptRule(ctx, "bilan") : null)),
      L("r-tva", "TVA à reverser", "tax", (ctx) => (seesMargins(ctx) ? rptRule(ctx, "tva-a-reverser") : null)),
    ],
  },
  {
    label: "Pilotage",
    items: [
      L("supervision", "Supervision réseau", "supervision", need("reports", "/dashboard")),
      L("direction", "Direction générale", "direction", (ctx) => (canAccessDirection(ctx) ? "/direction/synthese" : null)),
      L("performance", "Performance des équipes", "trophy", (ctx) => (canViewPerformance(ctx) ? "/direction/performance" : null)),
      T("sales-reps"),
      L("reports", "Tableaux de bord des ventes", "reports", need("reports", "/rapports")),
      L("validation", "Centre de validation", "validation", (ctx) => (["sales", "purchases", "stock", "cash", "accounting"] as const).some((m) => ctx.can(m, "validate")) ? "/validation" : null),
    ],
  },
  {
    label: "Configuration",
    secondaryAdminHidden: true,
    items: [
      L("agencies", "Agences", "agencies", (ctx) => (ctx.canManageAgencies && ctx.can("administration", "view") ? "/administration/agences" : null)),
      L("admin-account", "Créer un administrateur secondaire", "users", (ctx) => (ctx.isPrincipal ? "/administration/utilisateurs" : null)),
      L("users", "Utilisateurs", "users", need("administration", "/administration/utilisateurs")),
      L("permissions", "Profils & droits", "security", need("administration", "/administration/permissions")),
      L("circuits", "Circuits de validation", "circuits", need("administration", "/administration/circuits")),
      L("company-card", "Fiche de l'entreprise (capital, NIU, RCCM)", "settings", (ctx) => (ctx.profile.scope !== "agency" && ctx.can("administration", "view") ? "/administration/parametrage?tab=societe" : null)),
      L("branding", "Logo & en-tête des documents", "branding", (ctx) => (ctx.profile.scope !== "agency" && ctx.can("administration", "view") ? "/administration/identite-visuelle" : null)),
      L("imports", "Importer clients, fournisseurs, articles", "imports", (ctx) => (ctx.profile.scope !== "agency" && ctx.can("administration", "view") ? "/administration/parametrage?tab=imports" : null)),
      L("params", "Paramétrage", "settings", need("administration", "/administration/parametrage")),
    ],
  },
  {
    label: "Paramètres",
    secondaryAdminHidden: true,
    items: [
      L("my-account", "Mon compte (photo, mot de passe)", "profile", () => "/mon-compte"),
      L("my-security", "Sécurité & double authentification", "twofa", () => "/securite"),
      L("notifications", "Notifications", "bell", () => "/notifications"),
    ],
  },
  {
    label: "Base de données",
    secondaryAdminHidden: true,
    items: [
      L("company-data", "Sauvegarde des données", "database", (ctx) => (!canResetData(ctx) && ctx.profile.scope !== "agency" && ctx.can("administration", "edit") ? "/administration/donnees" : null)),
      L("backups", "Sécurité & sauvegardes", "database", need("administration", "/administration/securite")),
      L("audit", "Journal d'audit", "audit", need("administration", "/administration/journal")),
      L("azi-questions", "Questions d'Azi (amélioration)", "audit", need("administration", "/administration/azi")),
    ],
  },
  {
    label: "Aide",
    items: [
      L("messaging", "Messagerie interne", "chat", () => "/messagerie"),
      L("documentation", "Documentation & version", "docs", () => "/documentation"),
    ],
  },
];

export function classicMenus(ctx: SessionContext): ClassicMenu[] {
  const menus: ClassicMenu[] = [];
  for (const m of MENU_DEFS) {
    if (m.secondaryAdminHidden && isSecondaryAdmin(ctx)) continue;
    if (isCashier(ctx) && !CASHIER_MENUS.has(m.label)) continue;
    const items: (ClassicLink | "sep")[] = [];
    for (const it of m.items) {
      if (it === "sep") {
        if (items.length && items[items.length - 1] !== "sep") items.push("sep");
        continue;
      }
      if (isCashier(ctx) && (CASHIER_HIDDEN_ITEMS.has(it.id) || CASHIER_HIDDEN_TILES.has(it.id))) continue;
      const href = it.rule(ctx);
      if (href) items.push({ id: it.id, label: it.label, icon: it.icon, href });
    }
    while (items[items.length - 1] === "sep") items.pop();
    if (items.length) menus.push({ label: isCashier(ctx) && m.label === "Commandes" ? "Proforma / Devis" : m.label, items });
  }
  return menus;
}

// ─── Raccourcis latéraux ─────────────────────────────────────────────────────

const SIDE_DEFS: TileDef[] = [
  L("home", "Tableau de bord", "dashboard", () => "/espace"),
  L("purchase", "Achats", "purchase", need("purchases", "/achats")),
  T("purchase-return"),
  T("stock"),
  { ...T("update-prices"), label: "Prix" },
  T("transfer"),
  L("sale-orders", "Commandes", "orders", need("sales", "/ventes?tab=ORDER")),
  L("sale", "Ventes", "invoice", first(need("sales", "/ventes"), need("pos", "/pos"))),
  T("sale-return"),
  L("accounts", "Comptabilité", "accounts", first(need("accounting", "/comptabilite/journal"), need("cash", "/caisses"), need("bank", "/banque"))),
  L("admin", "Administration", "admin", need("administration", "/administration")),
  // Administrateur secondaire : accès direct aux menus Rapports, Pilotage et Aide.
  L("side-reports", "Rapports", "reports", (ctx) => (isSecondaryAdmin(ctx) && ctx.can("reports", "view") ? "/rapports/etats" : null)),
  L("side-direction", "Pilotage", "direction", (ctx) => (isSecondaryAdmin(ctx) && canAccessDirection(ctx) ? "/direction/synthese" : null)),
  T("client-accounts"),
  L("chat", "Messagerie", "chat", () => "/messagerie"),
  L("side-help", "Aide", "docs", (ctx) => (isSecondaryAdmin(ctx) ? "/documentation" : null)),
  L("purge", "Suppression", "danger", (ctx) => (ctx.isPrincipal || ctx.godMode ? "/suppression" : null)),
  L("danger", "Zone de danger", "danger", (ctx) => (canResetData(ctx) ? "/administration/donnees" : null)),
];

/** Raccourcis latéraux conservés pour la caissière. */
const CASHIER_SIDE = new Set(["home", "sale", "sale-return", "transfer"]);

export function classicSidebar(ctx: SessionContext): ClassicLink[] {
  const links = resolve(SIDE_DEFS, ctx);
  return isCashier(ctx) ? links.filter((l) => CASHIER_SIDE.has(l.id)) : links;
}

// ─── Recherche du bandeau (Stock / Prix / Historique) ────────────────────────

export type SearchMode = "stock" | "prix" | "historique";

export function classicSearchModes(ctx: SessionContext): SearchMode[] {
  const modes: SearchMode[] = [];
  // Caissière : seule la consultation d'un prix.
  if (isCashier(ctx)) return ctx.can("stock", "view") || ctx.can("sales", "view") || ctx.can("pos", "view") ? ["prix"] : [];
  if (ctx.can("stock", "view")) modes.push("stock");
  if (ctx.can("stock", "view") || ctx.can("sales", "view") || ctx.can("pos", "view")) modes.push("prix");
  if (ctx.can("stock", "view")) modes.push("historique");
  return modes;
}

// ─── Colonne d'indicateurs ───────────────────────────────────────────────────

export interface ClassicKpi { label: string; value: string }
export interface ClassicKpiBlock { tone: "blue" | "white"; rows: ClassicKpi[] }

const n = (v: unknown) => Number(v ?? 0);
const int = (v: number) => Math.round(v).toLocaleString("fr-FR");

/**
 * « Dépenses du jour » (définition demandée par l'entreprise) : règlements
 * fournisseurs (401) et paiements au personnel (421) par la trésorerie, achats
 * d'immobilisations (classe 2, hors amortissements, cessions et soldes
 * d'ouverture) et charges de classe 8, ajoutées à part. La classe 6 n'y est pas.
 */
function cashOutlays(
  entries: { lines: { debit: unknown; credit: unknown; agencyId: string | null; account: { class: number; code: string } }[] }[],
  agencyId?: string,
): number {
  let total = 0;
  for (const e of entries) {
    const has = (re: RegExp) => e.lines.some((l) => re.test(l.account.code));
    const paid = e.lines.some((l) => l.account.class === 5);
    const bought = !has(/^(81|471|101)/);
    for (const l of e.lines) {
      if (agencyId && l.agencyId !== agencyId) continue;
      const code = l.account.code;
      if ((paid && /^4[02]1/.test(code)) || (bought && l.account.class === 2 && !/^2[89]/.test(code))) total += n(l.debit) - n(l.credit);
    }
  }
  return total;
}

export async function classicKpis(ctx: SessionContext): Promise<ClassicKpiBlock[]> {
  if (isCashier(ctx)) return [];
  const companyId = ctx.companyId!;
  const agencyIds = scopeAgencyIds(ctx);
  const day = new Date();
  day.setHours(0, 0, 0, 0);
  const nextDay = new Date(day);
  nextDay.setDate(nextDay.getDate() + 1);
  const month = new Date(day.getFullYear(), day.getMonth(), 1);

  const sales = ctx.can("sales", "view") || ctx.can("pos", "view");
  const cash = ctx.can("cash", "view");
  const bank = ctx.can("bank", "view");
  const tiersR = ctx.can("tiers", "view") || ctx.can("sales", "view");
  const tiersP = ctx.can("tiers", "view") || ctx.can("purchases", "view");
  const stock = ctx.can("stock", "view");
  const accounting = ctx.can("accounting", "view");
  const margins = seesMargins(ctx);
  const pnl = accounting || (margins && ctx.can("reports", "view"));

  const todayInvoices = { companyId, agencyId: { in: agencyIds }, type: DocType.INVOICE, status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID, DocStatus.PAID] }, issueDate: { gte: day, lt: nextDay } };
  const skip = Promise.resolve(null);

  if (pnl || accounting) await syncStockVariation(companyId);
  const [salesAgg, qtyAgg, orders, cashMv, internalRefs, rec, pay, stockAgg, openSessions, bankBal, marginLines, accLines, outlays] = await Promise.all([
    sales ? prisma.salesDocument.aggregate({ where: todayInvoices, _sum: { total: true } }) : skip,
    sales ? prisma.documentLine.aggregate({ where: { document: todayInvoices }, _sum: { quantity: true } }) : skip,
    sales ? prisma.salesDocument.count({ where: { companyId, agencyId: { in: agencyIds }, type: DocType.ORDER, status: DocStatus.VALIDATED } }) : skip,
    cash ? prisma.cashMovement.findMany({ where: { createdAt: { gte: day, lt: nextDay }, session: { register: { agencyId: { in: agencyIds } } } }, select: { direction: true, amount: true, reason: true, reference: true } }) : skip,
    cash ? internalTransferReferences(companyId) : skip,
    // Créances / dettes = soldes comptables des comptes de tiers (comme la balance tiers).
    tiersR ? tiersLedger(companyId, "customer", { agencyIds: ctx.agency ? [ctx.agency.id] : null }) : skip,
    tiersP ? tiersLedger(companyId, "supplier", { agencyIds: ctx.agency ? [ctx.agency.id] : null }) : skip,
    stock ? prisma.stockLevel.aggregate({ where: { agencyId: { in: agencyIds } }, _sum: { quantity: true } }) : skip,
    cash ? prisma.cashSession.findMany({ where: { status: "OPEN", register: { agencyId: { in: agencyIds } } }, select: { openingAmount: true, movements: { select: { direction: true, amount: true } } } }) : skip,
    bank ? prisma.bankAccount.aggregate({ where: { companyId, isActive: true, OR: [{ agencyId: null }, { agencyId: { in: agencyIds } }] }, _sum: { balance: true } }) : skip,
    sales && margins ? salesMetrics(companyId, agencyIds, { gte: day, lt: nextDay }) : skip,
    pnl || accounting ? prisma.journalEntryLine.findMany({
      where: { entry: { companyId, entryDate: { gte: month, lt: nextDay } }, account: { class: { in: [6, 7, 8] } }, ...(ctx.agency ? { agencyId: ctx.agency.id } : {}) },
      select: { debit: true, credit: true, account: { select: { class: true, code: true } }, entry: { select: { entryDate: true } } },
    }) : skip,
    // Écritures du jour qui peuvent porter un paiement fournisseur (401), une
    // avance au personnel (421) ou un achat d'immobilisation (classe 2).
    accounting ? prisma.journalEntry.findMany({
      where: { companyId, entryDate: { gte: day, lt: nextDay }, lines: { some: { account: { OR: [{ class: 2 }, { code: { startsWith: "401" } }, { code: { startsWith: "421" } }] } } } },
      select: { lines: { select: { debit: true, credit: true, agencyId: true, account: { select: { class: true, code: true } } } } },
    }) : skip,
  ]);

  const blocks: ClassicKpiBlock[] = [];

  // Bloc 1 — ventes du jour
  if (sales) {
    blocks.push({ tone: "blue", rows: [
      { label: "Ventes du jour TTC", value: int(n(salesAgg?._sum.total)) },
      { label: "Quantité", value: int(n(qtyAgg?._sum.quantity)) },
      { label: "Commandes confirmées", value: int(orders ?? 0) },
    ] });
  }

  // Bloc 2 — espèces entrées / sorties (hors virements entre caisses) et tiers
  const rows2: ClassicKpi[] = [];
  if (cash) {
    let inn = 0, out = 0;
    for (const m of cashMv ?? []) {
      if (m.reference && internalRefs?.has(m.reference)) continue;
      // Fond de caisse : passe du coffre à la caisse qui ouvre.
      if (m.reason?.startsWith("Fond de caisse")) continue;
      if (m.direction === "IN") inn += n(m.amount);
      else out += n(m.amount);
    }
    rows2.push({ label: "Caisse ENTRÉES", value: int(inn) }, { label: "SORTIES", value: int(out) });
  }
  if (tiersR && rec) rows2.push({ label: "Créances", value: int(rec.general.debit - rec.general.credit) });
  if (tiersP && pay) rows2.push({ label: "Dettes", value: int(pay.general.credit - pay.general.debit) });
  if (rows2.length) blocks.push({ tone: "white", rows: rows2 });

  // Bloc 3 — stock, dépenses, disponible, marge, résultat
  const rows3: ClassicKpi[] = [];
  if (stock) rows3.push({ label: "Stock", value: int(n(stockAgg?._sum.quantity)) });
  let expenses = 0, products = 0, charges = 0;
  // SYSCOHADA révisé : résultat net = Σ(crédit − débit) des classes 6, 7 et 8
  // (HAO 81-86, participation 87, subventions d'équilibre 88, impôt 89).
  for (const l of accLines ?? []) {
    const v = n(l.debit) - n(l.credit);
    if (l.account.class === 6) {
      charges += v;
    } else if (l.account.class === 7) products -= v;
    else {
      charges += v; // classe 8 : solde débiteur = charge, créditeur = produit
      // Dépenses : charges HAO et impôt (81, 83, 85, 87, 89).
      if (l.entry.entryDate >= day && /^8[13579]/.test(l.account.code)) expenses += v;
    }
  }
  expenses += cashOutlays(outlays ?? [], ctx.agency?.id);
  if (accounting) rows3.push({ label: "Dépenses du jour", value: int(expenses) });
  if (cash || bank) {
    let inHand = n(bankBal?._sum.balance);
    for (const s of openSessions ?? []) {
      inHand += n(s.openingAmount);
      for (const m of s.movements) inHand += m.direction === "IN" ? n(m.amount) : -n(m.amount);
    }
    rows3.push({ label: "Disponible", value: int(inHand) });
  }
  if (sales && margins) {
    rows3.push({ label: "Marge du jour HT", value: int(marginLines?.marge ?? 0) });
  }
  if (pnl) rows3.push({ label: "Résultat du mois", value: int(products - charges) });
  if (rows3.length) blocks.push({ tone: "blue", rows: rows3 });

  return blocks;
}

/** Nombre de fonctions métier proposées sur l'accueil (page de connexion). */
export const CLASSIC_FUNCTION_COUNT = OPS_TILES.length + FIN_TILES.length;

// ─── Disposition personnalisée de l'accueil (par utilisateur) ────────────────
// Ordre et tuiles masquées, enregistrés dans company_settings sous la clé
// `profile.home.<userId>`. La disposition s'applique APRÈS le filtrage par
// droits : elle ne peut jamais faire apparaître une tuile non autorisée.

export interface HomeLayout { order: string[]; hidden: string[] }

const HOME_KEY = (userId: string) => `profile.home.${userId}`;

export async function getHomeLayout(companyId: string, userId: string): Promise<HomeLayout> {
  const row = await prisma.companySetting.findUnique({
    where: { companyId_key: { companyId, key: HOME_KEY(userId) } },
    select: { value: true },
  });
  const v = (row?.value ?? {}) as Partial<HomeLayout>;
  return {
    order: Array.isArray(v.order) ? v.order.filter((x): x is string => typeof x === "string") : [],
    hidden: Array.isArray(v.hidden) ? v.hidden.filter((x): x is string => typeof x === "string") : [],
  };
}

export async function saveHomeLayout(companyId: string, userId: string, layout: HomeLayout | null) {
  const key = HOME_KEY(userId);
  if (!layout) {
    await prisma.companySetting.deleteMany({ where: { companyId, key } });
    return;
  }
  const value = { order: layout.order.slice(0, 200), hidden: layout.hidden.slice(0, 200) };
  await prisma.companySetting.upsert({
    where: { companyId_key: { companyId, key } },
    create: { companyId, key, value, updatedById: userId },
    update: { value, updatedById: userId, version: { increment: 1 } },
  });
}

/** Trie des tuiles autorisées selon l'ordre mémorisé (les nouvelles en fin). */
export function orderTiles(tiles: ClassicLink[], order: string[]): ClassicLink[] {
  const rank = new Map(order.map((id, i) => [id, i]));
  return tiles
    .map((t, i) => ({ t, k: rank.has(t.id) ? rank.get(t.id)! : 10_000 + i }))
    .sort((a, b) => a.k - b.k)
    .map((x) => x.t);
}
