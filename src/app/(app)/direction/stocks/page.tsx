import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { canAccessDirection, directionStocks, isAgencyDirector } from "@/lib/direction";
import { DirectionTabs } from "../direction-tabs";
import { fcfa } from "@/lib/format";

export const instant = false;

export default async function DirectionStocksPage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!canAccessDirection(ctx)) redirect("/dashboard");

  const data = await directionStocks(ctx.companyId!, scopeAgencyIds(ctx));

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <DirectionTabs showTeam={isAgencyDirector(ctx)} />
      <header className="page-head">
        <div>
          <span className="eyebrow">Direction générale · stocks</span>
          <h1>Valorisation et alertes stock</h1>
          <p>Valeur du stock par agence, ruptures, stock dormant, transferts en cours, écarts d&apos;inventaire.</p>
        </div>
        <div className="num" style={{ fontSize: 22, fontWeight: 700 }}>{fcfa(data.totalValue, true)}</div>
      </header>

      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}>
        {[
          ["Valeur totale du stock", fcfa(data.totalValue, true)],
          ["Ruptures / quantités nulles", String(data.ruptures.length)],
          ["Articles dormants (90 j)", String(data.dormantCount)],
          ["Transferts en transit", String(data.transfersInTransit.length)],
        ].map(([label, value]) => (
          <article className="card" key={label} style={{ padding: "16px 18px" }}>
            <small style={{ color: "var(--muted)", fontSize: 11.5 }}>{label}</small>
            <div className="num" style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>{value}</div>
          </article>
        ))}
      </div>

      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))" }}>
        <section className="card">
          <header className="card-head"><div><h2>Valeur par agence</h2><p>Au coût d&apos;achat moyen.</p></div></header>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Agence</th><th className="num">Quantité</th><th className="num">Valeur</th></tr></thead>
              <tbody>
                {data.byAgency.map((a) => (
                  <tr key={a.code}>
                    <td className="cell-strong">{a.code} — {a.name}</td>
                    <td className="num">{a.qty.toLocaleString("fr-FR")}</td>
                    <td className="num cell-strong">{fcfa(a.value, true)}</td>
                  </tr>
                ))}
                {data.byAgency.length === 0 && (
                  <tr><td colSpan={3} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucun stock.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card">
          <header className="card-head"><div><h2>Ruptures</h2><p>Articles sans stock disponible.</p></div></header>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>SKU</th><th>Article</th><th>Agence</th></tr></thead>
              <tbody>
                {data.ruptures.map((r, i) => (
                  <tr key={i}><td className="cell-muted num">{r.sku}</td><td>{r.item}</td><td className="cell-muted">{r.agency}</td></tr>
                ))}
                {data.ruptures.length === 0 && (
                  <tr><td colSpan={3} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucune rupture.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))" }}>
        <section className="card">
          <header className="card-head"><div><h2>Stock dormant</h2><p>Aucun mouvement depuis plus de 90 jours.</p></div></header>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>SKU</th><th>Article</th><th>Agence</th><th className="num">Qté</th><th className="num">Valeur</th><th>Dernier mvt</th></tr></thead>
              <tbody>
                {data.dormant.map((d, i) => (
                  <tr key={i}>
                    <td className="cell-muted num">{d.sku}</td><td>{d.item}</td><td className="cell-muted">{d.agency}</td>
                    <td className="num">{d.qty.toLocaleString("fr-FR")}</td><td className="num cell-strong">{fcfa(d.value, true)}</td>
                    <td className="cell-muted">{d.lastMove ?? "jamais"}</td>
                  </tr>
                ))}
                {data.dormant.length === 0 && (
                  <tr><td colSpan={6} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucun stock dormant.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <section className="card">
            <header className="card-head"><div><h2>Transferts en transit</h2><p>Expédiés, non encore réceptionnés.</p></div></header>
            <div className="table-wrap">
              <table className="tbl">
                <thead><tr><th>Réf.</th><th>Trajet</th><th className="num">Lignes</th><th className="num">Qté</th></tr></thead>
                <tbody>
                  {data.transfersInTransit.map((t, i) => (
                    <tr key={i}><td className="cell-muted num">{t.ref}</td><td className="cell-strong">{t.route}</td><td className="num">{t.lines}</td><td className="num">{t.qty}</td></tr>
                  ))}
                  {data.transfersInTransit.length === 0 && (
                    <tr><td colSpan={4} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucun transfert en cours.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card">
            <header className="card-head"><div><h2>Écarts d&apos;inventaire</h2><p>5 derniers inventaires validés.</p></div></header>
            <div className="table-wrap">
              <table className="tbl">
                <thead><tr><th>Réf.</th><th>Agence</th><th className="num">Écart qté</th><th>Date</th></tr></thead>
                <tbody>
                  {data.inventoryVariances.map((v, i) => (
                    <tr key={i}>
                      <td className="cell-muted num">{v.ref}</td><td>{v.agency}</td>
                      <td className="num" style={v.variance !== 0 ? { color: "var(--red)", fontWeight: 600 } : undefined}>{v.variance}</td>
                      <td className="cell-muted">{v.at}</td>
                    </tr>
                  ))}
                  {data.inventoryVariances.length === 0 && (
                    <tr><td colSpan={4} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucun inventaire validé.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
