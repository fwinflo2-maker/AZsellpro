// Données de démonstration — alignées sur les maquettes du cahier des charges v1.1.
// Seront remplacées par Prisma/MySQL dès que la base est connectée.

export interface Kpi {
  label: string;
  value: string;
  unit?: string;
  trend: number; // % ou points
  trendLabel?: string;
  note: string;
  icon: "cash" | "margin" | "receivable" | "payable" | "treasury";
  tone: "blue" | "teal" | "violet" | "amber" | "green";
}

export const kpis: Kpi[] = [
  { label: "Chiffre d'affaires", value: "48,2", unit: "millions FCFA", trend: 8.4, note: "vs mois précédent", icon: "cash", tone: "blue" },
  { label: "Marge commerciale", value: "22,4", unit: "%", trend: 1.2, trendLabel: "+1,2 pt", note: "taux de marge net", icon: "margin", tone: "teal" },
  { label: "Créances clients", value: "9,4", unit: "millions FCFA", trend: 3, note: "84 factures ouvertes", icon: "receivable", tone: "violet" },
  { label: "Dettes fournisseurs", value: "6,1", unit: "millions FCFA", trend: -5, note: "52 factures à payer", icon: "payable", tone: "amber" },
  { label: "Trésorerie", value: "15,7", unit: "millions FCFA", trend: 6, note: "caisses + banques", icon: "treasury", tone: "green" },
];

export interface SeriesPoint {
  label: string;
  ventes: number;
  achats: number;
}

export const monthlySeries: SeriesPoint[] = [
  { label: "Juin", ventes: 31.2, achats: 22.4 },
  { label: "Juil.", ventes: 33.8, achats: 24.1 },
  { label: "Août", ventes: 35.4, achats: 25.6 },
  { label: "Sept.", ventes: 39.1, achats: 27.2 },
  { label: "Oct.", ventes: 44.5, achats: 29.8 },
  { label: "Nov.", ventes: 48.2, achats: 31.4 },
];

export interface AgencyShare {
  name: string;
  code: string;
  share: number; // %
  result: number; // M FCFA
  tone: "blue" | "teal" | "violet" | "amber";
}

export const agencies: AgencyShare[] = [
  { name: "Agence A", code: "AGA", share: 38, result: 4.2, tone: "blue" },
  { name: "Agence B", code: "AGB", share: 27, result: 3.0, tone: "teal" },
  { name: "Dépôt central", code: "DEP", share: 20, result: 1.4, tone: "violet" },
  { name: "Point de vente", code: "PDV", share: 15, result: 1.2, tone: "amber" },
];

export interface Alert {
  tone: "red" | "amber" | "blue";
  title: string;
  detail: string;
}

export const alerts: Alert[] = [
  { tone: "red", title: "3 articles en rupture de stock", detail: "Article D (réf. 0004) — Agence A et Dépôt central" },
  { tone: "amber", title: "5 factures clients en retard", detail: "9,4 M FCFA de créances dont 1,8 M échus depuis +30 j" },
  { tone: "blue", title: "Caisse 2 : clôture en attente", detail: "Session ouverte depuis hier 18:42 — Agence B" },
  { tone: "amber", title: "Écart bancaire à justifier", detail: "12 500 FCFA sur le compte principal — 26/11" },
];

export interface Invoice {
  reference: string;
  customer: string;
  date: string;
  dueDate: string;
  total: number;
  paid: number;
  status: "Payée" | "Partielle" | "Impayée" | "En retard";
  agency: string;
}

export const invoices: Invoice[] = [
  { reference: "FAC-2026-00124", customer: "Client exemple SARL", date: "28/11/2026", dueDate: "28/12/2026", total: 4136290, paid: 0, status: "Impayée", agency: "Agence A" },
  { reference: "FAC-2026-00123", customer: "Distribution Horizon", date: "27/11/2026", dueDate: "27/12/2026", total: 1874500, paid: 1874500, status: "Payée", agency: "Agence A" },
  { reference: "FAC-2026-00122", customer: "Market Plus CI", date: "26/11/2026", dueDate: "26/12/2026", total: 964200, paid: 400000, status: "Partielle", agency: "Agence B" },
  { reference: "FAC-2026-00121", customer: "Comptoir Moderne", date: "25/11/2026", dueDate: "25/12/2026", total: 2217800, paid: 0, status: "En retard", agency: "Point de vente" },
  { reference: "FAC-2026-00120", customer: "Alimentation Duoro", date: "24/11/2026", dueDate: "23/01/2027", total: 1580300, paid: 1580300, status: "Payée", agency: "Agence B" },
  { reference: "FAC-2026-00119", customer: "Pharmacie Santé Plus", date: "22/11/2026", dueDate: "22/12/2026", total: 743900, paid: 0, status: "Impayée", agency: "Agence A" },
  { reference: "FAC-2026-00118", customer: "Marché Central", date: "21/11/2026", dueDate: "20/01/2027", total: 512400, paid: 512400, status: "Payée", agency: "Dépôt central" },
  { reference: "FAC-2026-00117", customer: "Restaurant Le Palais", date: "20/11/2026", dueDate: "19/01/2027", total: 389600, paid: 200000, status: "Partielle", agency: "Point de vente" },
];

