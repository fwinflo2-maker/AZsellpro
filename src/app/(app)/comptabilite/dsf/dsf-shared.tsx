import Form from "next/form";
import Link from "next/link";
import { Fragment } from "react";
import { AlertTriangle, CheckCircle2, FileDown, FileWarning, Lock } from "lucide-react";
import { amount } from "@/lib/format";
import { ComptaNav } from "../compta-nav";
import type { Anomaly, ControlsResult, SheetResult } from "@/lib/dsf/store";

// ─── Navigation entre les états ─────────────────────────────────────────────

export const DSF_TABS = [
  { href: "/comptabilite/dsf", label: "Page de garde" },
  { href: "/comptabilite/dsf/balance", label: "Balance 6 colonnes" },
  { href: "/comptabilite/dsf/bilan", label: "Bilan" },
  { href: "/comptabilite/dsf/cr", label: "Compte de résultat" },
  { href: "/comptabilite/dsf/tft", label: "Flux de trésorerie" },
  { href: "/comptabilite/dsf/notes", label: "Notes annexes" },
  { href: "/comptabilite/dsf/correspondances", label: "Correspondances" },
  { href: "/comptabilite/dsf/validation", label: "Validation" },
] as const;

export function DsfTabs({ current, fy }: { current: string; fy?: string | null }) {
  const qs = fy ? `?ex=${fy}` : "";
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <ComptaNav current="dsf" />
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
        <nav className="seg" aria-label="États financiers">
          {DSF_TABS.map((t) => {
            const active = current === t.href;
            return (
              <Link
                key={t.href}
                href={`${t.href}${qs}`}
                className={active ? "is-active" : undefined}
                aria-current={active ? "page" : undefined}
              >
                {t.label}
              </Link>
            );
          })}
        </nav>
        {fy && current !== "/comptabilite/dsf" && (
          <a className="btn btn-secondary btn-sm" href={`/api/dsf/pdf?ex=${fy}`} download>
            <FileDown size={13} /> Liasse DSF PDF
          </a>
        )}
      </div>
    </div>
  );
}

// ─── Sélecteur d’exercice ───────────────────────────────────────────────────

export function YearPicker({
  years,
  currentId,
  basePath,
}: {
  years: { id: string; label: string; status: string }[];
  currentId: string | null;
  basePath: string;
}) {
  return (
    <Form action={basePath} style={{ display: "flex", gap: 8, alignItems: "center" }}>
      <label htmlFor="ex" style={{ fontSize: 12, color: "var(--muted)" }}>Exercice</label>
      <select
        id="ex"
        name="ex"
        defaultValue={currentId ?? ""}
        style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid var(--line)", background: "var(--surface)", font: "inherit", fontSize: 12.5 }}
      >
        {years.map((y) => (
          <option key={y.id} value={y.id}>
            {y.label} — {y.status === "OPEN" ? "ouvert" : y.status === "CLOSED" ? "clôturé" : y.status.toLowerCase()}
          </option>
        ))}
      </select>
      <button type="submit" className="btn btn-sm btn-secondary">Afficher</button>
    </Form>
  );
}

// ─── Tableau d’état (postes + sous-totaux) ──────────────────────────────────

