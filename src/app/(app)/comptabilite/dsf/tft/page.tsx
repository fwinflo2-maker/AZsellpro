import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext } from "@/lib/session";
import { amount } from "@/lib/format";
import { loadDsfPage } from "../data";
import { ControlsPanel, DsfTabs, SheetTable, YearPicker } from "../dsf-shared";

export const instant = false;

const str = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;

export default async function DsfTftPage({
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

  const tft = comp.sheetsN[3];
  const tftN1 = comp.sheetsN1?.[3] ?? null;
  const labelN1 = comp.fiscalYearN1?.label ?? null;

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <header className="page-head">
        <div>
          <span className="eyebrow">Trésorerie</span>
          <h1>Tableau des flux de trésorerie {year.label}</h1>
          <p>Méthode directe simplifiée — mouvements de trésorerie ventilés par compte de contrepartie.</p>
        </div>
        <div className="head-actions">
          <YearPicker years={years} currentId={year.id} basePath="/comptabilite/dsf/tft" />
          {ctx.can("accounting", "export") && (
            <a className="btn btn-sm btn-secondary" href={`/comptabilite/dsf/export?what=tresorerie&ex=${year.id}`}>Exporter CSV</a>
          )}
        </div>
      </header>

      <DsfTabs current="/comptabilite/dsf/tft" fy={year.id} />

      <section className="card">
        <header className="card-head">
          <div><h2>Flux de trésorerie</h2><p>{tft.disclaimer}</p></div>
          <span className="pill blue"><i />Clôture {amount(Math.round(tft.totals["TRS_FIN"] ?? 0))}</span>
        </header>
        <SheetTable sheet={tft} sheetN1={tftN1} labelN={year.label} labelN1={labelN1} basePath="/comptabilite/dsf/tft" />
      </section>

      <ControlsPanel controls={comp.controls} compact />
    </div>
  );
}
