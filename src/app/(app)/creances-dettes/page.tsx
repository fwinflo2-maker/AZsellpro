// Fenêtre « Créances / Dettes » (Receivable / Payable) : balance auxiliaire
// clients (411) ou fournisseurs (401) — total débit, total crédit, solde
// débiteur / créditeur par tiers, contrôle avec la balance générale.

import Form from "next/form";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { FileSpreadsheet, FileText, Scale } from "lucide-react";
import { getSessionContext } from "@/lib/session";
import { buildTiersBalance, canSeeTiersBalance, parseUntil } from "@/lib/tiers-balance";
import { Window, Stat, StatRow, fieldInput } from "@/components/window";
import { amount, dateFr } from "@/lib/format";

export const instant = false;

const str = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

export default async function CreancesDettesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  const sp = await searchParams;

  const canC = canSeeTiersBalance(ctx, "customer");
  const canS = canSeeTiersBalance(ctx, "supplier");
  if (!canC && !canS) redirect("/espace");
  const wanted = str(sp.type) === "fournisseurs" ? "supplier" : "customer";
  const kind = wanted === "supplier" ? (canS ? "supplier" : "customer") : (canC ? "customer" : "supplier");
  const isC = kind === "customer";

  const until = parseUntil(str(sp.au));
  const q = str(sp.q) ?? "";
  const all = str(sp.tous) === "1";
  const data = await buildTiersBalance(ctx, kind, { until, q, all });
  const canLedger = ctx.can("accounting", "view");
  const auIso = `${until.getFullYear()}-${String(until.getMonth() + 1).padStart(2, "0")}-${String(until.getDate()).padStart(2, "0")}`;
  const qs = (extra: Record<string, string>) => {
    const p = new URLSearchParams({ type: isC ? "clients" : "fournisseurs", au: auIso, ...(q ? { q } : {}), ...(all ? { tous: "1" } : {}), ...extra });
    return p.toString();
  };
  const net = data.totals.soldeD - data.totals.soldeC;
  const abnormal = data.rows.filter((r) => r.abnormal);
  const unNet = data.unattributed.debit - data.unattributed.credit;

  return (
    <Window
      domain="comptabilite"
      eyebrow="Comptabilité tiers · SYSCOHADA"
      title="Créances / Dettes"
      subtitle={`Balance ${isC ? "clients (411)" : "fournisseurs (401)"} arrêtée au ${dateFr(until)} — lue dans le grand livre.`}
      icon={Scale}
      actions={
        <>
          <a className="btn btn-secondary btn-sm" href={`/api/exports/balance-tiers?${qs({ format: "pdf" })}`} target="_blank" rel="noreferrer"><FileText size={14} /> PDF</a>
          <a className="btn btn-secondary btn-sm" href={`/api/exports/balance-tiers?${qs({ format: "excel" })}`} download><FileSpreadsheet size={14} /> Excel</a>
        </>
      }
    >
      <nav className="win-tabs" style={{ display: "flex", gap: 6 }}>
        {canC && <Link className={`btn btn-sm ${isC ? "btn-primary" : "btn-secondary"}`} href={`/creances-dettes?type=clients&au=${auIso}`}>Clients — créances</Link>}
        {canS && <Link className={`btn btn-sm ${!isC ? "btn-primary" : "btn-secondary"}`} href={`/creances-dettes?type=fournisseurs&au=${auIso}`}>Fournisseurs — dettes</Link>}
        <Link className="btn btn-sm btn-secondary" href="/balance-agee" style={{ marginLeft: "auto" }}>Balance âgée →</Link>
      </nav>

      <Form className="card" action="/creances-dettes" style={{ padding: 12, display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
        <input type="hidden" name="type" value={isC ? "clients" : "fournisseurs"} />
        <label className="field" style={{ margin: 0, flex: "0 0 160px" }}><span>Arrêtée au</span><input style={fieldInput} type="date" name="au" defaultValue={auIso} /></label>
        <label className="field" style={{ margin: 0, flex: "1 1 220px" }}><span>Rechercher</span><input style={fieldInput} name="q" defaultValue={q} placeholder="Nom, code, compte, téléphone" /></label>
        <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13, paddingBottom: 8 }}>
          <input type="checkbox" name="tous" value="1" defaultChecked={all} /> Inclure les tiers sans mouvement
        </label>
        <button className="btn btn-primary btn-sm" type="submit">Afficher</button>
      </Form>

      <StatRow>
        <Stat label="Total débit" value={`${amount(data.totals.debit)} F`} hint={isC ? "Factures, soldes d'ouverture" : "Règlements, retours, avoirs reçus"} />
        <Stat label="Total crédit" value={`${amount(data.totals.credit)} F`} hint={isC ? "Règlements, avoirs" : "Factures fournisseurs"} />
        <Stat label={isC ? "Créances nettes" : "Dettes nettes"} value={`${amount(Math.abs(net))} F ${net >= 0 ? "D" : "C"}`} tone="accent" hint={`${data.rows.length} tiers`} />
        <Stat label={isC ? "Clients créditeurs (419)" : "Fournisseurs débiteurs (409)"} value={`${amount(isC ? data.totals.soldeC : data.totals.soldeD)} F`} tone={abnormal.length ? "amber" : undefined} hint={`${abnormal.length} tiers — reclassés au bilan`} />
      </StatRow>

      {(Math.abs(unNet) > 0.005 || Math.abs(data.gap) > 0.005) && (
        <p className="form-error" style={{ margin: 0 }}>
          Contrôle balance générale : {Math.abs(unNet) > 0.005 && <>{amount(Math.abs(unNet))} F {unNet > 0 ? "D" : "C"} passés sur le collectif {isC ? "411" : "401"} sans tiers identifiable (écritures manuelles) — à réimputer sur le compte auxiliaire. </>}
          {Math.abs(data.gap) > 0.005 && <>{amount(Math.abs(data.gap))} F rattachés à une fiche {isC ? "client" : "fournisseur"} supprimée.</>}
        </p>
      )}

      <section className="card">
        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Compte</th><th>Code</th><th>{isC ? "Client" : "Fournisseur"}</th>
                <th className="num">Total débit</th><th className="num">Total crédit</th>
                <th className="num">Solde débiteur</th><th className="num">Solde créditeur</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.id}>
                  <td className="num cell-muted">
                    {r.account && r.accountId && canLedger
                      ? <Link href={`/comptabilite/grand-livre?compte=${r.accountId}`} title="Ouvrir le grand livre du tiers">{r.account}</Link>
                      : r.account ?? (isC ? "411" : "401")}
                  </td>
                  <td className="cell-muted"><Link href={`${isC ? "/clients" : "/fournisseurs"}?id=${r.id}`} title="Ouvrir la fiche">{r.code}</Link></td>
                  <td className="cell-strong">
                    <Link href={`/releves?type=${isC ? "clients" : "fournisseurs"}&id=${r.id}&au=${auIso}`} title="Relevé de compte">{r.name}</Link>
                    {!r.isActive && <span className="pill" style={{ marginLeft: 6 }}><i />Inactif</span>}
                    {r.abnormal && <span className="pill amber" style={{ marginLeft: 6 }} title={isC ? "Avance reçue — présentée en 419 au bilan" : "Avance versée — présentée en 409 au bilan"}><i />{isC ? "Créditeur" : "Débiteur"}</span>}
                  </td>
                  <td className="num">{amount(r.debit)}</td>
                  <td className="num">{amount(r.credit)}</td>
                  <td className="num">{r.soldeD ? amount(r.soldeD) : ""}</td>
                  <td className="num">{r.soldeC ? amount(r.soldeC) : ""}</td>
                </tr>
              ))}
              {data.rows.length === 0 && (
                <tr><td colSpan={7} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun mouvement sur la période.</td></tr>
              )}
            </tbody>
            <tfoot>
              <tr className="cell-strong">
                <td colSpan={3}>Total {isC ? "clients" : "fournisseurs"}</td>
                <td className="num">{amount(data.totals.debit)}</td>
                <td className="num">{amount(data.totals.credit)}</td>
                <td className="num solde-total">{amount(data.totals.soldeD)}</td>
                <td className="num solde-total">{amount(data.totals.soldeC)}</td>
              </tr>
              {!q && (
                <tr className="cell-muted">
                  <td colSpan={3}>Balance générale — comptes {isC ? "411 à 419" : "401 à 409"}</td>
                  <td className="num">{amount(data.general.debit)}</td>
                  <td className="num">{amount(data.general.credit)}</td>
                  <td className="num solde-total" colSpan={2}>
                    {(() => { const g = data.general.debit - data.general.credit; return `${amount(Math.abs(g))} ${g >= 0 ? "D" : "C"}`; })()}
                  </td>
                </tr>
              )}
            </tfoot>
          </table>
        </div>
      </section>
    </Window>
  );
}