export function SheetTable({
  sheet,
  sheetN1,
  labelN,
  labelN1,
  basePath,
}: {
  sheet: SheetResult;
  sheetN1: SheetResult | null;
  labelN: string;
  labelN1: string | null;
  basePath: string;
}) {
  const byCode = new Map((sheetN1?.items ?? []).map((i) => [i.code, i]));
  return (
    <div className="table-wrap">
      <table className="tbl">
        <thead>
          <tr>
            <th>Poste</th>
            <th className="num">{labelN}</th>
            {labelN1 && <th className="num">{labelN1}</th>}
            {labelN1 && <th className="num">Variation</th>}
            {labelN1 && <th className="num">Var. %</th>}
          </tr>
        </thead>
        <tbody>
          {sheet.items.map((item, idx) => {
            const prev = byCode.get(item.code);
            const variation = item.amount != null && prev?.amount != null ? item.amount - prev.amount : null;
            const pct =
              variation != null && prev?.amount != null && Math.abs(prev.amount) > 0.005
                ? (variation / Math.abs(prev.amount)) * 100
                : null;
            const isTotal = item.kind === "total";
            const isSub = item.kind === "sous_total" || item.kind === "computed";
            const showSection = idx === 0 || sheet.items[idx - 1].section !== item.section;
            return (
              <FragmentRows
                key={item.code}
                item={item}
                prevAmount={prev?.amount ?? null}
                variation={variation}
                pct={pct}
                isTotal={isTotal}
                isSub={isSub}
                showSection={showSection}
                basePath={basePath}
              />
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function FragmentRows({
  item,
  prevAmount,
  variation,
  pct,
  isTotal,
  isSub,
  showSection,
  basePath,
}: {
  item: SheetResult["items"][number];
  prevAmount: number | null;
  variation: number | null;
  pct: number | null;
  isTotal: boolean;
  isSub: boolean;
  showSection: boolean;
  basePath: string;
}) {
  return (
    <Fragment>
      {showSection && (
        <tr>
          <td colSpan={5} style={{ paddingTop: 14, fontSize: 11, fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--muted)", borderBottom: "1px solid var(--line)" }}>
            {item.section}
          </td>
        </tr>
      )}
      <tr style={isTotal ? { borderTop: "2px solid var(--line)", fontWeight: 700 } : isSub ? { fontWeight: 600 } : {}}>
        <td style={{ paddingLeft: isSub || isTotal ? 8 : 20, fontSize: 12.5 }}>
          {item.accounts && item.accounts.length > 0 ? (
            <Link
              href={`${basePath}?poste=${encodeURIComponent(item.code)}`}
              style={{ color: "var(--accent, #4f46e5)", textDecoration: "underline dotted" }}
              title="Descendre aux comptes contributifs"
            >
              {item.label}
            </Link>
          ) : (
            item.label
          )}
          {item.amount == null && <span style={{ color: "var(--muted)", fontSize: 11 }}> (non mappé)</span>}
        </td>
        <td className="num" style={item.amount != null && item.amount < 0 ? { color: "var(--red, #e5484d)" } : undefined}>
          {item.amount == null ? "—" : amount(Math.round(item.amount))}
        </td>
        {prevAmount !== null || variation !== null ? (
          <>
            <td className="num">{prevAmount == null ? "—" : amount(Math.round(prevAmount))}</td>
            <td className="num" style={variation != null && variation < 0 ? { color: "var(--red, #e5484d)" } : variation != null && variation > 0 ? { color: "var(--green)" } : undefined}>
              {variation == null ? "—" : `${variation > 0 ? "+" : ""}${amount(Math.round(variation))}`}
            </td>
            <td className="num">{pct == null ? "—" : `${pct > 0 ? "+" : ""}${pct.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %`}</td>
          </>
        ) : null}
      </tr>
    </Fragment>
  );
}

// ─── Contrôles / anomalies ──────────────────────────────────────────────────

export function ControlsPanel({ controls, compact = false }: { controls: ControlsResult; compact?: boolean }) {
  const errors = controls.anomalies.filter((a) => a.severity === "error");
  const warnings = controls.anomalies.filter((a) => a.severity === "warning");
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {controls.checks.map((c) => (
          <span key={c.code} className={`pill ${c.ok ? "green" : "red"}`} title={c.detail}>
            <i />{c.code.replace(/_/g, " ")}
          </span>
        ))}
      </div>
      {(errors.length > 0 || warnings.length > 0) && (
        <div className="card" style={{ borderColor: errors.length ? "var(--red, #e5484d)" : undefined }}>
          <header className="card-head">
            <div>
              <h2 style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {errors.length ? <FileWarning size={16} /> : <AlertTriangle size={16} />}
                Contrôles automatiques — {errors.length} erreur(s), {warnings.length} avertissement(s)
              </h2>
              <p>Les anomalies bloquantes empêchent l’arrêté de la liasse.</p>
            </div>
          </header>
          <div className="card-body" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {[...errors, ...warnings].map((a, i) => (
              <AnomalyRow key={i} anomaly={a} compact={compact} />
            ))}
          </div>
        </div>
      )}
      {errors.length === 0 && warnings.length === 0 && (
        <p style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--green)", fontSize: 13 }}>
          <CheckCircle2 size={16} /> Tous les contrôles sont conformes.
        </p>
      )}
    </div>
  );
}

function AnomalyRow({ anomaly, compact }: { anomaly: Anomaly; compact: boolean }) {
  const href = anomaly.sheet
    ? `/comptabilite/dsf/${anomaly.sheet === "BILAN_ACTIF" ? "bilan" : anomaly.sheet === "BILAN_PASSIF" ? "bilan" : anomaly.sheet === "COMPTE_RESULTAT" ? "cr" : anomaly.sheet === "TRESORERIE" ? "tft" : "balance"}`
    : null;
  return (
    <div style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 12.5 }}>
      <span className={`pill ${anomaly.severity === "error" ? "red" : "amber"}`} style={{ flexShrink: 0 }}>
        <i />{anomaly.severity === "error" ? "Bloquant" : "Avertissement"}
      </span>
      <div>
        <div>{anomaly.message}</div>
        {!compact && anomaly.accountCodes && anomaly.accountCodes.length > 0 && (
          <div style={{ color: "var(--muted)", fontSize: 11.5, marginTop: 2 }}>
            Comptes : {anomaly.accountCodes.slice(0, 12).join(", ")}{anomaly.accountCodes.length > 12 ? "…" : ""}
            {href && anomaly.sheet && anomaly.sheet !== "TRESORERIE" && (
              <> — <Link href={href} style={{ color: "var(--accent)" }}>voir l’état</Link></>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Page de garde / fiches d’identification ────────────────────────────────

export function GardesAndFiches({
  company,
  year,
  yearN1,
  templateVersion,
}: {
  company: {
    name: string;
    legalForm: string | null;
    shareCapital: number | null;
    taxId: string | null;
    rccm: string | null;
    address: string | null;
    phone: string | null;
    email: string | null;
  };
  year: { label: string; startDate: Date; endDate: Date };
  yearN1: { label: string } | null;
  templateVersion: string;
}) {
  const fields: [string, string | null][] = [
    ["Raison sociale", company.name],
    ["Forme juridique", company.legalForm],
    ["Capital social", company.shareCapital != null ? `${amount(Math.round(company.shareCapital))} FCFA` : null],
    ["N° contribuable", company.taxId],
    ["RCCM", company.rccm],
    ["Adresse du siège", company.address],
    ["Téléphone", company.phone],
    ["Email", company.email],
  ];
  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20, alignItems: "start" }}>
      <section className="card">
        <header className="card-head">
          <div><h2>Page de garde</h2><p>Liasse des états financiers annuels</p></div>
          <Lock size={16} style={{ color: "var(--muted)" }} />
        </header>
        <div className="card-body" style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 13 }}>
          <div style={{ display: "flex", justifyContent: "space-between" }}><span style={{ color: "var(--muted)" }}>Référentiel</span><b>SYSCOHADA révisé</b></div>
          <div style={{ display: "flex", justifyContent: "space-between" }}><span style={{ color: "var(--muted)" }}>Exercice clos</span><b>{year.label}</b></div>
          <div style={{ display: "flex", justifyContent: "space-between" }}><span style={{ color: "var(--muted)" }}>Période</span><b>{year.startDate.toISOString().slice(0, 10)} → {year.endDate.toISOString().slice(0, 10)}</b></div>
          {yearN1 && <div style={{ display: "flex", justifyContent: "space-between" }}><span style={{ color: "var(--muted)" }}>Exercice comparatif</span><b>{yearN1.label} (pro forma)</b></div>}
          <div style={{ display: "flex", justifyContent: "space-between" }}><span style={{ color: "var(--muted)" }}>Gabarit</span><b className="num" style={{ fontSize: 11.5 }}>{templateVersion}</b></div>
          <p style={{ margin: "10px 0 0", fontSize: 12, color: "var(--muted)" }}>
            États established à partir des écritures comptabilisées (is_posted). Système normal ;
            le système minimal de trésorerie reste disponible en option.
          </p>
        </div>
      </section>
      <section className="card">
        <header className="card-head"><div><h2>Fiches d’identification</h2><p>Société et exercice</p></div></header>
        <div className="card-body">
          <table className="tbl">
            <tbody>
              {fields.map(([label, value]) => (
                <tr key={label}>
                  <td className="cell-muted" style={{ width: "45%", fontSize: 12 }}>{label}</td>
                  <td className="cell-strong" style={{ fontSize: 12.5 }}>{value ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
