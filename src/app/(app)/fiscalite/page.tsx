import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Landmark, Percent, ReceiptText, Scale } from "lucide-react";
import { getSessionContext } from "@/lib/session";
import { getTaxSummary } from "@/lib/fiscalite";
import { fcfa } from "@/lib/format";
import { Stat } from "@/components/ui";

export const instant = false;

export default async function FiscalitePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("tax", "view")) redirect("/espace");

  const params = await searchParams;
  const period = (Array.isArray(params.periode) ? params.periode[0] : params.periode) ?? "month";
  const t = await getTaxSummary(ctx.companyId!, period);

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <header className="page-head">
        <div>
          <span className="eyebrow">DGI · {t.period}</span>
          <h1>Fiscalité</h1>
          <p>TVA collectée et déductible calculées depuis les écritures comptables postées.</p>
        </div>
        <nav className="seg" aria-label="Période">
          {[["month", "Mois"], ["year", "Année"], ["all", "Tout"]].map(([k, l]) => (
            <Link key={k} className={period === k ? "is-active" : undefined} aria-current={period === k ? "page" : undefined} href={`/fiscalite?periode=${k}`}>{l}</Link>
          ))}
        </nav>
      </header>

      <section className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
        <Stat label="TVA collectée (443)" value={fcfa(t.tvaCollectee)} unit="FCFA" sub="Facturée sur les ventes" icon={ReceiptText} />
        <Stat label="TVA déductible (445)" value={fcfa(t.tvaDeductible)} unit="FCFA" sub="Récupérable sur les achats" icon={Percent} />
        <Stat
          label="TVA nette à payer (444)"
          value={fcfa(t.netTva)}
          unit="FCFA"
          sub={t.netTva >= 0 ? "Collectée − déductible" : "Crédit de TVA reportable (4449)"}
          icon={Scale}
        />
        <Stat label="Retenues à la source (447)" value={fcfa(t.retenues)} unit="FCFA" sub="Reverse charge / retenues" icon={Landmark} />
      </section>

      <article className="card">
        <header className="card-head"><div><h2>Taux configurés</h2><p>Référentiel fiscal de la société</p></div></header>
        <div className="table-wrap" style={{ marginTop: 8 }}>
          <table className="tbl">
            <thead><tr><th>Code</th><th>Libellé</th><th>Type</th><th className="num">Taux</th><th>État</th></tr></thead>
            <tbody>
              {t.rates.map((r) => (
                <tr key={r.code}>
                  <td className="cell-strong num">{r.code}</td>
                  <td>{r.label}</td>
                  <td><span className={`pill ${r.type === "VAT" ? "blue" : "amber"}`}><i />{r.type === "VAT" ? "TVA" : "Retenue"}</span></td>
                  <td className="num cell-strong">{r.rate} %</td>
                  <td><span className="pill green"><i />Actif</span></td>
                </tr>
              ))}
              {t.rates.length === 0 && <tr><td colSpan={5} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucun taux configuré.</td></tr>}
            </tbody>
          </table>
        </div>
      </article>
    </div>
  );
}
