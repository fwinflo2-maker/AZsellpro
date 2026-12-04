import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext } from "@/lib/session";
import { listDsfNotes } from "@/lib/dsf/store";
import { loadDsfPage } from "../data";
import { DsfTabs, YearPicker } from "../dsf-shared";
import { NotesEditor } from "../dsf-client";

export const instant = false;

const str = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;

export default async function DsfNotesPage({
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
  const { years, year } = data;

  const notes = await listDsfNotes(ctx.companyId!, year.id);
  const canEdit = ctx.can("accounting", "edit");

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <header className="page-head">
        <div>
          <span className="eyebrow">Notes annexes</span>
          <h1>Notes annexes {year.label}</h1>
          <p>Liste paramétrable — les notes modèle s’appliquent à tous les exercices, les notes d’exercice priment.</p>
        </div>
        <div className="head-actions">
          <YearPicker years={years} currentId={year.id} basePath="/comptabilite/dsf/notes" />
          {ctx.can("accounting", "export") && (
            <a className="btn btn-sm btn-secondary" href={`/comptabilite/dsf/export?what=notes&ex=${year.id}`}>Exporter CSV</a>
          )}
        </div>
      </header>

      <DsfTabs current="/comptabilite/dsf/notes" fy={year.id} />

      {canEdit ? (
        <NotesEditor
          fiscalYearId={year.id}
          notes={notes.map((n) => ({
            id: n.id, ref: n.ref, title: n.title, body: n.body,
            sortOrder: n.sortOrder, fiscalYearId: n.fiscalYearId,
          }))}
        />
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {notes.map((n) => (
            <section key={n.id} className="card">
              <header className="card-head"><div><h2>{n.ref} — {n.title}</h2></div></header>
              <div className="card-body">
                <p style={{ fontSize: 13, whiteSpace: "pre-wrap", color: n.body ? "var(--ink-2)" : "var(--muted)" }}>
                  {n.body ?? "Non rédigée."}
                </p>
              </div>
            </section>
          ))}
          {notes.length === 0 && <p style={{ color: "var(--muted)" }}>Aucune note.</p>}
        </div>
      )}
    </div>
  );
}
