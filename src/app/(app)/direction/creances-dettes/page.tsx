import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { canAccessDirection, directionReceivablesPayables, isAgencyDirector } from "@/lib/direction";
import { DirectionTabs } from "../direction-tabs";
import { fcfa, dateFr } from "@/lib/format";
import { ShareBars } from "@/components/charts";

export const instant = false;

export default async function DirectionCreancesPage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!canAccessDirection(ctx)) redirect("/dashboard");

  const data = await directionReceivablesPayables(ctx.companyId!, scopeAgencyIds(ctx));

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <DirectionTabs showTeam={isAgencyDirector(ctx)} />
      <header className="page-head">
        <div>
          <span className="eyebrow">Direction générale · créances &amp; dettes</span>
          <h1>Balance âgée</h1>
          <p>Encours clients et fournisseurs par tranche d&apos;ancienneté, plus gros impayés, plafonds de crédit.</p>
        </div>
        <div style={{ display: "flex", gap: 16 }}>
          <div><small className="cell-muted">Total créances</small><div className="num" style={{ fontSize: 20, fontWeight: 700 }}>{fcfa(data.totals.clients, true)}</div></div>
          <div><small className="cell-muted">Total dettes</small><div className="num" style={{ fontSize: 20, fontWeight: 700 }}>{fcfa(data.totals.suppliers, true)}</div></div>
        </div>
      </header>

      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))" }}>
        <section className="card">
          <header className="card-head"><div><h2>Balance âgée clients</h2><p>Factures non soldées par échéance.</p></div></header>
          <div className="card-body">
            <ShareBars rows={data.clientAging.map((b) => ({ name: b.bucket, value: b.share }))} />
          </div>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Tranche</th><th className="num">Montant</th><th className="num">Part</th></tr></thead>
              <tbody>
                {data.clientAging.map((b) => (
                  <tr key={b.bucket}><td>{b.bucket}</td><td className="num cell-strong">{fcfa(b.amount, true)}</td><td className="num cell-muted">{b.share} %</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card">
          <header className="card-head"><div><h2>Balance âgée fournisseurs</h2><p>Factures fournisseurs non payées.</p></div></header>
          <div className="card-body">
            <ShareBars rows={data.supplierAging.map((b) => ({ name: b.bucket, value: b.share }))} />
          </div>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Tranche</th><th className="num">Montant</th><th className="num">Part</th></tr></thead>
              <tbody>
                {data.supplierAging.map((b) => (
                  <tr key={b.bucket}><td>{b.bucket}</td><td className="num cell-strong">{fcfa(b.amount, true)}</td><td className="num cell-muted">{b.share} %</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))" }}>
        <section className="card">
          <header className="card-head"><div><h2>Plus gros impayés</h2><p>Clients et fournisseurs, tous statuts confondus.</p></div></header>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Type</th><th>Réf.</th><th>Tiers</th><th>Agence</th><th>Échéance</th><th className="num">Reste</th><th className="num">Retard</th></tr></thead>
              <tbody>
                {data.topDebts.map((d, i) => (
                  <tr key={i}>
                    <td><span className={`pill ${d.kind === "client" ? "blue" : "amber"}`}><i />{d.kind === "client" ? "Client" : "Fourn."}</span></td>
                    <td className="cell-muted num">{d.ref}</td>
                    <td className="cell-strong">{d.name}</td>
                    <td className="cell-muted">{d.agency}</td>
                    <td className="cell-muted">{d.due ? dateFr(d.due) : "—"}</td>
                    <td className="num cell-strong">{fcfa(d.remaining, true)}</td>
                    <td className="num" style={d.daysLate > 0 ? { color: "var(--red)", fontWeight: 600 } : undefined}>{d.daysLate > 0 ? `${d.daysLate} j` : "—"}</td>
                  </tr>
                ))}
                {data.topDebts.length === 0 && (
                  <tr><td colSpan={7} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun impayé.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card">
          <header className="card-head"><div><h2>Plafonds de crédit dépassés</h2><p>Encours client supérieur au plafond autorisé.</p></div></header>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Client</th><th className="num">Encours</th><th className="num">Plafond</th><th className="num">Dépassement</th></tr></thead>
              <tbody>
                {data.creditExceeded.map((c) => (
                  <tr key={c.id}>
                    <td className="cell-strong">{c.name}</td>
                    <td className="num">{fcfa(c.open, true)}</td>
                    <td className="num cell-muted">{fcfa(c.limit, true)}</td>
                    <td className="num cell-strong" style={{ color: "var(--red)" }}>{fcfa(c.open - c.limit, true)}</td>
                  </tr>
                ))}
                {data.creditExceeded.length === 0 && (
                  <tr><td colSpan={4} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun dépassement de plafond.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
