import { pdfResponse } from "@/lib/pdf/pdf-response";
import { NextResponse } from "next/server";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { canAccessDirection } from "@/lib/direction";
import { amount, dateFr } from "@/lib/format";
import { generateExecutiveReportPdf, type ReportBlock, type ReportKpi, type ReportRowStyle } from "@/lib/pdf/report-pdf";
import { buildDirectionReport, sigTable } from "@/lib/reports/direction-report";

/**
 * Rapport de gestion de la Direction générale (PDF), entièrement calculé
 * côté serveur sur le périmètre autorisé de l'utilisateur.
 *   GET /api/rapports/direction?periode=month|quarter|year|all[&agence=<id>]
 */
export async function GET(request: Request) {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return NextResponse.json({ error: "Non authentifié." }, { status: 401 });
  if (!canAccessDirection(ctx)) return NextResponse.json({ error: "Rapport réservé aux profils de direction." }, { status: 403 });
  const companyId = ctx.companyId;

  const url = new URL(request.url);
  const periodKey = url.searchParams.get("periode") ?? "month";
  const agencyIds = scopeAgencyIds(ctx);
  const agencyParam = url.searchParams.get("agence");
  const agencyFilter = agencyParam && agencyIds.includes(agencyParam) ? agencyParam : null;
  const inline = url.searchParams.get("inline") === "1";

  const [company, filterAgency, r] = await Promise.all([
    prisma.company.findUnique({ where: { id: companyId } }),
    agencyFilter ? prisma.agency.findUnique({ where: { id: agencyFilter }, select: { code: true, name: true } }) : Promise.resolve(null),
    buildDirectionReport(companyId, agencyIds, { period: periodKey, agencyFilter, consolidated: ctx.profile.scope === "all" }),
  ]);
  if (!company) return NextResponse.json({ error: "Société introuvable." }, { status: 404 });

  const k = r.synth.kpis;
  const v = r.synth.variations;
  const money = (n: number) => `${amount(Math.round(n))} FCFA`;
  const fmt = (n: number) => amount(Math.round(n));
  const evo = (x: number | null) => (x == null ? "—" : `${x > 0 ? "+" : ""}${x.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %`);
  const scopeLabel = filterAgency ? `${filterAgency.code} — ${filterAgency.name}` : `${agencyIds.length} agence(s) autorisée(s)`;
  const periodLabel = periodKey === "all"
    ? "Depuis l'origine"
    : `Du ${dateFr(r.period.from)} au ${dateFr(new Date(Math.min(r.period.to.getTime() - 86_400_000, Date.now())))}`;

  const kpis: ReportKpi[] = [
    { label: "Chiffre d'affaires HT", value: money(k.ca), sub: v.ca == null ? `${k.caCount} facture(s)` : `${evo(v.ca)} vs période préc.`, tone: v.ca == null ? "neutral" : v.ca >= 0 ? "up" : "down" },
    { label: "Marge commerciale", value: money(k.marge), sub: k.margeRate == null ? "—" : `Taux ${k.margeRate.toLocaleString("fr-FR")} % · ${evo(v.marge)}`, tone: v.marge == null ? "neutral" : v.marge >= 0 ? "up" : "down" },
    { label: "Excédent brut d'exploitation", value: money(r.sig.ebe), sub: "Comptabilité SYSCOHADA", tone: r.sig.ebe >= 0 ? "up" : "down" },
    { label: "Résultat net comptable", value: money(r.sig.resultatNet), sub: r.sig.resultatNet >= 0 ? "Bénéfice de la période" : "Perte de la période", tone: r.sig.resultatNet >= 0 ? "up" : "down" },
    { label: "Disponibilités", value: money(r.treasury.forecast.current), sub: "Banques + caisses ouvertes" },
    { label: "Trésorerie projetée 30 j", value: money(r.treasury.forecast.projected), tone: r.treasury.forecast.projected < 0 ? "alert" : "neutral", sub: r.treasury.forecast.projected < 0 ? "Besoin de financement" : "Après échéances" },
    { label: "Créances clients", value: money(k.receivable), sub: `${r.aged.creditExceeded.length} dépassement(s) de plafond`, tone: r.aged.creditExceeded.length ? "alert" : "neutral" },
    { label: "Dettes fournisseurs", value: money(k.payable), sub: `Stock valorisé ${fmt(r.stocks.totalValue)}` },
  ];

  const blocks: ReportBlock[] = [];

  // 1. Synthèse
  blocks.push({ type: "heading", number: "1", title: "Synthèse et analyse de la période", subtitle: "Constats établis automatiquement à partir des données validées du périmètre." });
  for (const c of r.commentary) blocks.push({ type: "callout", tone: c.tone, title: c.title, body: c.body });

  // 2. Activité commerciale
  blocks.push({ type: "pagebreak" });
  blocks.push({ type: "heading", number: "2", title: "Activité commerciale", subtitle: "Chiffre d'affaires HT net des avoirs · marge = CA HT − coût d'achat (CMUP) des quantités vendues." });
  blocks.push({
    type: "bars", title: "Chiffre d'affaires HT par agence", subtitle: r.period.label,
    rows: r.synth.byAgency.map((a) => ({ label: `${a.code} — ${a.name}`, value: a.ca, display: fmt(a.ca) })),
  });
  blocks.push({
    type: "table", title: "Évolution sur 6 mois", subtitle: "Montants HT en millions de FCFA — ventes nettes des avoirs, achats nets des retours (comptes 60x)",
    headers: ["Mois", "Ventes HT", "Achats HT", "Écart"], numericCols: [1, 2, 3], widths: [40, 20, 20, 20],
    rows: r.sup.monthlySeries.map((m) => [m.label, m.ventes.toLocaleString("fr-FR"), m.achats.toLocaleString("fr-FR"), (Math.round((m.ventes - m.achats) * 10) / 10).toLocaleString("fr-FR")]),
  });
  blocks.push({
    type: "table", title: "Articles les plus vendus", subtitle: r.period.label,
    headers: ["Article", "Quantité nette", "CA HT", "Marge", "Taux"], numericCols: [1, 2, 3, 4], widths: [46, 13, 15, 15, 11],
    rows: r.sup.topItems.map((t) => [t.name, t.quantity.toLocaleString("fr-FR"), fmt(t.total), fmt(t.marge), t.total > 0 ? `${Math.round((t.marge / t.total) * 1000) / 10} %` : "—"]),
  });

  // 3. Compte de résultat
  const sig = sigTable(r.sig, r.sigPrev);
  blocks.push({ type: "heading", number: "3", title: "Compte de résultat synthétique", subtitle: `Soldes intermédiaires de gestion SYSCOHADA révisé — ${r.period.label} comparé à : ${r.prev.label}.` });
  blocks.push({
    type: "table", title: "Soldes intermédiaires de gestion",
    subtitle: "Montants en FCFA issus des écritures comptables validées (classes 6, 7 et 8)",
    headers: ["Rubrique", "Période", "Période précédente", "Variation"], numericCols: [1, 2, 3], widths: [46, 19, 19, 16],
    rows: sig.map((s) => [s.label, fmt(s.n), fmt(s.p), evo(s.evo)]),
    rowStyles: sig.map((s) => s.style),
    footnote: "Les ventes non encore comptabilisées (brouillons) sont exclues. Le résultat net est égal au solde exact des classes 6 à 8.",
  });

  // 4. Réseau d'agences
  blocks.push({ type: "pagebreak" });
  blocks.push({ type: "heading", number: "4", title: "Performance du réseau d'agences" });
  const margeOf = new Map(r.synth.byAgency.map((a) => [a.agencyId, a.marge]));
  const agRows: (string | number)[][] = r.agencies.map((a) => {
    const m = margeOf.get(a.id) ?? 0;
    return [`${a.code} — ${a.name}`, String(a.invoices), fmt(a.ca), fmt(m), a.ca > 0 ? `${Math.round((m / a.ca) * 1000) / 10} %` : "—", fmt(a.stockValue), fmt(a.receivable), fmt(a.cash)];
  });
  const sumA = (sel: (a: (typeof r.agencies)[number]) => number) => r.agencies.reduce((s, a) => s + sel(a), 0);
  const totalMarge = r.agencies.reduce((s, a) => s + (margeOf.get(a.id) ?? 0), 0);
  agRows.push(["TOTAL RÉSEAU", String(sumA((a) => a.invoices)), fmt(sumA((a) => a.ca)), fmt(totalMarge), sumA((a) => a.ca) > 0 ? `${Math.round((totalMarge / sumA((a) => a.ca)) * 1000) / 10} %` : "—", fmt(sumA((a) => a.stockValue)), fmt(sumA((a) => a.receivable)), fmt(sumA((a) => a.cash))]);
  blocks.push({
    type: "table", title: "Tableau de bord par agence", subtitle: `${r.period.label} · montants en FCFA`,
    headers: ["Agence", "Factures", "CA HT", "Marge", "Taux", "Stock valorisé", "Créances", "Caisse"],
    numericCols: [1, 2, 3, 4, 5, 6, 7], widths: [24, 8, 12, 12, 8, 12, 12, 12],
    rows: agRows, rowStyles: [...agRows.slice(0, -1).map((): ReportRowStyle => "normal"), "total"],
  });

  // 5. Trésorerie
  blocks.push({ type: "heading", number: "5", title: "Trésorerie et prévisions à 30 jours" });
  const tr = r.treasury;
  const bankRows: (string | number)[][] = tr.bankAccounts.map((b) => [b.name, b.bank ?? "—", b.agency, fmt(b.balance)]);
  for (const c of tr.cashSessions) bankRows.push([`Caisse ${c.register}`, "Session ouverte", c.agency, fmt(c.theoretical)]);
  bankRows.push(["TOTAL DISPONIBILITÉS", "", "", fmt(tr.forecast.current)]);
  blocks.push({
    type: "table", title: "Disponibilités", headers: ["Compte", "Établissement", "Agence", "Solde (FCFA)"], numericCols: [3], widths: [32, 24, 26, 18],
    rows: bankRows, rowStyles: [...bankRows.slice(0, -1).map((): ReportRowStyle => "normal"), "total"],
  });
  blocks.push({
    type: "table", title: "Prévision de trésorerie", headers: ["Composante", "Montant (FCFA)"], numericCols: [1],
    rows: [["Disponibilités actuelles", fmt(tr.forecast.current)], ["+ Encaissements clients attendus (30 j)", fmt(tr.forecast.expectedIn)], ["− Décaissements fournisseurs attendus (30 j)", fmt(tr.forecast.expectedOut)], ["Trésorerie projetée", fmt(tr.forecast.projected)]],
    rowStyles: ["normal", "normal", "normal", "total"],
  });
  const dues = [
    ...tr.dueClients.map((d) => ({ sens: "Encaissement", ref: d.ref, tiers: d.customer, agency: d.agency, due: d.due, amount: d.remaining })),
    ...tr.dueSuppliers.map((d) => ({ sens: "Décaissement", ref: d.ref, tiers: d.supplier, agency: d.agency, due: d.due, amount: -d.remaining })),
  ].sort((a, b) => a.due.getTime() - b.due.getTime()).slice(0, 20);
  blocks.push({
    type: "table", title: "Échéancier (échu et 30 prochains jours)", headers: ["Échéance", "Sens", "Pièce", "Tiers", "Agence", "Montant (FCFA)"],
    numericCols: [5], widths: [12, 14, 15, 33, 10, 16],
    rows: dues.map((d) => [dateFr(d.due), d.sens, d.ref, d.tiers, d.agency, `${d.amount < 0 ? "−" : "+"}${fmt(Math.abs(d.amount))}`]),
  });

  // 6. Créances et dettes
  blocks.push({ type: "pagebreak" });
  blocks.push({ type: "heading", number: "6", title: "Créances clients et dettes fournisseurs", subtitle: "Balance âgée — montants TTC restant dus (comptes 411 / 401)." });
  const ag = r.aged;
  const agingRows: (string | number)[][] = ag.clientAging.map((c, i) => [c.bucket, fmt(c.amount), `${c.share} %`, fmt(ag.supplierAging[i]?.amount ?? 0), `${ag.supplierAging[i]?.share ?? 0} %`]);
  agingRows.push(["TOTAL", fmt(ag.totals.clients), "100 %", fmt(ag.totals.suppliers), "100 %"]);
  blocks.push({
    type: "table", title: "Balance âgée", headers: ["Ancienneté", "Clients", "Part", "Fournisseurs", "Part"], numericCols: [1, 2, 3, 4], widths: [28, 20, 12, 20, 12],
    rows: agingRows, rowStyles: [...agingRows.slice(0, -1).map((): ReportRowStyle => "normal"), "total"],
  });
  blocks.push({
    type: "table", title: "Principaux encours", headers: ["Nature", "Pièce", "Tiers", "Agence", "Échéance", "Retard", "Reste dû (FCFA)"],
    numericCols: [5, 6], widths: [12, 14, 28, 9, 12, 9, 16],
    rows: ag.topDebts.slice(0, 15).map((d) => [d.kind === "client" ? "Client" : "Fournisseur", d.ref, d.name, d.agency, d.due ? dateFr(d.due) : "—", d.daysLate ? `${d.daysLate} j` : "—", fmt(d.remaining)]),
  });
  if (ag.creditExceeded.length) {
    blocks.push({
      type: "table", title: "Clients au-delà de leur plafond de crédit", headers: ["Client", "Encours", "Plafond", "Dépassement"], numericCols: [1, 2, 3],
      rows: ag.creditExceeded.slice(0, 15).map((c) => [c.name, fmt(c.open), fmt(c.limit), fmt(c.open - c.limit)]),
    });
  }

  // 7. Stocks
  blocks.push({ type: "heading", number: "7", title: "Stocks", subtitle: "Valorisation au coût moyen unitaire pondéré (CMUP) — SYSCOHADA, art. 44 AUDCIF." });
  const st = r.stocks;
  const stRows: (string | number)[][] = st.byAgency.map((a) => [`${a.code} — ${a.name}`, a.qty.toLocaleString("fr-FR"), fmt(a.value)]);
  stRows.push(["TOTAL", st.byAgency.reduce((s, a) => s + a.qty, 0).toLocaleString("fr-FR"), fmt(st.totalValue)]);
  blocks.push({
    type: "table", title: "Stock par agence", headers: ["Agence", "Quantités", "Valeur (FCFA)"], numericCols: [1, 2], widths: [56, 20, 24],
    rows: stRows, rowStyles: [...stRows.slice(0, -1).map((): ReportRowStyle => "normal"), "total"],
  });
  blocks.push({
    type: "table", title: `Ruptures de stock (${st.ruptures.length})`, headers: ["Référence", "Article", "Agence"], widths: [20, 60, 20],
    rows: st.ruptures.slice(0, 20).map((x) => [x.sku, x.item, x.agency]),
  });
  blocks.push({
    type: "table", title: `Stock dormant — sans mouvement depuis 90 jours (${st.dormantCount})`, headers: ["Référence", "Article", "Agence", "Quantité", "Valeur", "Dernier mvt"],
    numericCols: [3, 4], widths: [14, 36, 10, 12, 14, 14],
    rows: st.dormant.map((x) => [x.sku, x.item, x.agency, x.qty.toLocaleString("fr-FR"), fmt(x.value), x.lastMove ? dateFr(x.lastMove) : "Jamais"]),
  });

  // 8. Alertes
  blocks.push({ type: "heading", number: "8", title: "Alertes de pilotage", subtitle: "Règles actives paramétrées dans Direction → Alertes." });
  if (r.alerts.length === 0) {
    blocks.push({ type: "callout", tone: "success", title: "Aucune alerte active", body: "Aucune règle d'alerte activée n'est déclenchée sur le périmètre." });
  } else {
    blocks.push({
      type: "table", title: "Alertes déclenchées", headers: ["Gravité", "Règle", "Constat"], widths: [12, 26, 62],
      rows: r.alerts.map((a) => [a.severity === "CRITICAL" ? "Critique" : a.severity === "WARNING" ? "Attention" : "Info", a.label, a.message]),
    });
  }

  const buffer = await generateExecutiveReportPdf({
    company: {
      name: company.name, legalForm: company.legalForm, taxId: company.taxId, rccm: company.rccm,
      address: company.address, phone: company.phone, email: company.email, logoUrl: company.logoUrl,
    },
    title: "RAPPORT DE GESTION",
    subtitle: "Direction générale — tableau de bord consolidé",
    badge: r.period.label.toUpperCase(),
    editedBy: ctx.dbUser?.name ?? null,
    confidential: true,
    meta: [
      ["Période", periodLabel],
      ["Comparaison", r.prev.label],
      ["Périmètre", scopeLabel],
      ["Devise", company.currency ?? "XOF (FCFA)"],
      ["Référentiel", "SYSCOHADA révisé"],
      ["Sources", "Ventes, achats, trésorerie, stocks, comptabilité"],
    ],
    kpis,
    blocks,
    signatures: ["Le Directeur administratif et financier", "Le Directeur général"],
  });

  const filename = `rapport-gestion-${periodKey}-${new Date().toISOString().slice(0, 10)}`;
  return pdfResponse(buffer, `${inline ? "inline" : "attachment"}; filename="${filename}.pdf"`);
}
