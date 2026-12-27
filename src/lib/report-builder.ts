// Générateur d'états & rapports (/rapports/etats) : l'utilisateur choisit
// un état, une période et des critères (agence, vendeuse, article, catégorie,
// client) ; chaque état renvoie un tableau générique imprimable / exportable.
//
// Montants de vente HT nets des avoirs (mêmes règles que sales-metrics) ;
// comptes d'exploitation lus dans les écritures (analytique agence).

import { settleWaitingCounterReturns } from "@/lib/counter-refunds";
import { safeTransferReferences } from "@/lib/cash-transfers";
import { notCoffre } from "@/lib/coffre";
import { shownTransferCode } from "@/lib/cash-ledger-view";
import { movementAccounts } from "@/lib/cash-accounts";
import { computeSig, SIG_LINES } from "@/lib/exploitation-syscohada";
import { DocType } from "@prisma/client";
import { documentRef, partiesByReference } from "@/lib/movement-party";
import { prisma } from "@/lib/prisma";
import { POSTED_SALES_STATUSES, type DateRange } from "@/lib/sales-metrics";
import { dayTargets, listSalesReps, loadSaleLines, summarizeReps, documentRepMap } from "@/lib/sales-reps";
import { tiersLedger } from "@/lib/tiers-ledger";
import { productTargetResults, repScoreboard } from "@/lib/sales-targets";
import { COUNTER_CUSTOMER_CODE } from "@/lib/sales";
import { syncStockVariation } from "@/lib/stock-accounting";
import { buildPurchaseReport } from "@/lib/purchase-reports";

export type CellKind = "text" | "num" | "money" | "pct" | "date";
export interface ReportColumn { key: string; label: string; kind?: CellKind; wrap?: boolean; margin?: boolean }
export type ReportRow = Record<string, string | number | null>;
export interface ReportResult {
  columns: ReportColumn[];
  rows: ReportRow[];
  totals?: ReportRow;
  note?: string;
  /** Tableau resserré (texte à la ligne) pour que toutes les colonnes restent visibles. */
  fit?: boolean;
}

export type ReportFilter = "agence" | "vendeuse" | "article" | "categorie" | "client" | "periode" | "liste" | "fournisseur";

export interface ReportDef {
  id: string;
  label: string;
  group: "Ventes" | "Achats" | "Vendeuses" | "Stocks" | "Trésorerie" | "Clients" | "Exploitation";
  description: string;
  filters: ReportFilter[];
  /** État réservé aux profils qui voient marges / prix d'achat. */
  marginsOnly?: boolean;
  /** État réservé aux profils qui consultent les achats. */
  purchasesOnly?: boolean;
}

export const REPORTS: ReportDef[] = [
  { id: "ventes-vendeuse", group: "Vendeuses", label: "Ventes par vendeuse", description: "CA HT, objectif cumulé, écart, marge par vendeuse.", filters: ["periode", "agence", "vendeuse"] },
  { id: "ventes-vendeuse-detail", group: "Vendeuses", label: "Détail des ventes d'une vendeuse", description: "Référence, libellé, quantité, PU, montant, PA, marge.", filters: ["periode", "agence", "vendeuse", "article", "categorie"] },
  { id: "objectifs-jour", group: "Vendeuses", label: "Objectifs journaliers et écarts", description: "Réalisé / objectif / écart par vendeuse et par jour.", filters: ["periode", "agence", "vendeuse"] },
  { id: "atteinte-objectifs", group: "Vendeuses", label: "Atteinte des objectifs (synthèse)", description: "Taux d'atteinte par vendeuse : montant, jours réussis et objectifs produits (arrêté à aujourd'hui).", filters: ["periode", "agence", "vendeuse"] },
  { id: "objectifs-produits", group: "Vendeuses", label: "Objectifs par produit", description: "Quantité fixée, vendue, restante, taux et statut par vendeuse et par produit.", filters: ["periode", "agence", "vendeuse", "article"] },
  { id: "ventes-article", group: "Ventes", label: "Ventes par article", description: "Quantités, CA HT, coût d'achat et marge par article.", filters: ["periode", "agence", "vendeuse", "categorie", "client"] },
  { id: "ventes-categorie", group: "Ventes", label: "Ventes par catégorie", description: "CA HT et marge par catégorie d'articles.", filters: ["periode", "agence", "vendeuse"] },
  { id: "ventes-agence", group: "Ventes", label: "Ventes par agence (boutique)", description: "Factures, CA HT, coût et marge par agence.", filters: ["periode", "agence", "vendeuse", "article", "categorie"] },
  { id: "journal-ventes", group: "Ventes", label: "Journal des ventes", description: "Factures et avoirs validés : HT, TVA, TTC, réglé, reste.", filters: ["periode", "agence", "vendeuse", "client"] },
  { id: "achats-statistiques", group: "Achats", label: "Statistiques d'achats par mois", description: "Commandes, factures, montants facturés, règlements et reste dû, mois par mois.", filters: ["periode", "agence", "fournisseur"], purchasesOnly: true },
  { id: "achats-fournisseur", group: "Achats", label: "Achats par fournisseur", description: "Commandé, facturé, part de chaque fournisseur, réglé et reste dû.", filters: ["periode", "agence", "fournisseur"], purchasesOnly: true },
  { id: "achats-article", group: "Achats", label: "Achats par article", description: "Quantités reçues et retournées, coût moyen et montant HT par article.", filters: ["periode", "agence", "fournisseur", "categorie", "article"], purchasesOnly: true },
  { id: "achats-categorie", group: "Achats", label: "Achats par catégorie", description: "Quantités et montant HT reçus par catégorie, avec leur part.", filters: ["periode", "agence", "fournisseur"], purchasesOnly: true },
  { id: "journal-achats", group: "Achats", label: "Journal des achats", description: "Factures fournisseurs : TTC, réglé, reste dû, échéance.", filters: ["periode", "agence", "fournisseur"], purchasesOnly: true },
  { id: "commandes-fournisseurs", group: "Achats", label: "Commandes fournisseurs", description: "Bons de commande : statut, quantités commandées et reçues, montant HT.", filters: ["periode", "agence", "fournisseur"], purchasesOnly: true },
  { id: "reglements-fournisseurs", group: "Achats", label: "Règlements fournisseurs", description: "Paiements effectués : facture, mode, montant.", filters: ["periode", "agence", "fournisseur"], purchasesOnly: true },
  { id: "etat-articles", group: "Stocks", label: "État des articles", description: "Stock, prix d'achat / vente, valeurs et ventes de la période.", filters: ["periode", "agence", "categorie", "article"] },
  { id: "mouvements-stock", group: "Stocks", label: "Mouvements des stocks", description: "Entrées / sorties (ventes, achats, transferts, ajustements, inventaires).", filters: ["periode", "agence", "article", "categorie"] },
  { id: "transferts", group: "Stocks", label: "État des transferts", description: "Transferts entre agences : origine, destination, statut, quantités, valeur.", filters: ["periode", "agence"] },
  { id: "brouillard-caisse", group: "Trésorerie", label: "Brouillard de caisse", description: "Entrées, sorties et solde progressif des caisses.", filters: ["periode", "agence"] },
  { id: "sessions-caisse", group: "Trésorerie", label: "Caisse (sessions)", description: "Fond initial, entrées, sorties, théorique, compté, écart par session.", filters: ["periode", "agence"] },
  { id: "stats-clients", group: "Clients", label: "Statistiques clients", description: "Clients enregistrés et acheteurs au comptoir (avec leur vendeuse) : factures, CA HT, panier moyen, solde.", filters: ["periode", "agence"] },
  { id: "liste-clients", group: "Clients", label: "Liste des clients (relances)", description: "Clients confirmés et clients comptoir : contacts, solde dû, dernier achat.", filters: ["agence", "liste"] },
  { id: "marge-client", group: "Ventes", label: "Marge par client", description: "CA HT, coût d'achat, marge et taux de marge par client (clients comptoir par nom d'acheteur).", filters: ["periode", "agence", "vendeuse", "categorie"], marginsOnly: true },
  { id: "marge-mois", group: "Ventes", label: "Marge par mois", description: "CA HT, coût d'achat, marge et taux de marge mois par mois (nets des avoirs).", filters: ["periode", "agence", "vendeuse", "categorie", "client"], marginsOnly: true },
  { id: "ventes-mois", group: "Ventes", label: "Chiffre d'affaires par mois", description: "Factures et avoirs par mois : nombre de pièces, HT, TVA, TTC.", filters: ["periode", "agence", "client"] },
  { id: "compte-exploitation", group: "Exploitation", label: "Compte d'exploitation", description: "Format SYSCOHADA : marge commerciale, valeur ajoutée, EBE et résultats, par agence, avec N-1.", filters: ["periode", "agence"], marginsOnly: true },
  { id: "exploitation-differentiel", group: "Exploitation", label: "Tableau d'exploitation différentiel", description: "CA, coût variable, marge sur coût variable, charges fixes, résultat, seuil de rentabilité.", filters: ["periode", "agence"], marginsOnly: true },
  { id: "seuil-rentabilite", group: "Exploitation", label: "Seuil de rentabilité et point mort", description: "CA au seuil de rentabilité, jour de point mort et marge de sécurité, par agence.", filters: ["periode", "agence"], marginsOnly: true },
  { id: "bilan", group: "Exploitation", label: "Bilan (situation au choix de la date)", description: "Actif et passif lus dans les écritures comptables (classes 1 à 5), cumulés à la date de fin.", filters: ["periode", "agence"], marginsOnly: true },
  { id: "tva-a-reverser", group: "Exploitation", label: "TVA à reverser", description: "TVA collectée sur ventes, TVA déductible sur achats et solde net à reverser.", filters: ["periode", "agence"], marginsOnly: true },
  { id: "reglements-clients", group: "Trésorerie", label: "Règlements clients", description: "Encaissements clients : date, client, pièce, mode de règlement, montant.", filters: ["periode", "agence", "client"] },
];

REPORTS.push({
  id: "comparatif-performances", group: "Exploitation", label: "Comparatif des performances",
  description: "Par agence : CA HT, achats, coût des ventes, marge brute, taux de marge, dépenses, résultat et évolution par rapport à la période précédente.",
  filters: ["periode", "agence"], marginsOnly: true,
});

