import { connection } from "next/server";
import { redirect } from "next/navigation";
import Link from "next/link";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { canAccessDirection, directionSynthesis, isAgencyDirector } from "@/lib/direction";
import { getSupervision } from "@/lib/supervision";
import { DirectionTabs } from "../direction-tabs";
import { SalesChart, ShareBars } from "@/components/charts";
import { fcfa } from "@/lib/format";
import { WelcomeBanner } from "@/components/welcome-banner";

export const instant = false;

const PERIODS = [["month", "Mois"], ["quarter", "Trimestre"], ["year", "Année"], ["all", "Tout"]] as const;

export default async function DirectionSynthesePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!canAccessDirection(ctx)) redirect("/dashboard");

  const params = await searchParams;
  const str = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
  const periode = str(params.periode);
  const agencyFilter = str(params.agence);

  const agencyIds = scopeAgencyIds(ctx);
  // Chaque bloc est chargé indépendamment : une erreur de données ne bloque plus la page.
  const [synthRes, supRes] = await Promise.allSettled([
    directionSynthesis(ctx.companyId!, agencyIds, periode, agencyFilter),
    getSupervision(ctx.companyId!, { agencyIds, agencyFilter, period: periode }),
  ]);
  if (synthRes.status === "rejected") console.error("[SYNTHESE] directionSynthesis", synthRes.reason);
  if (supRes.status === "rejected") console.error("[SYNTHESE] getSupervision", supRes.reason);
  const synth = synthRes.status === "fulfilled" ? synthRes.value : {
    period: "Période", byAgency: [], variations: { ca: null, marge: null },
    kpis: { ca: 0, caCount: 0, marge: 0, margeRate: null, receivable: 0, payable: 0, treasury: 0, stockValue: 0, pendingApprovals: 0, alerts: 0 },
  };
  const sup = supRes.status === "fulfilled" ? supRes.value : null;
  const degraded = synthRes.status === "rejected" || supRes.status === "rejected";

  const k = synth.kpis;
  const kpis = [
    { label: "Chiffre d'affaires HT", value: fcfa(k.ca, true), sub: `${k.caCount} facture(s)`, delta: synth.variations.ca },
    { label: "Marge commerciale", value: fcfa(k.marge, true), sub: k.margeRate != null ? `${k.margeRate} % du CA` : undefined, delta: synth.variations.marge },
    { label: "Créances clients", value: fcfa(k.receivable, true), sub: "non soldées" },
    { label: "Dettes fournisseurs", value: fcfa(k.payable, true), sub: "non payées" },
    { label: "Trésorerie bancaire", value: fcfa(k.treasury, true), sub: "comptes actifs" },
    { label: "Stock valorisé", value: fcfa(k.stockValue, true), sub: "au coût d'achat" },
    { label: "Validations en attente", value: String(k.pendingApprovals), sub: "circuits en cours" },
    { label: "Alertes actives", value: String(k.alerts), sub: "règles déclenchées" },
  ];

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <DirectionTabs showTeam={isAgencyDirector(ctx)} />
      <header className="page-head">
        <div>
          <span className="eyebrow">Direction générale · {synth.period}</span>
          <h1>Synthèse consolidée</h1>
          <p>Indicateurs consolidés de toutes les agences autorisées — données réelles, aucune simulation.</p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {PERIODS.map(([key, label]) => (
            <Link key={key} className={`btn btn-sm ${(periode ?? "month") === key ? "btn-primary" : "btn-secondary"}`}
              href={`/direction/synthese?periode=${key}${agencyFilter ? `&agence=${agencyFilter}` : ""}`}>{label}</Link>
          ))}
        </div>
      </header>

      <WelcomeBanner ctx={ctx} />

      {degraded && (
        <div className="card" style={{ padding: "12px 16px", borderLeft: "3px solid var(--amber, #d98c00)" }}>
          Certains indicateurs n&apos;ont pas pu être calculés pour le moment. Les autres données restent affichées ; réessayez dans quelques instants.
        </div>
      )}

      {/* Filtre agence */}
      {ctx.agencies.length > 1 && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Link className={`btn btn-sm ${!agencyFilter ? "btn-primary" : "btn-secondary"}`} href={`/direction/synthese?periode=${periode ?? "month"}`}>Toutes agences</Link>
          {ctx.agencies.map((a) => (
            <Link key={a.id} className={`btn btn-sm ${agencyFilter === a.id ? "btn-primary" : "btn-secondary"}`}
              href={`/direction/synthese?periode=${periode ?? "month"}&agence=${a.id}`}>{a.code} — {a.name}</Link>
          ))}
        </div>
      )}

      <section className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))" }}>
        {kpis.map((kpi) => (
          <article className="card" key={kpi.label} style={{ padding: "16px 18px" }}>
            <small style={{ color: "var(--muted)", fontSize: 11.5 }}>{kpi.label}</small>
            <div className="num" style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>{kpi.value}</div>
            <small style={{ color: "var(--faint)", fontSize: 11 }}>
              {kpi.sub}
              {kpi.delta != null && (
                <span style={{ color: kpi.delta >= 0 ? "var(--green)" : "var(--red)", marginLeft: 6, fontWeight: 600 }}>
                  {kpi.delta >= 0 ? "▲" : "▼"} {Math.abs(kpi.delta)} % vs période préc.
                </span>
              )}
            </small>
          </article>
        ))}
      </section>

      {sup && <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))" }}>
        <section className="card">
          <header className="card-head"><div><h2>Ventes vs achats — 6 mois</h2><p>HT, en millions de FCFA.</p></div></header>
          <div className="card-body"><SalesChart data={sup.monthlySeries} /></div>
        </section>
        <section className="card">
          <header className="card-head"><div><h2>Chiffre d&apos;affaires par agence</h2><p>Part du CA sur la période.</p></div></header>
          <div className="card-body">
            <ShareBars rows={sup.caByAgency.map((a) => ({ name: `${a.code} — ${a.name}`, value: a.share }))} />
          </div>
        </section>
      </div>}

      <section className="card">
        <header className="card-head">
          <div><h2>Performance par agence</h2><p>CA, marge et nombre de factures sur la période.</p></div>
        </header>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Agence</th><th className="num">Factures</th><th className="num">Chiffre d&apos;affaires</th><th className="num">Marge</th><th className="num">Taux de marge</th></tr></thead>
            <tbody>
              {synth.byAgency.map((a) => (
                <tr key={a.agencyId}>
                  <td className="cell-strong">{a.code} — {a.name}</td>
                  <td className="num">{a.invoices}</td>
                  <td className="num cell-strong">{fcfa(a.ca, true)}</td>
                  <td className="num">{fcfa(a.marge, true)}</td>
                  <td className="num cell-muted">{a.ca > 0 ? `${Math.round((a.marge / a.ca) * 1000) / 10} %` : "—"}</td>
                </tr>
              ))}
              {synth.byAgency.length === 0 && (
                <tr><td colSpan={5} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune facture sur la période.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
