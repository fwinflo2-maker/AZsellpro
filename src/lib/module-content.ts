import {
  ArrowLeftRight,
  BadgePercent,
  BarChart3,
  Bell,
  BookOpenCheck,
  Building2,
  Calculator,
  CheckCircle2,
  CreditCard,
  FileSpreadsheet,
  FileText,
  FolderSync,
  HandCoins,
  History,
  Landmark,
  Layers,
  LineChart,
  Package,
  PackageCheck,
  PackageX,
  Percent,
  PieChart,
  Printer,
  Receipt,
  RefreshCcw,
  Scale,
  ScanBarcode,
  Send,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Smartphone,
  Store,
  Users,
  Wallet,
  Warehouse,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { ModuleKey } from "@/lib/nav";

export interface Feature {
  icon: LucideIcon;
  title: string;
  text: string;
}

export const MODULE_FEATURES: Record<ModuleKey, Feature[]> = {
  espace: [
    { icon: LineChart, title: "Espace par profil", text: "Chaque rôle voit ses propres indicateurs et ses files de travail, bornés à son périmètre." },
    { icon: Bell, title: "Alertes ciblées", text: "Ruptures, échéances, écarts et opérations en attente selon votre fonction." },
    { icon: History, title: "Accès rapide", text: "Liens directs vers les modules que vous utilisez au quotidien." },
  ],
  dashboard: [
    { icon: LineChart, title: "Indicateurs temps réel", text: "CA, marge, créances, dettes et trésorerie consolidés sur toutes les agences." },
    { icon: Building2, title: "Comparaison des agences", text: "Performances et résultats côte à côte, filtrables par période et par site." },
    { icon: Bell, title: "Alertes automatiques", text: "Ruptures de stock, factures en retard, caisses à clôturer." },
  ],
  validation: [
    { icon: CheckCircle2, title: "File de validation", text: "Toutes les opérations soumises à décision, tous modules confondus." },
    { icon: ShieldCheck, title: "Séparation des rôles", text: "L'auteur d'une opération ne peut pas l'approuver selon les droits configurés." },
    { icon: History, title: "Traçabilité", text: "Chaque validation est horodatée et consignée au journal d'audit." },
  ],
  ventes: [
    { icon: FileText, title: "Cycle commercial complet", text: "Devis, commande, livraison, facture, avoir — chaque étape met à jour stock et comptabilité." },
    { icon: ShieldCheck, title: "Contrôle du crédit", text: "Plafond client vérifié avant validation ; alerte si limite dépassée." },
    { icon: Receipt, title: "Écriture automatique", text: "Client, ventes et TVA comptabilisés à la validation, sans ressaisie." },
    { icon: ScanBarcode, title: "Scan code-barres", text: "Ajout de lignes par scan, disponibilités visibles à la saisie." },
  ],
  pos: [
    { icon: Store, title: "Encaissement rapide", text: "Interface tactile : scan, ticket, espèces, Mobile Money ou chèque." },
    { icon: ShoppingBag, title: "Catalogue visuel", text: "Prix et stock affichés sur chaque article, catégories filtrables." },
    { icon: CreditCard, title: "Paiements multiples", text: "Rendu de monnaie calculé automatiquement, tickets en attente." },
    { icon: Printer, title: "Tiroir-caisse", text: "Impression directe du ticket et clôture de session en fin de journée." },
  ],
  achats: [
    { icon: ShoppingCart, title: "Demandes d'achat", text: "Circuit de validation paramétrable avant transformation en commande." },
    { icon: PackageCheck, title: "Réceptions partielles", text: "Contrôle des quantités reçues, reliquat suivi jusqu'à complète livraison." },
    { icon: Receipt, title: "Factures fournisseurs", text: "Enregistrement, échéances et retours fournisseurs." },
    { icon: History, title: "Historique achats", text: "Consultation complète par fournisseur, article et période." },
  ],
  stocks: [
    { icon: Warehouse, title: "Stock multi-sites", text: "Niveaux par agence et dépôt, valorisation au coût moyen pondéré." },
    { icon: ArrowLeftRight, title: "Transferts tracés", text: "Demande → validation → expédition → réception, étape par étape." },
    { icon: PackageX, title: "Alertes de rupture", text: "Seuils par article, articles sous le seuil et en rupture signalés." },
    { icon: FolderSync, title: "Inventaires", text: "Inventaires physiques avec ajustements autorisés et rapport d'écarts." },
  ],
  caisses: [
    { icon: Wallet, title: "Sessions de caisse", text: "Ouverture avec fonds initial, mouvements horodatés, clôture contrôlée." },
    { icon: HandCoins, title: "Encaissements & décaissements", text: "Avances employés, dépenses et transferts de fonds tracés." },
    { icon: Scale, title: "Écart immédiat", text: "Solde théorique vs solde physique compté — tout écart est tracé." },
    { icon: FileSpreadsheet, title: "Précaisse", text: "Règles d'attribution, justification et régularisation des fonds." },
  ],
  banque: [
    { icon: Landmark, title: "Multi-comptes", text: "Plusieurs comptes bancaires par agence, virements et transferts internes." },
    { icon: RefreshCcw, title: "Rapprochement", text: "Relevé bancaire pointé avec les écritures, écarts à justifier." },
    { icon: Smartphone, title: "Mobile Money", text: "Enregistrement et rapprochement des paiements mobiles." },
    { icon: LineChart, title: "Trésorerie par agence", text: "Position de trésorerie consolidée et par site." },
  ],
  tiers: [
    { icon: Users, title: "CRM clients", text: "Fiches clients et prospects, historique achats, coordonnées." },
    { icon: CreditCard, title: "Crédits & plafonds", text: "Plafonds de crédit, retards de paiement, relances clients." },
    { icon: BookOpenCheck, title: "Lettrage", text: "Règlements partiels imputés, comptes tiers lettrés." },
    { icon: FileText, title: "Relevés de compte", text: "Relevés clients et fournisseurs exportables." },
  ],
  comptabilite: [
    { icon: Calculator, title: "Plan comptable OHADA", text: "Plan SYSCOHADA révisé, comptes et subdivisions paramétrables." },
    { icon: Zap, title: "Écritures automatiques", text: "Ventes, achats, règlements et stocks génèrent leurs écritures." },
    { icon: BookOpenCheck, title: "Journaux & grand livre", text: "Grand livre, balance générale toujours équilibrée." },
    { icon: PieChart, title: "États financiers", text: "Bilan, compte de résultat, flux de trésorerie et notes annexes." },
  ],
  immobilisations: [
    { icon: Package, title: "Fiches immobilisations", text: "Catégories, durées d'utilisation, valeur résiduelle." },
    { icon: Percent, title: "Amortissements", text: "Linéaire et dégressif, génération automatique des dotations." },
    { icon: HandCoins, title: "Cessions", text: "Plus et moins-values calculées et comptabilisées." },
  ],
  fiscalite: [
    { icon: Percent, title: "TVA", text: "TVA collectée et déductible, taux paramétrables par pays." },
    { icon: BadgePercent, title: "Retenues à la source", text: "Retenues et acomptes suivis par tiers." },
    { icon: ShieldCheck, title: "Piste d'audit", text: "Traçabilité complète des opérations fiscales." },
  ],
  rapports: [
    { icon: BarChart3, title: "États financiers OHADA", text: "Bilan, compte de résultat, tableau des flux, notes annexes." },
    { icon: FileText, title: "Documents PDF", text: "Factures, avoirs, relevés, journaux et états exportables." },
    { icon: FileSpreadsheet, title: "Exports Excel / CSV", text: "Données de gestion exportées en un clic." },
  ],
  direction: [
    { icon: LineChart, title: "Synthèse consolidée", text: "CA, marge, créances, dettes, trésorerie et stock valorisé sur toutes les agences, avec variation par rapport à la période précédente." },
    { icon: Building2, title: "Comparaison des agences", text: "Classement, part du CA, stock et trésorerie par agence, avec détail au clic." },
    { icon: CheckCircle2, title: "Validations & trésorerie", text: "File de validation globale, soldes bancaires et de caisse, échéances des 30 jours et prévision." },
    { icon: Scale, title: "Créances, dettes & stocks", text: "Balance âgée clients/fournisseurs, plafonds de crédit, ruptures, stock dormant et transferts en transit." },
    { icon: Bell, title: "Alertes & rapports", text: "Règles d'alerte paramétrables (seuils, retards, écarts) et rapports prédéfinis exportables." },
  ],
  administration: [
    { icon: Building2, title: "Structure", text: "Entreprises, agences, dépôts et points de vente." },
    { icon: Users, title: "Utilisateurs & droits", text: "Profils par module, agence et opération ; journal d'audit." },
    { icon: Layers, title: "Paramétrage", text: "Exercices comptables, devises, taxes, numérotations." },
    { icon: Send, title: "Circuits de validation", text: "Seuils d'approbation par module et par agence." },
  ],
};
