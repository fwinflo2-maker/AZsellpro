import { connection } from "next/server";
import { redirect } from "next/navigation";
import Link from "next/link";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { canAccessDirection, agencyComparison, directionSynthesis, isAgencyDirector } from "@/lib/direction";
import { DirectionTabs } from "../direction-tabs";
import { fcfa } from "@/lib/format";

export const instant = false;

const PERIODS = [["month", "Mois"], ["quarter", "Trimestre"], ["year", "Année"], ["all", "Tout"]] as const;

export default async function DirectionAgencesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!canAccessDirection(ctx)) redirect("/dashboard");

  const params = await searchParams;
  const str = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
  const periode = str(params.periode);

  const agencyIds = scopeAgencyIds(ctx);
  const detailId = str(params.detail);
  const detail = detailId && agencyIds.includes(detailId)
    ? await directionSynthesis(ctx.companyId!, agencyIds, periode, detailId)
    : null;
  const rows = await agencyComparison(ctx.companyId!, agencyIds, periode);

  const maxCa = Math.max(1, ...rows.map((r) => r.ca));
  const totalCa = rows.reduce((s, r) => s + r.ca, 0);

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <DirectionTabs showTeam={isAgencyDirector(ctx)} />
      <header className="page-head">
        <div>
          <span className="eyebrow">Direction générale · comparaison</span>
          <h1>Performance des agences</h1>
          <p>Classement par chiffre d&apos;affaires, stock valorisé, créances et trésorerie de caisse.</p>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          {PERIODS.map(([key, label]) => (
            <Link key={key} className={`btn btn-sm ${(periode ?? "month") === key ? "btn-primary" : "btn-secondary"}`}
              href={`/direction/agences?periode=${key}`}>{label}</Link>
          ))}
        </div>
      </header>

      <section className="card">
        <header className="card-head"><div><h2>Classement des agences</h2><p>CA HT net de la période rapporté au meilleur.</p></div></header>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>#</th><th>Agence</th><th>CA HT période</th><th style={{ width: "22%" }}>Part du CA</th><th className="num">Factures</th><th className="num">Stock valorisé</th><th className="num">Créances</th><th className="num">Caisse</th><th /></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.id}>
                  <td className="cell-muted">{i + 1}</td>
                  <td className="cell-strong">{r.code} — {r.name}<br /><small className="cell-muted">{r.type}</small></td>
                  <td className="num cell-strong">{fcfa(r.ca, true)}</td>
                  <td>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <div style={{ flex: 1, height: 8, borderRadius: 4, background: "var(--line, #eef1f6)", overflow: "hidden" }}>
                        <div style={{ width: `${(r.ca / maxCa) * 100}%`, height: "100%", background: "var(--accent, #4f46e5)" }} />
                      </div>
                      <small className="cell-muted" style={{ whiteSpace: "nowrap" }}>{totalCa > 0 ? Math.round((r.ca / totalCa) * 100) : 0} %</small>
                    </div>
                  </td>
                  <td className="num">{r.invoices}</td>
                  <td className="num">{fcfa(r.stockValue, true)}</td>
                  <td className="num">{fcfa(r.receivable, true)}</td>
                  <td className="num">{fcfa(r.cash, true)}</td>
                  <td><Link className="btn btn-sm btn-secondary" href={`/direction/agences?periode=${periode ?? "month"}&detail=${r.id}`}>Détail</Link></td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr><td colSpan={9} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune agence dans le périmètre.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {detail && (
        <section className="card">
          <header className="card-head">
            <div><h2>Détail — {detail.byAgency[0]?.name ?? "agence"}</h2><p>Indicateurs consolidés limités à cette agence.</p></div>
            <Link className="btn btn-sm btn-secondary" href={`/direction/agences?periode=${periode ?? "month"}`}>Fermer</Link>
          </header>
          <div className="card-body">
            <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))" }}>
              {[
                ["Chiffre d'affaires HT", fcfa(detail.kpis.ca, true)],
                ["Marge", fcfa(detail.kpis.marge, true)],
                ["Créances", fcfa(detail.kpis.receivable, true)],
                ["Dettes", fcfa(detail.kpis.payable, true)],
                ["Trésorerie", fcfa(detail.kpis.treasury, true)],
                ["Stock valorisé", fcfa(detail.kpis.stockValue, true)],
              ].map(([label, value]) => (
                <div key={label}>
                  <small className="cell-muted">{label}</small>
                  <div className="num" style={{ fontSize: 18, fontWeight: 700 }}>{value}</div>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
