// Fenêtre « Balance âgée » (Aging) : solde de chaque tiers ventilé par
// ancienneté d'échéance ; total de ligne = solde comptable du tiers.

import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { CalendarClock, FileSpreadsheet } from "lucide-react";
import { getSessionContext } from "@/lib/session";
import { canSeeTiersBalance } from "@/lib/tiers-balance";
import { AGING_BUCKETS, buildAging } from "@/lib/aging";
import { Window, Stat, StatRow } from "@/components/window";
import { amount, dateFr } from "@/lib/format";

export const instant = false;

export default async function BalanceAgeePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  const sp = await searchParams;
  const canC = canSeeTiersBalance(ctx, "customer");
  const canS = canSeeTiersBalance(ctx, "supplier");
  if (!canC && !canS) redirect("/espace");
  const kind = sp.type === "fournisseurs" ? (canS ? "supplier" : "customer") : (canC ? "customer" : "supplier");
  const isC = kind === "customer";
  const data = await buildAging(ctx, kind);
  const late = data.totals.buckets.slice(1).reduce((a, b) => a + b, 0);
  const over = data.rows.filter((r) => r.creditLimit > 0 && r.total > r.creditLimit);

  return (
    <Window
      domain="comptabilite"
      eyebrow="Comptabilité tiers · SYSCOHADA"
      title="Balance âgée"
      subtitle={`${isC ? "Créances clients" : "Dettes fournisseurs"} par ancienneté au ${dateFr(data.today)}. Le total de chaque ligne est le solde comptable du tiers.`}
      icon={CalendarClock}
      actions={<a className="btn btn-secondary btn-sm" href={`/api/exports/balance-tiers?type=${isC ? "clients" : "fournisseurs"}&vue=agee&format=excel`} download><FileSpreadsheet size={14} /> Excel</a>}
    >
      <nav style={{ display: "flex", gap: 6 }}>
        {canC && <Link className={`btn btn-sm ${isC ? "btn-primary" : "btn-secondary"}`} href="/balance-agee?type=clients">Clients</Link>}
        {canS && <Link className={`btn btn-sm ${!isC ? "btn-primary" : "btn-secondary"}`} href="/balance-agee?type=fournisseurs">Fournisseurs</Link>}
        <Link className="btn btn-sm btn-secondary" href={`/creances-dettes?type=${isC ? "clients" : "fournisseurs"}`} style={{ marginLeft: "auto" }}>Créances / Dettes →</Link>
      </nav>

      <StatRow>
        <Stat label={isC ? "Total créances" : "Total dettes"} value={`${amount(data.totals.total)} F`} tone="accent" hint={`${data.rows.length} tiers`} />
        <Stat label="Non échu" value={`${amount(data.totals.buckets[0])} F`} tone="green" />
        <Stat label="Échu" value={`${amount(late)} F`} tone={late > 0 ? "red" : undefined} hint={`dont +90 j : ${amount(data.totals.buckets[4])} F`} />
        <Stat label="Non ventilé" value={`${amount(data.totals.other)} F`} hint="Acomptes, avoirs non imputés, ouverture" />
        {isC && <Stat label="Plafonds dépassés" value={over.length} tone={over.length ? "amber" : undefined} />}
      </StatRow>

      <section className="card">
        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Code</th><th>{isC ? "Client" : "Fournisseur"}</th>
                {AGING_BUCKETS.map((b) => <th key={b} className="num">{b}</th>)}
                <th className="num">Non ventilé</th><th className="num">Solde</th>{isC && <th className="num">Plafond</th>}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.id}>
                  <td className="cell-muted">{r.code}</td>
                  <td className="cell-strong"><Link href={`${isC ? "/clients" : "/fournisseurs"}?id=${r.id}`}>{r.name}</Link></td>
                  {r.buckets.map((v, i) => <td key={i} className="num" style={i >= 3 && v > 0 ? { color: "var(--red)", fontWeight: 600 } : undefined}>{v ? amount(v) : ""}</td>)}
                  <td className="num cell-muted">{Math.abs(r.other) > 0.005 ? amount(r.other) : ""}</td>
                  <td className="num cell-strong" style={r.total < 0 ? { color: "var(--amber, #b45309)" } : undefined}>{amount(r.total)}</td>
                  {isC && <td className="num" style={r.creditLimit > 0 && r.total > r.creditLimit ? { color: "var(--red)" } : { color: "var(--muted)" }}>{r.creditLimit ? amount(r.creditLimit) : "—"}</td>}
                </tr>
              ))}
              {data.rows.length === 0 && <tr><td colSpan={isC ? 10 : 9} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun encours.</td></tr>}
            </tbody>
            <tfoot>
              <tr className="cell-strong">
                <td colSpan={2}>Total</td>
                {data.totals.buckets.map((v, i) => <td key={i} className="num">{amount(v)}</td>)}
                <td className="num">{amount(data.totals.other)}</td>
                <td className="num solde-total">{amount(data.totals.total)}</td>
                {isC && <td />}
              </tr>
            </tfoot>
          </table>
        </div>
        <p style={{ margin: 0, padding: "8px 14px", fontSize: 11.5, color: "var(--muted)" }}>
          Un solde négatif signale {isC ? "un client créditeur (avance reçue, compte 419 au bilan)" : "un fournisseur débiteur (avance versée, compte 409 au bilan)"}.
        </p>
      </section>
    </Window>
  );
}
