import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext } from "@/lib/session";
import { amount } from "@/lib/format";
import { loadDsfPage } from "../data";
import { ControlsPanel, DsfTabs, SheetTable, YearPicker } from "../dsf-shared";

export const instant = false;

const str = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;

export default async function DsfBilanPage({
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

  const actif = comp.sheetsN[0];
  const passif = comp.sheetsN[1];
  const actifN1 = comp.sheetsN1?.[0] ?? null;
  const passifN1 = comp.sheetsN1?.[1] ?? null;
  const labelN1 = comp.fiscalYearN1?.label ?? null;
  const ecart = (actif.totals["TA"] ?? 0) - (passif.totals["TP"] ?? 0);

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <header className="page-head">
        <div>
          <span className="eyebrow">Bilan</span>
          <h1>Bilan {year.label}</h1>
          <p>Actif et passif — soldes de clôture de l’exercice{labelN1 ? `, comparés à ${labelN1} (pro forma)` : ""}.</p>
        </div>
        <div className="head-actions">
          <YearPicker years={years} currentId={year.id} basePath="/comptabilite/dsf/bilan" />
          {ctx.can("accounting", "export") && (
            <a className="btn btn-sm btn-secondary" href={`/comptabilite/dsf/export?what=bilan_actif&ex=${year.id}`}>Actif CSV</a>
          )}
          {ctx.can("accounting", "export") && (
            <a className="btn btn-sm btn-secondary" href={`/comptabilite/dsf/export?what=bilan_passif&ex=${year.id}`}>Passif CSV</a>
          )}
        </div>
      </header>

      <DsfTabs current="/comptabilite/dsf/bilan" fy={year.id} />

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20, alignItems: "start" }}>
        <section className="card">
          <header className="card-head">
            <div><h2>Actif</h2><p>{actif.disclaimer}</p></div>
            <span className="pill blue"><i />{amount(Math.round(actif.totals["TA"] ?? 0))}</span>
          </header>
          <SheetTable sheet={actif} sheetN1={actifN1} labelN={year.label} labelN1={labelN1} basePath="/comptabilite/dsf/bilan" />
        </section>
        <section className="card">
          <header className="card-head">
            <div><h2>Passif</h2><p>{passif.disclaimer}</p></div>
            <span className="pill violet"><i />{amount(Math.round(passif.totals["TP"] ?? 0))}</span>
          </header>
          <SheetTable sheet={passif} sheetN1={passifN1} labelN={year.label} labelN1={labelN1} basePath="/comptabilite/dsf/bilan" />
        </section>
      </div>

      <p style={{ fontSize: 12.5, color: Math.abs(ecart) < 0.01 ? "var(--green)" : "var(--red, #e5484d)", fontWeight: 600 }}>
        Écart actif − passif : {amount(Math.round(ecart))} {Math.abs(ecart) < 0.01 ? "— bilan équilibré" : "— anomalie bloquante"}
      </p>

      <ControlsPanel controls={comp.controls} compact />
    </div>
  );
}
