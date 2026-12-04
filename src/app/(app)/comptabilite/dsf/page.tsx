import { redirect } from "next/navigation";
import { connection } from "next/server";
import Link from "next/link";
import { Download, FileDown, Printer } from "lucide-react";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { checkStatementIntegrity } from "@/lib/dsf/store";
import { amount, dateFr } from "@/lib/format";
import { loadDsfPage } from "./data";
import { ControlsPanel, DsfTabs, GardesAndFiches, YearPicker } from "./dsf-shared";
import { ArreterButton } from "./dsf-client";

export const instant = false;

export default async function DsfPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("accounting", "view")) redirect("/espace");

  const params = await searchParams;
  const exId = (Array.isArray(params.ex) ? params.ex[0] : params.ex) ?? null;
  const data = await loadDsfPage(ctx, exId);
  if (!data) {
    return (
      <div className="page-stack">
        <DsfTabs current="/comptabilite/dsf" />
        <section className="card"><div className="card-body" style={{ padding: 28, textAlign: "center", color: "var(--muted)" }}>
          Aucun exercice comptable. Créez-en un dans Administration → Paramétrage → Exercices.
        </div></section>
      </div>
    );
  }

  const { years, year, comp, statements } = data;
  const company = await prisma.company.findUnique({ where: { id: ctx.companyId! } });
  const yearStatement = statements.find((s) => s.fiscalYearId === year.id && s.kind === "LIASSE");
  const integrity = yearStatement ? await checkStatementIntegrity(yearStatement.id) : null;

  const canArreter = ctx.can("accounting", "close") && ctx.hasSpecial("CLOTURER_PERIODE");
  const blockReason = comp.controls.hasErrors
    ? "Anomalies bloquantes en cours — voir Contrôles"
    : yearStatement
      ? "Liasse déjà arrêtée pour cet exercice"
      : !canArreter
        ? "Droit CLOTURER_PERIODE requis"
        : null;

  const exports = [
    { what: "balance", label: "Balance comparée" },
    { what: "bilan_actif", label: "Bilan actif" },
    { what: "bilan_passif", label: "Bilan passif" },
    { what: "compte_resultat", label: "Compte de résultat" },
    { what: "tresorerie", label: "Flux de trésorerie" },
    { what: "notes", label: "Notes annexes" },
    { what: "comparaison", label: "Comparaison N/N-1" },
  ];

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <header className="page-head">
        <div>
          <span className="eyebrow">SYSCOHADA révisé — Liasse DSF</span>
          <h1>États financiers annuels</h1>
          <p>Bilan, compte de résultat, tableau des flux de trésorerie, notes annexes — calculés depuis les écritures validées.</p>
        </div>
        <div className="head-actions">
          <YearPicker years={years} currentId={year.id} basePath="/comptabilite/dsf" />
          {ctx.can("accounting", "export") && (
            <>
              <a className="btn btn-primary" href={`/api/dsf/pdf?ex=${year.id}`} download>
                <FileDown size={14} /> Télécharger PDF
              </a>
              <Link className="btn btn-secondary" href={`/comptabilite/dsf/impression?ex=${year.id}`} target="_blank">
                <Printer size={14} /> Aperçu / Imprimer
              </Link>
              {exports.map((e) => (
                <a
                  key={e.what}
                  className="btn btn-sm btn-secondary"
                  href={`/comptabilite/dsf/export?what=${e.what}&ex=${year.id}`}
                  title={`Exporter ${e.label} (CSV/Excel)`}
                >
                  <Download size={12} /> {e.label}
                </a>
              ))}
            </>
          )}
          {canArreter && (
            <ArreterButton fiscalYearId={year.id} disabledReason={blockReason} />
          )}
        </div>
      </header>

      <DsfTabs current="/comptabilite/dsf" fy={year.id} />

      {yearStatement && (
        <section className="card">
          <header className="card-head">
            <div>
              <h2>Liasse arrêtée</h2>
              <p>Version figée et horodatée — non modifiable.</p>
            </div>
            <span className={`pill ${integrity?.ok ? "green" : "red"}`}>
              <i />
              {integrity?.status === "OK" ? "Intègre" : integrity?.status === "SOURCES_MODIFIEES" ? "Sources modifiées" : integrity?.status === "EMPREINTE_CASSEE" ? "Empreinte cassée" : integrity?.status ?? "…"}
            </span>
          </header>
          <div className="card-body" style={{ display: "flex", gap: 24, flexWrap: "wrap", fontSize: 12.5 }}>
            <span>Arrêtée le <b>{dateFr(yearStatement.arreteAt)}</b></span>
            <span className="cell-muted num" style={{ fontSize: 11 }}>Empreinte {yearStatement.fingerprint.slice(0, 16)}…</span>
            {integrity && !integrity.ok && integrity.detail && (
              <span style={{ color: "var(--red, #e5484d)" }}>{integrity.detail}</span>
            )}
            {yearStatement.validations.length > 0 && (
              <span>{yearStatement.validations.length} validation(s) expert — dernière : {yearStatement.validations[0].status === "VALIDE" ? "validée" : "écart"} le {dateFr(yearStatement.validations[0].createdAt)}</span>
            )}
          </div>
        </section>
      )}

      <ControlsPanel controls={comp.controls} />

      <GardesAndFiches
        company={{
          name: company?.name ?? "—",
          legalForm: company?.legalForm ?? null,
          shareCapital: company?.shareCapital != null ? Number(company.shareCapital) : null,
          taxId: company?.taxId ?? null,
          rccm: company?.rccm ?? null,
          address: company?.address ?? null,
          phone: company?.phone ?? null,
          email: company?.email ?? null,
        }}
        year={{ label: year.label, startDate: year.startDate, endDate: year.endDate }}
        yearN1={comp.fiscalYearN1 ? { label: comp.fiscalYearN1.label } : null}
        templateVersion={Object.values(comp.templateVersions)[0] ?? "—"}
      />

      <section className="card">
        <header className="card-head">
          <div><h2>Versions arrêtées</h2><p>{statements.length} liasse(s) figée(s) — la plus récente en premier.</p></div>
        </header>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Exercice</th><th>Type</th><th>Arrêtée le</th><th>Empreinte</th><th>Validations</th><th></th></tr></thead>
            <tbody>
              {statements.map((s) => (
                <tr key={s.id}>
                  <td className="cell-strong">{s.fiscalYear.label}</td>
                  <td><span className="pill gray"><i />{s.kind === "LIASSE" ? "Liasse" : "Pro forma"}</span></td>
                  <td className="cell-muted">{dateFr(s.arreteAt)}</td>
                  <td className="cell-muted num" style={{ fontSize: 11 }}>{s.fingerprint.slice(0, 12)}…</td>
                  <td className="cell-muted">{s.validations.length}</td>
                  <td><Link href={`/comptabilite/dsf/validation?ex=${s.fiscalYearId}`} className="head-link">Ouvrir →</Link></td>
                </tr>
              ))}
              {statements.length === 0 && (
                <tr><td colSpan={6} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune liasse arrêtée pour le moment.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="card-body" style={{ paddingTop: 0 }}>
          <p style={{ fontSize: 12, color: "var(--muted)" }}>
            Totaux exercice {year.label} : actif {amount(Math.round(comp.sheetsN[0].totals["TA"] ?? 0))} —
            passif {amount(Math.round(comp.sheetsN[1].totals["TP"] ?? 0))} —
            résultat net {amount(Math.round(comp.sheetsN[2].totals["RNET"] ?? 0))} —
            trésorerie clôture {amount(Math.round(comp.sheetsN[3].totals["TRS_FIN"] ?? 0))}.
          </p>
        </div>
      </section>
    </div>
  );
}
