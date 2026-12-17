// Fenêtre « Système minimal de trésorerie » (SMT, SYSCOHADA révisé) :
// éligibilité, livre des recettes et des dépenses, états simplifiés.

import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { FileSpreadsheet, Wallet } from "lucide-react";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { smtStatements, SMT_ACTIVITY_LABEL, SMT_THRESHOLDS, type SmtActivity } from "@/lib/smt";
import { Window, Stat, StatRow, fieldInput } from "@/components/window";
import { amount, dateFr } from "@/lib/format";
import { saveSmtConfigAction } from "./actions";

export const instant = false;

const str = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export default async function SmtPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("accounting", "view")) redirect("/espace");
  const sp = await searchParams;
  const companyId = ctx.companyId!;
  const vue = str(sp.vue) === "livre" ? "livre" : "etats";

  const years = await prisma.fiscalYear.findMany({ where: { companyId }, orderBy: { startDate: "desc" }, select: { id: true, label: true, startDate: true, endDate: true, status: true } });
  const year = years.find((y) => y.id === str(sp.exercice)) ?? years.find((y) => y.status === "OPEN") ?? years[0];
  const now = new Date();
  const from = year?.startDate ?? new Date(now.getFullYear(), 0, 1);
  const to = year ? new Date(year.endDate.getTime() + 86_399_000) : now;
  const s = await smtStatements(companyId, from, to);
  const canEdit = ctx.can("accounting", "edit");
  const base = `/comptabilite/smt?${year ? `exercice=${year.id}&` : ""}`;
  // Solde cumulé du livre, calculé avant le rendu.
  const runningBalances = s.book.reduce<number[]>((acc, b) => { acc.push((acc.at(-1) ?? s.cash.opening) + b.receipt - b.expense); return acc; }, []);

  return (
    <Window domain="comptabilite" eyebrow="Comptabilité · SYSCOHADA révisé" title="Système minimal de trésorerie (SMT)"
      subtitle={`Très petites entités — comptabilité de trésorerie. Exercice ${year?.label ?? "courant"} (${dateFr(from)} → ${dateFr(to)}).`}
      icon={Wallet}
      actions={<a className="btn btn-secondary btn-sm" href={`/api/exports/smt?du=${iso(from)}&au=${iso(to)}`} download><FileSpreadsheet size={14} /> Livre Excel</a>}>
      {str(sp.ok) && <p className="win-notice" style={{ margin: 0 }}>Régime comptable enregistré.</p>}

      <div className="win-split">
        <form className="card win-form" action={saveSmtConfigAction}>
          <header className="card-head"><div><h2>Régime comptable</h2><p>Seuils de chiffre d&apos;affaires annuel HT (AUDCIF révisé).</p></div></header>
          <div className="card-body" style={{ display: "grid", gap: 10 }}>
            <label className="field" style={{ margin: 0 }}><span>Système appliqué</span>
              <select style={fieldInput} name="system" defaultValue={s.config.system} disabled={!canEdit}>
                <option value="normal">Système normal (bilan, CR, TFT, notes)</option>
                <option value="smt">Système minimal de trésorerie</option>
              </select>
            </label>
            <label className="field" style={{ margin: 0 }}><span>Activité principale</span>
              <select style={fieldInput} name="activity" defaultValue={s.config.activity} disabled={!canEdit}>
                {(Object.keys(SMT_THRESHOLDS) as SmtActivity[]).map((a) => <option key={a} value={a}>{SMT_ACTIVITY_LABEL[a]} — seuil {amount(SMT_THRESHOLDS[a])} F</option>)}
              </select>
            </label>
            <div style={{ fontSize: 12.5, padding: 10, borderRadius: 8, background: s.eligibility.eligible ? "var(--green-soft, #ecfdf5)" : "var(--red-soft, #fef2f2)" }}>
              CA HT de l&apos;exercice : <b>{amount(s.eligibility.turnover)} F</b> pour un seuil de {amount(s.eligibility.threshold)} F.<br />
              {s.eligibility.eligible
                ? "L'entité peut tenir le SMT."
                : "Seuil dépassé : le système normal est obligatoire (sortie du SMT à l'exercice suivant le dépassement)."}
            </div>
            {s.config.system === "smt" && !s.eligibility.eligible && <p className="form-error" style={{ margin: 0 }}>Incohérence : SMT déclaré alors que le seuil est dépassé.</p>}
            <p style={{ margin: 0, fontSize: 11.5, color: "var(--muted)" }}>
              Le livre est tiré automatiquement des écritures de caisse, banque et mobile money : aucune double saisie. Le système normal reste toujours disponible.
            </p>
          </div>
          {canEdit && <footer className="win-form-foot"><button className="btn btn-primary" type="submit">Enregistrer</button></footer>}
        </form>

        <div style={{ display: "grid", gap: 14, alignContent: "start" }}>
          <nav style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <Link className={`btn btn-sm ${vue === "etats" ? "btn-primary" : "btn-secondary"}`} href={`${base}vue=etats`}>États SMT</Link>
            <Link className={`btn btn-sm ${vue === "livre" ? "btn-primary" : "btn-secondary"}`} href={`${base}vue=livre`}>Livre recettes-dépenses</Link>
            {years.length > 1 && years.map((y) => (
              <Link key={y.id} className="btn btn-sm btn-secondary" style={y.id === year?.id ? { fontWeight: 700 } : undefined} href={`/comptabilite/smt?exercice=${y.id}&vue=${vue}`}>{y.label}</Link>
            ))}
          </nav>
          <StatRow>
            <Stat label="Trésorerie d'ouverture" value={`${amount(s.cash.opening)} F`} />
            <Stat label="Recettes" value={`${amount(s.totalIn)} F`} tone="green" />
            <Stat label="Dépenses" value={`${amount(s.totalOut)} F`} tone="red" />
            <Stat label="Trésorerie de clôture" value={`${amount(s.cash.closing)} F`} tone="accent" />
          </StatRow>

          {vue === "etats" ? (
            <>
              <section className="card">
                <header className="card-head"><div><h2>Tableau des recettes et des dépenses</h2><p>Mouvements de trésorerie par nature.</p></div></header>
                <div className="table-wrap">
                  <table className="tbl">
                    <tbody>
                      <tr className="cell-strong"><td colSpan={2}>RECETTES</td></tr>
                      {s.receipts.map((r) => <tr key={r.category}><td>{r.category}</td><td className="num">{amount(r.amount)}</td></tr>)}
                      <tr className="cell-strong"><td>Total recettes (A)</td><td className="num">{amount(s.totalIn)}</td></tr>
                      <tr className="cell-strong"><td colSpan={2}>DÉPENSES</td></tr>
                      {s.expenses.map((r) => <tr key={r.category}><td>{r.category}</td><td className="num">{amount(r.amount)}</td></tr>)}
                      <tr className="cell-strong"><td>Total dépenses (B)</td><td className="num">{amount(s.totalOut)}</td></tr>
                      <tr className="cell-strong"><td>Variation de trésorerie (A − B)</td><td className="num">{amount(s.cash.flow)}</td></tr>
                      <tr className="cell-muted"><td>Contrôle : clôture − ouverture</td><td className="num">{amount(s.cash.closing - s.cash.opening)}</td></tr>
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="card">
                <header className="card-head"><div><h2>Compte de résultat SMT</h2><p>Recettes et dépenses d&apos;exploitation corrigées des variations de stocks, créances et dettes.</p></div></header>
                <div className="table-wrap">
                  <table className="tbl">
                    <tbody>
                      <tr><td>Recettes d&apos;exploitation encaissées</td><td className="num">{amount(s.result.opIn)}</td></tr>
                      <tr><td>Dépenses d&apos;exploitation payées</td><td className="num">− {amount(s.result.opOut)}</td></tr>
                      <tr><td>Variation des stocks</td><td className="num">{amount(s.result.dStock)}</td></tr>
                      <tr><td>Variation des créances clients</td><td className="num">{amount(s.result.dRecv)}</td></tr>
                      <tr><td>Variation des dettes fournisseurs</td><td className="num">− {amount(s.result.dPay)}</td></tr>
                      <tr className="cell-strong"><td>Résultat de l&apos;exercice</td><td className="num" style={{ color: s.result.value >= 0 ? "var(--green)" : "var(--red)" }}>{amount(s.result.value)}</td></tr>
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="card">
                <header className="card-head"><div><h2>Bilan SMT au {dateFr(to)}</h2><p>Situation simplifiée.</p></div></header>
                <div className="table-wrap">
                  <table className="tbl">
                    <thead><tr><th>Actif</th><th className="num">Montant</th><th>Passif</th><th className="num">Montant</th></tr></thead>
                    <tbody>
                      <tr><td>Immobilisations</td><td className="num">{amount(s.balance.fixed)}</td><td>Capitaux propres (compte exploitant)</td><td className="num">{amount(s.balance.equity)}</td></tr>
                      <tr><td>Stocks</td><td className="num">{amount(s.balance.stocks)}</td><td>Résultat de l&apos;exercice</td><td className="num">{amount(s.result.value)}</td></tr>
                      <tr><td>Créances clients</td><td className="num">{amount(s.balance.receivables)}</td><td>Emprunts</td><td className="num">{amount(s.balance.loans)}</td></tr>
                      <tr><td>Trésorerie (caisse, banque, mobile money)</td><td className="num">{amount(s.balance.cash)}</td><td>Dettes fournisseurs</td><td className="num">{amount(s.balance.payables)}</td></tr>
                    </tbody>
                  </table>
                </div>
                <p style={{ margin: 0, padding: "8px 14px", fontSize: 11.5, color: "var(--muted)" }}>
                  Les notes annexes SMT (méthodes, engagements, informations complémentaires) se rédigent dans Comptabilité → Liasse DSF → Notes.
                </p>
              </section>
            </>
          ) : (
            <section className="card">
              <header className="card-head"><div><h2>Livre des recettes et des dépenses</h2><p>{s.book.length} mouvement(s) — virements internes exclus.</p></div></header>
              <div className="table-wrap">
                <table className="tbl">
                  <thead><tr><th>Date</th><th>Pièce</th><th>Libellé</th><th>Rubrique</th><th>Trés.</th><th className="num">Recette</th><th className="num">Dépense</th><th className="num">Solde</th></tr></thead>
                  <tbody>
                    <tr className="cell-muted"><td>{dateFr(from)}</td><td /><td>Trésorerie d&apos;ouverture</td><td /><td /><td /><td /><td className="num">{amount(s.cash.opening)}</td></tr>
                    {s.book.map((b, i) => {
                      const running = runningBalances[i];
                      return (
                        <tr key={i}>
                          <td>{dateFr(b.date)}</td>
                          <td className="cell-muted num">{b.reference ?? b.journal}</td>
                          <td>{b.label}</td>
                          <td className="cell-muted" style={{ fontSize: 12 }}>{b.category}</td>
                          <td className="cell-muted">{b.treasury}</td>
                          <td className="num">{b.receipt ? amount(b.receipt) : ""}</td>
                          <td className="num">{b.expense ? amount(b.expense) : ""}</td>
                          <td className="num cell-strong">{amount(running)}</td>
                        </tr>
                      );
                    })}
                    {s.book.length === 0 && <tr><td colSpan={8} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun mouvement de trésorerie sur l&apos;exercice.</td></tr>}
                  </tbody>
                  <tfoot>
                    <tr className="cell-strong"><td colSpan={5}>Totaux</td><td className="num">{amount(s.totalIn)}</td><td className="num">{amount(s.totalOut)}</td><td className="num solde-total">{amount(s.cash.closing)}</td></tr>
                  </tfoot>
                </table>
              </div>
            </section>
          )}
        </div>
      </div>
    </Window>
  );
}
