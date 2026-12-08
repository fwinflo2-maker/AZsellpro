import Link from "next/link";
import { Fragment } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { listDsfNotes } from "@/lib/dsf/store";
import { loadDsfPage } from "../data";
import { amount, dateFr } from "@/lib/format";
import { PrintButton } from "../dsf-client";

export const instant = false;

const str = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;

/** Liasse complète imprimable (PDF via impression navigateur). */
export default async function DsfImpressionPage({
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
  const { year, comp } = data;

  const company = await prisma.company.findUnique({ where: { id: ctx.companyId! } });
  const notes = await listDsfNotes(ctx.companyId!, year.id);
  const sheets = Object.fromEntries(comp.sheetsN.map((s) => [s.key, s]));

  const renderSheet = (key: string, title: string) => {
    const s = sheets[key];
    if (!s) return null;
    let lastSection = "";
    return (
      <section key={key} style={{ marginTop: 22 }}>
        <h2 style={{ fontSize: 15, margin: "0 0 8px", borderBottom: "2px solid #1a2333", paddingBottom: 4 }}>{title}</h2>
        {s.disclaimer && <p style={{ fontSize: 10, color: "#5b6a80", fontStyle: "italic", margin: "0 0 8px" }}>{s.disclaimer}</p>}
        <table className="pd-table">
          <tbody>
            {s.items.map((item) => {
              const showSection = item.section !== lastSection;
              lastSection = item.section;
              return (
                <Fragment key={item.code}>
                  {showSection && (
                    <tr><td colSpan={2} style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", color: "#5b6a80", paddingTop: 10 }}>{item.section}</td></tr>
                  )}
                  <tr style={item.kind === "total" ? { fontWeight: 700, borderTop: "1px solid #c9d2e0" } : item.kind !== "poste" ? { fontWeight: 600 } : {}}>
                    <td style={{ paddingLeft: item.kind === "poste" ? 18 : 8 }}>{item.label}</td>
                    <td className="num">{item.amount == null ? "—" : amount(Math.round(item.amount))}</td>
                  </tr>
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </section>
    );
  };

  return (
    <div className="print-sheet" style={{ padding: "20px 8px" }}>
      <div className="no-print" style={{ marginBottom: 14, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <a className="btn btn-primary btn-sm" href={`/api/dsf/pdf?ex=${year.id}`} download>
          Télécharger PDF
        </a>
        <PrintButton />
        <Link className="btn btn-secondary btn-sm" href={`/comptabilite/dsf?ex=${year.id}`}>← Retour</Link>
      </div>

      {/* ─── Page de garde ─────────────────────────────────────────── */}
      <header className="pd-header">
        <div className="pd-brand">
          <div>
            <div className="pd-company">{company?.name ?? ""}</div>
            <div className="pd-legal">
              {[company?.legalForm, company?.taxId ? `N° contribuable : ${company.taxId}` : null, company?.rccm ? `RCCM : ${company.rccm}` : null]
                .filter(Boolean).join(" · ")}
            </div>
            <div className="pd-contact">
              {[company?.address, company?.phone, company?.email].filter(Boolean).join(" · ")}
            </div>
          </div>
        </div>
        <div className="pd-title-block">
          <div className="pd-title">Liasse DSF</div>
          <div className="pd-ref">Exercice {year.label}</div>
        </div>
      </header>

      <div className="pd-meta-grid" style={{ marginTop: 14 }}>
        <div className="pd-box">
          <div className="pd-box-title">Période</div>
          <div className="pd-box-value">{year.startDate.toISOString().slice(0, 10)} → {year.endDate.toISOString().slice(0, 10)}</div>
          <div className="pd-box-title" style={{ marginTop: 8 }}>Référentiel</div>
          <div className="pd-box-value">SYSCOHADA révisé</div>
          {comp.fiscalYearN1 && (
            <>
              <div className="pd-box-title" style={{ marginTop: 8 }}>Comparatif</div>
              <div className="pd-box-value">{comp.fiscalYearN1.label} (pro forma)</div>
            </>
          )}
        </div>
        <div className="pd-box pd-box-wide">
          <div className="pd-box-title">Mentions</div>
          <div className="pd-party-line" style={{ fontSize: 11 }}>
            États financiers annuels établis conformément au référentiel SYSCOHADA révisé,
            à partir des écritures comptabilisées. Gabarit {comp.templateVersions["BILAN_ACTIF"]} —
            à valider par un expert-comptable avant usage officiel.
            {comp.controls.hasErrors && " ATTENTION : des anomalies bloquantes ont été détectées (voir page Validation)."}
          </div>
        </div>
      </div>

      {renderSheet("BILAN_ACTIF", "Bilan — Actif")}
      {renderSheet("BILAN_PASSIF", "Bilan — Passif")}
      {renderSheet("COMPTE_RESULTAT", "Compte de résultat")}
      {renderSheet("TRESORERIE", "Tableau des flux de trésorerie")}

      {/* ─── Notes annexes ─────────────────────────────────────────── */}
      <section style={{ marginTop: 26 }}>
        <h2 style={{ fontSize: 15, margin: "0 0 10px", borderBottom: "2px solid #1a2333", paddingBottom: 4 }}>Notes annexes</h2>
        {notes.map((n) => (
          <div key={n.id} style={{ marginBottom: 12, pageBreakInside: "avoid" }}>
            <div style={{ fontWeight: 700, fontSize: 12 }}>{n.ref} — {n.title}</div>
            <p style={{ fontSize: 11, color: n.body ? "#1a2333" : "#5b6a80", whiteSpace: "pre-wrap", margin: "3px 0 0" }}>
              {n.body ?? "(Note non rédigée)"}
            </p>
          </div>
        ))}
      </section>

      <div className="pd-footer">
        <p className="pd-mentions pd-footer-text">
          Document généré par AZsellpro+ — {company?.name} — le {dateFr(new Date())}.
        </p>
      </div>
    </div>
  );
}
