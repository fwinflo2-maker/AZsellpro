import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { canAccessDirection, directionTreasury, isAgencyDirector } from "@/lib/direction";
import { DirectionTabs } from "../direction-tabs";
import { fcfa, dateFr } from "@/lib/format";

export const instant = false;

export default async function DirectionTresoreriePage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!canAccessDirection(ctx)) redirect("/dashboard");

  const data = await directionTreasury(ctx.companyId!, scopeAgencyIds(ctx));
  const f = data.forecast;

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <DirectionTabs showTeam={isAgencyDirector(ctx)} />
      <header className="page-head">
        <div>
          <span className="eyebrow">Direction générale · trésorerie</span>
          <h1>Trésorerie et prévision</h1>
          <p>Soldes des comptes bancaires et de caisse par agence, échéances des 30 prochains jours.</p>
        </div>
      </header>

      <section className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
        {[
          ["Trésorerie bancaire", fcfa(data.bankTotal, true)],
          ["Espèces en caisse", fcfa(data.cashTotal, true)],
          ["Position actuelle", fcfa(f.current, true)],
          ["Encaissements attendus (30 j)", `+ ${fcfa(f.expectedIn, true)}`],
          ["Décaissements attendus (30 j)", `− ${fcfa(f.expectedOut, true)}`],
          ["Projection à 30 jours", fcfa(f.projected, true)],
        ].map(([label, value]) => (
          <article className="card" key={label} style={{ padding: "16px 18px" }}>
            <small style={{ color: "var(--muted)", fontSize: 11.5 }}>{label}</small>
            <div className="num" style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>{value}</div>
          </article>
        ))}
      </section>

      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))" }}>
        <section className="card">
          <header className="card-head"><div><h2>Comptes bancaires</h2><p>Par agence ou siège.</p></div></header>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Compte</th><th>Banque</th><th>Agence</th><th className="num">Solde</th></tr></thead>
              <tbody>
                {data.bankAccounts.map((a) => (
                  <tr key={a.id}>
                    <td className="cell-strong">{a.name}</td>
                    <td className="cell-muted">{a.bank ?? "—"}</td>
                    <td className="cell-muted">{a.agency}</td>
                    <td className="num cell-strong">{fcfa(a.balance, true)}</td>
                  </tr>
                ))}
                {data.bankAccounts.length === 0 && (
                  <tr><td colSpan={4} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucun compte bancaire.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card">
          <header className="card-head"><div><h2>Caisses ouvertes</h2><p>Solde théorique par session de caisse.</p></div></header>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Caisse</th><th>Agence</th><th className="num">Solde théorique</th><th>Ouverte le</th></tr></thead>
              <tbody>
                {data.cashSessions.map((c) => (
                  <tr key={c.id}>
                    <td className="cell-strong">{c.register}</td>
                    <td className="cell-muted">{c.agency}</td>
                    <td className="num cell-strong">{fcfa(c.theoretical, true)}</td>
                    <td className="cell-muted">{dateFr(c.openedAt)}</td>
                  </tr>
                ))}
                {data.cashSessions.length === 0 && (
                  <tr><td colSpan={4} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucune caisse ouverte.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))" }}>
        <section className="card">
          <header className="card-head"><div><h2>Échéances clients (30 j)</h2><p>Factures à encaisser.</p></div></header>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Réf.</th><th>Client</th><th>Agence</th><th>Échéance</th><th className="num">Reste</th></tr></thead>
              <tbody>
                {data.dueClients.map((d, i) => (
                  <tr key={i}>
                    <td className="cell-muted num">{d.ref}</td>
                    <td>{d.customer}</td>
                    <td className="cell-muted">{d.agency}</td>
                    <td className="cell-muted">{d.due ? dateFr(d.due) : "—"}</td>
                    <td className="num cell-strong">{fcfa(d.remaining, true)}</td>
                  </tr>
                ))}
                {data.dueClients.length === 0 && (
                  <tr><td colSpan={5} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucune échéance.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card">
          <header className="card-head"><div><h2>Échéances fournisseurs (30 j)</h2><p>Factures à régler.</p></div></header>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Réf.</th><th>Fournisseur</th><th>Agence</th><th>Échéance</th><th className="num">Reste</th></tr></thead>
              <tbody>
                {data.dueSuppliers.map((d, i) => (
                  <tr key={i}>
                    <td className="cell-muted num">{d.ref}</td>
                    <td>{d.supplier}</td>
                    <td className="cell-muted">{d.agency}</td>
                    <td className="cell-muted">{d.due ? dateFr(d.due) : "—"}</td>
                    <td className="num cell-strong">{fcfa(d.remaining, true)}</td>
                  </tr>
                ))}
                {data.dueSuppliers.length === 0 && (
                  <tr><td colSpan={5} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucune échéance.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <section className="card">
        <header className="card-head"><div><h2>Derniers mouvements bancaires</h2><p>30 derniers jours.</p></div></header>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Date</th><th>Libellé</th><th>Compte</th><th>Type</th><th className="num">Montant</th></tr></thead>
            <tbody>
              {data.recentTx.map((t, i) => (
                <tr key={i}>
                  <td className="cell-muted">{dateFr(t.date)}</td>
                  <td>{t.label ?? "—"}</td>
                  <td className="cell-muted">{t.account}</td>
                  <td className="cell-muted">{t.type}</td>
                  <td className={`num ${Number(t.amount) >= 0 ? "" : "cell-muted"}`} style={Number(t.amount) < 0 ? { color: "var(--red)" } : undefined}>
                    {fcfa(Math.abs(Number(t.amount)), true)}
                  </td>
                </tr>
              ))}
              {data.recentTx.length === 0 && (
                <tr><td colSpan={5} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucun mouvement.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