export interface StockRow {
  sku: string;
  name: string;
  agenceA: number;
  agenceB: number;
  depot: number;
  total: number;
  seuil: number;
  statut: "Disponible" | "Sous le seuil" | "Rupture";
}

export const stockRows: StockRow[] = [
  { sku: "0001", name: "Article A", agenceA: 48, agenceB: 32, depot: 40, total: 120, seuil: 30, statut: "Disponible" },
  { sku: "0002", name: "Article B", agenceA: 12, agenceB: 6, depot: 20, total: 38, seuil: 15, statut: "Disponible" },
  { sku: "0003", name: "Article C", agenceA: 10, agenceB: 4, depot: 8, total: 22, seuil: 25, statut: "Sous le seuil" },
  { sku: "0004", name: "Article D", agenceA: 0, agenceB: 0, depot: 0, total: 0, seuil: 10, statut: "Rupture" },
  { sku: "0005", name: "Article E", agenceA: 30, agenceB: 25, depot: 20, total: 75, seuil: 40, statut: "Disponible" },
  { sku: "0006", name: "Article F", agenceA: 95, agenceB: 70, depot: 45, total: 210, seuil: 60, statut: "Disponible" },
];

export interface Transfer {
  reference: string;
  from: string;
  to: string;
  lines: { name: string; qty: number }[];
  status: "En transit" | "Demandé" | "Validé" | "Expédié";
  detail: string;
}

export const transfers: Transfer[] = [
  {
    reference: "TR-0042",
    from: "Dépôt central",
    to: "Agence B",
    lines: [
      { name: "Article A", qty: 20 },
      { name: "Article B", qty: 8 },
      { name: "Article C", qty: 12 },
    ],
    status: "En transit",
    detail: "Expédié le 27/11 — réception à confirmer",
  },
  {
    reference: "TR-0041",
    from: "Agence A",
    to: "Point de vente",
    lines: [{ name: "Article E", qty: 15 }],
    status: "Validé",
    detail: "Validé par le responsable — en attente d'expédition",
  },
];

export interface CashSession {
  register: string;
  openedAt: string;
  opening: number;
  movements: { time: string; label: string; amount: number }[];
  theoretical: number;
  physical: number;
}

export const cashSession: CashSession = {
  register: "Caisse 1",
  openedAt: "08:02",
  opening: 50000,
  movements: [
    { time: "08:15", label: "Vente comptoir FAC-00118", amount: 85000 },
    { time: "09:40", label: "Encaissement client Alpha", amount: 320000 },
    { time: "10:25", label: "Achat fournitures", amount: -24500 },
    { time: "11:50", label: "Vente comptoir FAC-00121", amount: 142000 },
    { time: "13:05", label: "Avance à un employé", amount: -60000 },
  ],
  theoretical: 915000,
  physical: 915000,
};

export interface BankReconciliation {
  date: string;
  label: string;
  amount: number;
  state: "matched" | "pending" | "alert";
}

export const bankReconciliation: BankReconciliation[] = [
  { date: "27/11", label: "Virement client Beta", amount: 450000, state: "matched" },
  { date: "27/11", label: "Chèque n° 4471", amount: 180000, state: "matched" },
  { date: "26/11", label: "Frais bancaires", amount: -12500, state: "alert" },
  { date: "26/11", label: "Paiement fournisseur Gamma", amount: -600000, state: "matched" },
];

export const bankTotals = {
  statementBalance: 14797500,
  accountingBalance: 14785000,
  gap: 12500,
};

export interface LedgerRow {
  code: string;
  label: string;
  debit?: number;
  credit?: number;
}

export const ledgerRows: LedgerRow[] = [
  { code: "101", label: "Capital social", debit: 8500000, credit: 20000000 },
  { code: "121", label: "Report à nouveau", debit: 2100000 },
  { code: "245", label: "Matériel de transport", debit: 12500000 },
  { code: "311", label: "Marchandises", debit: 12400000 },
  { code: "401", label: "Fournisseurs", credit: 9400000 },
  { code: "411", label: "Clients", debit: 6100000 },
  { code: "521", label: "Banques", debit: 14785000 },
  { code: "571", label: "Caisse", debit: 915000 },
  { code: "601", label: "Achats de marchandises", debit: 6800000 },
  { code: "701", label: "Ventes de marchandises", credit: 48200000 },
];

export const bilanSummary = {
  actif: 46000000,
  passif: 46000000,
  produits: 48200000,
  charges: 38400000,
  resultat: 9800000,
};

export const posCatalog = [
  { name: "Article A", price: 5000, stock: 120 },
  { name: "Article B", price: 4500, stock: 38 },
  { name: "Article C", price: 2500, stock: 64 },
  { name: "Article D", price: 1200, stock: 0 },
  { name: "Article E", price: 8000, stock: 12 },
  { name: "Article F", price: 3500, stock: 75 },
  { name: "Article G", price: 900, stock: 300 },
  { name: "Article H", price: 15000, stock: 9 },
];
