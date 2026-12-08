import Form from "next/form";
import Link from "next/link";
import { FileDown } from "lucide-react";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/session";
import { seesMargins } from "@/lib/classic-home";
import { managementStats, PERIOD_CHOICES, statsPeriod } from "@/lib/management-stats";
import { fcfa, dateFr } from "@/lib/format";
import { canViewPerformance } from "@/lib/direction";
import { repScoreboard } from "@/lib/sales-targets";
import { ObjectifsSection } from "./objectifs-section";
import { AreaChart, ColumnsChart, Donut, Gauge } from "@/components/stat-charts";

export const instant = false;

const SECTIONS = [
  ["synthese", "Synthèse"], ["graphiques", "Graphiques"], ["n1", "Comparaison N-1"], ["sig", "Soldes de gestion"], ["ratios", "Ratios & trésorerie"],
  ["evolution", "Évolution 12 mois"], ["journalier", "Ventes journalières"], ["categories", "Catégories"], ["depenses", "Dépenses"],
  ["brouillard", "Brouillard de caisse"], ["stock", "Alertes de stock"], ["credits", "Crédits"], ["echeancier", "Échéancier"],
  ["registre-ventes", "Registre des ventes"], ["registre-achats", "Registre des achats"], ["tva", "Registre TVA"], ["repartitions", "Répartitions"],
] as const;

const varTxt = (v: number | null) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v.toLocaleString("fr-FR")} %`);
const daysTxt = (v: number | null) => (v == null ? "—" : `${v.toLocaleString("fr-FR")} jours`);

const pctTxt = (v: number | null) => (v == null ? "—" : `${v.toLocaleString("fr-FR")} %`);
const dm = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`;
const time = (d: Date) => d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });

function Kpi({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "green" | "red" | "blue" }) {
  return (
    <article className={`st-kpi ${tone ?? ""}`}>
      <small>{label}</small>
      <b className="num">{value}</b>
      {sub && <em>{sub}</em>}
    </article>
  );
}

function Bar({ value, max, tone }: { value: number; max: number; tone: string }) {
  const w = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return <span className="st-bar"><i style={{ width: `${w}%`, background: tone }} /></span>;
}

