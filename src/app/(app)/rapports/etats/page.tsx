import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { FileSpreadsheet, FileBarChart2 } from "lucide-react";
import Form from "next/form";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { amount, dateFr } from "@/lib/format";
import { Window } from "@/components/window";
import { listSalesReps } from "@/lib/sales-reps";
import { runReport, type ReportColumn, type ReportRow } from "@/lib/report-builder";
import { availableReports, canUseReports, readReportParams, reportAgencyIds } from "@/lib/report-params";
import { COUNTER_CUSTOMER_CODE } from "@/lib/sales";
import { ComboSelect } from "@/components/combo-select";
import { PdfPreviewButton } from "@/components/pdf-preview-button";

export const instant = false;

function cell(c: ReportColumn, v: ReportRow[string]) {
  if (v == null || v === "") return "—";
  if (c.kind === "money") return amount(Number(v));
  if (c.kind === "num") return Number(v).toLocaleString("fr-FR", { maximumFractionDigits: 3 });
  if (c.kind === "pct") return `${Number(v).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %`;
  if (c.kind === "date" && /^\d{4}-\d{2}-\d{2}$/.test(String(v))) return dateFr(String(v));
  return String(v);
}

/**
 * États & rapports : choix de l'état puis des critères (période, agence,
 * vendeuse, article, catégorie, client). Impression et export Excel / CSV.
 */
