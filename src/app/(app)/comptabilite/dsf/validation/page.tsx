import { redirect } from "next/navigation";
import { connection } from "next/server";
import Link from "next/link";
import { getSessionContext } from "@/lib/session";
import { checkStatementIntegrity } from "@/lib/dsf/store";
import { dateFr } from "@/lib/format";
import { loadDsfPage } from "../data";
import { ControlsPanel, DsfTabs, YearPicker } from "../dsf-shared";
import { ValidationForm } from "../dsf-client";

export const instant = false;

const str = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;

const INTEGRITY_LABELS: Record<string, { label: string; cls: string }> = {
  OK: { label: "Intègre", cls: "green" },
  SOURCES_MODIFIEES: { label: "Sources modifiées", cls: "red" },
  EMPREINTE_CASSEE: { label: "Empreinte cassée", cls: "red" },
  NON_VERIFIE: { label: "Non vérifié", cls: "gray" },
};

export default async function DsfValidationPage({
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
  const { years, year, comp, statements } = data;

  // Versions arrêtées de l’exercice affiché + la plus récente si aucune.
  const yearStatements = statements.filter((s) => s.fiscalYearId === year.id);
  const target = yearStatements.find((s) => s.kind === "LIASSE") ?? yearStatements[0] ?? statements[0] ?? null;
  const integrity = target ? await checkStatementIntegrity(target.id) : null;
  const canValidate = ctx.can("accounting", "edit");

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <header className="page-head">
        <div>
          <span className="eyebrow">Validation</span>
          <h1>Validation expert-comptable</h1>
          <p>Contrôles automatiques, intégrité des versions arrêtées et signatures de l’expert.</p>
        </div>
        <div className="head-actions">
          <YearPicker years={years} currentId={year.id} basePath="/comptabilite/dsf/validation" />
        </div>
      </header>

      <DsfTabs current="/comptabilite/dsf/validation" fy={year.id} />

      <ControlsPanel controls={comp.controls} />

      <section className="card">
        <header className="card-head">
          <div><h2>Versions arrêtées et intégrité</h2><p>Empreinte SHA-256 du snapshot + empreinte des écritures sources.</p></div>
        </header>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Exercice</th><th>Type</th><th>Arrêtée le</th><th>Empreinte</th><th>Intégrité</th><th>Validations</th></tr></thead>
            <tbody>
              {statements.map((s) => {
                const integ = s.id === target?.id ? integrity : null;
                const integLabel = integ ? INTEGRITY_LABELS[integ.status] : null;
                return (
                  <tr key={s.id}>
                    <td className="cell-strong">{s.fiscalYear.label}</td>
                    <td><span className="pill gray"><i />{s.kind === "LIASSE" ? "Liasse" : "Pro forma"}</span></td>
                    <td className="cell-muted">{dateFr(s.arreteAt)}</td>
                    <td className="cell-muted num" style={{ fontSize: 11 }}>{s.fingerprint.slice(0, 14)}…</td>
                    <td>
                      {integLabel ? (
                        <span className={`pill ${integLabel.cls}`}><i />{integLabel.label}</span>
                      ) : (
                        <Link href={`/comptabilite/dsf/validation?ex=${s.fiscalYearId}`} className="head-link">Vérifier →</Link>
                      )}
                    </td>
                    <td className="cell-muted">{s.validations.length}</td>
                  </tr>
                );
              })}
              {statements.length === 0 && (
                <tr><td colSpan={6} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune version arrêtée — arrêtez d’abord la liasse depuis la page de garde.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        {integrity && !integrity.ok && integrity.detail && (
          <div className="card-body"><p className="form-error">{integrity.detail}</p></div>
        )}
      </section>

      {target && (
        <section className="card">
          <header className="card-head">
            <div><h2>Signatures — {target.fiscalYear.label} ({target.kind === "LIASSE" ? "liasse" : "pro forma"})</h2><p>La validation est enregistrée au journal d’audit.</p></div>
          </header>
          <div className="card-body" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            {canValidate ? (
              <ValidationForm statementId={target.id} />
            ) : (
              <p style={{ fontSize: 12.5, color: "var(--muted)" }}>Votre profil est en lecture seule — la signature requiert le droit d’édition sur la comptabilité.</p>
            )}
            {target.validations.length > 0 && (
              <table className="tbl">
                <thead><tr><th>Date</th><th>Expert</th><th>Qualité</th><th>Décision</th><th>Écarts signalés</th></tr></thead>
                <tbody>
                  {target.validations.map((v) => (
                    <tr key={v.id}>
                      <td className="cell-muted">{dateFr(v.createdAt)}</td>
                      <td className="cell-strong">{v.expertName}</td>
                      <td className="cell-muted">{v.expertRole ?? "—"}</td>
                      <td><span className={`pill ${v.status === "VALIDE" ? "green" : "amber"}`}><i />{v.status === "VALIDE" ? "Validé" : "Écart"}</span></td>
                      <td className="cell-muted" style={{ fontSize: 12, whiteSpace: "pre-wrap" }}>{v.findings ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
