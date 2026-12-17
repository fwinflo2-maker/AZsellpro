// Fenêtre « Relevé de compte » : client, fournisseur, banque, caisse, caisse
// coffre, transferts, ventes, achats — ouverture, une ligne par pièce, débit, crédit, solde progressif.

import Form from "next/form";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { BookOpen, FileDown } from "lucide-react";
import { getSessionContext } from "@/lib/session";
import { STATEMENT_KINDS, buildStatement, canSeeStatement, parseStatementParams, statementAccounts, statementColumns, todayIso } from "@/lib/account-statement";
import { PdfPreviewButton } from "@/components/pdf-preview-button";
import { Window, Stat, StatRow, fieldInput } from "@/components/window";
import { ComboSelect } from "@/components/combo-select";
import { amount } from "@/lib/format";

export const instant = false;

const dateText = (v: string) => v.split("-").reverse().join("/");

export default async function RelevesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx?.companyId) redirect("/connexion");
  const sp = await searchParams;
  const { kind, id, from, until } = parseStatementParams((k) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined));
  if (!canSeeStatement(ctx, kind)) redirect("/espace");

  const accounts = await statementAccounts(ctx, kind);
  // Hors tiers, il y a peu de comptes : le premier est affiché d'office.
  const selected = id ?? (kind !== "client" && kind !== "fournisseur" ? accounts[0]?.id ?? null : null);
  const [debitLabel, creditLabel, balanceLabel] = statementColumns(kind);
  const data = selected ? await buildStatement(ctx, kind, selected, from, until) : null;
  const label = STATEMENT_KINDS.find((k) => k.kind === kind)!.label;
  const today = todayIso();
  const query = (du: string, au: string) => `/releves?type=${kind}${selected ? `&id=${selected}` : ""}&du=${du}&au=${au}`;
  const exportUrl = (format: string) => `/api/releves?type=${kind}&id=${selected}&du=${from}&au=${until}&format=${format}`;

  return (
    <Window
      domain={kind === "banque" ? "banque" : kind === "caisse" || kind === "coffre" || kind === "transferts" ? "caisses" : "tiers"}
      eyebrow={`Relevé de compte · ${label.toLowerCase()}`}
      title={data ? data.accountName : "Relevé de compte"}
      subtitle={data ? `Compte ${data.accountNo} — du ${dateText(from)} au ${dateText(until)}.` : "Choisissez le compte et la période."}
      icon={BookOpen}
      actions={data && (
        <>
          <PdfPreviewButton url={exportUrl("pdf")} title={data.accountName} className="btn btn-primary btn-sm" />
          <a className="btn btn-secondary btn-sm" href={exportUrl("pdf")}><FileDown size={13} /> PDF</a>
          <a className="btn btn-secondary btn-sm" href={exportUrl("excel")} download><FileDown size={13} /> Excel</a>
        </>
      )}
    >
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {STATEMENT_KINDS.filter((k) => canSeeStatement(ctx, k.kind)).map((k) => (
          <Link key={k.kind} className={`btn btn-sm ${k.kind === kind ? "btn-primary" : "btn-secondary"}`} href={`/releves?type=${k.kind}&du=${from}&au=${until}`}>{k.label}</Link>
        ))}
      </div>

      <Form key={`${kind}-${selected}-${from}-${until}`} className="card" action="/releves" style={{ padding: 12, display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
        <input type="hidden" name="type" value={kind} />
        <label className="field" style={{ margin: 0, flex: "1 1 280px" }}><span>{label}</span>
          <ComboSelect name="id" required defaultValue={selected ?? ""} style={fieldInput}>
            <option value="">Choisir un compte…</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
          </ComboSelect>
        </label>
        <label className="field" style={{ margin: 0, flex: "0 0 160px" }}><span>Du</span><input style={fieldInput} type="date" name="du" defaultValue={from} /></label>
        <label className="field" style={{ margin: 0, flex: "0 0 160px" }}><span>Au</span><input style={fieldInput} type="date" name="au" defaultValue={until} /></label>
        <button className="btn btn-primary btn-sm" type="submit">Afficher</button>
        <Link className="btn btn-secondary btn-sm" href={query(today, today)}>Aujourd&apos;hui</Link>
        <Link className="btn btn-secondary btn-sm" href={query(`${today.slice(0, 7)}-01`, today)}>Ce mois</Link>
        <Link className="btn btn-secondary btn-sm" href={query("2000-01-01", today)}>Depuis l&apos;origine</Link>
      </Form>

      {data && (
        <>
          <StatRow>
            <Stat label="Solde d'ouverture" value={amount(data.opening)} />
            <Stat label={`Total ${debitLabel.toLowerCase()}`} value={amount(data.totalDebit)} />
            <Stat label={`Total ${creditLabel.toLowerCase()}`} value={amount(data.totalCredit)} />
            <Stat label="Solde actuel" value={amount(data.closing)} tone="accent" />
          </StatRow>
          <section className="card">
            <div className="table-wrap">
              <table className="tbl tbl-compact">
                <thead>
                  <tr><th>Date</th><th>Type</th><th>N° pièce</th><th>Réf.</th><th>Désignation</th><th className="num">{debitLabel}</th><th className="num">{creditLabel}</th><th className="num">{balanceLabel}</th>{data.agency && <th>Agence</th>}</tr>
                </thead>
                <tbody>
                  <tr className="cell-strong">
                    <td>{dateText(from)}</td><td /><td /><td /><td>Solde d&apos;ouverture</td><td /><td />
                    <td className="num">{amount(data.opening)}</td>{data.agency && <td>{data.agency}</td>}
                  </tr>
                  {data.lines.map((l, i) => (
                    <tr key={i}>
                      <td>{l.date}<div className="cell-muted">{l.time}</div></td>
                      <td>{l.type}</td>
                      <td className="cell-muted">{l.number}</td>
                      <td className="cell-muted">{l.ref}</td>
                      <td className="cell-wrap">
                        {l.label}
                        {l.detail.map((d, j) => <div key={j} className="cell-muted">{d}</div>)}
                      </td>
                      <td className="num">{l.debit ? amount(l.debit) : ""}</td>
                      <td className="num">{l.credit ? amount(l.credit) : ""}</td>
                      <td className="num cell-strong">{amount(l.balance)}</td>
                      {data.agency && <td className="cell-muted">{data.agency}</td>}
                    </tr>
                  ))}
                  {data.lines.length === 0 && <tr><td colSpan={data.agency ? 9 : 8} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun mouvement sur la période.</td></tr>}
                </tbody>
                <tfoot>
                  <tr className="cell-strong">
                    <td colSpan={5}>Totaux de la période · solde actuel</td>
                    <td className="num">{amount(data.totalDebit)}</td><td className="num">{amount(data.totalCredit)}</td><td className="num solde-total">{amount(data.closing)}</td>{data.agency && <td />}
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>
          {(kind === "client" || kind === "fournisseur") && (
            <p className="cell-muted" style={{ margin: 0, fontSize: 12 }}>Solde positif : débiteur. Solde négatif : créditeur.</p>
          )}
        </>
      )}
      {selected && !data && <p className="form-error" style={{ margin: 0 }}>Compte introuvable dans votre périmètre.</p>}
    </Window>
  );
}