export default async function EtatsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx?.companyId) redirect("/connexion");
  if (!canUseReports(ctx)) redirect("/espace");
  const sp = await searchParams;
  const get = (k: string) => { const v = sp[k]; return (Array.isArray(v) ? v[0] : v) ?? null; };
  const { type, params, agence, list } = readReportParams(ctx, get);
  const def = list.find((r) => r.id === type) ?? null;

  const scope = reportAgencyIds(ctx);
  const [agencies, reps, categories, items, customers, suppliers] = await Promise.all([
    prisma.agency.findMany({ where: { id: { in: scope } }, select: { id: true, code: true, name: true }, orderBy: { code: "asc" } }),
    listSalesReps(ctx.companyId),
    prisma.itemCategory.findMany({ where: { companyId: ctx.companyId }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    def?.filters.includes("article") ? prisma.item.findMany({ where: { companyId: ctx.companyId, isActive: true }, select: { id: true, sku: true, name: true }, orderBy: { name: "asc" }, take: 3000 }) : Promise.resolve([]),
    def?.filters.includes("client") ? prisma.customer.findMany({ where: { companyId: ctx.companyId, isActive: true, code: { not: COUNTER_CUSTOMER_CODE } }, select: { id: true, code: true, name: true }, orderBy: { name: "asc" }, take: 3000 }) : Promise.resolve([]),
    def?.filters.includes("fournisseur") ? prisma.supplier.findMany({ where: { companyId: ctx.companyId }, select: { id: true, name: true }, orderBy: { name: "asc" }, take: 3000 }) : Promise.resolve([]),
  ]);
  const result = def ? await runReport(def.id, params) : null;

  const groups = [...new Set(availableReports(ctx).map((r) => r.group))];
  const query = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === "string" && v ? [[k, v]] : [])));
  const has = (f: string) => def?.filters.includes(f as never) ?? false;

  return (
    <Window
      domain="general" eyebrow="Pilotage" title="États & rapports" icon={FileBarChart2}
      subtitle="Choisissez un état, précisez vos critères (période, agence, vendeuse, article…) puis exportez en PDF, Excel ou CSV."
      actions={result && (
        <>
          <PdfPreviewButton url={`/api/rapports/etats?${query.toString()}&format=pdf`} title={def?.label ?? "État"} className="btn btn-primary btn-sm no-print" />
          <a className="btn btn-secondary btn-sm no-print" href={`/api/rapports/etats?${query.toString()}&format=excel`}><FileSpreadsheet size={14} /> Excel</a>
          <a className="btn btn-secondary btn-sm no-print" href={`/api/rapports/etats?${query.toString()}&format=csv`}>CSV</a>
        </>
      )}
    >
      <div className="rpt-layout">
        <nav className="card rpt-catalog no-print" aria-label="Catalogue des états">
          {groups.map((g) => (
            <div key={g} className="rpt-group">
              <h3>{g}</h3>
              {list.filter((r) => r.group === g).map((r) => {
                const q = new URLSearchParams(query);
                q.set("etat", r.id);
                return (
                  <Link key={r.id} href={`/rapports/etats?${q.toString()}`} className={r.id === type ? "is-active" : undefined} title={r.description}>
                    {r.label}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="rpt-main">
          {!def && (
            <section className="card card-body rpt-empty">
              <h2>Sélectionnez un état</h2>
              <p>Ventes par vendeuse, par article ou par agence, journal des ventes, statistiques et journal des achats, état des articles, mouvements de stocks, transferts, brouillard de caisse, statistiques et liste des clients, compte d&apos;exploitation et tableau d&apos;exploitation différentiel.</p>
            </section>
          )}

          {def && (
            <Form className="card rpt-filters no-print" action="/rapports/etats">
              <input type="hidden" name="etat" value={def.id} />
              {has("periode") && (
                <>
                  <label className="field"><span>Du</span><input type="date" name="du" defaultValue={params.du} /></label>
                  <label className="field"><span>Au</span><input type="date" name="au" defaultValue={params.au} /></label>
                </>
              )}
              {agencies.length > 1 && (
                <label className="field"><span>Agence / boutique</span>
                  <select name="agence" defaultValue={agence}>
                    <option value="">Toutes les agences</option>
                    {agencies.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
                  </select>
                </label>
              )}
              {has("vendeuse") && reps.length > 0 && (
                <label className="field"><span>Vendeuse</span>
                  <select name="vendeuse" defaultValue={params.repId ?? ""}>
                    <option value="">Toutes</option>
                    {reps.map((r) => <option key={r.id} value={r.id}>{r.name}{r.isActive ? "" : " (inactive)"}</option>)}
                  </select>
                </label>
              )}
              {has("categorie") && categories.length > 0 && (
                <label className="field"><span>Catégorie</span>
                  <select name="categorie" defaultValue={params.categoryId ?? ""}>
                    <option value="">Toutes</option>
                    {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </label>
              )}
              {has("article") && (
                <label className="field rpt-wide"><span>Article</span>
                  <ComboSelect name="article" defaultValue={params.itemId ?? ""}>
                    <option value="">Tous les articles</option>
                    {items.map((i) => <option key={i.id} value={i.id}>{i.sku} — {i.name}</option>)}
                  </ComboSelect>
                </label>
              )}
              {has("client") && (
                <label className="field rpt-wide"><span>Client</span>
                  <select name="client" defaultValue={params.customerId ?? ""}>
                    <option value="">Tous les clients</option>
                    {customers.map((c) => <option key={c.id} value={c.id}>{c.code} — {c.name}</option>)}
                  </select>
                </label>
              )}
              {has("fournisseur") && (
                <label className="field rpt-wide"><span>Fournisseur</span>
                  <select name="fournisseur" defaultValue={params.supplierId ?? ""}>
                    <option value="">Tous les fournisseurs</option>
                    {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </label>
              )}
              {has("liste") && (
                <label className="field"><span>Clients</span>
                  <select name="liste" key={params.clientKind ?? ""} defaultValue={params.clientKind ?? ""}>
                    <option value="">Confirmés et comptoir</option>
                    <option value="confirmes">Confirmés</option>
                    <option value="comptoir">Comptoir</option>
                  </select>
                </label>
              )}
              <button type="submit" className="btn btn-primary">Générer l&apos;état</button>
            </Form>
          )}

          {def && result && (
            <section className="card rpt-sheet">
              <header className="card-head">
                <div>
                  <h2>{def.label}</h2>
                  <p>
                    {has("periode") ? `Du ${dateFr(params.du)} au ${dateFr(params.au)} · ` : ""}
                    {params.agencyIds.length === 1 ? agencies.find((a) => a.id === params.agencyIds[0])?.name ?? "" : "Toutes agences"}
                    {params.repId ? ` · Vendeuse : ${reps.find((r) => r.id === params.repId)?.name ?? ""}` : ""}
                    {` · ${result.rows.length} ligne(s)`}
                  </p>
                </div>
              </header>
              {result.note && <p className="rpt-note">{result.note}</p>}
              <div className="table-wrap">
                <table className={`tbl tbl-compact rpt-table${result.fit ? " rpt-fit" : ""}`}>
                  <thead>
                    <tr>{result.columns.map((c) => <th key={c.key} className={c.kind && c.kind !== "text" && c.kind !== "date" ? "num" : undefined}>{c.label}</th>)}</tr>
                  </thead>
                  <tbody>
                    {result.rows.map((r, i) => (
                      <tr key={i} className={r._strong || (typeof r.label === "string" && /^(TOTAL|RÉSULTAT)/.test(r.label)) ? "rpt-subtotal" : undefined}>
                        {result.columns.map((c) => (
                          <td key={c.key} className={[c.kind && c.kind !== "text" && c.kind !== "date" ? "num" : "", c.wrap ? "cell-wrap" : ""].join(" ").trim() || undefined}
                            style={c.kind === "money" && Number(r[c.key]) < 0 ? { color: "var(--red)" } : undefined}>
                            {cell(c, r[c.key])}
                          </td>
                        ))}
                      </tr>
                    ))}
                    {result.rows.length === 0 && <tr><td colSpan={result.columns.length} className="empty-cell">Aucune donnée pour ces critères.</td></tr>}
                  </tbody>
                  {result.totals && result.rows.length > 0 && (
                    <tfoot>
                      <tr>{result.columns.map((c) => <th key={c.key} className={c.kind && c.kind !== "text" && c.kind !== "date" ? "num" : undefined}>{result.totals![c.key] != null ? cell(c.kind === "date" ? { ...c, kind: "text" } : c, result.totals![c.key]) : ""}</th>)}</tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </section>
          )}
        </div>
      </div>
    </Window>
  );
}
