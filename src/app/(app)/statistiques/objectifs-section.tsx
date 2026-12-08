import Link from "next/link";
import { fcfa, dateFr } from "@/lib/format";
import type { ProductTargetResult, RepScore } from "@/lib/sales-targets";

const pct = (v: number | null) => (v == null ? "—" : `${v.toLocaleString("fr-FR")} %`);
const color = (v: number | null) => (v == null ? undefined : v >= 100 ? "var(--green)" : v >= 60 ? "#b45309" : "var(--red)");

function Rate({ value }: { value: number | null }) {
  return (
    <>
      <span className="st-bar"><i style={{ width: `${Math.max(0, Math.min(100, value ?? 0))}%`, background: color(value) }} /></span>
      <b style={{ color: color(value) }}>{pct(value)}</b>
    </>
  );
}

/** Les vendeuses ont-elles atteint leurs objectifs ? (montant et produits) */
export function ObjectifsSection({ scores, products }: { scores: RepScore[]; products: ProductTargetResult[] }) {
  const reached = scores.filter((s) => s.pct != null && s.pct >= 100).length;
  const withTarget = scores.filter((s) => s.pct != null).length;
  return (
    <section id="objectifs" className="card st-section">
      <header className="card-head">
        <div>
          <h2>Objectifs des vendeuses</h2>
          <p>
            {reached} sur {withTarget} vendeuse(s) ont atteint leur objectif de ventes (arrêté à aujourd&apos;hui) ·{" "}
            {products.filter((p) => p.status === "Atteint").length} sur {products.length} objectif(s) produit atteint(s)
          </p>
        </div>
        <Link className="btn btn-secondary btn-sm st-no-print" href="/vendeuses#objectifs-produits">Fixer les objectifs</Link>
      </header>
      <div className="table-wrap">
        <table className="tbl tbl-compact">
          <thead><tr><th>Vendeuse</th><th className="num">Ventes HT</th><th className="num">Objectif</th><th>Taux d&apos;atteinte</th><th className="num">Jours atteints</th><th className="num">Produits atteints</th></tr></thead>
          <tbody>
            {scores.map((s) => (
              <tr key={s.repId}>
                <td className="cell-strong">{s.name}</td>
                <td className="num">{fcfa(s.ca)}</td>
                <td className="num">{fcfa(s.target)}</td>
                <td><Rate value={s.pct} /></td>
                <td className="num">{s.days ? `${s.daysReached} / ${s.days}` : "—"}</td>
                <td className="num">{s.products ? `${s.productsReached} / ${s.products}` : "—"}</td>
              </tr>
            ))}
            {scores.length === 0 && <tr><td colSpan={6} className="empty-cell">Aucune vendeuse sur ce périmètre.</td></tr>}
          </tbody>
        </table>
      </div>
      {products.length > 0 && (
        <div className="table-wrap">
          <table className="tbl tbl-compact">
            <thead><tr><th>Vendeuse</th><th>Produit</th><th>Période</th><th className="num">Objectif</th><th className="num">Vendu</th><th>Taux</th><th>Statut</th></tr></thead>
            <tbody>
              {products.map((p) => (
                <tr key={p.id}>
                  <td>{p.repName}</td>
                  <td className="cell-wrap">{p.label}</td>
                  <td className="cell-muted">{dateFr(p.from)} → {dateFr(p.to)}</td>
                  <td className="num">{p.target.toLocaleString("fr-FR")}</td>
                  <td className="num">{p.sold.toLocaleString("fr-FR")}</td>
                  <td><Rate value={p.pct} /></td>
                  <td>{p.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