export default async function StatistiquesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.companyId) redirect("/connexion");
  if (!(ctx.can("reports", "view") || ctx.can("accounting", "view"))) redirect("/espace");

  const params = await searchParams;
  const str = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
  const period = statsPeriod(str(params.periode), str(params.du), str(params.au));
  // Périmètre : toutes les agences autorisées de l'utilisateur (indépendant du
  // sélecteur du bandeau, qui ne sert que de valeur par défaut).
  const pool = ctx.agencyIds;
  const rawAgency = str(params.agence);
  const agencyFilter = rawAgency === "ALL" ? "ALL"
    : rawAgency && pool.includes(rawAgency) ? rawAgency
    : ctx.agency && pool.includes(ctx.agency.id) ? ctx.agency.id
    : "ALL";
  const agencyIds = agencyFilter === "ALL" ? pool : [agencyFilter];
  const agencyLabel = agencyFilter === "ALL"
    ? (pool.length > 1 ? `Toutes agences (${pool.length})` : ctx.agencies[0] ? `${ctx.agencies[0].code} — ${ctx.agencies[0].name}` : "Toutes agences")
    : (() => { const a = ctx.agencies.find((x) => x.id === agencyFilter); return a ? `${a.code} — ${a.name}` : "Agence"; })();
  const margins = seesMargins(ctx);

  let data: Awaited<ReturnType<typeof managementStats>> | null = null;
  let failure: string | null = null;
  try {
    data = await managementStats(ctx.companyId, agencyIds, period, { margins, allAgencies: agencyFilter === "ALL" && ctx.profile.scope === "all" });
  } catch (e) {
    console.error("[STATISTIQUES]", e);
    failure = "Les statistiques n'ont pas pu être calculées pour le moment. Réessayez dans quelques instants.";
  }

  // Atteinte des objectifs des vendeuses (réservé à la direction).
  const local = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const objectives = canViewPerformance(ctx)
    ? await repScoreboard(ctx.companyId, agencyIds, local(period.from), local(new Date(period.to.getTime() - 1)), local(new Date())).catch((e) => {
        console.error("[STATISTIQUES objectifs]", e);
        return null;
      })
    : null;

  const qs = (over: Record<string, string | null>) => {
    const p = new URLSearchParams();
    const base: Record<string, string | null> = {
      periode: period.key === "custom" ? null : period.key, agence: agencyFilter,
      du: period.key === "custom" ? str(params.du) : null, au: period.key === "custom" ? str(params.au) : null, ...over,
    };
    for (const [k, v] of Object.entries(base)) if (v) p.set(k, v);
    return `/statistiques?${p.toString()}`;
  };

  const s = data?.summary;
  const maxMonth = data ? Math.max(1, ...data.monthly.map((m) => Math.max(m.ventes, m.achats, m.depenses))) : 1;

  return (
    <div className="page-stack st-page" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <header className="page-head">
        <div>
          <span className="eyebrow">Journal de gestion · {period.label} · {agencyLabel}</span>
          <h1>Journal & statistiques</h1>
          <p>Rapport ventes / achats, dépenses, brouillard de caisse, crédits, registres et répartitions — données réelles de votre périmètre.</p>
        </div>
        <div className="st-no-print" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <a className="btn btn-primary btn-sm" data-no-busy href={qs({}).replace("/statistiques?", "/api/statistiques/pdf?")} target="_blank" rel="noopener">
            <FileDown size={14} /> Rapport PDF
          </a>
        </div>
      </header>

      {/* Filtres */}
      <section className="card st-filters st-no-print">
        <div className="st-filter-row">
          <span className="st-filter-label">Période</span>
          {PERIOD_CHOICES.map(([key, label]) => (
            <Link key={key} className={`btn btn-sm ${period.key === key ? "btn-primary" : "btn-secondary"}`} href={qs({ periode: key, du: null, au: null })}>{label}</Link>
          ))}
        </div>
        {pool.length > 1 && (
          <div className="st-filter-row">
            <span className="st-filter-label">Agence</span>
            <Link className={`btn btn-sm ${agencyFilter === "ALL" ? "btn-primary" : "btn-secondary"}`} href={qs({ agence: "ALL" })}>Toutes agences</Link>
            {ctx.agencies.map((a) => (
              <Link key={a.id} className={`btn btn-sm ${agencyFilter === a.id ? "btn-primary" : "btn-secondary"}`} href={qs({ agence: a.id })} title={a.name}>{a.code} — {a.name}</Link>
            ))}
          </div>
        )}
        <Form action="/statistiques" className="st-filter-row">
          <span className="st-filter-label">Dates libres</span>
          <input type="hidden" name="agence" value={agencyFilter} />
          <label className="st-date">Du <input type="date" name="du" defaultValue={str(params.du) ?? ""} required /></label>
          <label className="st-date">au <input type="date" name="au" defaultValue={str(params.au) ?? ""} required /></label>
          <button className="btn btn-sm btn-primary" type="submit">Appliquer</button>
          {period.key === "custom" && <Link className="btn btn-sm btn-secondary" href={qs({ du: null, au: null, periode: "month" })}>Effacer les dates</Link>}
        </Form>
        <p className="st-filter-current">Affichage : <b>{period.label}</b> · <b>{agencyLabel}</b></p>
      </section>

      <nav className="st-nav st-no-print" aria-label="Sections">
        {objectives && <a href="#objectifs">Objectifs vendeuses</a>}
        {SECTIONS.map(([id, label]) => <a key={id} href={`#${id}`}>{label}</a>)}
      </nav>

      {objectives && <ObjectifsSection {...objectives} />}

      {failure && <div className="card" style={{ padding: 16, borderLeft: "3px solid #d98c00" }}>{failure}</div>}

      {data && s && (
        <>
          {/* ── Synthèse ── */}
          <section id="synthese" className="card st-section">
            <h2>Synthèse de la période</h2>
            <div className="st-kpis">
              <Kpi label="Chiffre d'affaires HT (net des avoirs)" value={fcfa(s.caHt)} sub={`${s.invoiceCount} facture(s) · ${s.creditNoteCount} avoir(s)`} tone="blue" />
              <Kpi label="Achats HT" value={fcfa(s.purchasesHt)} sub="comptes 60 (hors variations de stock)" />
              <Kpi label="Rapport achats / ventes" value={pctTxt(s.purchaseToSalesRatio)}
                sub={s.salesToPurchasesCoverage != null ? `1 FCFA d'achat pour ${s.salesToPurchasesCoverage.toLocaleString("fr-FR")} FCFA de ventes` : "aucun achat sur la période"}
                tone={s.purchaseToSalesRatio != null && s.purchaseToSalesRatio > 100 ? "red" : "green"} />
              {s.marge != null && <Kpi label="Marge commerciale" value={fcfa(s.marge)} sub={`taux de marque ${pctTxt(s.margeRate)}`} tone="green" />}
              <Kpi label="Dépenses (charges hors achats)" value={fcfa(s.expensesTotal)} sub={`${pctTxt(s.expensesToSalesRatio)} du CA`} tone="red" />
              <Kpi label="Solde de gestion simplifié" value={fcfa(s.operatingBalance)} sub="CA − achats − dépenses" tone={s.operatingBalance >= 0 ? "green" : "red"} />
              <Kpi label="Panier moyen" value={fcfa(s.avgBasket)} sub="HT par facture" />
              <Kpi label="Encaissements clients" value={fcfa(s.collected)} sub={`taux d'encaissement ${pctTxt(s.collectionRate)}`} tone="green" />
              <Kpi label="Règlements fournisseurs" value={fcfa(s.supplierPaid)} />
              <Kpi label="Flux net de trésorerie" value={fcfa(s.netCashFlow)} sub="encaissements − règlements" tone={s.netCashFlow >= 0 ? "green" : "red"} />
              <Kpi label="Total crédits clients" value={fcfa(data.credits.customerTotal)} sub={`${data.credits.customers.length} client(s) débiteur(s)`} tone="red" />
              <Kpi label="Total dettes fournisseurs" value={fcfa(data.credits.supplierTotal)} sub={`${data.credits.suppliers.length} fournisseur(s)`} />
            </div>
          </section>


          {/* ── Tableau de bord graphique ── */}
          <section id="graphiques" className="card st-section">
            <h2>Tableau de bord graphique</h2>
            <p className="st-sub">Vue d&apos;ensemble de la période en graphiques. Survolez un graphique pour voir le montant exact.</p>
            <div className="stc-gauges">
              <Gauge label="Taux d'encaissement" value={s.collectionRate} sub="encaissé ÷ facturé TTC" />
              <Gauge label="Achats / ventes" value={s.purchaseToSalesRatio} good="low" sub="poids des achats dans le CA" />
              <Gauge label="Dépenses / CA" value={s.expensesToSalesRatio} good="low" sub="charges hors achats" />
              {s.margeRate != null && <Gauge label="Taux de marque" value={s.margeRate} sub="marge ÷ CA HT" />}
            </div>
            <h3>Ventes, achats et dépenses sur 12 mois</h3>
            <ColumnsChart id="g12" labels={data.monthly.map((m) => m.label)}
              series={[{ name: "Ventes HT", color: "#1565D8", values: data.monthly.map((m) => m.ventes) },
                { name: "Achats HT", color: "#F59E0B", values: data.monthly.map((m) => m.achats) },
                { name: "Dépenses", color: "#EF4444", values: data.monthly.map((m) => m.depenses) }]}
              line={{ name: "Solde", color: "#059669", values: data.monthly.map((m) => m.solde) }} />
            <div className="stc-donuts">
              <Donut title="Ventes par catégorie" rows={data.byCategory.map((c) => ({ label: c.name, value: c.ca }))} />
              <Donut title="Dépenses par nature" rows={data.expenses.groups.map((g) => ({ label: `${g.code} ${g.label}`, value: g.amount }))} />
              <Donut title="Encaissements par mode" rows={data.breakdown.paymentMethods.map((m) => ({ label: m.method, value: m.amount }))} />
              <Donut title="Crédits clients par ancienneté" rows={[
                { label: "Non échu", value: data.credits.aging.current }, { label: "1-30 jours", value: data.credits.aging.d30 },
                { label: "31-60 jours", value: data.credits.aging.d60 }, { label: "61-90 jours", value: data.credits.aging.d90 },
                { label: "+90 jours", value: data.credits.aging.over90 }]} />
              {data.breakdown.byAgency.length > 1 && <Donut title="Chiffre d'affaires par agence" rows={data.breakdown.byAgency.map((a) => ({ label: `${a.code} — ${a.name}`, value: a.ca }))} />}
              <Donut title="Meilleurs clients" rows={data.breakdown.topCustomers.map((c) => ({ label: c.name, value: c.ca }))} />
            </div>
          </section>

          {/* ── Comparaison N-1 ── */}
          <section id="n1" className="card st-section">
            <h2>Comparaison avec l&apos;année précédente (N-1)</h2>
            <p className="st-sub">{data.extras.comparison.label}.</p>
            <table className="tbl">
              <thead><tr><th>Indicateur</th><th className="num">Période actuelle</th><th className="num">Même période N-1</th><th className="num">Évolution</th></tr></thead>
              <tbody>
                {data.extras.comparison.rows.map((r) => (
                  <tr key={r.label}>
                    <td className="cell-strong">{r.label}</td>
                    <td className="num">{r.label === "Nombre de factures" ? r.current : fcfa(r.current)}</td>
                    <td className="num">{r.label === "Nombre de factures" ? r.previous : fcfa(r.previous)}</td>
                    <td className="num cell-strong" style={{ color: r.variation == null ? undefined : (r.variation >= 0) !== r.label.startsWith("D") && !r.label.startsWith("Achats") ? "var(--green)" : "var(--red)" }}>{varTxt(r.variation)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          {/* ── SIG ── */}
          <section id="sig" className="card st-section">
            <h2>Soldes intermédiaires de gestion</h2>
            <p className="st-sub">Cascade simplifiée selon le SYSCOHADA révisé, calculée à partir des ventes et des charges comptabilisées.</p>
            <ColumnsChart id="gsig" height={200} labels={data.extras.sig.map((g) => g.label.replace(/\s*\(.*\)$/, ""))}
              series={[{ name: "Montant", color: "#0E9384", values: data.extras.sig.map((g) => g.value) }]} />
            <div className="st-sig">
              {data.extras.sig.map((g, i) => (
                <div key={g.label} className={`st-sig-row ${g.value < 0 ? "neg" : ""}`} style={{ ["--i" as string]: i }}>
                  <span><b>{g.label}</b><small>{g.note}</small></span>
                  <strong className="num">{fcfa(g.value)}</strong>
                </div>
              ))}
            </div>
          </section>

          {/* ── Ratios ── */}
          <section id="ratios" className="card st-section">
            <h2>Ratios de gestion et trésorerie</h2>
            <p className="st-sub">Calculés sur {data.extras.ratios.days} jour(s) d&apos;activité de la période.</p>
            <div className="st-kpis">
              <Kpi label="Délai moyen d'encaissement clients (DSO)" value={daysTxt(data.extras.ratios.dso)} sub="créances ÷ ventes TTC × jours" tone={data.extras.ratios.dso != null && data.extras.ratios.dso > 60 ? "red" : "green"} />
              <Kpi label="Délai moyen de paiement fournisseurs (DPO)" value={daysTxt(data.extras.ratios.dpo)} sub="dettes ÷ achats TTC × jours" />
              <Kpi label="Rotation des stocks (DIO)" value={daysTxt(data.extras.ratios.dio)} sub="stock ÷ coût des ventes × jours" />
              <Kpi label="Cycle de conversion de trésorerie" value={daysTxt(data.extras.ratios.cashCycle)} sub="DIO + DSO − DPO" tone="blue" />
              <Kpi label="Besoin en fonds de roulement (BFR)" value={fcfa(data.extras.ratios.bfr)} sub={data.extras.ratios.bfrDays != null ? `${data.extras.ratios.bfrDays} jours de CA` : "stock + créances − dettes"} />
              <Kpi label="Stock valorisé" value={fcfa(data.extras.ratios.stockValue)} sub="au prix d'achat" />
              <Kpi label="Seuil de rentabilité" value={data.extras.ratios.breakEven != null ? fcfa(data.extras.ratios.breakEven) : "—"}
                sub={data.extras.ratios.breakEvenReached == null ? "marge insuffisante pour le calcul" : data.extras.ratios.breakEvenReached ? `atteint — marge de sécurité ${fcfa(data.extras.ratios.safetyMargin ?? 0)}` : `non atteint — manque ${fcfa(Math.abs(data.extras.ratios.safetyMargin ?? 0))}`}
                tone={data.extras.ratios.breakEvenReached ? "green" : "red"} />
              <Kpi label="Trésorerie bancaire" value={fcfa(data.extras.ratios.bankTotal)}
                sub={data.extras.ratios.monthsOfCharges != null ? `${data.extras.ratios.monthsOfCharges.toLocaleString("fr-FR")} mois de charges couverts` : `${data.extras.ratios.banks.length} compte(s)`}
                tone={data.extras.ratios.monthsOfCharges != null && data.extras.ratios.monthsOfCharges < 2 ? "red" : "green"} />
            </div>
          </section>

          {/* ── Évolution ── */}
          <section id="evolution" className="card st-section">
            <h2>Ventes, achats et dépenses — 12 derniers mois</h2>
            <ColumnsChart id="gevo" labels={data.monthly.map((m) => m.label)}
              series={[{ name: "Ventes HT", color: "#1565D8", values: data.monthly.map((m) => m.ventes) }, { name: "Achats HT", color: "#F59E0B", values: data.monthly.map((m) => m.achats) }]}
              line={{ name: "Dépenses", color: "#EF4444", values: data.monthly.map((m) => m.depenses) }} />
            <div className="st-legend"><span className="v">Ventes HT</span><span className="a">Achats HT</span><span className="d">Dépenses</span></div>
            <div className="table-wrap">
              <table className="tbl">
                <thead><tr><th>Mois</th><th style={{ width: "28%" }}>Comparaison</th><th className="num">Ventes HT</th><th className="num">Achats HT</th><th className="num">Achats / ventes</th><th className="num">Dépenses</th><th className="num">Solde</th></tr></thead>
                <tbody>
                  {data.monthly.map((m) => (
                    <tr key={m.key}>
                      <td className="cell-strong">{m.label}</td>
                      <td>
                        <Bar value={m.ventes} max={maxMonth} tone="#1e8fff" />
                        <Bar value={m.achats} max={maxMonth} tone="#f59e0b" />
                        <Bar value={m.depenses} max={maxMonth} tone="#ef4444" />
                      </td>
                      <td className="num">{fcfa(m.ventes)}</td>
                      <td className="num">{fcfa(m.achats)}</td>
                      <td className="num">{pctTxt(m.ratio)}</td>
                      <td className="num">{fcfa(m.depenses)}</td>
                      <td className="num cell-strong" style={{ color: m.solde < 0 ? "var(--red)" : undefined }}>{fcfa(m.solde)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>


          {/* ── Ventes journalières ── */}
          <section id="journalier" className="card st-section">
            <h2>Ventes journalières</h2>
            <div className="st-kpis">
              <Kpi label="Vente moyenne par jour" value={fcfa(data.extras.quality.avgDailySales)} tone="blue" />
              <Kpi label="Meilleure journée" value={data.extras.bestDay ? fcfa(data.extras.bestDay.ca) : "—"} sub={data.extras.bestDay ? dateFr(data.extras.bestDay.day) : undefined} tone="green" />
              <Kpi label="Jours avec ventes" value={String(data.extras.daily.length)} />
            </div>
            <AreaChart id="gday" points={data.extras.daily.map((d) => ({ label: dm(d.day), value: d.ca }))} />
            <h3>Chiffre d&apos;affaires par jour de la semaine</h3>
            <ColumnsChart id="gwd" height={180} labels={data.extras.weekdays.map((w) => w.name)} series={[{ name: "CA HT", color: "#7C3AED", values: data.extras.weekdays.map((w) => w.ca) }]} />
            <div className="st-grid2">
              <div className="table-wrap st-scroll">
                <table className="tbl">
                  <thead><tr><th>Jour</th><th style={{ width: "40%" }}></th><th className="num">Factures</th><th className="num">CA HT</th></tr></thead>
                  <tbody>
                    {data.extras.daily.map((d) => <tr key={d.day}><td>{dateFr(d.day)}</td><td><Bar value={d.ca} max={data.extras.bestDay?.ca ?? 1} tone="#1e8fff" /></td><td className="num">{d.count}</td><td className="num">{fcfa(d.ca)}</td></tr>)}
                    {data.extras.daily.length === 0 && <tr><td colSpan={4} className="st-empty">Aucune vente sur la période.</td></tr>}
                  </tbody>
                </table>
              </div>
              <div>
                <h3 style={{ marginTop: 0 }}>Par jour de la semaine</h3>
                <table className="tbl"><tbody>
                  {data.extras.weekdays.map((w) => <tr key={w.name}><td>{w.name}</td><td style={{ width: "45%" }}><Bar value={w.ca} max={Math.max(1, ...data.extras.weekdays.map((x) => x.ca))} tone="#7c3aed" /></td><td className="num">{w.count}</td><td className="num">{fcfa(w.ca)}</td></tr>)}
                </tbody></table>
              </div>
            </div>
          </section>

          {/* ── Catégories ── */}
          <section id="categories" className="card st-section">
            <h2>Ventes par catégorie d&apos;articles</h2>
            <table className="tbl">
              <thead><tr><th>Catégorie</th><th style={{ width: "30%" }}></th><th className="num">Quantité</th><th className="num">CA HT</th>{margins && <th className="num">Marge</th>}<th className="num">Part</th></tr></thead>
              <tbody>
                {data.byCategory.map((c) => <tr key={c.name}><td className="cell-strong">{c.name}</td><td><Bar value={c.share} max={100} tone="#0d9488" /></td><td className="num">{c.qty.toLocaleString("fr-FR")}</td><td className="num">{fcfa(c.ca)}</td>{margins && <td className="num">{c.marge != null ? fcfa(c.marge) : "—"}</td>}<td className="num">{pctTxt(c.share)}</td></tr>)}
                {data.byCategory.length === 0 && <tr><td colSpan={6} className="st-empty">Aucune vente sur la période.</td></tr>}
              </tbody>
            </table>
          </section>

          {/* ── Dépenses ── */}
          <section id="depenses" className="card st-section">
            <h2>Ensemble des dépenses — {fcfa(data.expenses.total)}</h2>
            <div className="st-grid2">
              <div>
                <h3>Charges par nature (SYSCOHADA)</h3>
                <table className="tbl">
                  <thead><tr><th>Classe</th><th>Nature</th><th className="num">Montant</th></tr></thead>
                  <tbody>
                    {data.expenses.groups.map((g) => <tr key={g.code}><td>{g.code}</td><td>{g.label}</td><td className="num">{fcfa(g.amount)}</td></tr>)}
                    {data.expenses.groups.length === 0 && <tr><td colSpan={3} className="st-empty">Aucune charge comptabilisée.</td></tr>}
                  </tbody>
                </table>
              </div>
              <div>
                <h3>Dépenses par compte</h3>
                <table className="tbl">
                  <thead><tr><th>Compte</th><th className="num">Montant</th><th className="num">Part</th></tr></thead>
                  <tbody>
                    {data.expenses.byAccount.slice(0, 15).map((a) => (
                      <tr key={a.code}><td><b>{a.code}</b> {a.label}</td><td className="num">{fcfa(a.amount)}</td><td className="num">{pctTxt(a.share)}</td></tr>
                    ))}
                    {data.expenses.byAccount.length === 0 && <tr><td colSpan={3} className="st-empty">Aucune dépense.</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
            <h3>Liste des dépenses</h3>
            <div className="table-wrap st-scroll">
              <table className="tbl">
                <thead><tr><th>Date</th><th>Pièce</th><th>Libellé</th><th>Compte</th><th>Agence</th><th className="num">Montant</th></tr></thead>
                <tbody>
                  {data.expenses.list.map((e, i) => (
                    <tr key={i}><td>{dateFr(e.date)}</td><td>{e.reference ?? "—"}</td><td>{e.label}</td><td>{e.account} {e.accountLabel}</td><td>{e.agency}</td><td className="num">{fcfa(e.amount)}</td></tr>
                  ))}
                  {data.expenses.list.length === 0 && <tr><td colSpan={6} className="st-empty">Aucune dépense sur la période.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>

          {/* ── Brouillard de caisse ── */}
          <section id="brouillard" className="card st-section">
            <h2>Brouillard de caisse</h2>
            <div className="st-kpis">
              <Kpi label="Total entrées" value={fcfa(data.cash.totals.in)} tone="green" />
              <Kpi label="Total sorties" value={fcfa(data.cash.totals.out)} tone="red" />
              <Kpi label="Solde des mouvements" value={fcfa(data.cash.totals.in - data.cash.totals.out)} tone="blue" />
              <Kpi label="Sessions de caisse" value={String(data.cash.sessions.length)} sub={`${data.cash.sessions.filter((x) => x.variance).length} avec écart`} />
            </div>
            {data.cash.days.length > 0 && (
              <ColumnsChart id="gcash" height={190} labels={data.cash.days.map((d) => dm(d.day))}
                series={[{ name: "Entrées", color: "#059669", values: data.cash.days.map((d) => d.in) }, { name: "Sorties", color: "#EF4444", values: data.cash.days.map((d) => d.out) }]}
                line={{ name: "Net", color: "#1565D8", values: data.cash.days.map((d) => d.net) }} />
            )}
            <h3>Récapitulatif journalier</h3>
            <table className="tbl">
              <thead><tr><th>Jour</th><th className="num">Opérations</th><th className="num">Entrées</th><th className="num">Sorties</th><th className="num">Net</th></tr></thead>
              <tbody>
                {data.cash.days.map((d) => (
                  <tr key={d.day}><td>{dateFr(d.day)}</td><td className="num">{d.count}</td><td className="num">{fcfa(d.in)}</td><td className="num">{fcfa(d.out)}</td><td className="num cell-strong">{fcfa(d.net)}</td></tr>
                ))}
                {data.cash.days.length === 0 && <tr><td colSpan={5} className="st-empty">Aucun mouvement de caisse.</td></tr>}
              </tbody>
            </table>
            <h3>Détail chronologique</h3>
            <div className="table-wrap st-scroll">
              <table className="tbl">
                <thead><tr><th>Date</th><th>Heure</th><th>Caisse</th><th>Libellé</th><th>Pièce</th><th>Opérateur</th><th className="num">Entrée</th><th className="num">Sortie</th><th className="num">Solde</th></tr></thead>
                <tbody>
                  {data.cash.book.map((m) => (
                    <tr key={m.id}>
                      <td>{dateFr(m.at)}</td><td>{time(m.at)}</td><td>{m.register}</td><td>{m.label}</td><td>{m.reference ?? "—"}</td><td>{m.by}</td>
                      <td className="num" style={{ color: "var(--green)" }}>{m.in ? fcfa(m.in) : ""}</td>
                      <td className="num" style={{ color: "var(--red)" }}>{m.out ? fcfa(m.out) : ""}</td>
                      <td className="num cell-strong">{fcfa(m.balance)}</td>
                    </tr>
                  ))}
                  {data.cash.book.length === 0 && <tr><td colSpan={9} className="st-empty">Aucun mouvement de caisse.</td></tr>}
                </tbody>
              </table>
            </div>
            {data.cash.sessions.length > 0 && (
              <>
                <h3>Sessions (ouverture / clôture)</h3>
                <div className="table-wrap">
                  <table className="tbl">
                    <thead><tr><th>Caisse</th><th>Caissier</th><th>Ouverture</th><th>Clôture</th><th className="num">Fond</th><th className="num">Théorique</th><th className="num">Compté</th><th className="num">Écart</th></tr></thead>
                    <tbody>
                      {data.cash.sessions.map((x) => (
                        <tr key={x.id}>
                          <td>{x.register}</td><td>{x.cashier}</td><td>{dateFr(x.openedAt)} {time(x.openedAt)}</td>
                          <td>{x.closedAt ? `${dateFr(x.closedAt)} ${time(x.closedAt)}` : <span className="pill amber"><i />Ouverte</span>}</td>
                          <td className="num">{fcfa(x.opening)}</td><td className="num">{x.theoretical != null ? fcfa(x.theoretical) : "—"}</td>
                          <td className="num">{x.counted != null ? fcfa(x.counted) : "—"}</td>
                          <td className="num cell-strong" style={{ color: x.variance ? "var(--red)" : undefined }}>{x.variance != null ? fcfa(x.variance) : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>


          {/* ── Alertes de stock ── */}
          <section id="stock" className="card st-section">
            <h2>Alertes de stock</h2>
            <div className="st-kpis">
              <Kpi label="Stock valorisé" value={fcfa(data.extras.stock.value)} tone="blue" />
              <Kpi label="Articles en rupture" value={String(data.extras.stock.outOfStock.length)} tone={data.extras.stock.outOfStock.length ? "red" : "green"} />
              <Kpi label="Articles sous le seuil minimum" value={String(data.extras.stock.belowMin.length)} tone={data.extras.stock.belowMin.length ? "red" : "green"} />
              <Kpi label="Articles dormants (90 jours sans sortie)" value={String(data.extras.stock.dormantCount)} sub={`valeur immobilisée ${fcfa(data.extras.stock.dormantValue)}`} />
            </div>
            <div className="st-grid2">
              <div>
                <h3>Ruptures et seuils</h3>
                <table className="tbl"><thead><tr><th>Article</th><th>Agence</th><th className="num">Stock</th><th className="num">Minimum</th></tr></thead><tbody>
                  {data.extras.stock.outOfStock.map((a) => <tr key={`o-${a.sku}`}><td>{a.sku} — {a.name}</td><td><span className="pill red"><i />Rupture</span></td><td className="num">{a.qty}</td><td className="num">—</td></tr>)}
                  {data.extras.stock.belowMin.map((a) => <tr key={`b-${a.sku}-${a.agency}`}><td>{a.sku} — {a.name}</td><td>{a.agency}</td><td className="num" style={{ color: "var(--red)" }}>{a.qty}</td><td className="num">{a.min}</td></tr>)}
                  {!data.extras.stock.outOfStock.length && !data.extras.stock.belowMin.length && <tr><td colSpan={4} className="st-empty">Aucune alerte de stock.</td></tr>}
                </tbody></table>
              </div>
              <div>
                <h3>Articles dormants</h3>
                <table className="tbl"><thead><tr><th>Article</th><th className="num">Quantité</th><th className="num">Valeur</th></tr></thead><tbody>
                  {data.extras.stock.dormant.map((a) => <tr key={a.sku}><td>{a.sku} — {a.name}</td><td className="num">{a.qty}</td><td className="num">{fcfa(a.value)}</td></tr>)}
                  {!data.extras.stock.dormant.length && <tr><td colSpan={3} className="st-empty">Aucun article dormant.</td></tr>}
                </tbody></table>
              </div>
            </div>
          </section>

          {/* ── Crédits ── */}
          <section id="credits" className="card st-section">
            <h2>Crédits clients — total {fcfa(data.credits.customerTotal)}</h2>
            <div className="st-kpis">
              <Kpi label="Non échu" value={fcfa(data.credits.aging.current)} tone="green" />
              <Kpi label="Retard 1 à 30 jours" value={fcfa(data.credits.aging.d30)} />
              <Kpi label="Retard 31 à 60 jours" value={fcfa(data.credits.aging.d60)} />
              <Kpi label="Retard 61 à 90 jours" value={fcfa(data.credits.aging.d90)} tone="red" />
              <Kpi label="Retard de plus de 90 jours" value={fcfa(data.credits.aging.over90)} tone="red" />
            </div>
            <div className="table-wrap st-scroll">
              <table className="tbl">
                <thead><tr><th>Client</th><th>Téléphone</th><th className="num">Factures</th><th className="num">Non échu</th><th className="num">1-30 j</th><th className="num">31-60 j</th><th className="num">61-90 j</th><th className="num">+90 j</th><th className="num">Total dû</th></tr></thead>
                <tbody>
                  {data.credits.customers.map((c) => (
                    <tr key={c.id}>
                      <td className="cell-strong"><Link href={`/clients?id=${c.id}`}>{c.name}</Link>{c.overLimit && <span className="pill red" style={{ marginLeft: 6 }}><i />Plafond dépassé</span>}</td>
                      <td>{c.phone ?? "—"}</td><td className="num">{c.count}</td>
                      <td className="num">{fcfa(c.aging.current)}</td><td className="num">{fcfa(c.aging.d30)}</td><td className="num">{fcfa(c.aging.d60)}</td>
                      <td className="num">{fcfa(c.aging.d90)}</td><td className="num">{fcfa(c.aging.over90)}</td>
                      <td className="num cell-strong">{fcfa(c.due)}</td>
                    </tr>
                  ))}
                  {data.credits.customers.length === 0 && <tr><td colSpan={9} className="st-empty">Aucun crédit client en cours.</td></tr>}
                </tbody>
              </table>
            </div>
            <h3>Dettes fournisseurs — total {fcfa(data.credits.supplierTotal)}</h3>
            <table className="tbl">
              <thead><tr><th>Fournisseur</th><th className="num">Factures</th><th className="num">Échu</th><th className="num">Total dû</th></tr></thead>
              <tbody>
                {data.credits.suppliers.map((x) => (
                  <tr key={x.name}><td className="cell-strong">{x.name}</td><td className="num">{x.count}</td><td className="num" style={{ color: x.overdue ? "var(--red)" : undefined }}>{fcfa(x.overdue)}</td><td className="num cell-strong">{fcfa(x.due)}</td></tr>
                ))}
                {data.credits.suppliers.length === 0 && <tr><td colSpan={4} className="st-empty">Aucune dette fournisseur.</td></tr>}
              </tbody>
            </table>
          </section>


          {/* ── Échéancier ── */}
          <section id="echeancier" className="card st-section">
            <h2>Échéancier prévisionnel de trésorerie</h2>
            <p className="st-sub">Encaissements attendus (factures clients non soldées) et décaissements à prévoir (factures fournisseurs), selon leur échéance.</p>
            {(() => {
              const keys = ["overdue", "d7", "d30", "d60", "later"] as const;
              const labs = ["Échu", "7 jours", "8-30 j", "31-60 j", "+60 j"];
              const inf = keys.map((k) => data.extras.schedule.inflows[k]), out = keys.map((k) => data.extras.schedule.outflows[k]);
              return <ColumnsChart id="gech" height={190} labels={labs}
                series={[{ name: "Encaissements attendus", color: "#059669", values: inf }, { name: "Décaissements à prévoir", color: "#EF4444", values: out }]}
                line={{ name: "Solde prévisionnel", color: "#1565D8", values: inf.map((v, i) => v - out[i]) }} />;
            })()}
            <table className="tbl">
              <thead><tr><th>Échéance</th><th className="num">Encaissements attendus</th><th className="num">Décaissements à prévoir</th><th className="num">Solde prévisionnel</th></tr></thead>
              <tbody>
                {([["overdue", "Déjà échu"], ["d7", "Dans les 7 jours"], ["d30", "Dans 8 à 30 jours"], ["d60", "Dans 31 à 60 jours"], ["later", "Au-delà de 60 jours"]] as const).map(([k, label]) => {
                  const i = data.extras.schedule.inflows[k], o = data.extras.schedule.outflows[k];
                  return <tr key={k}><td className="cell-strong">{label}</td><td className="num" style={{ color: "var(--green)" }}>{fcfa(i)}</td><td className="num" style={{ color: "var(--red)" }}>{fcfa(o)}</td><td className="num cell-strong">{fcfa(i - o)}</td></tr>;
                })}
              </tbody>
            </table>
          </section>

          {/* ── Registre des ventes ── */}
          <section id="registre-ventes" className="card st-section">
            <h2>Registre des ventes ({data.registers.sales.length} pièce(s))</h2>
            <div className="table-wrap st-scroll">
              <table className="tbl">
                <thead><tr><th>Date</th><th>N° pièce</th><th>Client</th><th>Agence</th><th>Règlement</th><th className="num">HT</th><th className="num">TVA</th><th className="num">TTC</th><th className="num">Reste dû</th></tr></thead>
                <tbody>
                  {data.registers.sales.map((r) => (
                    <tr key={r.id}>
                      <td>{dateFr(r.date)}</td>
                      <td className="cell-strong"><Link href={`/documents/${r.id}`}>{r.reference}</Link>{r.credit && <span className="pill amber" style={{ marginLeft: 6 }}><i />Avoir</span>}</td>
                      <td>{r.customer}</td><td>{r.agency}</td><td>{r.method}</td>
                      <td className="num">{fcfa(r.ht)}</td><td className="num">{fcfa(r.tva)}</td><td className="num">{fcfa(r.ttc)}</td>
                      <td className="num" style={{ color: r.rest > 0 ? "var(--red)" : undefined }}>{r.rest ? fcfa(r.rest) : ""}</td>
                    </tr>
                  ))}
                  {data.registers.sales.length === 0 && <tr><td colSpan={9} className="st-empty">Aucune vente sur la période.</td></tr>}
                </tbody>
                <tfoot><tr><th colSpan={5}>Totaux</th><th className="num">{fcfa(data.registers.salesTotals.ht)}</th><th className="num">{fcfa(data.registers.salesTotals.tva)}</th><th className="num">{fcfa(data.registers.salesTotals.ttc)}</th><th className="num">{fcfa(data.registers.salesTotals.rest)}</th></tr></tfoot>
              </table>
            </div>
          </section>

          {/* ── Registre des achats ── */}
          <section id="registre-achats" className="card st-section">
            <h2>Registre des achats ({data.registers.purchases.length} facture(s))</h2>
            <div className="table-wrap st-scroll">
              <table className="tbl">
                <thead><tr><th>Date</th><th>N° facture</th><th>Fournisseur</th><th>Échéance</th><th className="num">TTC</th><th className="num">Payé</th><th className="num">Reste dû</th></tr></thead>
                <tbody>
                  {data.registers.purchases.map((r) => (
                    <tr key={r.id}>
                      <td>{dateFr(r.date)}</td><td className="cell-strong">{r.reference}</td><td>{r.supplier}</td><td>{r.due ? dateFr(r.due) : "—"}</td>
                      <td className="num">{fcfa(r.ttc)}</td><td className="num">{fcfa(r.paid)}</td>
                      <td className="num" style={{ color: r.rest > 0 ? "var(--red)" : undefined }}>{r.rest ? fcfa(r.rest) : ""}</td>
                    </tr>
                  ))}
                  {data.registers.purchases.length === 0 && <tr><td colSpan={7} className="st-empty">Aucune facture d&apos;achat sur la période.</td></tr>}
                </tbody>
                <tfoot><tr><th colSpan={4}>Totaux</th><th className="num">{fcfa(data.registers.purchaseTotals.ttc)}</th><th className="num">{fcfa(data.registers.purchaseTotals.paid)}</th><th className="num">{fcfa(data.registers.purchaseTotals.rest)}</th></tr></tfoot>
              </table>
            </div>
          </section>

          {/* ── TVA ── */}
          <section id="tva" className="card st-section">
            <h2>Registre TVA</h2>
            <div className="st-kpis">
              <Kpi label="TVA collectée (443)" value={fcfa(data.registers.vat.collected)} sub="factures − avoirs" />
              <Kpi label="TVA déductible (445)" value={fcfa(data.registers.vat.deductible)} />
              <Kpi label={data.registers.vat.due >= 0 ? "TVA à reverser" : "Crédit de TVA"} value={fcfa(Math.abs(data.registers.vat.due))} tone={data.registers.vat.due >= 0 ? "red" : "green"} />
            </div>
          </section>

          {/* ── Répartitions ── */}
          <section id="repartitions" className="card st-section">
            <h2>Répartitions</h2>
            <div className="st-grid2">
              <div>
                <h3>Encaissements par mode de paiement</h3>
                <table className="tbl"><tbody>
                  {data.breakdown.paymentMethods.map((m) => <tr key={m.method}><td>{m.method}</td><td style={{ width: "35%" }}><Bar value={m.share} max={100} tone="#16a34a" /></td><td className="num">{fcfa(m.amount)}</td><td className="num">{pctTxt(m.share)}</td></tr>)}
                  {data.breakdown.paymentMethods.length === 0 && <tr><td className="st-empty">Aucun encaissement.</td></tr>}
                </tbody></table>
              </div>
              <div>
                <h3>Chiffre d&apos;affaires par agence</h3>
                <table className="tbl"><tbody>
                  {data.breakdown.byAgency.map((a) => <tr key={a.code}><td>{a.code} — {a.name}</td><td style={{ width: "35%" }}><Bar value={a.share} max={100} tone="#1e8fff" /></td><td className="num">{fcfa(a.ca)}</td><td className="num">{pctTxt(a.share)}</td></tr>)}
                  {data.breakdown.byAgency.length === 0 && <tr><td className="st-empty">Aucune vente.</td></tr>}
                </tbody></table>
              </div>
              <div>
                <h3>Meilleurs clients</h3>
                <table className="tbl"><thead><tr><th>Client</th><th className="num">Factures</th><th className="num">CA HT</th><th className="num">Part</th></tr></thead><tbody>
                  {data.breakdown.topCustomers.map((c) => <tr key={c.name}><td>{c.name}</td><td className="num">{c.count}</td><td className="num">{fcfa(c.ca)}</td><td className="num">{pctTxt(c.share)}</td></tr>)}
                  {data.breakdown.topCustomers.length === 0 && <tr><td colSpan={4} className="st-empty">Aucune vente.</td></tr>}
                </tbody></table>
              </div>
              <div>
                <h3>Ventes par vendeur</h3>
                <table className="tbl"><thead><tr><th>Vendeur</th><th className="num">Factures</th><th className="num">CA HT</th><th className="num">Part</th></tr></thead><tbody>
                  {data.breakdown.sellers.map((c) => <tr key={c.name}><td>{c.name}</td><td className="num">{c.count}</td><td className="num">{fcfa(c.ca)}</td><td className="num">{pctTxt(c.share)}</td></tr>)}
                  {data.breakdown.sellers.length === 0 && <tr><td colSpan={4} className="st-empty">Aucune vente.</td></tr>}
                </tbody></table>
              </div>
              <div>
                <h3>Achats par fournisseur</h3>
                <table className="tbl"><thead><tr><th>Fournisseur</th><th className="num">Factures</th><th className="num">TTC</th><th className="num">Part</th></tr></thead><tbody>
                  {data.extras.topSuppliers.map((x) => <tr key={x.name}><td>{x.name}</td><td className="num">{x.count}</td><td className="num">{fcfa(x.ttc)}</td><td className="num">{pctTxt(x.share)}</td></tr>)}
                  {data.extras.topSuppliers.length === 0 && <tr><td colSpan={4} className="st-empty">Aucun achat.</td></tr>}
                </tbody></table>
              </div>
              <div>
                <h3>Qualité des ventes</h3>
                <table className="tbl"><tbody>
                  <tr><td>Remises accordées</td><td className="num">{fcfa(data.extras.quality.discounts)}</td><td className="num">{pctTxt(data.extras.quality.discountRate)}</td></tr>
                  <tr><td>Retours / avoirs</td><td className="num">{fcfa(data.extras.quality.returnsHt)}</td><td className="num">{pctTxt(data.extras.quality.returnRate)}</td></tr>
                  <tr><td>Factures annulées</td><td className="num">{data.extras.quality.cancelled}</td><td className="num"></td></tr>
                </tbody></table>
              </div>
            </div>
            {data.breakdown.topItems.length > 0 && (
              <>
                <h3>Articles les plus vendus</h3>
                <div className="table-wrap">
                  <table className="tbl"><thead><tr><th>Article</th><th className="num">Quantité</th><th className="num">CA HT</th>{margins && <th className="num">Marge</th>}<th className="num">Part du CA</th></tr></thead><tbody>
                    {data.breakdown.topItems.map((it) => <tr key={it.name}><td>{it.name}</td><td className="num">{it.qty.toLocaleString("fr-FR")}</td><td className="num">{fcfa(it.ca)}</td>{margins && <td className="num">{it.marge != null ? fcfa(it.marge) : "—"}</td>}<td className="num">{pctTxt(it.share)}</td></tr>)}
                  </tbody></table>
                </div>
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}