export interface ReportParams {
  companyId: string;
  /** Agences retenues (périmètre ∩ filtre). */
  agencyIds: string[];
  du: string;
  au: string;
  repId?: string | null;
  itemId?: string | null;
  categoryId?: string | null;
  customerId?: string | null;
  supplierId?: string | null;
  /** Liste des clients : confirmés (compte client), comptoir, ou les deux. */
  clientKind?: "confirmes" | "comptoir" | null;
  margins: boolean;
  today: string;
}

const num = (v: unknown) => Number(v ?? 0);
const round = (v: number) => Math.round(v * 100) / 100;
const pctOf = (a: number, b: number) => (b ? round((a / b) * 100) : null);

function rangeOf(p: ReportParams): DateRange {
  const end = new Date(`${p.au}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 1);
  return { gte: new Date(`${p.du}T00:00:00Z`), lt: end };
}

async function names(companyId: string) {
  const [agencies, reps, categories] = await Promise.all([
    prisma.agency.findMany({ where: { companyId }, select: { id: true, code: true, name: true } }),
    listSalesReps(companyId),
    prisma.itemCategory.findMany({ where: { companyId }, select: { id: true, name: true } }),
  ]);
  return {
    agencies,
    agency: new Map(agencies.map((a) => [a.id, `${a.code} — ${a.name}`])),
    rep: new Map(reps.map((r) => [r.id, r.name])),
    reps,
    category: new Map(categories.map((c) => [c.id, c.name])),
  };
}

async function filteredSaleLines(p: ReportParams) {
  let lines = await loadSaleLines(p.companyId, p.agencyIds, rangeOf(p));
  if (p.repId) lines = lines.filter((l) => l.repId === p.repId);
  if (p.itemId) lines = lines.filter((l) => l.itemId === p.itemId);
  if (p.categoryId) lines = lines.filter((l) => l.categoryId === p.categoryId);
  if (p.customerId) lines = lines.filter((l) => l.customerId === p.customerId);
  return lines;
}

function sumRows(rows: ReportRow[], keys: string[], label: string, labelKey: string): ReportRow {
  const t: ReportRow = { [labelKey]: label };
  for (const k of keys) t[k] = round(rows.reduce((s, r) => s + num(r[k]), 0));
  return t;
}

/** Nom de la caissière de chaque session = la personne qui l'a ouverte. */
async function cashierNames(userIds: string[]) {
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(userIds)] } }, select: { id: true, name: true } });
  return new Map(users.map((u) => [u.id, u.name]));
}

/** Retire les colonnes de marge / prix d'achat si l'utilisateur ne les voit pas. */
function finalize(res: ReportResult, margins: boolean): ReportResult {
  if (margins) return res;
  return { ...res, columns: res.columns.filter((c) => !c.margin) };
}

// ─── États ──────────────────────────────────────────────────────────────────

export async function runReport(id: string, p: ReportParams): Promise<ReportResult> {
  const r = await build(id, p);
  return finalize(r, p.margins);
}

/** CA, achats, marge et dépenses de chaque agence, comparés à la période précédente de même durée. */
async function performanceComparison(p: ReportParams): Promise<ReportResult> {
  const range = rangeOf(p);
  const before: DateRange = { gte: new Date(2 * range.gte.getTime() - range.lt.getTime()), lt: range.gte };
  const n = await names(p.companyId);
  const [lines, previous, invoices, expenses] = await Promise.all([
    loadSaleLines(p.companyId, p.agencyIds, range),
    loadSaleLines(p.companyId, p.agencyIds, before),
    prisma.supplierInvoice.groupBy({
      by: ["agencyId"],
      where: { companyId: p.companyId, agencyId: { in: p.agencyIds }, invoiceDate: range },
      _sum: { total: true },
    }),
    prisma.journalEntryLine.findMany({
      // Dépenses : charges de classe 6 hors 60 achats de marchandises et 603 variation de stocks.
      where: {
        entry: { companyId: p.companyId, entryDate: range }, agencyId: { in: p.agencyIds },
        account: { class: 6, NOT: [{ code: { startsWith: "601" } }, { code: { startsWith: "603" } }] },
      },
      select: { debit: true, credit: true, agencyId: true },
    }),
  ]);
  const spent = new Map<string, number>();
  for (const l of expenses) spent.set(l.agencyId!, (spent.get(l.agencyId!) ?? 0) + num(l.debit) - num(l.credit));
  const bought = new Map(invoices.map((g) => [g.agencyId, num(g._sum.total)]));

  const rows: ReportRow[] = n.agencies
    .filter((a) => p.agencyIds.includes(a.id))
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((a) => {
      const mine = lines.filter((l) => l.agencyId === a.id);
      const ca = round(mine.reduce((s, l) => s + l.amount, 0));
      const cost = round(mine.reduce((s, l) => s + l.cost, 0));
      const margin = round(mine.reduce((s, l) => s + l.margin, 0));
      const charges = round(spent.get(a.id) ?? 0);
      const prev = round(previous.filter((l) => l.agencyId === a.id).reduce((s, l) => s + l.amount, 0));
      return {
        label: `${a.code} — ${a.name}`, ca, purchases: round(bought.get(a.id) ?? 0), cost, margin, rate: pctOf(margin, ca),
        expenses: charges, result: round(margin - charges), previous: prev, change: prev ? pctOf(ca - prev, prev) : null,
      };
    })
    .sort((a, b) => num(b.ca) - num(a.ca));

  const totals = sumRows(rows, ["ca", "purchases", "cost", "margin", "expenses", "result", "previous"], "TOTAL", "label");
  totals.rate = pctOf(num(totals.margin), num(totals.ca));
  totals.change = num(totals.previous) ? pctOf(num(totals.ca) - num(totals.previous), num(totals.previous)) : null;
  return {
    fit: true,
    columns: [
      { key: "label", label: "Libellé", wrap: true },
      { key: "ca", label: "CA HT", kind: "money" },
      { key: "purchases", label: "Achats TTC", kind: "money", margin: true },
      { key: "cost", label: "Coût des ventes", kind: "money", margin: true },
      { key: "margin", label: "Marge brute", kind: "money", margin: true },
      { key: "rate", label: "Taux de marge", kind: "pct", margin: true },
      { key: "expenses", label: "Dépenses", kind: "money", margin: true },
      { key: "result", label: "Résultat", kind: "money", margin: true },
      { key: "previous", label: "CA période préc.", kind: "money" },
      { key: "change", label: "Évolution CA", kind: "pct" },
    ],
    rows,
    totals,
    note: "Ventes nettes des avoirs. Achats = factures fournisseurs de la période. Marge brute = CA HT − coût d'achat des articles vendus. Dépenses = charges de classe 6 hors achats de marchandises et variation de stocks. Résultat = marge brute − dépenses. Période précédente = même nombre de jours juste avant.",
  };
}

async function build(id: string, p: ReportParams): Promise<ReportResult> {
  if (id === "comparatif-performances") return performanceComparison(p);
  if (REPORTS.find((r) => r.id === id)?.group === "Achats") return buildPurchaseReport(id, p);
  switch (id) {
    case "ventes-vendeuse": {
      const n = await names(p.companyId);
      const lines = await filteredSaleLines(p);
      const reps = n.reps.filter((r) => (!p.repId || r.id === p.repId) && (!r.agencyId || p.agencyIds.includes(r.agencyId) || lines.some((l) => l.repId === r.id)));
      const targets = await dayTargets(reps.map((r) => r.id), p.du, p.au);
      const sums = summarizeReps(reps, lines, targets, p.du, p.au, p.today);
      const rows: ReportRow[] = sums.map((s) => ({
        name: s.rep.name, agency: s.rep.agencyId ? n.agency.get(s.rep.agencyId) ?? "—" : "Toutes",
        tickets: s.tickets, qty: s.qty, ca: round(s.ca), target: round(s.target), gap: round(s.gap), pct: s.pct, margin: round(s.margin),
        status: s.pct == null ? "Sans objectif" : s.pct >= 100 ? "Atteint" : "Non atteint",
      }));
      const unassigned = lines.filter((l) => !l.repId);
      if (unassigned.length && !p.repId) {
        rows.push({ name: "(Sans vendeuse)", agency: "—", tickets: new Set(unassigned.map((l) => l.documentId)).size, qty: unassigned.reduce((s, l) => s + l.quantity, 0), ca: round(unassigned.reduce((s, l) => s + l.amount, 0)), target: 0, gap: null, pct: null, margin: round(unassigned.reduce((s, l) => s + l.margin, 0)) });
      }
      return {
        columns: [
          { key: "name", label: "Vendeuse" }, { key: "agency", label: "Agence" }, { key: "tickets", label: "Ventes", kind: "num" }, { key: "qty", label: "Quantité", kind: "num" },
          { key: "ca", label: "CA HT", kind: "money" }, { key: "target", label: "Objectif", kind: "money" }, { key: "gap", label: "Écart", kind: "money" }, { key: "pct", label: "Atteinte", kind: "pct" },
          { key: "margin", label: "Marge", kind: "money", margin: true }, { key: "status", label: "Statut" },
        ],
        rows,
        totals: { ...sumRows(rows, ["tickets", "qty", "ca", "target", "margin"], "Total", "name"), gap: round(rows.reduce((s, r) => s + num(r.ca), 0) - rows.reduce((s, r) => s + num(r.target), 0)) },
      };
    }

    case "ventes-vendeuse-detail": {
      const n = await names(p.companyId);
      const lines = (await filteredSaleLines(p)).filter((l) => (p.repId ? true : Boolean(l.repId)));
      const rows: ReportRow[] = lines.map((l) => ({
        date: l.date, piece: l.reference, rep: l.repId ? n.rep.get(l.repId) ?? "—" : "—",
        client: l.buyerName ? `${l.buyerName} (comptoir)` : l.customerCode === COUNTER_CUSTOMER_CODE ? "Client comptoir" : `${l.customerCode} — ${l.customerName}`,
        sku: l.sku, label: l.label,
        qty: l.quantity, pu: round(l.unitPrice), amount: round(l.amount), pa: l.purchasePrice, margin: round(l.margin),
      }));
      return {
        columns: [
          { key: "date", label: "Date", kind: "date" }, { key: "piece", label: "Pièce" }, { key: "rep", label: "Vendeuse" }, { key: "client", label: "Client", wrap: true },
          { key: "sku", label: "Référence" }, { key: "label", label: "Libellé", wrap: true }, { key: "qty", label: "Quantité", kind: "num" },
          { key: "pu", label: "PU", kind: "money" }, { key: "amount", label: "Montant", kind: "money" }, { key: "pa", label: "PA", kind: "money", margin: true }, { key: "margin", label: "Marge", kind: "money", margin: true },
        ],
        rows,
        totals: sumRows(rows, ["qty", "amount", "margin"], "Total", "date"),
      };
    }

    case "objectifs-jour": {
      const n = await names(p.companyId);
      const lines = await filteredSaleLines(p);
      const reps = n.reps.filter((r) => r.isActive && (!p.repId || r.id === p.repId) && (!r.agencyId || p.agencyIds.includes(r.agencyId)));
      const targets = await dayTargets(reps.map((r) => r.id), p.du, p.au);
      const rows: ReportRow[] = [];
      for (const s of summarizeReps(reps, lines, targets, p.du, p.au, p.today)) {
        for (const d of s.days) rows.push({ date: d.date, name: s.rep.name, ca: round(d.ca), target: d.target, gap: round(d.gap), pct: d.pct });
      }
      rows.sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.name).localeCompare(String(b.name)));
      return {
        columns: [{ key: "date", label: "Jour", kind: "date" }, { key: "name", label: "Vendeuse" }, { key: "ca", label: "Ventes HT", kind: "money" }, { key: "target", label: "Objectif", kind: "money" }, { key: "gap", label: "Écart", kind: "money" }, { key: "pct", label: "Atteinte", kind: "pct" }],
        rows,
        totals: sumRows(rows, ["ca", "target", "gap"], "Total", "date"),
      };
    }

    case "atteinte-objectifs": {
      const { scores } = await repScoreboard(p.companyId, p.agencyIds, p.du, p.au, p.today, p.repId);
      const rows: ReportRow[] = scores.map((s) => ({
        name: s.name, ca: round(s.ca), target: round(s.target), gap: round(s.ca - s.target), pct: s.pct,
        days: s.days, daysReached: s.daysReached, products: s.products, productsReached: s.productsReached, productPct: s.productPct,
        status: s.pct == null ? (s.products ? (s.productsReached === s.products ? "Atteint" : "Non atteint") : "Sans objectif") : s.pct >= 100 ? "Atteint" : "Non atteint",
      }));
      const totals = sumRows(rows, ["ca", "target", "gap", "days", "daysReached", "products", "productsReached"], "Total", "name");
      totals.pct = pctOf(num(totals.ca), num(totals.target));
      return {
        columns: [
          { key: "name", label: "Vendeuse" }, { key: "ca", label: "Ventes HT", kind: "money" }, { key: "target", label: "Objectif", kind: "money" }, { key: "gap", label: "Écart", kind: "money" },
          { key: "pct", label: "Taux", kind: "pct" }, { key: "days", label: "Jours avec objectif", kind: "num" }, { key: "daysReached", label: "Jours atteints", kind: "num" },
          { key: "products", label: "Objectifs produits", kind: "num" }, { key: "productsReached", label: "Produits atteints", kind: "num" }, { key: "productPct", label: "Taux produits", kind: "pct" }, { key: "status", label: "Statut" },
        ],
        rows,
        totals,
      };
    }

    case "objectifs-produits": {
      const results = await productTargetResults(p.companyId, p.agencyIds, p.du, p.au, p.today, { repId: p.repId, itemId: p.itemId });
      const rows: ReportRow[] = results.map((r) => ({
        rep: r.repName, sku: r.sku, label: r.label, from: r.from, to: r.to, target: r.target, sold: r.sold, remaining: r.remaining, pct: r.pct, amount: round(r.amount), status: r.status,
      }));
      const totals = sumRows(rows, ["target", "sold", "remaining", "amount"], "Total", "rep");
      totals.pct = pctOf(num(totals.sold), num(totals.target));
      return {
        columns: [
          { key: "rep", label: "Vendeuse" }, { key: "sku", label: "Référence" }, { key: "label", label: "Produit", wrap: true }, { key: "from", label: "Du", kind: "date" }, { key: "to", label: "Au", kind: "date" },
          { key: "target", label: "Objectif", kind: "num" }, { key: "sold", label: "Vendu", kind: "num" }, { key: "remaining", label: "Reste", kind: "num" }, { key: "pct", label: "Taux", kind: "pct" },
          { key: "amount", label: "CA HT", kind: "money" }, { key: "status", label: "Statut" },
        ],
        rows,
        totals,
        note: "Le réalisé est compté sur la période propre à chaque objectif, avoirs déduits.",
      };
    }

    case "ventes-article":
    case "ventes-categorie":
    case "ventes-agence": {
      const n = await names(p.companyId);
      const lines = await filteredSaleLines(p);
      const map = new Map<string, { row: ReportRow; docs: Set<string> }>();
      for (const l of lines) {
        const key = id === "ventes-article" ? (l.itemId ?? `txt:${l.label}`) : id === "ventes-categorie" ? (l.categoryId ?? "-") : l.agencyId;
        let e = map.get(key);
        if (!e) {
          const head: ReportRow = id === "ventes-article"
            ? { sku: l.sku, label: l.label, category: l.categoryId ? n.category.get(l.categoryId) ?? "—" : "—", pa: l.purchasePrice }
            : id === "ventes-categorie" ? { label: l.categoryId ? n.category.get(l.categoryId) ?? "—" : "Sans catégorie" }
            : { label: n.agency.get(l.agencyId) ?? "—" };
          e = { row: { ...head, qty: 0, amount: 0, cost: 0, margin: 0 }, docs: new Set<string>() };
          map.set(key, e);
        }
        const r = e.row;
        r.qty = num(r.qty) + l.quantity; r.amount = num(r.amount) + l.amount; r.cost = num(r.cost) + l.cost; r.margin = num(r.margin) + l.margin;
        if (!l.isCreditNote) e.docs.add(l.documentId);
      }
      const rows: ReportRow[] = [...map.values()].map(({ row: r, docs }) => ({
        ...r, docs: docs.size, amount: round(num(r.amount)), cost: round(num(r.cost)), margin: round(num(r.margin)),
        pu: num(r.qty) ? round(num(r.amount) / num(r.qty)) : 0, rate: pctOf(num(r.margin), num(r.amount)),
      })).sort((a, b) => num(b.amount) - num(a.amount));
      const tail: ReportColumn[] = [
        { key: "qty", label: "Quantité", kind: "num" }, { key: "pu", label: "PU moyen", kind: "money" }, { key: "amount", label: "Montant HT", kind: "money" },
        ...(id === "ventes-article" ? [{ key: "pa", label: "PA", kind: "money", margin: true } as ReportColumn] : []),
        { key: "cost", label: "Coût d'achat", kind: "money", margin: true }, { key: "margin", label: "Marge", kind: "money", margin: true }, { key: "rate", label: "Taux de marge", kind: "pct", margin: true },
      ];
      const head: ReportColumn[] = id === "ventes-article"
        ? [{ key: "sku", label: "Référence" }, { key: "label", label: "Libellé", wrap: true }, { key: "category", label: "Catégorie" }]
        : id === "ventes-categorie" ? [{ key: "label", label: "Catégorie" }, { key: "docs", label: "Ventes", kind: "num" }]
        : [{ key: "label", label: "Agence" }, { key: "docs", label: "Factures", kind: "num" }];
      const totals = sumRows(rows, ["docs", "qty", "amount", "cost", "margin"], "Total", head[0].key);
      totals.rate = pctOf(num(totals.margin), num(totals.amount));
      return { columns: [...head, ...tail], rows, totals };
    }

    case "journal-ventes": {
      const n = await names(p.companyId);
      const [docs, docReps] = await Promise.all([
        prisma.salesDocument.findMany({
          where: {
            companyId: p.companyId, agencyId: { in: p.agencyIds }, type: { in: [DocType.INVOICE, DocType.CREDIT_NOTE] },
            status: { in: [...POSTED_SALES_STATUSES] }, issueDate: rangeOf(p), ...(p.customerId ? { customerId: p.customerId } : {}),
          },
          select: { id: true, reference: true, type: true, issueDate: true, agencyId: true, subtotal: true, taxTotal: true, total: true, paidAmount: true, paymentMethod: true, parentId: true, customerId: true, customer: { select: { code: true, name: true } } },
          orderBy: [{ issueDate: "asc" }, { reference: "asc" }],
          take: 5000,
        }),
        documentRepMap(p.companyId),
      ]);
      const { documentBuyerMap } = await import("@/lib/counter-buyers");
      const buyers = await documentBuyerMap(docs.flatMap((d) => [d.id, d.parentId ?? ""]));
      const METHOD: Record<string, string> = { cash: "Espèces", bank: "Banque", mobile_money: "Mobile money", check: "Chèque" };
      const rows: ReportRow[] = [];
      for (const d of docs) {
        const repId = docReps.get(d.id) ?? (d.parentId ? docReps.get(d.parentId) : undefined) ?? null;
        if (p.repId && repId !== p.repId) continue;
        const s = d.type === DocType.CREDIT_NOTE ? -1 : 1;
        rows.push({
          date: d.issueDate.toISOString().slice(0, 10), piece: d.reference, type: s < 0 ? "Avoir" : "Facture",
          customer: (() => { const b = buyers.get(d.id) ?? (d.parentId ? buyers.get(d.parentId) : undefined); return b ? `${b.name} (comptoir)` : `${d.customer.code} — ${d.customer.name}`; })(),
          rep: repId ? n.rep.get(repId) ?? "—" : "—", agency: n.agency.get(d.agencyId) ?? "—",
          ht: s * num(d.subtotal), tva: s * (num(d.total) - num(d.subtotal)), ttc: s * num(d.total), paid: s * num(d.paidAmount), rest: s * (num(d.total) - num(d.paidAmount)),
          method: d.paymentMethod ? METHOD[d.paymentMethod] ?? d.paymentMethod : "—",
        });
      }
      return {
        columns: [
          { key: "date", label: "Date", kind: "date" }, { key: "piece", label: "Pièce" }, { key: "type", label: "Type" }, { key: "customer", label: "Client", wrap: true },
          { key: "rep", label: "Vendeuse" }, { key: "agency", label: "Agence" }, { key: "ht", label: "HT", kind: "money" }, { key: "tva", label: "TVA", kind: "money" },
          { key: "ttc", label: "TTC", kind: "money" }, { key: "paid", label: "Réglé", kind: "money" }, { key: "rest", label: "Reste dû", kind: "money" }, { key: "method", label: "Mode" },
        ],
        rows,
        totals: sumRows(rows, ["ht", "tva", "ttc", "paid", "rest"], "Total", "date"),
        note: docs.length >= 5000 ? "Limité aux 5 000 premières pièces : réduisez la période." : undefined,
      };
    }

    case "etat-articles": {
      const n = await names(p.companyId);
      const [items, levels, lines] = await Promise.all([
        prisma.item.findMany({
          where: { companyId: p.companyId, isActive: true, type: "PRODUCT", ...(p.itemId ? { id: p.itemId } : {}), ...(p.categoryId ? { categoryId: p.categoryId } : {}) },
          select: { id: true, sku: true, name: true, categoryId: true, purchasePrice: true, salePrice: true, minStock: true },
          orderBy: { name: "asc" },
        }),
        prisma.stockLevel.groupBy({ by: ["itemId"], where: { agencyId: { in: p.agencyIds } }, _sum: { quantity: true } }),
        filteredSaleLines({ ...p, repId: null, customerId: null }),
      ]);
      const stock = new Map(levels.map((l) => [l.itemId, num(l._sum.quantity)]));
      const sold = new Map<string, number>();
      for (const l of lines) if (l.itemId) sold.set(l.itemId, (sold.get(l.itemId) ?? 0) + l.quantity);
      const rows: ReportRow[] = items.map((i) => {
        const q = stock.get(i.id) ?? 0;
        const pa = num(i.purchasePrice), pv = num(i.salePrice);
        return {
          sku: i.sku, label: i.name, category: i.categoryId ? n.category.get(i.categoryId) ?? "—" : "—",
          stock: q, pa, pv, valPa: round(q * pa), valPv: round(q * pv), sold: sold.get(i.id) ?? 0, min: num(i.minStock),
          alert: q <= 0 ? "Rupture" : q <= num(i.minStock) ? "Sous le seuil" : "",
        };
      });
      return {
        columns: [
          { key: "sku", label: "Référence" }, { key: "label", label: "Libellé", wrap: true }, { key: "category", label: "Catégorie" }, { key: "stock", label: "Stock", kind: "num" },
          { key: "pa", label: "PA", kind: "money", margin: true }, { key: "pv", label: "PV", kind: "money" }, { key: "valPa", label: "Valeur au PA", kind: "money", margin: true },
          { key: "valPv", label: "Valeur au PV", kind: "money" }, { key: "sold", label: "Vendu (période)", kind: "num" }, { key: "min", label: "Seuil", kind: "num" }, { key: "alert", label: "Alerte" },
        ],
        rows,
        totals: sumRows(rows, ["stock", "valPa", "valPv", "sold"], "Total", "sku"),
      };
    }

    case "mouvements-stock": {
      const n = await names(p.companyId);
      const moves = await prisma.stockMovement.findMany({
        where: {
          companyId: p.companyId, agencyId: { in: p.agencyIds }, createdAt: rangeOf(p),
          ...(p.itemId ? { itemId: p.itemId } : {}), ...(p.categoryId ? { item: { categoryId: p.categoryId } } : {}),
        },
        select: { createdAt: true, agencyId: true, direction: true, quantity: true, unitCost: true, reason: true, reference: true, item: { select: { sku: true, name: true, purchasePrice: true } } },
        orderBy: { createdAt: "asc" },
        take: 5000,
      });
      const parties = await partiesByReference(p.companyId, moves.map((m) => m.reference));
      const REASON: Record<string, string> = { sale: "Vente", purchase: "Achat", purchase_return: "Retour fournisseur", transfer: "Transfert", inventory: "Inventaire", adjustment: "Ajustement", credit_note: "Avoir (retour client)", initial: "Stock initial", pos_sync: "Vente caisse (synchro)", sync_adjustment: "Ajustement (synchro)" };
      const rows: ReportRow[] = moves.map((m) => {
        const q = num(m.quantity);
        const cost = m.unitCost != null ? num(m.unitCost) : num(m.item.purchasePrice);
        return {
          date: m.createdAt.toISOString().slice(0, 10), agency: n.agency.get(m.agencyId) ?? "—", sku: m.item.sku, label: m.item.name,
          inQ: m.direction === "IN" ? q : 0, outQ: m.direction === "OUT" ? q : 0, cost, value: round((m.direction === "IN" ? 1 : -1) * q * cost),
          reason: m.reason ? REASON[m.reason] ?? m.reason : "—", ref: m.reference ?? "—", party: parties.get(documentRef(m.reference)) ?? "—",
        };
      });
      return {
        columns: [
          { key: "date", label: "Date", kind: "date" }, { key: "agency", label: "Agence" }, { key: "sku", label: "Référence" }, { key: "label", label: "Libellé", wrap: true },
          { key: "inQ", label: "Entrée", kind: "num" }, { key: "outQ", label: "Sortie", kind: "num" }, { key: "cost", label: "Coût unit.", kind: "money", margin: true },
          { key: "value", label: "Valeur", kind: "money", margin: true }, { key: "reason", label: "Motif" }, { key: "ref", label: "Pièce", wrap: true }, { key: "party", label: "Client / fournisseur", wrap: true },
        ],
        rows,
        totals: sumRows(rows, ["inQ", "outQ", "value"], "Total", "date"),
        note: moves.length >= 5000 ? "Limité aux 5 000 premiers mouvements : réduisez la période." : undefined,
      };
    }

    case "transferts": {
      const n = await names(p.companyId);
      const transfers = await prisma.stockTransfer.findMany({
        where: { companyId: p.companyId, createdAt: rangeOf(p), OR: [{ sourceId: { in: p.agencyIds } }, { targetId: { in: p.agencyIds } }] },
        include: { lines: true },
        orderBy: { createdAt: "asc" },
      });
      const itemIds = [...new Set(transfers.flatMap((t) => t.lines.map((l) => l.itemId)))];
      const prices = new Map((await prisma.item.findMany({ where: { id: { in: itemIds } }, select: { id: true, purchasePrice: true } })).map((i) => [i.id, num(i.purchasePrice)]));
      const STATUS: Record<string, string> = { DRAFT: "Brouillon", REQUESTED: "Demandé", VALIDATED: "Validé", SHIPPED: "Expédié", RECEIVED: "Reçu", CANCELLED: "Annulé" };
      const rows: ReportRow[] = transfers.map((t) => {
        const qty = t.lines.reduce((s, l) => s + num(l.quantity), 0);
        return {
          date: t.createdAt.toISOString().slice(0, 10), ref: t.reference, from: n.agency.get(t.sourceId) ?? "—", to: n.agency.get(t.targetId) ?? "—",
          status: STATUS[t.status] ?? t.status, lines: t.lines.length, qty, received: t.lines.reduce((s, l) => s + num(l.received), 0),
          value: round(t.lines.reduce((s, l) => s + num(l.quantity) * (prices.get(l.itemId) ?? 0), 0)),
          shipped: t.shippedAt ? t.shippedAt.toISOString().slice(0, 10) : "", receivedAt: t.receivedAt ? t.receivedAt.toISOString().slice(0, 10) : "",
        };
      });
      return {
        columns: [
          { key: "date", label: "Date", kind: "date" }, { key: "ref", label: "N°" }, { key: "from", label: "Origine" }, { key: "to", label: "Destination" }, { key: "status", label: "Statut" },
          { key: "lines", label: "Lignes", kind: "num" }, { key: "qty", label: "Qté envoyée", kind: "num" }, { key: "received", label: "Qté reçue", kind: "num" },
          { key: "value", label: "Valeur (PA)", kind: "money", margin: true }, { key: "shipped", label: "Expédié le", kind: "date" }, { key: "receivedAt", label: "Reçu le", kind: "date" },
        ],
        rows,
        totals: sumRows(rows, ["lines", "qty", "received", "value"], "Total", "date"),
      };
    }

    case "brouillard-caisse": {
      await settleWaitingCounterReturns({ companyId: p.companyId, agencyIds: p.agencyIds });
      const n = await names(p.companyId);
      const toSafe = await safeTransferReferences(p.companyId);
      const moves = (await prisma.cashMovement.findMany({
        where: { createdAt: rangeOf(p), session: { register: { ...notCoffre, agencyId: { in: p.agencyIds }, agency: { companyId: p.companyId } } } },
        select: { id: true, createdAt: true, direction: true, amount: true, reason: true, reference: true, session: { select: { openedById: true, register: { select: { code: true, name: true, agencyId: true } } } } },
        orderBy: { createdAt: "asc" },
        take: 10000,
      })).filter((m) => !toSafe.has(m.reference ?? ""));
      const cashiers = await cashierNames(moves.map((m) => m.session.openedById));
      // Pour une vente, on affiche les articles vendus à la place du n° de facture.
      const saleRef = (ref: string | null) => (ref ?? "").replace(/^(POS|Comptant|Remboursement) /, "");
      const docs = await prisma.salesDocument.findMany({
        where: { companyId: p.companyId, reference: { in: [...new Set(moves.map((m) => saleRef(m.reference)).filter(Boolean))] } },
        select: { reference: true, lines: { select: { quantity: true, description: true } } },
      });
      const soldItems = new Map(docs.map((d) => [d.reference, d.lines.map((l) => `${l.description} × ${num(l.quantity)}`).join("\n")]));
      const counterparts = await movementAccounts(p.companyId, moves);
      // Heure de Brazzaville, sur une seule ligne (espace insécable).
      const at = new Intl.DateTimeFormat("fr-FR", { timeZone: "Africa/Brazzaville", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
      let balance = 0;
      /** Virements vers une banque : leur annulation revient aussi de la banque. */
      const toBank = new Map(moves.flatMap((m) => (m.reference && /^versement banque /i.test(m.reason ?? "") ? [[m.reference, m.reason!] as const] : [])));
      const counterpart = (m: (typeof moves)[number]) => {
        const code = counterparts.get(m.id)?.code ?? "—";
        return code.startsWith("585") ? shownTransferCode(m.reason ?? "", toBank.get(m.reference ?? "") ?? "") : code;
      };
      const rows: ReportRow[] = moves.map((m) => {
        const a = num(m.amount);
        balance += m.direction === "IN" ? a : -a;
        const items = soldItems.get(saleRef(m.reference));
        const reason = m.reason === "sale" ? "Vente" : m.reason === "credit_note" ? "Avoir" : m.reason ?? "—";
        return {
          date: at.format(m.createdAt).replace(/,?\s+/, "\u00a0"), piece: m.reference && !m.reference.startsWith("Cpte ") ? m.reference : "—", register: `${m.session.register.code} — ${m.session.register.name}`, cashier: cashiers.get(m.session.openedById) ?? "—",
          agency: n.agency.get(m.session.register.agencyId) ?? "—",
          label: (() => { const ref = saleRef(m.reference); const base = reason.replace(` (${ref})`, ""); return base; })(),
          item: items ?? "",
          debit: m.direction === "IN" ? "571" : counterpart(m),
          credit: m.direction === "IN" ? counterpart(m) : "571",
          inA: m.direction === "IN" ? a : 0, outA: m.direction === "OUT" ? a : 0, balance: round(balance),
        };
      });
      return {
        columns: [
          { key: "date", label: "Date / heure", kind: "date" }, { key: "piece", label: "N° pièce" }, { key: "register", label: "Caisse" }, { key: "cashier", label: "Caissière" }, { key: "agency", label: "Agence" }, { key: "label", label: "Libellé", wrap: true },
          { key: "item", label: "Article vendu", wrap: true }, { key: "debit", label: "Débit" }, { key: "credit", label: "Crédit" }, { key: "inA", label: "Entrée", kind: "money" }, { key: "outA", label: "Sortie", kind: "money" }, { key: "balance", label: "Solde progressif", kind: "money" },
        ],
        rows,
        totals: { ...sumRows(rows, ["inA", "outA"], "Total", "date"), balance: round(balance) },
        fit: true,
        note: "Mouvements de la période, transferts entre caisses compris, caisse coffre exclue : sortie d'une caisse et entrée dans l'autre (hors fonds de caisse initiaux, voir l'état « Caisse (sessions) »).",
      };
    }

    case "sessions-caisse": {
      const n = await names(p.companyId);
      const sessions = await prisma.cashSession.findMany({
        where: { openedAt: rangeOf(p), register: { agencyId: { in: p.agencyIds }, agency: { companyId: p.companyId } } },
        include: { register: true, movements: { select: { direction: true, amount: true } } },
        orderBy: { openedAt: "asc" },
      });
      const cashiers = await cashierNames(sessions.map((s) => s.openedById));
      const rows: ReportRow[] = sessions.map((s) => {
        const inA = s.movements.filter((m) => m.direction === "IN").reduce((t, m) => t + num(m.amount), 0);
        const outA = s.movements.filter((m) => m.direction === "OUT").reduce((t, m) => t + num(m.amount), 0);
        // Le versement de clôture sort après le calcul du théorique (conservé sur la session).
        const computed = num(s.openingAmount) + inA - outA;
        const theo = s.status === "CLOSED" && s.theoreticalAmount != null ? num(s.theoreticalAmount) : computed;
        const sent = round(theo - computed);
        return {
          register: `${s.register.code} — ${s.register.name}`, cashier: cashiers.get(s.openedById) ?? "—", agency: n.agency.get(s.register.agencyId) ?? "—",
          opened: s.openedAt.toISOString().slice(0, 16).replace("T", " "), closed: s.closedAt ? s.closedAt.toISOString().slice(0, 16).replace("T", " ") : "Ouverte",
          opening: num(s.openingAmount), inA, outA: round(outA - sent), sent, theo: round(theo), counted: s.closingAmount != null ? num(s.closingAmount) : null,
          gap: s.closingAmount != null ? round(num(s.closingAmount) - theo) : null,
        };
      });
      return {
        columns: [
          { key: "register", label: "Caisse" }, { key: "cashier", label: "Caissière" }, { key: "agency", label: "Agence" }, { key: "opened", label: "Ouverture" }, { key: "closed", label: "Clôture" },
          { key: "opening", label: "Fond initial", kind: "money" }, { key: "inA", label: "Entrées", kind: "money" }, { key: "outA", label: "Sorties", kind: "money" },
          { key: "theo", label: "Théorique", kind: "money" }, { key: "counted", label: "Compté", kind: "money" }, { key: "gap", label: "Écart", kind: "money" }, { key: "sent", label: "Montant envoyé", kind: "money" },
        ],
        rows,
        totals: sumRows(rows, ["opening", "inA", "outA", "theo", "counted", "gap", "sent"], "Total", "register"),
        note: "Écart = compté − théorique (négatif : manquant). Compté et écart sont renseignés à la clôture de la session.",
        fit: true,
      };
    }

    case "stats-clients":
    case "liste-clients": {
      const n = await names(p.companyId);
      const [customers, ledger, lines] = await Promise.all([
        prisma.customer.findMany({
          where: { companyId: p.companyId, code: { not: COUNTER_CUSTOMER_CODE } },
          select: { id: true, code: true, name: true, phone: true, email: true, address: true, isActive: true, type: true },
          orderBy: { name: "asc" },
        }),
        tiersLedger(p.companyId, "customer"),
        id === "stats-clients" ? filteredSaleLines({ ...p, repId: null }) : Promise.resolve([]),
        ]);
      const lastPurchase = new Map<string, string>();
      const lastDocs = await prisma.salesDocument.groupBy({
        by: ["customerId"],
        where: { companyId: p.companyId, type: DocType.INVOICE, status: { in: [...POSTED_SALES_STATUSES] } },
        _max: { issueDate: true },
      });
      for (const d of lastDocs) if (d._max.issueDate) lastPurchase.set(d.customerId, d._max.issueDate.toISOString().slice(0, 10));
      const stats = new Map<string, { docs: Set<string>; ca: number; margin: number }>();
      for (const l of lines) {
        const e = stats.get(l.customerId) ?? { docs: new Set<string>(), ca: 0, margin: 0 };
        if (!l.isCreditNote) e.docs.add(l.documentId);
        e.ca += l.amount; e.margin += l.margin;
        stats.set(l.customerId, e);
      }
      const rows: ReportRow[] = [];
      for (const c of customers) {
        if (id === "liste-clients" && p.clientKind === "comptoir") break;
        const bal = ledger.byParty.get(c.id);
        const solde = round((bal?.debit ?? 0) - (bal?.credit ?? 0));
        if (id === "liste-clients") {
          rows.push({
            code: c.code, type: "Enregistré", name: c.name, address: c.address ?? "",
            phone: c.phone ?? "", email: c.email ?? "", last: lastPurchase.get(c.id) ?? "", solde, status: c.isActive ? "Actif" : "Inactif",
          });
        } else {
          const s = stats.get(c.id);
          if (!s || (!s.ca && !s.docs.size)) continue;
          rows.push({
            code: c.code, name: c.name, rep: "—", docs: s.docs.size, ca: round(s.ca), avg: s.docs.size ? round(s.ca / s.docs.size) : 0,
            margin: round(s.margin), last: lastPurchase.get(c.id) ?? "", solde,
          });
        }
      }
      if (id === "liste-clients" && p.clientKind !== "confirmes") {
        const { counterBuyerStats } = await import("@/lib/counter-buyers");
        for (const b of await counterBuyerStats(p.companyId, p.agencyIds)) {
          rows.push({
            code: "COMPTOIR", type: "Comptoir", name: b.name, address: "", phone: b.phone ?? "", email: "",
            last: b.lastPurchaseAt ? b.lastPurchaseAt.toISOString().slice(0, 10) : "", solde: 0, status: `${b.documents} achat(s)`,
          });
        }
      }
      if (id === "stats-clients") {
        // Ventes au client comptoir (anonyme) — ventilées par vendeuse.
        // Ventes au client comptoir — par acheteur (nom saisi) et vendeuse.
        const known = new Set(customers.map((c) => c.id));
        const counter = lines.filter((l) => !known.has(l.customerId));
        const byBuyer = new Map<string, { name: string; rep: string | null; docs: Set<string>; ca: number; margin: number; last: string }>();
        for (const l of counter) {
          const k = `${(l.buyerName ?? "").toLowerCase()}|${l.repId ?? ""}`;
          const e = byBuyer.get(k) ?? { name: l.buyerName ? `${l.buyerName} (comptoir)` : "Clients comptoir (sans nom)", rep: l.repId, docs: new Set<string>(), ca: 0, margin: 0, last: "" };
          if (!l.isCreditNote) e.docs.add(l.documentId);
          e.ca += l.amount; e.margin += l.margin;
          if (l.date > e.last) e.last = l.date;
          byBuyer.set(k, e);
        }
        for (const e of byBuyer.values()) {
          rows.push({ code: "COMPTOIR", name: e.name, rep: e.rep ? n.rep.get(e.rep) ?? "—" : "(sans vendeuse)", docs: e.docs.size, ca: round(e.ca), avg: e.docs.size ? round(e.ca / e.docs.size) : 0, margin: round(e.margin), last: e.last, solde: 0 });
        }
        rows.sort((a, b) => num(b.ca) - num(a.ca));
        return {
          columns: [
            { key: "code", label: "N° client" }, { key: "name", label: "Client", wrap: true }, { key: "rep", label: "Vendeuse" }, { key: "docs", label: "Factures", kind: "num" }, { key: "ca", label: "CA HT", kind: "money" },
            { key: "avg", label: "Panier moyen", kind: "money" }, { key: "margin", label: "Marge", kind: "money", margin: true }, { key: "last", label: "Dernier achat", kind: "date" }, { key: "solde", label: "Solde dû", kind: "money" },
          ],
          rows,
          totals: sumRows(rows, ["docs", "ca", "margin", "solde"], "Total", "name"),
        };
      }
      return {
        columns: [
          { key: "code", label: "N° client" }, { key: "type", label: "Type" }, { key: "name", label: "Client", wrap: true }, { key: "address", label: "Adresse", wrap: true },
          { key: "phone", label: "Téléphone" }, { key: "email", label: "Email" }, { key: "last", label: "Dernier achat", kind: "date" }, { key: "solde", label: "Solde dû", kind: "money" }, { key: "status", label: "Statut" },
        ],
        rows,
        totals: sumRows(rows, ["solde"], `${rows.length} client(s)`, "code"),
        note: p.clientKind === "confirmes" ? "Clients confirmés (avec compte client)." : p.clientKind === "comptoir" ? "Clients comptoir (nom saisi à la vente, sans compte client ni solde)." : "Clients confirmés (compte client) puis clients comptoir (nom saisi à la vente, sans compte client ni solde).",
      };
    }

    case "marge-client":
    case "marge-mois": {
      const lines = await filteredSaleLines(p);
      const byKey = new Map<string, { label: string; docs: Set<string>; ca: number; cost: number; margin: number }>();
      for (const l of lines) {
        const monthly = id === "marge-mois";
        const key = monthly ? l.date.slice(0, 7)
          : l.customerCode === COUNTER_CUSTOMER_CODE ? `counter|${(l.buyerName ?? "").toLowerCase()}` : l.customerId;
        const label = monthly
          ? new Date(`${key}-15T00:00:00Z`).toLocaleDateString("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" })
          : l.customerCode === COUNTER_CUSTOMER_CODE ? (l.buyerName ? `${l.buyerName} (comptoir)` : "Clients comptoir (sans nom)") : `${l.customerCode} — ${l.customerName}`;
        const e = byKey.get(key) ?? { label, docs: new Set<string>(), ca: 0, cost: 0, margin: 0 };
        if (!l.isCreditNote) e.docs.add(l.documentId);
        e.ca += l.amount; e.cost += l.cost; e.margin += l.margin;
        byKey.set(key, e);
      }
      const entries = [...byKey.entries()];
      if (id === "marge-mois") entries.sort(([x], [y]) => x.localeCompare(y)); else entries.sort(([, x], [, y]) => y.margin - x.margin);
      const rows: ReportRow[] = entries.map(([, e]) => ({
        label: e.label, docs: e.docs.size, ca: round(e.ca), cost: round(e.cost), margin: round(e.margin), rate: pctOf(e.margin, e.ca),
      }));
      const totals = sumRows(rows, ["docs", "ca", "cost", "margin"], "Total", "label");
      totals.rate = pctOf(num(totals.margin), num(totals.ca));
      return {
        columns: [
          { key: "label", label: id === "marge-mois" ? "Mois" : "Client", wrap: true }, { key: "docs", label: "Factures", kind: "num" },
          { key: "ca", label: "CA HT", kind: "money" }, { key: "cost", label: "Coût d'achat", kind: "money", margin: true },
          { key: "margin", label: "Marge", kind: "money", margin: true }, { key: "rate", label: "Taux de marge", kind: "pct", margin: true },
        ],
        rows,
        totals,
        note: "Ventes nettes des avoirs. Marge = CA HT − coût d'achat des articles vendus (prix d'achat enregistré).",
      };
    }

    case "ventes-mois": {
      const docs = await prisma.salesDocument.findMany({
        where: {
          companyId: p.companyId, agencyId: { in: p.agencyIds },
          type: { in: [DocType.INVOICE, DocType.CREDIT_NOTE] },
          status: { in: [...POSTED_SALES_STATUSES] }, issueDate: rangeOf(p),
          ...(p.customerId ? { customerId: p.customerId } : {}),
        },
        select: { issueDate: true, type: true, subtotal: true, taxTotal: true, total: true },
      });
      const byMonth = new Map<string, { factures: number; avoirs: number; ht: number; tva: number; ttc: number }>();
      for (const d of docs) {
        const m = d.issueDate.toISOString().slice(0, 7);
        const s = d.type === DocType.CREDIT_NOTE ? -1 : 1;
        const e = byMonth.get(m) ?? { factures: 0, avoirs: 0, ht: 0, tva: 0, ttc: 0 };
        if (s > 0) e.factures++; else e.avoirs++;
        e.ht += s * num(d.subtotal); e.tva += s * num(d.taxTotal); e.ttc += s * num(d.total);
        byMonth.set(m, e);
      }
      const rows: ReportRow[] = [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([m, e]) => ({
        mois: new Date(`${m}-15T00:00:00Z`).toLocaleDateString("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" }),
        factures: e.factures, avoirs: e.avoirs, ht: round(e.ht), tva: round(e.tva), ttc: round(e.ttc),
      }));
      return {
        columns: [
          { key: "mois", label: "Mois" }, { key: "factures", label: "Factures", kind: "num" }, { key: "avoirs", label: "Avoirs", kind: "num" },
          { key: "ht", label: "HT", kind: "money" }, { key: "tva", label: "TVA", kind: "money" }, { key: "ttc", label: "TTC", kind: "money" },
        ],
        rows,
        totals: sumRows(rows, ["factures", "avoirs", "ht", "tva", "ttc"], "Total", "mois"),
      };
    }

    case "reglements-clients": {
      const n = await names(p.companyId);
      const payments = await prisma.customerPayment.findMany({
        where: {
          companyId: p.companyId, paidAt: rangeOf(p), agencyId: { in: p.agencyIds },
          ...(p.customerId ? { customerId: p.customerId } : {}),
        },
        select: {
          paidAt: true, method: true, amount: true, reference: true, agencyId: true, documentId: true,
          customer: { select: { code: true, name: true } },
        },
        orderBy: { paidAt: "asc" },
        take: 5000,
      });
      const docIds = [...new Set(payments.map((pl) => pl.documentId).filter((x): x is string => Boolean(x)))];
      const refs = new Map((await prisma.salesDocument.findMany({ where: { id: { in: docIds } }, select: { id: true, reference: true } })).map((d) => [d.id, d.reference]));
      const METHOD: Record<string, string> = { cash: "Espèces", bank: "Banque", mobile_money: "Mobile money", check: "Chèque", avoir: "Avoir" };
      const rows: ReportRow[] = payments.map((pl) => ({
        date: pl.paidAt.toISOString().slice(0, 10),
        client: pl.customer.code === COUNTER_CUSTOMER_CODE ? "Client comptoir" : `${pl.customer.code} — ${pl.customer.name}`,
        piece: pl.documentId ? refs.get(pl.documentId) ?? "—" : "—",
        method: METHOD[pl.method] ?? pl.method,
        agency: n.agency.get(pl.agencyId) ?? "—",
        amount: round(num(pl.amount)),
        ref: pl.reference ?? "",
      }));
      return {
        columns: [
          { key: "date", label: "Date", kind: "date" }, { key: "client", label: "Client", wrap: true }, { key: "piece", label: "Pièce" },
          { key: "method", label: "Mode" }, { key: "agency", label: "Agence" }, { key: "amount", label: "Montant", kind: "money" }, { key: "ref", label: "Référence", wrap: true },
        ],
        rows,
        totals: sumRows(rows, ["amount"], "Total", "date"),
        note: payments.length >= 5000 ? "Limité aux 5 000 premiers règlements : réduisez la période." : undefined,
      };
    }

    case "seuil-rentabilite": {
      const n = await names(p.companyId);
      const agencyCols = n.agencies.filter((a) => p.agencyIds.includes(a.id)).sort((a, b) => a.code.localeCompare(b.code));
      const [sales, lines] = await Promise.all([
        loadSaleLines(p.companyId, p.agencyIds, rangeOf(p)),
        prisma.journalEntryLine.findMany({
          where: { entry: { companyId: p.companyId, entryDate: rangeOf(p) }, account: { class: 6 }, agencyId: { in: p.agencyIds } },
          select: { debit: true, credit: true, agencyId: true, account: { select: { code: true } } },
        }),
      ]);
      const keys = [...agencyCols.map((a) => a.id), ...(agencyCols.length > 1 ? ["total"] : [])];
      const ca: ReportRow = { label: "Chiffre d'affaires HT" };
      const cv: ReportRow = { label: "Coût variable (coût d'achat des ventes)" };
      const cf: ReportRow = { label: "Charges fixes (classe 6 hors 60)" };
      for (const k of keys) { ca[k] = 0; cv[k] = 0; cf[k] = 0; }
      for (const l of sales) {
        ca[l.agencyId] = num(ca[l.agencyId]) + l.amount;
        cv[l.agencyId] = num(cv[l.agencyId]) + l.cost;
      }
      for (const l of lines) if (l.agencyId && !l.account.code.startsWith("60")) cf[l.agencyId] = num(cf[l.agencyId]) + num(l.debit) - num(l.credit);
      if (agencyCols.length > 1) for (const k of ["ca", "cv", "cf"] as const) {
        const src = k === "ca" ? ca : k === "cv" ? cv : cf;
        src.total = round(agencyCols.reduce((s, a) => s + num(src[a.id]), 0));
      }
      const mcv: ReportRow = { label: "Marge sur coût variable" };
      const rate: ReportRow = { label: "Taux de marge sur coût variable (%)" };
      const res: ReportRow = { label: "Résultat d'exploitation" };
      const sr: ReportRow = { label: "SEUIL DE RENTABILITÉ (CA)" };
      const pm: ReportRow = { label: "POINT MORT (jours de la période)" };
      const marginSafe: ReportRow = { label: "Marge de sécurité (CA)" };
      const days = Math.max(1, Math.round((rangeOf(p).lt.getTime() - rangeOf(p).gte.getTime()) / 86400000));
      for (const k of keys) {
        const c = round(num(ca[k])), v = round(num(cv[k])), f = round(num(cf[k]));
        ca[k] = c; cv[k] = v; cf[k] = f;
        const m = c - v;
        mcv[k] = round(m);
        const t = c ? m / c : 0;
        rate[k] = round(t * 100);
        res[k] = round(m - f);
        sr[k] = t > 0 ? round(f / t) : null;
        pm[k] = t > 0 && c > 0 ? Math.round((num(sr[k]) / c) * days) : null;
        marginSafe[k] = sr[k] == null ? null : round(c - num(sr[k]));
      }
      return {
        columns: [{ key: "label", label: "Rubrique", wrap: true }, ...agencyCols.map((a) => ({ key: a.id, label: a.code, kind: "money" as const })), ...(agencyCols.length > 1 ? [{ key: "total", label: "Total", kind: "money" as const }] : [])],
        rows: [ca, cv, mcv, rate, cf, res, sr, pm, marginSafe],
        note: "Seuil de rentabilité = charges fixes ÷ taux de marge sur coût variable. Point mort = jour où le cumul du CA atteint le seuil (même rythme que la période). Marge de sécurité = CA − seuil.",
      };
    }

    case "tva-a-reverser": {
      const n = await names(p.companyId);
      const wholeCompany = n.agencies.every((a) => p.agencyIds.includes(a.id));
      const lines = await prisma.journalEntryLine.findMany({
        where: {
          entry: { companyId: p.companyId, entryDate: rangeOf(p) },
          account: { code: { startsWith: "443" } },
          ...(wholeCompany ? { OR: [{ agencyId: { in: p.agencyIds } }, { agencyId: null }] } : { agencyId: { in: p.agencyIds } }),
        },
        select: { debit: true, credit: true, agencyId: true, account: { select: { code: true, label: true } } },
      });
      // TVA facturée : 443x / 444x (crédit − débit) ; TVA récupérable : 445x (débit − crédit).
      const dedLines = await prisma.journalEntryLine.findMany({
        where: {
          entry: { companyId: p.companyId, entryDate: rangeOf(p) },
          account: { OR: [{ code: { startsWith: "444" } }, { code: { startsWith: "445" } }] },
          ...(wholeCompany ? { OR: [{ agencyId: { in: p.agencyIds } }, { agencyId: null }] } : { agencyId: { in: p.agencyIds } }),
        },
        select: { debit: true, credit: true, agencyId: true, account: { select: { code: true, label: true } } },
      });
      const byAccount = new Map<string, { label: string; kind: "collectee" | "deductible"; amount: number }>();
      const add = (l: (typeof lines)[number], kind: "collectee" | "deductible") => {
        const sign = kind === "collectee" ? num(l.credit) - num(l.debit) : num(l.debit) - num(l.credit);
        const e = byAccount.get(l.account.code) ?? { label: l.account.label, kind, amount: 0 };
        e.amount += sign;
        byAccount.set(l.account.code, e);
      };
      for (const l of lines) add(l, "collectee");
      for (const l of dedLines) {
        const code = l.account.code;
        if (code.startsWith("445")) add(l, "deductible");
        else {
          // 444x : TVA due ou crédit — retenue avec la TVA collectée.
          const sign = num(l.credit) - num(l.debit);
          const e = byAccount.get(code) ?? { label: l.account.label, kind: "collectee" as const, amount: 0 };
          e.amount += sign;
          byAccount.set(code, e);
        }
      }
      const accRows = [...byAccount.entries()].sort(([a], [b]) => a.localeCompare(b));
      const collectRows = accRows.filter(([, v]) => v.kind === "collectee");
      const dedRows = accRows.filter(([, v]) => v.kind === "deductible");
      const rows: ReportRow[] = [];
      const section = (label: string) => rows.push({ compte: "", libelle: label, montant: null, _strong: 1 });
      const totalOf = (list: typeof accRows) => round(list.reduce((s, [, v]) => s + v.amount, 0));
      section("TVA COLLECTÉE (ventes)");
      for (const [code, v] of collectRows) rows.push({ compte: code, libelle: v.label, montant: round(v.amount) });
      rows.push({ compte: "", libelle: "Total TVA collectée", montant: totalOf(collectRows), _strong: 1 });
      section("TVA DÉDUCTIBLE (achats et charges)");
      for (const [code, v] of dedRows) rows.push({ compte: code, libelle: v.label, montant: round(v.amount) });
      rows.push({ compte: "", libelle: "Total TVA déductible", montant: totalOf(dedRows), _strong: 1 });
      const net = round(totalOf(collectRows) - totalOf(dedRows));
      rows.push({ compte: "", libelle: net >= 0 ? "TVA À REVERSE" : "CRÉDIT DE TVA À REPORTER", montant: Math.abs(net), _strong: 1 });
      return {
        columns: [{ key: "compte", label: "Compte" }, { key: "libelle", label: "Libellé", wrap: true }, { key: "montant", label: "Montant", kind: "money" }],
        rows,
        note: "Lu dans les écritures : TVA facturée (comptes 443/444) en crédit, TVA récupérable (445) en débit. Le cumul par agence est consolidé.",
      };
    }

    case "bilan": {
      const n = await names(p.companyId);
      const agencyCols = n.agencies.filter((a) => p.agencyIds.includes(a.id)).sort((a, b) => a.code.localeCompare(b.code));
      // Situation cumulée à la date de fin (le bilan ne dépend pas du début de période).
      const end = new Date(`${p.au}T00:00:00Z`);
      end.setUTCDate(end.getUTCDate() + 1);
      const wholeCompany = n.agencies.every((a) => p.agencyIds.includes(a.id));
      const agencyFilter = wholeCompany
        ? { OR: [{ agencyId: { in: p.agencyIds } }, { agencyId: null }] }
        : { agencyId: { in: p.agencyIds } };
      const [bilanLines, resultatLines] = await Promise.all([
        prisma.journalEntryLine.findMany({
          where: { entry: { companyId: p.companyId, entryDate: { lt: end } }, account: { class: { in: [1, 2, 3, 4, 5] } }, ...agencyFilter },
          select: { debit: true, credit: true, agencyId: true, account: { select: { code: true, label: true, class: true } } },
        }),
        prisma.journalEntryLine.findMany({
          where: { entry: { companyId: p.companyId, entryDate: { lt: end } }, account: { class: { in: [6, 7, 8] } }, ...agencyFilter },
          select: { debit: true, credit: true, agencyId: true },
        }),
      ]);
      // Solde par compte et par agence (débit − crédit).
      const accounts = new Map<string, { code: string; label: string; cls: number; by: Map<string, number> }>();
      const bump = (agencyId: string | null, code: string, label: string, cls: number, bal: number) => {
        const key = agencyId ?? "siege";
        let e = accounts.get(code);
        if (!e) { e = { code, label, cls, by: new Map() }; accounts.set(code, e); }
        e.by.set(key, (e.by.get(key) ?? 0) + bal);
      };
      for (const l of bilanLines) {
        bump(l.agencyId, l.account.code, l.account.label, l.account.class, num(l.debit) - num(l.credit));
      }
      // Résultat net (classes 6 à 8) : crédit − débit.
      const resultBy = new Map<string, number>();
      for (const l of resultatLines) {
        const key = l.agencyId ?? "siege";
        resultBy.set(key, (resultBy.get(key) ?? 0) + num(l.credit) - num(l.debit));
      }
      const hasSiege = [...accounts.values()].some((a) => a.by.has("siege")) || [...resultBy.keys()].includes("siege");
      const colKeys = [...agencyCols.map((a) => a.id), ...(hasSiege ? ["siege"] : []), ...(agencyCols.length > 1 || hasSiege ? ["total"] : [])];
      const ACTIF_SECTIONS: { title: string; match: (cls: number, bal: number) => boolean }[] = [
        { title: "ACTIF — Immobilisations", match: (c) => c === 2 },
        { title: "ACTIF — Stocks", match: (c) => c === 3 },
        { title: "ACTIF — Créances et tiers débiteurs", match: (c, b) => c === 4 && b > 0 },
        { title: "ACTIF — Trésorerie-actif", match: (c, b) => c === 5 && b > 0 },
      ];
      const PASSIF_SECTIONS: { title: string; match: (cls: number, bal: number) => boolean }[] = [
        { title: "PASSIF — Capitaux propres", match: (c) => c === 1 },
        { title: "PASSIF — Dettes et tiers créditeurs", match: (c, b) => c === 4 && b <= 0 },
        { title: "PASSIF — Trésorerie-passif", match: (c, b) => c === 5 && b <= 0 },
      ];
      const realKeys = colKeys.filter((k) => k !== "total");
      const rows: ReportRow[] = [];
      const sectionRows = (sections: typeof ACTIF_SECTIONS, side: "actif" | "passif") => {
        const grand: Record<string, number> = {};
        for (const k of realKeys) grand[k] = 0;
        for (const sec of sections) {
          const accs = [...accounts.values()]
            .filter((a) => sec.match(a.cls, [...a.by.values()].reduce((s, v) => s + v, 0)))
            .sort((a, b) => a.code.localeCompare(b.code));
          if (!accs.length) continue;
          rows.push({ compte: "", libelle: sec.title, montant: null, _strong: 1 });
          const sub: Record<string, number> = {};
          for (const k of realKeys) sub[k] = 0;
          for (const a of accs) {
            const r: ReportRow = { compte: a.code, libelle: a.label };
            let any = false, tot = 0;
            for (const k of realKeys) {
              const bal = a.by.get(k) ?? 0;
              const v = side === "actif" ? bal : -bal;
              r[k] = round(v);
              sub[k] = (sub[k] ?? 0) + v;
              grand[k] = (grand[k] ?? 0) + v;
              tot += v;
              if (Math.abs(v) > 0.005) any = true;
            }
            if (colKeys.includes("total")) r.total = round(tot);
            if (any) rows.push(r);
          }
          const subRow: ReportRow = { compte: "", libelle: `Total — ${sec.title.replace(/^(ACTIF|PASSIF) — /, "")}`, _strong: 1 };
          let subTot = 0;
          for (const k of realKeys) { subRow[k] = round(sub[k]); subTot += sub[k]; }
          if (colKeys.includes("total")) subRow.total = round(subTot);
          rows.push(subRow);
        }
        return grand;
      };
      const actif = sectionRows(ACTIF_SECTIONS, "actif");
      const passif = sectionRows(PASSIF_SECTIONS, "passif");
      // Résultat net : bénéfice au passif, perte à l'actif (par colonne).
      const benefit: ReportRow = { compte: "13", libelle: "Résultat net (bénéfice)" };
      const loss: ReportRow = { compte: "129", libelle: "Perte nette" };
      let hasBenefit = false, hasLoss = false;
      for (const k of realKeys) {
        const v = resultBy.get(k) ?? 0;
        const b = Math.max(0, v), l = Math.max(0, -v);
        benefit[k] = round(b); loss[k] = round(l);
        if (b > 0.005) hasBenefit = true;
        if (l > 0.005) hasLoss = true;
        passif[k] = (passif[k] ?? 0) + b;
        actif[k] = (actif[k] ?? 0) + l;
      }
      if (colKeys.includes("total")) {
        benefit.total = round(realKeys.reduce((s, k) => s + num(benefit[k]), 0));
        loss.total = round(realKeys.reduce((s, k) => s + num(loss[k]), 0));
      }
      if (hasLoss) {
        const at = rows.findIndex((r) => String(r.libelle).startsWith("PASSIF"));
        const block = [
          { compte: "", libelle: "ACTIF — Résultat de l'exercice (perte)", _strong: 1 } as ReportRow,
          loss,
        ];
        if (at >= 0) rows.splice(at, 0, ...block); else rows.push(...block);
      }
      if (hasBenefit) {
        rows.push({ compte: "", libelle: "PASSIF — Résultat de l'exercice (bénéfice)", _strong: 1 } as ReportRow, benefit);
      }
      const totalActif: ReportRow = { compte: "", libelle: "TOTAL ACTIF", _strong: 1 };
      const totalPassif: ReportRow = { compte: "", libelle: "TOTAL PASSIF", _strong: 1 };
      const ecart: ReportRow = { compte: "", libelle: "ÉCART (ACTIF − PASSIF)", _strong: 1 };
      for (const k of realKeys) {
        totalActif[k] = round(actif[k] ?? 0);
        totalPassif[k] = round(passif[k] ?? 0);
      }
      if (colKeys.includes("total")) {
        totalActif.total = round(realKeys.reduce((s, k) => s + num(totalActif[k]), 0));
        totalPassif.total = round(realKeys.reduce((s, k) => s + num(totalPassif[k]), 0));
      }
      for (const k of colKeys) ecart[k] = round(num(totalActif[k]) - num(totalPassif[k]));
      rows.push(totalActif, totalPassif, ecart);
      const colLabel = (k: string) => k === "siege" ? "Siège" : n.agency.get(k) ?? k;
      return {
        columns: [
          { key: "compte", label: "Compte" }, { key: "libelle", label: "Libellé", wrap: true },
          ...colKeys.map((k) => ({ key: k, label: colLabel(k), kind: "money" as const })),
        ],
        rows,
        note: `Bilan simplifié SYSCOHADA au ${p.au} : cumul des écritures des classes 1 à 5 jusqu'à cette date (les comptes de gestion 6-8 donnent le résultat net reporté au passif ou à l'actif). Ventilation par agence incluse ; totaux consolidés.`,
      };
    }

    case "compte-exploitation":
    case "exploitation-differentiel": {
      await syncStockVariation(p.companyId);
      const n = await names(p.companyId);
      const agencyCols = n.agencies.filter((a) => p.agencyIds.includes(a.id)).sort((a, b) => a.code.localeCompare(b.code));
      const lines = await prisma.journalEntryLine.findMany({
        where: { entry: { companyId: p.companyId, entryDate: rangeOf(p) }, account: { class: { in: [6, 7] } }, agencyId: { in: p.agencyIds } },
        select: { debit: true, credit: true, agencyId: true, account: { select: { code: true, class: true } } },
      });
      const cols: ReportColumn[] = [{ key: "label", label: "Rubrique", wrap: true }, ...agencyCols.map((a) => ({ key: a.id, label: a.code, kind: "money" as const })), ...(agencyCols.length > 1 ? [{ key: "total", label: "Total", kind: "money" as const }] : [])];
      const addTotal = (r: ReportRow) => { if (agencyCols.length > 1) r.total = round(agencyCols.reduce((s, a) => s + num(r[a.id]), 0)); return r; };
      const by = (pred: (code: string, cls: number) => boolean, sign: 1 | -1) => {
        const r: ReportRow = {};
        for (const a of agencyCols) r[a.id] = 0;
        for (const l of lines) {
          if (!l.agencyId || !pred(l.account.code, l.account.class)) continue;
          r[l.agencyId] = num(r[l.agencyId]) + sign * (num(l.credit) - num(l.debit));
        }
        for (const a of agencyCols) r[a.id] = round(num(r[a.id]));
        return r;
      };

      if (id === "compte-exploitation") {
        // Présentation SYSCOHADA révisé : comptes 6, 7 et 8, soldes intermédiaires, N et N-1.
        const wholeCompany = n.agencies.every((a) => p.agencyIds.includes(a.id));
        const load = async (range: DateRange) => {
          const found = await prisma.journalEntryLine.findMany({
            where: {
              entry: { companyId: p.companyId, entryDate: range },
              account: { class: { in: [6, 7, 8] } },
              // Toute l'entreprise : les écritures sans agence (siège) comptent aussi.
              ...(wholeCompany ? { OR: [{ agencyId: { in: p.agencyIds } }, { agencyId: null }] } : { agencyId: { in: p.agencyIds } }),
            },
            select: { debit: true, credit: true, agencyId: true, account: { select: { code: true } } },
          });
          return found.map((l) => ({ agencyId: l.agencyId, code: l.account.code, balance: num(l.credit) - num(l.debit) }));
        };
        const current = rangeOf(p);
        const yearBefore = (d: Date) => { const x = new Date(d); x.setUTCFullYear(x.getUTCFullYear() - 1); return x; };
        const [now, before] = await Promise.all([load(current), load({ gte: yearBefore(current.gte), lt: yearBefore(current.lt) })]);

        const perAgency = agencyCols.map((a) => ({ key: a.id, label: a.code, values: computeSig(now.filter((l) => l.agencyId === a.id)) }));
        const headOffice = now.filter((l) => !l.agencyId);
        if (headOffice.length) perAgency.push({ key: "siege", label: "Siège", values: computeSig(headOffice) });
        const split = perAgency.length > 1 ? perAgency : [];
        const total = computeSig(now);
        const previous = computeSig(before);

        const rows: ReportRow[] = SIG_LINES.map((line) => {
          const r: ReportRow = {
            ref: line.ref,
            label: line.label,
            accounts: line.accounts ?? "",
            sign: line.nature === 1 ? "+" : line.nature === -1 ? "−" : "=",
            total: total.get(line.ref) ?? 0,
            previous: previous.get(line.ref) ?? 0,
          };
          for (const a of split) r[a.key] = a.values.get(line.ref) ?? 0;
          if (line.sum) r._strong = 1;
          return r;
        });
        const hasStockVariation = now.some((l) => l.code.startsWith("603"));
        return {
          columns: [
            { key: "ref", label: "Réf." }, { key: "label", label: "Libellés", wrap: true }, { key: "accounts", label: "Comptes" }, { key: "sign", label: "+/−" },
            ...split.map((a) => ({ key: a.key, label: a.label, kind: "money" as const })),
            { key: "total", label: split.length ? "Total N" : "Montant N", kind: "money" }, { key: "previous", label: "N-1", kind: "money" },
          ],
          rows,
          note: "Compte de résultat SYSCOHADA révisé (système normal), lu dans les écritures. Les charges sont en positif ; N-1 = même période un an plus tôt."
            + (hasStockVariation ? "" : " Aucune variation de stocks (603) n'est comptabilisée sur la période : la marge commerciale est calculée sur les achats, pas sur le coût des articles vendus."),
        };
      }

      // Tableau d'exploitation différentiel : coût variable = coût d'achat des marchandises vendues.
      const sales = await loadSaleLines(p.companyId, p.agencyIds, rangeOf(p));
      const ca: ReportRow = { label: "Chiffre d'affaires HT" };
      const cv: ReportRow = { label: "Coût variable (coût d'achat des ventes)" };
      for (const a of agencyCols) { ca[a.id] = 0; cv[a.id] = 0; }
      for (const l of sales) {
        ca[l.agencyId] = num(ca[l.agencyId]) + l.amount;
        cv[l.agencyId] = num(cv[l.agencyId]) + l.cost;
      }
      for (const a of agencyCols) { ca[a.id] = round(num(ca[a.id])); cv[a.id] = round(num(cv[a.id])); }
      addTotal(ca); addTotal(cv);
      const keys = [...agencyCols.map((a) => a.id), ...(agencyCols.length > 1 ? ["total"] : [])];
      const mcv: ReportRow = { label: "Marge sur coût variable" };
      const rate: ReportRow = { label: "Taux de marge sur coût variable (%)" };
      const cf = addTotal({ label: "Charges fixes (classe 6 hors 60)", ...by((c, k) => k === 6 && !c.startsWith("60"), -1) });
      const res: ReportRow = { label: "Résultat d'exploitation" };
      const sr: ReportRow = { label: "Seuil de rentabilité (CA)" };
      const pm: ReportRow = { label: "Point mort (jours de la période)" };
      const days = Math.max(1, Math.round((rangeOf(p).lt.getTime() - rangeOf(p).gte.getTime()) / 86400000));
      for (const k of keys) {
        const m = num(ca[k]) - num(cv[k]);
        mcv[k] = round(m);
        const t = num(ca[k]) ? m / num(ca[k]) : 0;
        rate[k] = round(t * 100);
        res[k] = round(m - num(cf[k]));
        sr[k] = t > 0 ? round(num(cf[k]) / t) : null;
        pm[k] = t > 0 && num(ca[k]) > 0 ? Math.round((num(sr[k]) / num(ca[k])) * days) : null;
      }
      return {
        columns: cols,
        rows: [ca, cv, mcv, rate, cf, sr, pm],
        totals: res,
        note: "Coût variable = quantités vendues × prix d'achat ; charges fixes = charges de classe 6 hors achats (60), lues dans les écritures ventilées par agence.",
      };
    }
  }
  return { columns: [], rows: [] };
}
