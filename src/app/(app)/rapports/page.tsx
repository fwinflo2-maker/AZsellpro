import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { getReportsData } from "@/lib/reports";
import { fcfa } from "@/lib/format";
import { SalesChart } from "@/components/charts";
import { Stat } from "@/components/ui";
import { Package, ReceiptText, ShoppingCart, TrendingUp } from "lucide-react";
import { RapportsPdfButton } from "./rapports-pdf-button";

export const instant = false;

export default async function RapportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("reports", "view")) redirect("/espace");

  const params = await searchParams;
  const str = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
  const data = await getReportsData(ctx.companyId!, scopeAgencyIds(ctx), str(params.periode));

  const TYPE_LABEL: Record<string, string> = {
    QUOTE: "Devis", ORDER: "Commandes", DELIVERY: "Livraisons", INVOICE: "Factures", CREDIT_NOTE: "Avoirs",
  };

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <header className="page-head">
        <div>
          <span className="eyebrow">Pilotage · {data.period}</span>
          <h1>Tableaux de bord des ventes</h1>
          <p>Indicateurs commerciaux, stock et créances sur votre périmètre.</p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          {[["month", "Mois"], ["quarter", "Trimestre"], ["year", "Année"], ["all", "Tout"]].map(([k, l]) => (
            <a key={k} className={`btn btn-sm ${str(params.periode) === k || (!str(params.periode) && k === "month") ? "btn-primary" : "btn-secondary"}`}
              href={`/rapports?periode=${k}`}>{l}</a>
          ))}
          {ctx.can("reports", "export") && (
            <RapportsPdfButton
              period={data.period}
              kpis={[
                { label: "Chiffre d'affaires HT", value: fcfa(data.ca.value, true) },
                { label: "Achats HT", value: fcfa(data.achats, true) },
                { label: "Valeur du stock", value: fcfa(data.stockValue, true) },
                { label: "Créances clients", value: fcfa(data.receivable, true) },
              ]}
              tables={[
                {
                  title: "CA par agence",
                  headers: ["Agence", "Factures", "CA HT"],
                  rows: data.caByAgency.map((a) => [`${a.code} — ${a.name}`, a.count, fcfa(a.value, true)]),
                },
                {
                  title: "Top articles vendus",
                  headers: ["Article", "Quantité", "CA HT"],
                  rows: data.topItems.map((t) => [t.name, t.quantity, fcfa(t.total, true)]),
                },
                {
                  title: "Ancienneté des créances",
                  headers: ["Tranche", "Montant"],
                  rows: [
                    ["Non échues", fcfa(data.aging.current, true)],
                    ["1–30 jours de retard", fcfa(data.aging.d30, true)],
                    ["31–60 jours", fcfa(data.aging.d60, true)],
                    ["Plus de 60 jours", fcfa(data.aging.d90, true)],
                  ],
                },
              ]}
            />
          )}
        </div>
      </header>

      <section className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
        <Stat label="Chiffre d'affaires HT" value={fcfa(data.ca.value, true)} sub={`${data.ca.count} facture(s)`} icon={TrendingUp} />
        <Stat label="Achats HT" value={fcfa(data.achats, true)} icon={ShoppingCart} />
        <Stat label="Valeur du stock" value={fcfa(data.stockValue, true)} sub="coût d'achat" icon={Package} />
        <Stat label="Créances clients" value={fcfa(data.receivable, true)} sub="non soldées" icon={ReceiptText} />
      </section>

      <section className="grid grid-main">
        <article className="card">
          <header className="card-head"><div><h2>Évolution du CA HT — 12 mois</h2><p>Factures validées nettes des avoirs — millions de FCFA</p></div></header>
          <SalesChart data={data.monthly.map((m) => ({ label: m.label, ventes: m.value / 1_000_000, achats: 0 }))} />
        </article>

        <article className="card">
          <header className="card-head"><div><h2>CA HT par agence</h2><p>{data.period}</p></div></header>
          <div className="table-wrap" style={{ marginTop: 8 }}>
            <table className="tbl">
              <thead><tr><th>Agence</th><th className="num">Factures</th><th className="num">CA</th></tr></thead>
              <tbody>
                {data.caByAgency.map((a) => (
                  <tr key={a.code}>
                    <td className="cell-strong">{a.code} — {a.name}</td>
                    <td className="num">{a.count}</td>
                    <td className="num cell-strong">{fcfa(a.value, true)}</td>
                  </tr>
                ))}
                {data.caByAgency.length === 0 && <tr><td colSpan={3} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucune vente.</td></tr>}
              </tbody>
            </table>
          </div>
        </article>
      </section>

      <section className="grid grid-main">
        <article className="card">
          <header className="card-head"><div><h2>Top articles vendus</h2><p>Quantités sur la période</p></div></header>
          <div className="table-wrap" style={{ marginTop: 8 }}>
            <table className="tbl">
              <thead><tr><th>Article</th><th className="num">Quantité</th><th className="num">CA</th></tr></thead>
              <tbody>
                {data.topItems.map((t, i) => (
                  <tr key={i}>
                    <td className="cell-strong" style={{ fontSize: 12 }}>{t.name}</td>
                    <td className="num">{t.quantity}</td>
                    <td className="num cell-strong">{fcfa(t.total, true)}</td>
                  </tr>
                ))}
                {data.topItems.length === 0 && <tr><td colSpan={3} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucune vente.</td></tr>}
              </tbody>
            </table>
          </div>
        </article>

        <article className="card">
          <header className="card-head"><div><h2>Ancienneté des créances</h2><p>Factures clients non soldées</p></div></header>
          <div className="card-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {([
              ["Non échues", data.aging.current, "var(--green, #12805c)"],
              ["1–30 jours de retard", data.aging.d30, "var(--amber, #b45309)"],
              ["31–60 jours", data.aging.d60, "#c2410c"],
              ["Plus de 60 jours", data.aging.d90, "var(--red, #dc2626)"],
            ] as const).map(([label, value, color]) => (
              <div className="list-row" key={label}>
                <div className="grow"><b style={{ fontSize: 13 }}>{label}</b></div>
                <span className="amount-col num" style={{ color }}>{fcfa(value, true)}</span>
              </div>
            ))}
            <div className="tbl-foot" style={{ padding: "12px 0 0", borderTop: "1px solid var(--line-2)", display: "flex", justifyContent: "space-between" }}>
              <span>Total créances</span>
              <b className="num">{fcfa(data.receivable, true)}</b>
            </div>
          </div>
        </article>
      </section>

      <article className="card">
        <header className="card-head"><div><h2>Volume documentaire</h2><p>Nombre de documents par type</p></div></header>
        <div className="card-body" style={{ display: "flex", gap: 24, flexWrap: "wrap" }}>
          {data.docCounts.map((d) => (
            <div key={d.type} style={{ textAlign: "center" }}>
              <div className="num" style={{ fontSize: 26, fontWeight: 700 }}>{d.count}</div>
              <small style={{ color: "var(--muted)" }}>{TYPE_LABEL[d.type] ?? d.type}</small>
            </div>
          ))}
        </div>
      </article>
    </div>
  );
}
