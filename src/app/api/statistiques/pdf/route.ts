import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { seesMargins } from "@/lib/classic-home";
import { amount, dateFr } from "@/lib/format";
import { managementStats, statsPeriod } from "@/lib/management-stats";
import { canViewPerformance } from "@/lib/direction";
import { repScoreboard } from "@/lib/sales-targets";
import { pdfResponse } from "@/lib/pdf/pdf-response";
import { generateExecutiveReportPdf, type ReportBlock, type ReportKpi, type ReportRowStyle } from "@/lib/pdf/report-pdf";

/**
 * Journal de gestion & statistiques au format PDF (remplace l'impression
 * navigateur). Mêmes filtres et mêmes droits que la page /statistiques.
 *   GET /api/statistiques/pdf?periode=…|du=…&au=…&agence=ALL|<id>
 */
export async function GET(request: Request) {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return NextResponse.json({ error: "Non authentifié." }, { status: 401 });
  if (!(ctx.can("reports", "view") || ctx.can("accounting", "view"))) {
    return NextResponse.json({ error: "Accès refusé." }, { status: 403 });
  }
  const url = new URL(request.url);
  const q = (k: string) => url.searchParams.get(k);
  const period = statsPeriod(q("periode"), q("du"), q("au"));
  const pool = ctx.agencyIds;
  const raw = q("agence");
  const agencyFilter = raw === "ALL" ? "ALL"
    : raw && pool.includes(raw) ? raw
    : ctx.agency && pool.includes(ctx.agency.id) ? ctx.agency.id
    : "ALL";
  const agencyIds = agencyFilter === "ALL" ? pool : [agencyFilter];
  const agencyLabel = agencyFilter === "ALL"
    ? (pool.length > 1 ? `Toutes agences (${pool.length})` : ctx.agencies[0] ? `${ctx.agencies[0].code} — ${ctx.agencies[0].name}` : "Toutes agences")
    : (() => { const a = ctx.agencies.find((x) => x.id === agencyFilter); return a ? `${a.code} — ${a.name}` : "Agence"; })();
  const margins = seesMargins(ctx);

  const [company, data] = await Promise.all([
    prisma.company.findUnique({ where: { id: ctx.companyId } }),
    managementStats(ctx.companyId, agencyIds, period, { margins, allAgencies: agencyFilter === "ALL" && ctx.profile.scope === "all" }),
  ]);
  if (!company) return NextResponse.json({ error: "Société introuvable." }, { status: 404 });

  const fmt = (n: number) => amount(Math.round(n));
  const money = (n: number) => `${fmt(n)} FCFA`;
  const pct = (v: number | null) => (v == null ? "—" : `${v.toLocaleString("fr-FR")} %`);
  const days = (v: number | null) => (v == null ? "—" : `${v.toLocaleString("fr-FR")} j`);
  const evo = (v: number | null) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v.toLocaleString("fr-FR")} %`);
  const dm = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`;
  const withTotal = (rows: (string | number)[][]): ReportRowStyle[] => [...rows.slice(0, -1).map((): ReportRowStyle => "normal"), "total"];
  const s = data.summary;
  const x = data.extras;

  const kpis: ReportKpi[] = [
    { label: "Chiffre d'affaires HT", value: money(s.caHt), sub: `${s.invoiceCount} facture(s) · ${s.creditNoteCount} avoir(s)`, tone: "neutral" },
    { label: "Achats HT", value: money(s.purchasesHt), sub: `Achats / ventes ${pct(s.purchaseToSalesRatio)}` },
    s.marge != null
      ? { label: "Marge commerciale", value: money(s.marge), sub: `Taux de marque ${pct(s.margeRate)}`, tone: s.marge >= 0 ? "up" : "down" }
      : { label: "Panier moyen", value: money(s.avgBasket), sub: "HT par facture" },
    { label: "Dépenses", value: money(s.expensesTotal), sub: `${pct(s.expensesToSalesRatio)} du CA`, tone: "alert" },
    { label: "Solde de gestion", value: money(s.operatingBalance), sub: "CA − achats − dépenses", tone: s.operatingBalance >= 0 ? "up" : "down" },
    { label: "Encaissements clients", value: money(s.collected), sub: `Taux ${pct(s.collectionRate)}`, tone: "up" },
    { label: "Crédits clients", value: money(data.credits.customerTotal), sub: `${data.credits.customers.length} client(s) débiteur(s)`, tone: data.credits.customerTotal ? "alert" : "neutral" },
    { label: "Trésorerie bancaire", value: money(x.ratios.bankTotal), sub: x.ratios.monthsOfCharges != null ? `${x.ratios.monthsOfCharges.toLocaleString("fr-FR")} mois de charges` : `${x.ratios.banks.length} compte(s)` },
  ];

  const b: ReportBlock[] = [];
  let n = 0;
  const h = (title: string, subtitle?: string) => b.push({ type: "heading", number: String(++n), title, subtitle });

  // 1. Synthèse & graphiques
  h("Synthèse en graphiques", `${period.label} · ${agencyLabel}`);
  b.push({
    type: "columns", title: "Ventes, achats et dépenses — 12 derniers mois", subtitle: "Montants HT en FCFA · courbe : solde de gestion",
    labels: data.monthly.map((m) => m.label),
    series: [
      { name: "Ventes HT", color: "#1565D8", values: data.monthly.map((m) => m.ventes) },
      { name: "Achats HT", color: "#F59E0B", values: data.monthly.map((m) => m.achats) },
      { name: "Dépenses", color: "#EF4444", values: data.monthly.map((m) => m.depenses) },
    ],
    line: { name: "Solde", color: "#059669", values: data.monthly.map((m) => m.solde) },
  });
  b.push({
    type: "donuts", items: [
      { title: "Ventes par catégorie", rows: data.byCategory.map((c) => ({ label: c.name, value: c.ca, display: fmt(c.ca) })), center: "CA HT" },
      { title: "Dépenses par nature (SYSCOHADA)", rows: data.expenses.groups.map((g) => ({ label: `${g.code} ${g.label}`, value: g.amount, display: fmt(g.amount) })), center: "Charges" },
      { title: "Encaissements par mode de paiement", rows: data.breakdown.paymentMethods.map((m) => ({ label: m.method, value: m.amount, display: fmt(m.amount) })), center: "Encaissé" },
      {
        title: "Crédits clients par ancienneté", center: "Créances",
        rows: ([["Non échu", data.credits.aging.current], ["1-30 jours", data.credits.aging.d30], ["31-60 jours", data.credits.aging.d60], ["61-90 jours", data.credits.aging.d90], ["+90 jours", data.credits.aging.over90]] as const)
          .map(([label, v]) => ({ label, value: v, display: fmt(v) })),
      },
    ],
  });
  b.push({
    type: "table", title: "Indicateurs de la période", headers: ["Indicateur", "Valeur", "Commentaire"], numericCols: [1], widths: [38, 24, 38],
    rows: [
      ["Chiffre d'affaires HT (net des avoirs)", fmt(s.caHt), `${s.invoiceCount} facture(s)`],
      ["Achats HT", fmt(s.purchasesHt), "comptes 60 hors variations de stock"],
      ["Rapport achats / ventes", pct(s.purchaseToSalesRatio), s.salesToPurchasesCoverage != null ? `1 FCFA d'achat pour ${s.salesToPurchasesCoverage.toLocaleString("fr-FR")} FCFA de ventes` : "aucun achat"],
      ...(s.marge != null ? [["Marge commerciale", fmt(s.marge), `taux de marque ${pct(s.margeRate)}`]] : []),
      ["Dépenses (charges hors achats)", fmt(s.expensesTotal), `${pct(s.expensesToSalesRatio)} du CA`],
      ["Panier moyen HT", fmt(s.avgBasket), "par facture"],
      ["Encaissements clients", fmt(s.collected), `taux d'encaissement ${pct(s.collectionRate)}`],
      ["Règlements fournisseurs", fmt(s.supplierPaid), ""],
      ["Flux net de trésorerie", fmt(s.netCashFlow), "encaissements − règlements"],
      ["Dettes fournisseurs", fmt(data.credits.supplierTotal), `${data.credits.suppliers.length} fournisseur(s)`],
      ["Solde de gestion simplifié", fmt(s.operatingBalance), "CA − achats − dépenses"],
    ],
    rowStyles: [...Array(s.marge != null ? 10 : 9).fill("normal"), "total"] as ReportRowStyle[],
  });

  // 2. Comparaison N-1 et SIG
  b.push({ type: "pagebreak" });
  h("Comparaison N-1 et soldes de gestion", x.comparison.label);
  b.push({
    type: "table", title: "Comparaison avec la même période de l'année précédente", headers: ["Indicateur", "Période", "N-1", "Évolution"], numericCols: [1, 2, 3], widths: [40, 22, 22, 16],
    rows: x.comparison.rows.map((r) => [r.label, r.label === "Nombre de factures" ? String(r.current) : fmt(r.current), r.label === "Nombre de factures" ? String(r.previous) : fmt(r.previous), evo(r.variation)]),
  });
  b.push({
    type: "columns", title: "Soldes intermédiaires de gestion", subtitle: "Cascade simplifiée SYSCOHADA révisé",
    labels: x.sig.map((g) => g.label.replace(/\s*\(.*\)$/, "")),
    series: [{ name: "Montant (FCFA)", color: "#0E9384", values: x.sig.map((g) => g.value) }],
  });
  b.push({
    type: "table", title: "Détail des soldes", headers: ["Solde", "Calcul", "Montant"], numericCols: [2], widths: [34, 44, 22],
    rows: x.sig.map((g) => [g.label, g.note, fmt(g.value)]), rowStyles: withTotal(x.sig.map((g) => [g.label])),
  });

  // 3. Ratios
  h("Ratios de gestion et trésorerie", `Calculés sur ${x.ratios.days} jour(s)`);
  b.push({
    type: "table", title: "Ratios", headers: ["Ratio", "Valeur", "Formule"], numericCols: [1], widths: [40, 22, 38],
    rows: [
      ["Délai moyen d'encaissement clients (DSO)", days(x.ratios.dso), "créances ÷ ventes TTC × jours"],
      ["Délai moyen de paiement fournisseurs (DPO)", days(x.ratios.dpo), "dettes ÷ achats TTC × jours"],
      ["Rotation des stocks (DIO)", days(x.ratios.dio), "stock ÷ coût des ventes × jours"],
      ["Cycle de conversion de trésorerie", days(x.ratios.cashCycle), "DIO + DSO − DPO"],
      ["Besoin en fonds de roulement (BFR)", fmt(x.ratios.bfr), x.ratios.bfrDays != null ? `${x.ratios.bfrDays} jours de CA` : "stock + créances − dettes"],
      ["Stock valorisé", fmt(x.ratios.stockValue), "au prix d'achat"],
      ["Seuil de rentabilité", x.ratios.breakEven != null ? fmt(x.ratios.breakEven) : "—", x.ratios.breakEvenReached == null ? "marge insuffisante" : x.ratios.breakEvenReached ? `atteint — marge de sécurité ${fmt(x.ratios.safetyMargin ?? 0)}` : `non atteint — manque ${fmt(Math.abs(x.ratios.safetyMargin ?? 0))}`],
      ["Trésorerie bancaire", fmt(x.ratios.bankTotal), x.ratios.monthsOfCharges != null ? `${x.ratios.monthsOfCharges.toLocaleString("fr-FR")} mois de charges couverts` : ""],
    ],
  });

  // 4. Ventes
  b.push({ type: "pagebreak" });
  h("Activité commerciale", "Ventes journalières, jours de la semaine, catégories et meilleurs clients");
  b.push({ type: "area", title: "Ventes journalières (CA HT)", subtitle: x.bestDay ? `Meilleure journée : ${dateFr(x.bestDay.day)} — ${money(x.bestDay.ca)} · moyenne ${money(x.quality.avgDailySales)}/jour` : undefined, points: x.daily.map((d) => ({ label: dm(d.day), value: d.ca })) });
  b.push({
    type: "columns", title: "Chiffre d'affaires par jour de la semaine", labels: x.weekdays.map((w) => w.name),
    series: [{ name: "CA HT", color: "#7C3AED", values: x.weekdays.map((w) => w.ca) }],
  });
  b.push({
    type: "table", title: "Ventes par catégorie d'articles",
    headers: margins ? ["Catégorie", "Quantité", "CA HT", "Marge", "Part"] : ["Catégorie", "Quantité", "CA HT", "Part"],
    numericCols: margins ? [1, 2, 3, 4] : [1, 2, 3], widths: margins ? [40, 14, 18, 16, 12] : [50, 16, 20, 14],
    rows: data.byCategory.map((c) => margins ? [c.name, c.qty.toLocaleString("fr-FR"), fmt(c.ca), c.marge != null ? fmt(c.marge) : "—", pct(c.share)] : [c.name, c.qty.toLocaleString("fr-FR"), fmt(c.ca), pct(c.share)]),
  });
  if (data.breakdown.topItems.length) {
    b.push({
      type: "table", title: "Articles les plus vendus",
      headers: margins ? ["Article", "Quantité", "CA HT", "Marge", "Part"] : ["Article", "Quantité", "CA HT", "Part"],
      numericCols: margins ? [1, 2, 3, 4] : [1, 2, 3], widths: margins ? [44, 12, 17, 15, 12] : [54, 14, 18, 14],
      rows: data.breakdown.topItems.map((it) => margins ? [it.name, it.qty.toLocaleString("fr-FR"), fmt(it.ca), it.marge != null ? fmt(it.marge) : "—", pct(it.share)] : [it.name, it.qty.toLocaleString("fr-FR"), fmt(it.ca), pct(it.share)]),
    });
  }
  b.push({ type: "bars", title: "Meilleurs clients", rows: data.breakdown.topCustomers.map((c) => ({ label: c.name, value: c.ca, display: fmt(c.ca) })) });
  b.push({ type: "bars", title: "Ventes par vendeur", rows: data.breakdown.sellers.map((c) => ({ label: c.name, value: c.ca, display: fmt(c.ca) })) });
  if (data.breakdown.byAgency.length > 1) b.push({ type: "bars", title: "Chiffre d'affaires par agence", rows: data.breakdown.byAgency.map((a) => ({ label: `${a.code} — ${a.name}`, value: a.ca, display: fmt(a.ca) })) });
  b.push({
    type: "table", title: "Qualité des ventes", headers: ["Indicateur", "Montant", "Taux"], numericCols: [1, 2], widths: [50, 30, 20],
    rows: [["Remises accordées", fmt(x.quality.discounts), pct(x.quality.discountRate)], ["Retours / avoirs", fmt(x.quality.returnsHt), pct(x.quality.returnRate)], ["Factures annulées", String(x.quality.cancelled), ""]],
  });

  // 5. Dépenses
  b.push({ type: "pagebreak" });
  h("Ensemble des dépenses", `Total ${money(data.expenses.total)} — charges de classe 6 hors achats`);
  const grp: (string | number)[][] = data.expenses.groups.map((g) => [g.code, g.label, fmt(g.amount)]);
  grp.push(["", "TOTAL", fmt(data.expenses.total)]);
  b.push({ type: "table", title: "Charges par nature (SYSCOHADA)", headers: ["Classe", "Nature", "Montant"], numericCols: [2], widths: [10, 66, 24], rows: grp, rowStyles: withTotal(grp) });
  b.push({ type: "bars", title: "Dépenses par compte", rows: data.expenses.byAccount.slice(0, 12).map((a) => ({ label: `${a.code} ${a.label}`, value: a.amount, display: fmt(a.amount) })) });
  b.push({
    type: "table", title: `Liste des dépenses (${data.expenses.list.length})`, headers: ["Date", "Pièce", "Libellé", "Compte", "Agence", "Montant"],
    numericCols: [5], widths: [11, 13, 32, 22, 9, 13],
    rows: data.expenses.list.slice(0, 300).map((e) => [dateFr(e.date), e.reference ?? "—", e.label, `${e.account} ${e.accountLabel}`, e.agency, fmt(e.amount)]),
  });

  // 6. Brouillard de caisse
  b.push({ type: "pagebreak" });
  h("Brouillard de caisse", `Entrées ${money(data.cash.totals.in)} · sorties ${money(data.cash.totals.out)} · ${data.cash.sessions.length} session(s)`);
  if (data.cash.days.length) {
    b.push({
      type: "columns", title: "Entrées et sorties de caisse par jour", labels: data.cash.days.map((d) => dm(d.day)),
      series: [{ name: "Entrées", color: "#059669", values: data.cash.days.map((d) => d.in) }, { name: "Sorties", color: "#EF4444", values: data.cash.days.map((d) => d.out) }],
      line: { name: "Net", color: "#1565D8", values: data.cash.days.map((d) => d.net) },
    });
  }
  const cd: (string | number)[][] = data.cash.days.map((d) => [dateFr(d.day), String(d.count), fmt(d.in), fmt(d.out), fmt(d.net)]);
  cd.push(["TOTAL", String(data.cash.days.reduce((a, d) => a + d.count, 0)), fmt(data.cash.totals.in), fmt(data.cash.totals.out), fmt(data.cash.totals.in - data.cash.totals.out)]);
  b.push({ type: "table", title: "Récapitulatif journalier", headers: ["Jour", "Opérations", "Entrées", "Sorties", "Net"], numericCols: [1, 2, 3, 4], rows: cd, rowStyles: withTotal(cd) });
  b.push({
    type: "table", title: `Détail chronologique (${data.cash.book.length} mouvement(s))`, headers: ["Date", "Caisse", "Libellé", "Pièce", "Opérateur", "Entrée", "Sortie", "Solde"],
    numericCols: [5, 6, 7], widths: [13, 10, 22, 11, 12, 11, 10, 11],
    rows: data.cash.book.slice(0, 300).map((m) => [`${dateFr(m.at)} ${m.at.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`, m.register, m.label, m.reference ?? "—", m.by, m.in ? fmt(m.in) : "", m.out ? fmt(m.out) : "", fmt(m.balance)]),
  });

  // 7. Stock
  h("Alertes de stock", `Stock valorisé ${money(x.stock.value)} · ${x.stock.outOfStock.length} rupture(s) · ${x.stock.belowMin.length} sous le minimum · ${x.stock.dormantCount} dormant(s)`);
  b.push({
    type: "table", title: "Ruptures et articles sous le seuil minimum", headers: ["Article", "Agence", "Stock", "Minimum"], numericCols: [2, 3], widths: [52, 20, 14, 14],
    rows: [...x.stock.outOfStock.map((a) => [`${a.sku} — ${a.name}`, "Rupture", String(a.qty), "—"]), ...x.stock.belowMin.map((a) => [`${a.sku} — ${a.name}`, a.agency, String(a.qty), String(a.min)])],
  });
  b.push({
    type: "table", title: "Articles dormants (90 jours sans sortie)", subtitle: `Valeur immobilisée ${money(x.stock.dormantValue)}`, headers: ["Article", "Quantité", "Valeur"], numericCols: [1, 2], widths: [60, 18, 22],
    rows: x.stock.dormant.map((a) => [`${a.sku} — ${a.name}`, String(a.qty), fmt(a.value)]),
  });

  // 8. Crédits et échéancier
  b.push({ type: "pagebreak" });
  h("Crédits clients, dettes fournisseurs et échéancier", `Créances ${money(data.credits.customerTotal)} · dettes ${money(data.credits.supplierTotal)}`);
  const keys = ["overdue", "d7", "d30", "d60", "later"] as const;
  const inf = keys.map((k) => x.schedule.inflows[k]), out = keys.map((k) => x.schedule.outflows[k]);
  const labs = ["Déjà échu", "7 jours", "8-30 jours", "31-60 jours", "+60 jours"];
  b.push({
    type: "columns", title: "Échéancier prévisionnel de trésorerie", subtitle: "Factures clients et fournisseurs non soldées, selon leur échéance",
    labels: labs, series: [{ name: "Encaissements attendus", color: "#059669", values: inf }, { name: "Décaissements à prévoir", color: "#EF4444", values: out }],
    line: { name: "Solde prévisionnel", color: "#1565D8", values: inf.map((v, i) => v - out[i]) },
  });
  b.push({
    type: "table", title: "Échéancier", headers: ["Échéance", "Encaissements", "Décaissements", "Solde"], numericCols: [1, 2, 3],
    rows: labs.map((l, i) => [l, fmt(inf[i]), fmt(out[i]), fmt(inf[i] - out[i])]),
  });
  const cr: (string | number)[][] = data.credits.customers.map((c) => [c.name + (c.overLimit ? " (plafond dépassé)" : ""), String(c.count), fmt(c.aging.current), fmt(c.aging.d30), fmt(c.aging.d60), fmt(c.aging.d90), fmt(c.aging.over90), fmt(c.due)]);
  const ag = data.credits.aging;
  cr.push(["TOTAL", String(data.credits.customers.reduce((a, c) => a + c.count, 0)), fmt(ag.current), fmt(ag.d30), fmt(ag.d60), fmt(ag.d90), fmt(ag.over90), fmt(data.credits.customerTotal)]);
  b.push({
    type: "table", title: "Balance âgée des crédits clients", headers: ["Client", "Fact.", "Non échu", "1-30 j", "31-60 j", "61-90 j", "+90 j", "Total dû"],
    numericCols: [1, 2, 3, 4, 5, 6, 7], widths: [26, 6, 11, 10, 10, 10, 11, 12], rows: cr, rowStyles: withTotal(cr),
  });
  const sp: (string | number)[][] = data.credits.suppliers.map((y) => [y.name, String(y.count), fmt(y.overdue), fmt(y.due)]);
  sp.push(["TOTAL", String(data.credits.suppliers.reduce((a, y) => a + y.count, 0)), fmt(data.credits.suppliers.reduce((a, y) => a + y.overdue, 0)), fmt(data.credits.supplierTotal)]);
  b.push({ type: "table", title: "Dettes fournisseurs", headers: ["Fournisseur", "Factures", "Échu", "Total dû"], numericCols: [1, 2, 3], widths: [52, 12, 18, 18], rows: sp, rowStyles: withTotal(sp) });
  b.push({ type: "bars", title: "Achats par fournisseur (TTC)", rows: x.topSuppliers.map((y) => ({ label: y.name, value: y.ttc, display: fmt(y.ttc) })) });

  // 9. Registres
  b.push({ type: "pagebreak" });
  h("Registres des ventes, des achats et de la TVA");
  const rs: (string | number)[][] = data.registers.sales.slice(0, 400).map((r) => [dateFr(r.date), r.reference + (r.credit ? " (avoir)" : ""), r.customer, r.agency, r.method, fmt(r.ht), fmt(r.tva), fmt(r.ttc), r.rest ? fmt(r.rest) : ""]);
  const st = data.registers.salesTotals;
  rs.push(["TOTAUX", "", "", "", "", fmt(st.ht), fmt(st.tva), fmt(st.ttc), fmt(st.rest)]);
  b.push({
    type: "table", title: `Registre des ventes (${data.registers.sales.length} pièce(s))`, headers: ["Date", "N° pièce", "Client", "Agence", "Règlement", "HT", "TVA", "TTC", "Reste dû"],
    numericCols: [5, 6, 7, 8], widths: [9, 13, 18, 7, 10, 11, 9, 12, 11], rows: rs, rowStyles: withTotal(rs),
  });
  const ra: (string | number)[][] = data.registers.purchases.slice(0, 400).map((r) => [dateFr(r.date), r.reference, r.supplier, r.due ? dateFr(r.due) : "—", fmt(r.ttc), fmt(r.paid), r.rest ? fmt(r.rest) : ""]);
  const pt = data.registers.purchaseTotals;
  ra.push(["TOTAUX", "", "", "", fmt(pt.ttc), fmt(pt.paid), fmt(pt.rest)]);
  b.push({
    type: "table", title: `Registre des achats (${data.registers.purchases.length} facture(s))`, headers: ["Date", "N° facture", "Fournisseur", "Échéance", "TTC", "Payé", "Reste dû"],
    numericCols: [4, 5, 6], widths: [11, 15, 26, 11, 13, 12, 12], rows: ra, rowStyles: withTotal(ra),
  });
  const vat = data.registers.vat;
  b.push({
    type: "table", title: "Registre TVA", headers: ["Rubrique", "Montant"], numericCols: [1], widths: [70, 30],
    rows: [["TVA collectée (443) — factures − avoirs", fmt(vat.collected)], ["TVA déductible (445)", fmt(vat.deductible)], [vat.due >= 0 ? "TVA à reverser" : "Crédit de TVA", fmt(Math.abs(vat.due))]],
    rowStyles: ["normal", "normal", "total"],
  });

  if (canViewPerformance(ctx)) {
    const local = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const { scores, products } = await repScoreboard(ctx.companyId, agencyIds, local(period.from), local(new Date(period.to.getTime() - 1)), local(new Date()));
    if (scores.length) {
      b.push({
        type: "table", title: "Objectifs des vendeuses", headers: ["Vendeuse", "Ventes HT", "Objectif", "Taux", "Jours atteints", "Produits atteints"],
        numericCols: [1, 2, 3, 4, 5], widths: [28, 16, 16, 12, 14, 14],
        rows: scores.map((r) => [r.name, fmt(r.ca), fmt(r.target), pct(r.pct), r.days ? `${r.daysReached} / ${r.days}` : "—", r.products ? `${r.productsReached} / ${r.products}` : "—"]),
      });
    }
    if (products.length) {
      b.push({
        type: "table", title: "Objectifs par produit", headers: ["Vendeuse", "Produit", "Période", "Objectif", "Vendu", "Taux", "Statut"],
        numericCols: [3, 4, 5], widths: [18, 26, 20, 9, 9, 8, 12],
        rows: products.map((r) => [r.repName, r.label, `${dateFr(r.from)} → ${dateFr(r.to)}`, r.target.toLocaleString("fr-FR"), r.sold.toLocaleString("fr-FR"), pct(r.pct), r.status]),
      });
    }
  }

  const buffer = await generateExecutiveReportPdf({
    company: {
      name: company.name, legalForm: company.legalForm, taxId: company.taxId, rccm: company.rccm,
      address: company.address, phone: company.phone, email: company.email, logoUrl: company.logoUrl,
    },
    title: "JOURNAL DE GESTION",
    subtitle: "Statistiques ventes, achats, dépenses, caisse, crédits et registres",
    badge: period.label.toUpperCase(),
    editedBy: ctx.dbUser?.name ?? null,
    confidential: true,
    meta: [
      ["Période", period.label],
      ["Périmètre", agencyLabel],
      ["Devise", company.currency ?? "XOF (FCFA)"],
      ["Référentiel", "SYSCOHADA révisé"],
    ],
    kpis,
    blocks: b,
    signatures: ["Le Comptable", "Le Directeur général"],
  });

  const filename = `journal-gestion-${period.key}-${period.from.toISOString().slice(0, 10)}`;
  return pdfResponse(buffer, `inline; filename="${filename}.pdf"`);
}
