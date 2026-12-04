import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext } from "@/lib/session";
import { listDsfMappingRules } from "@/lib/dsf/store";
import { DsfTabs, YearPicker } from "../dsf-shared";
import { MappingEditor } from "../dsf-client";
import { loadDsfPage } from "../data";

export const instant = false;

const str = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;

export default async function DsfMappingPage({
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
  const years = data?.years ?? [];
  const yearId = data?.year.id ?? null;

  const rules = await listDsfMappingRules(ctx.companyId!);
  const canEdit = ctx.can("accounting", "edit");

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <header className="page-head">
        <div>
          <span className="eyebrow">Paramétrage</span>
          <h1>Table de correspondance</h1>
          <p>Compte → poste du bilan, du compte de résultat et du tableau des flux. Modifiable, chaque changement est audité.</p>
        </div>
        <div className="head-actions">
          {data && <YearPicker years={years} currentId={yearId} basePath="/comptabilite/dsf/correspondances" />}
        </div>
      </header>

      <DsfTabs current="/comptabilite/dsf/correspondances" fy={yearId} />

      {canEdit ? (
        <MappingEditor rules={rules.map((r) => ({ id: r.id, accountCode: r.accountCode, sheet: r.sheet, poste: r.poste, sign: r.sign, note: r.note }))} />
      ) : (
        <section className="card">
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Compte</th><th>État</th><th>Poste</th><th>Signe</th><th>Note</th></tr></thead>
              <tbody>
                {rules.map((r) => (
                  <tr key={r.id}>
                    <td className="cell-strong num">{r.accountCode}</td>
                    <td className="cell-muted" style={{ fontSize: 12 }}>{r.sheet}</td>
                    <td><span className="pill blue"><i />{r.poste}</span></td>
                    <td className="num">{r.sign === -1 ? "−1" : "+1"}</td>
                    <td className="cell-muted" style={{ fontSize: 11.5 }}>{r.note ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
