import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext } from "@/lib/session";
import { amount } from "@/lib/format";
import { loadDsfPage } from "../data";
import { ControlsPanel, DsfTabs, SheetTable, YearPicker } from "../dsf-shared";

export const instant = false;

const str = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;

export default async function DsfCrPage({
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

  const cr = comp.sheetsN[2];
  const crN1 = comp.sheetsN1?.[2] ?? null;
  const labelN1 = comp.fiscalYearN1?.label ?? null;
  const resultat = cr.totals["RNET"] ?? 0;

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <header className="page-head">
        <div>
          <span className="eyebrow">Compte de résultat</span>
          <h1>Compte de résultat {year.label}</h1>
          <p>Produits et charges de l’exercice — classes 6 et 7.</p>
        </div>
        <div className="head-actions">
          <YearPicker years={years} currentId={year.id} basePath="/comptabilite/dsf/cr" />
          {ctx.can("accounting", "export") && (
            <a className="btn btn-sm btn-secondary" href={`/comptabilite/dsf/export?what=compte_resultat&ex=${year.id}`}>Exporter CSV</a>
          )}
        </div>
      </header>

      <DsfTabs current="/comptabilite/dsf/cr" fy={year.id} />

      <section className="card">
        <header className="card-head">
          <div><h2>Compte de résultat</h2><p>{cr.disclaimer}</p></div>
          <span className={`pill ${resultat >= 0 ? "green" : "red"}`}>
            <i />{resultat >= 0 ? "Bénéfice" : "Perte"} {amount(Math.abs(Math.round(resultat)))}
          </span>
        </header>
        <SheetTable sheet={cr} sheetN1={crN1} labelN={year.label} labelN1={labelN1} basePath="/comptabilite/dsf/cr" />
      </section>

      <ControlsPanel controls={comp.controls} compact />
    </div>
  );
}
