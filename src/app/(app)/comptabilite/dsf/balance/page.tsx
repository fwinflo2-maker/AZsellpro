import { redirect } from "next/navigation";
import { connection } from "next/server";
import Link from "next/link";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { getGrandLivre } from "@/lib/compta";
import { dateFr, amount } from "@/lib/format";
import { loadDsfPage } from "../data";
import { DsfTabs, YearPicker, ControlsPanel } from "../dsf-shared";

export const instant = false;

const str = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;

export default async function DsfBalancePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("accounting", "view")) redirect("/espace");

  const params = await searchParams;
  const data = await loadDsfPage(ctx, str(params.ex));
  if (!data) redirect("/comptabilite/dsf");
  const { years, year, comp } = data;

  const posteCode = str(params.poste);
  const sheetKey = str(params.sheet);
  const accountId = str(params.compte);
  const scopeIds = ctx.profile.scope === "all" ? undefined : scopeAgencyIds(ctx);

  // ─── Exploration : poste → comptes contributifs ──────────────────────────
  const sheet = comp.sheetsN.find((s) => s.key === sheetKey);
  const posteItem = posteCode && sheet ? sheet.items.find((i) => i.code === posteCode) : null;

  // ─── Exploration : compte → écritures ────────────────────────────────────
  const livre = accountId ? await getGrandLivre(ctx.companyId!, accountId, scopeIds) : null;
  const livreAccount = accountId ? comp.balanceN.find((b) => b.accountId === accountId) : null;

  const n1 = comp.balanceN1;
  const byCodeN1 = new Map((n1 ?? []).map((b) => [b.code, b]));

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <header className="page-head">
        <div>
          <span className="eyebrow">Balance générale — 6 colonnes</span>
          <h1>Balance {year.label}{comp.fiscalYearN1 ? ` vs ${comp.fiscalYearN1.label}` : ""}</h1>
          <p>Soldes d’ouverture, mouvements et soldes de clôture — écritures validées uniquement.</p>
        </div>
        <div className="head-actions">
          <YearPicker years={years} currentId={year.id} basePath="/comptabilite/dsf/balance" />
          {ctx.can("accounting", "export") && (
            <a className="btn btn-sm btn-secondary" href={`/comptabilite/dsf/export?what=balance&ex=${year.id}`}>
              Exporter CSV
            </a>
          )}
        </div>
      </header>

      <DsfTabs current="/comptabilite/dsf/balance" fy={year.id} />

      {posteItem && sheet && (
        <section className="card">
          <header className="card-head">
            <div>
              <h2>{sheet.title} — {posteItem.label}</h2>
              <p>{posteItem.accounts?.length ?? 0} compte(s) contributif(s) — cliquer un compte pour voir ses écritures.</p>
            </div>
            <Link href={`/comptabilite/dsf/balance?ex=${year.id}`} className="head-link">← Balance</Link>
          </header>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Compte</th><th>Libellé</th><th className="num">Montant N</th>{comp.fiscalYearN1 && <th className="num">Montant N-1</th>}</tr></thead>
              <tbody>
                {(posteItem.accounts ?? []).map((a) => {
                  const bN1 = comp.balanceN1?.find((b) => b.accountId === a.accountId);
                  return (
                    <tr key={a.accountId}>
                      <td className="num"><Link href={`/comptabilite/dsf/balance?ex=${year.id}&compte=${a.accountId}`} style={{ color: "var(--accent)" }}>{a.code}</Link></td>
                      <td className="cell-muted" style={{ fontSize: 12 }}>{a.label}</td>
                      <td className="num cell-strong">{amount(Math.round(a.contribution))}</td>
                      {comp.fiscalYearN1 && <td className="num cell-muted">{bN1 ? amount(Math.round(bN1.net)) : "—"}</td>}
                    </tr>
                  );
                })}
                {(posteItem.accounts ?? []).length === 0 && (
                  <tr><td colSpan={4} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucun compte contributif.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {accountId && livreAccount && (
        <section className="card">
          <header className="card-head">
            <div>
              <h2>Grand livre — {livreAccount.code} {livreAccount.label}</h2>
              <p>Écritures du compte sur l’exercice {year.label} (et antérieures).</p>
            </div>
            <Link href={`/comptabilite/dsf/balance?ex=${year.id}`} className="head-link">← Balance</Link>
          </header>
          <div className="table-wrap" style={{ maxHeight: 420, overflowY: "auto" }}>
            <table className="tbl">
              <thead><tr><th>Date</th><th>Journal</th><th>Pièce</th><th>Libellé</th><th className="num">Débit</th><th className="num">Crédit</th></tr></thead>
              <tbody>
                {(livre ?? []).map((l) => (
                  <tr key={l.id}>
                    <td className="cell-muted" style={{ whiteSpace: "nowrap" }}>{dateFr(l.entry.entryDate)}</td>
                    <td><span className="pill gray"><i />{l.entry.journal.code}</span></td>
                    <td className="cell-muted num" style={{ fontSize: 11 }}>{l.entry.reference ?? "—"}</td>
                    <td className="cell-strong" style={{ fontSize: 12 }}>{l.entry.label}</td>
                    <td className="num">{Number(l.debit) ? amount(Number(l.debit)) : ""}</td>
                    <td className="num">{Number(l.credit) ? amount(Number(l.credit)) : ""}</td>
                  </tr>
                ))}
                {(livre ?? []).length === 0 && (
                  <tr><td colSpan={6} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucune écriture.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <ControlsPanel controls={comp.controls} compact />

      <section className="card">
        <header className="card-head">
          <div>
            <h2>Balance {year.label}</h2>
            <p>{comp.balanceN.length} compte(s) mouvementé(s){comp.fiscalYearN1 ? ` — comparaison avec ${comp.fiscalYearN1.label}` : ""}</p>
          </div>
        </header>
        <div className="table-wrap" style={{ maxHeight: 620, overflowY: "auto" }}>
          <table className="tbl">
            <thead>
              <tr>
                <th>Compte</th><th>Libellé</th>
                <th className="num">Ouverture D</th><th className="num">Ouverture C</th>
                <th className="num">Mvt D</th><th className="num">Mvt C</th>
                <th className="num">Clôture D</th><th className="num">Clôture C</th>
                <th className="num">Solde</th>
                {comp.fiscalYearN1 && <th className="num">Solde {comp.fiscalYearN1.label}</th>}
              </tr>
            </thead>
            <tbody>
              {comp.balanceN.map((b) => {
                const p = byCodeN1.get(b.code);
                return (
                  <tr key={b.accountId}>
                    <td className="num">
                      <Link href={`/comptabilite/dsf/balance?ex=${year.id}&compte=${b.accountId}`} style={{ color: "var(--accent)" }}>{b.code}</Link>
                    </td>
                    <td className="cell-muted" style={{ fontSize: 12 }}>{b.label}</td>
                    <td className="num">{b.openDebit ? amount(b.openDebit) : "—"}</td>
                    <td className="num">{b.openCredit ? amount(b.openCredit) : "—"}</td>
                    <td className="num">{b.movDebit ? amount(b.movDebit) : "—"}</td>
                    <td className="num">{b.movCredit ? amount(b.movCredit) : "—"}</td>
                    <td className="num">{b.closeDebit ? amount(b.closeDebit) : "—"}</td>
                    <td className="num">{b.closeCredit ? amount(b.closeCredit) : "—"}</td>
                    <td className="num cell-strong" style={{ color: b.net >= 0 ? "var(--ink)" : "var(--red, #e5484d)" }}>{amount(b.net)}</td>
                    {comp.fiscalYearN1 && (
                      <td className="num cell-muted">{p ? amount(p.net) : "—"}</td>
                    )}
                  </tr>
                );
              })}
              {comp.balanceN.length === 0 && (
                <tr><td colSpan={10} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>Aucune écriture sur l’exercice.</td></tr>
              )}
            </tbody>
            {comp.balanceN.length > 0 && (
              <tfoot>
                <tr style={{ borderTop: "2px solid var(--line)", fontWeight: 700 }}>
                  <td colSpan={2} style={{ textAlign: "right", paddingRight: 12 }}>Totaux</td>
                  <td className="num">{amount(comp.balanceN.reduce((s, b) => s + b.openDebit, 0))}</td>
                  <td className="num">{amount(comp.balanceN.reduce((s, b) => s + b.openCredit, 0))}</td>
                  <td className="num">{amount(comp.balanceN.reduce((s, b) => s + b.movDebit, 0))}</td>
                  <td className="num">{amount(comp.balanceN.reduce((s, b) => s + b.movCredit, 0))}</td>
                  <td className="num solde-total">{amount(comp.balanceN.reduce((s, b) => s + b.closeDebit, 0))}</td>
                  <td className="num solde-total">{amount(comp.balanceN.reduce((s, b) => s + b.closeCredit, 0))}</td>
                  <td className="num solde-total">{amount(comp.balanceN.reduce((s, b) => s + b.net, 0))}</td>
                  {comp.fiscalYearN1 && <td />}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>
    </div>
  );
}
