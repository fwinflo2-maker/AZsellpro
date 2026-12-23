"use client";

import { askConfirm, askText } from "@/lib/dialogs";
import Link from "next/link";
import { useMemo, useState, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import { Download, Play, ShieldCheck } from "lucide-react";
import {
  closeMonthAction,
  deleteBudgetLineAction,
  runControlsAction,
  saveBudgetLineAction,
  setFindingStatusAction,
  validateEntriesAction,
} from "./actions";
import { ComptaNav } from "../compta-nav";
import { Spinner } from "@/components/spinner";
import { amount } from "@/lib/format";

// ─── Types ──────────────────────────────────────────────────────────────────

interface Finding {
  id: string; checkCode: string; severity: string; message: string;
  detail: unknown; entityType: string | null; entityId: string | null;
  status: string; comment: string | null; resolvedAt: string | null; createdAt: string;
}
interface Run { id: string; trigger: string; detected: number; created: number; openBlocking: number; at: string }
interface PendingEntry {
  id: string; date: string; journalId: string; journal: string; journalLabel: string;
  reference: string | null; label: string; sourceType: string | null;
  debit: number; credit: number;
  lines: { code: string; label: string; debit: number; credit: number }[];
}
interface Batch { id: string; journalId: string; periodStart: string; periodEnd: string; entryCount: number; note: string | null; at: string }
interface Journal { id: string; code: string; label: string }
interface YearRatios {
  actifCirculant: number; actifTotal: number; passifCirculant: number;
  capitauxPermanents: number; dettesFinancieres: number; tresorerieNette: number;
  chiffreAffaires: number; chargesTotales: number; resultatNet: number;
  liquidite: number | null; solvabilite: number | null; endettement: number | null;
  fondsRoulement: number | null; bfr: number | null; seuilRentabilite: number | null;
}
interface AnalysisRow { year: string; status: string; ratios: YearRatios }
interface BudgetLine {
  id: string; fiscalYearId: string | null; accountId: string;
  accountCode: string; accountLabel: string; agencyId: string | null;
  agencyCode: string | null; period: string; amount: number; note: string | null;
}
interface BudgetReportRow {
  id: string; accountCode: string; accountLabel: string; accountClass: number;
  agencyCode: string | null; period: string; budget: number; realized: number;
  ecart: number; ecartPct: number | null;
}
interface CloseRow { id: string; year: number; month: number; at: string }

const TABS = [
  { key: "anomalies", label: "Anomalies" },
  { key: "validation", label: "Validation des écritures" },
  { key: "analyse", label: "Analyse financière" },
  { key: "budget", label: "Budget" },
  { key: "clotures", label: "Clôtures" },
] as const;
type TabKey = (typeof TABS)[number]["key"];

const SEV: Record<string, { label: string; cls: string }> = {
  BLOCKING: { label: "Bloquant", cls: "red" },
  WARNING: { label: "Alerte", cls: "orange" },
  INFO: { label: "Info", cls: "blue" },
};
const STATUS: Record<string, { label: string; cls: string }> = {
  OPEN: { label: "Ouverte", cls: "red" },
  JUSTIFIED: { label: "Justifiée", cls: "orange" },
  RESOLVED: { label: "Résolue", cls: "green" },
};
const CONTROL_LABELS: Record<string, string> = {
  EQUILIBRE_ECRITURE: "Écritures déséquilibrées",
  DATE_HORS_EXERCICE: "Dates hors exercice",
  COMPTE_INACTIF: "Comptes inexistants/inactifs",
  COMPTE_HORS_PLAN: "Comptes hors plan OHADA",
  CONTINUITE_EXERCICES: "Continuité entre exercices",
  SOLDE_ANORMAL_TIERS: "Soldes anormaux des tiers",
  COMPTE_ATTENTE_NON_SOLDE: "Comptes d'attente non soldés",
  ECRITURE_SANS_PIECE: "Écritures sans pièce",
  DOUBLON_ECRITURE: "Écritures en double",
  TIERS_NON_LETTRES: "Tiers non lettrés",
};

const inputStyle: CSSProperties = {
  padding: "8px 10px", borderRadius: 8, border: "1px solid var(--line)",
  background: "var(--surface)", font: "inherit", fontSize: 12.5,
};

export function RevisionClient(props: {
  counts: { BLOCKING: number; WARNING: number; INFO: number };
  findings: Finding[];
  runs: Run[];
  pending: PendingEntry[];
  batches: Batch[];
  journals: Journal[];
  analysis: AnalysisRow[];
  fiscalYears: { id: string; label: string; status: string }[];
  selectedYearId: string | null;
  budgetLines: BudgetLine[];
  budgetReport: BudgetReportRow[] | null;
  accounts: { id: string; code: string; label: string; class: number }[];
  agencies: { id: string; code: string; name: string }[];
  closes: CloseRow[];
  canValidate: boolean;
  canClose: boolean;
  canBudget: boolean;
  canExport: boolean;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<TabKey>("anomalies");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Filtres anomalies
  const [fStatus, setFStatus] = useState("OPEN");
  const [fSev, setFSev] = useState("");
  const [fCheck, setFCheck] = useState("");

  // Validation
  const [vJournal, setVJournal] = useState("");
  const [vFrom, setVFrom] = useState("");
  const [vTo, setVTo] = useState("");

  // Clôtures
  const [cYear, setCYear] = useState(new Date().getFullYear());
  const [cMonth, setCMonth] = useState(new Date().getMonth() + 1);

  // Budget
  const [bAccount, setBAccount] = useState("");
  const [bAgency, setBAgency] = useState("");
  const [bPeriod, setBPeriod] = useState("");
  const [bAmount, setBAmount] = useState("");

  const filteredFindings = useMemo(() => props.findings.filter((f) =>
    (!fStatus || f.status === fStatus) &&
    (!fSev || f.severity === fSev) &&
    (!fCheck || f.checkCode === fCheck),
  ), [props.findings, fStatus, fSev, fCheck]);

  const checkCodes = useMemo(() => [...new Set(props.findings.map((f) => f.checkCode))].sort(), [props.findings]);

  const pendingFiltered = useMemo(() => props.pending.filter((e) =>
    (!vJournal || e.journalId === vJournal) &&
    (!vFrom || e.date >= vFrom) &&
    (!vTo || e.date <= vTo),
  ), [props.pending, vJournal, vFrom, vTo]);

  const closedSet = useMemo(() => new Set(props.closes.map((c) => `${c.year}-${c.month}`)), [props.closes]);

  function toast(fn: () => Promise<{ ok: boolean; error?: string; count?: number }>, okMsg: string, reload = true) {
    setError(null); setNotice(null); setBusy(true);
    fn().then((res) => {
      if (res.ok) { setNotice(`${okMsg}${res.count != null ? ` (${res.count})` : ""}.`); if (reload) router.refresh(); }
      else setError(res.error ?? "Erreur.");
    }).finally(() => setBusy(false));
  }

  async function findingAction(f: Finding, status: "OPEN" | "JUSTIFIED" | "RESOLVED") {
    let comment: string | undefined;
    if (status !== "OPEN") {
      comment = await askText(status === "JUSTIFIED" ? "Motif de la justification :" : "Commentaire de résolution :") ?? undefined;
      if (!comment?.trim()) return;
    }
    toast(() => setFindingStatusAction(f.id, status, comment), "Statut mis à jour");
  }

  const entityLink = (f: Finding) => {
    if (f.entityType === "account" && f.entityId) return `/comptabilite?compte=${f.entityId}`;
    if (f.entityType === "journal_entry" && f.entityId) return `/comptabilite`;
    return null;
  };

  const maxCA = Math.max(1, ...props.analysis.map((a) => a.ratios.chiffreAffaires));

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <header className="page-head">
        <div>
          <span className="eyebrow">Contrôle &amp; pilotage</span>
          <h1>Révision comptable</h1>
          <p>Anomalies, validation des écritures, analyse financière, budget et clôtures.</p>
        </div>
        <div className="head-actions">
          <span className={`pill ${props.counts.BLOCKING ? "red" : "green"}`}><i />{props.counts.BLOCKING} bloquant(s)</span>
          <span className={`pill orange`}><i />{props.counts.WARNING} alerte(s)</span>
          <span className="pill blue"><i />{props.counts.INFO} info</span>
          {props.canValidate && (
            <button className="btn btn-primary" disabled={busy} onClick={() => toast(() => runControlsAction(), "Contrôles exécutés", false)}>
              {busy ? <Spinner size={14} /> : <Play size={14} />} Exécuter les contrôles
            </button>
          )}
          {props.canExport && (
            <a className="btn btn-secondary" href="/comptabilite/revision/export" title="Export CSV des anomalies">
              <Download size={14} /> Exporter
            </a>
          )}
        </div>
      </header>

      {error && <p className="form-error">{error}</p>}
      {notice && <p style={{ margin: 0, color: "var(--green)", fontSize: 12.5 }}>{notice}</p>}

      <ComptaNav current="revision" />

      <nav className="seg" aria-label="Onglets révision">
        {TABS.map((t) => (
          <button key={t.key} onClick={() => setTab(t.key)}
            className={tab === t.key ? "is-active" : undefined}
            aria-pressed={tab === t.key}>{t.label}</button>
        ))}
      </nav>

      {/* ═══ Anomalies ═══ */}
      {tab === "anomalies" && (
        <>
          <section className="card">
            <header className="card-head">
              <div><h2>Anomalies ({filteredFindings.length})</h2><p>Dernières exécutions : {props.runs.slice(0, 3).map((r) => `${r.at} (${r.detected})`).join(" · ") || "aucune"}</p></div>
            </header>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", padding: "0 16px 10px" }}>
              <select value={fStatus} onChange={(e) => setFStatus(e.target.value)} style={inputStyle}>
                <option value="">Tous statuts</option><option value="OPEN">Ouvertes</option>
                <option value="JUSTIFIED">Justifiées</option><option value="RESOLVED">Résolues</option>
              </select>
              <select value={fSev} onChange={(e) => setFSev(e.target.value)} style={inputStyle}>
                <option value="">Toutes gravités</option><option value="BLOCKING">Bloquant</option>
                <option value="WARNING">Alerte</option><option value="INFO">Info</option>
              </select>
              <select value={fCheck} onChange={(e) => setFCheck(e.target.value)} style={inputStyle}>
                <option value="">Tous contrôles</option>
                {checkCodes.map((c) => <option key={c} value={c}>{CONTROL_LABELS[c] ?? c}</option>)}
              </select>
            </div>
            <div className="table-wrap" style={{ maxHeight: 520, overflowY: "auto" }}>
              <table className="tbl">
                <thead><tr><th>Contrôle</th><th>Gravité</th><th>Anomalie</th><th>Statut</th><th>Actions</th></tr></thead>
                <tbody>
                  {filteredFindings.map((f) => {
                    const link = entityLink(f);
                    return (
                      <tr key={f.id}>
                        <td className="cell-muted" style={{ fontSize: 11.5, whiteSpace: "nowrap" }}>{CONTROL_LABELS[f.checkCode] ?? f.checkCode}</td>
                        <td><span className={`pill ${SEV[f.severity]?.cls ?? "gray"}`}><i />{SEV[f.severity]?.label ?? f.severity}</span></td>
                        <td style={{ fontSize: 12.5 }}>
                          {link ? <Link href={link} style={{ color: "var(--accent)" }}>{f.message}</Link> : f.message}
                          {f.comment && <div className="cell-muted" style={{ fontSize: 11.5, marginTop: 2 }}>↳ {f.comment}</div>}
                        </td>
                        <td><span className={`pill ${STATUS[f.status]?.cls ?? "gray"}`}><i />{STATUS[f.status]?.label ?? f.status}</span></td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          {props.canValidate && f.status === "OPEN" && (
                            <>
                              <button className="btn btn-sm btn-secondary" disabled={busy} onClick={() => findingAction(f, "JUSTIFIED")}>{busy ? <Spinner size={12} /> : "Justifier"}</button>{" "}
                              <button className="btn btn-sm btn-secondary" disabled={busy} onClick={() => findingAction(f, "RESOLVED")}>{busy ? <Spinner size={12} /> : "Résoudre"}</button>
                            </>
                          )}
                          {props.canValidate && f.status !== "OPEN" && (
                            <button className="btn btn-sm btn-secondary" disabled={busy} onClick={() => findingAction(f, "OPEN")}>{busy ? <Spinner size={12} /> : "Rouvrir"}</button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {filteredFindings.length === 0 && (
                    <tr><td colSpan={5} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>Aucune anomalie pour ces filtres.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* ═══ Validation des écritures ═══ */}
      {tab === "validation" && (
        <>
          <section className="card">
            <header className="card-head">
              <div><h2>Valider un lot d’écritures</h2><p>Le superviseur comptable valide par journal et par période — les écritures validées sont verrouillées (correction par extourne uniquement).</p></div>
            </header>
            <div className="card-body" style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "end" }}>
              <label style={{ fontSize: 12 }} className="cell-muted">Journal
                <select value={vJournal} onChange={(e) => setVJournal(e.target.value)} style={{ ...inputStyle, display: "block", marginTop: 4 }}>
                  <option value="">Tous</option>
                  {props.journals.map((j) => <option key={j.id} value={j.id}>{j.code} — {j.label}</option>)}
                </select>
              </label>
              <label style={{ fontSize: 12 }} className="cell-muted">Du
                <input type="date" value={vFrom} onChange={(e) => setVFrom(e.target.value)} style={{ ...inputStyle, display: "block", marginTop: 4 }} />
              </label>
              <label style={{ fontSize: 12 }} className="cell-muted">Au
                <input type="date" value={vTo} onChange={(e) => setVTo(e.target.value)} style={{ ...inputStyle, display: "block", marginTop: 4 }} />
              </label>
              {props.canValidate && (
                <button
                  className="btn btn-primary"
                  disabled={busy || !vJournal || !vFrom || !vTo}
                  onClick={() => toast(() => validateEntriesAction({ journalId: vJournal, periodStart: vFrom, periodEnd: vTo }), "Lot validé")}
                >
                  {busy ? <Spinner size={14} /> : <ShieldCheck size={14} />} Valider {pendingFiltered.length} écriture(s) en attente
                </button>
              )}
            </div>
          </section>

          <section className="card">
            <header className="card-head"><div><h2>Écritures en attente ({pendingFiltered.length})</h2><p>Non encore validées par le superviseur.</p></div></header>
            <div className="table-wrap" style={{ maxHeight: 420, overflowY: "auto" }}>
              <table className="tbl">
                <thead><tr><th>Date</th><th>Journal</th><th>Pièce</th><th>Libellé</th><th className="num">Débit</th><th className="num">Crédit</th></tr></thead>
                <tbody>
                  {pendingFiltered.map((e) => (
                    <tr key={e.id}>
                      <td className="cell-muted" style={{ whiteSpace: "nowrap" }}>{e.date}</td>
                      <td><span className="pill blue"><i />{e.journal}</span></td>
                      <td className="cell-muted num" style={{ fontSize: 11 }}>{e.reference ?? "—"}</td>
                      <td className="cell-strong" style={{ fontSize: 12 }}>{e.label}</td>
                      <td className="num">{e.debit ? amount(e.debit) : ""}</td>
                      <td className="num">{e.credit ? amount(e.credit) : ""}</td>
                    </tr>
                  ))}
                  {pendingFiltered.length === 0 && (
                    <tr><td colSpan={6} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune écriture en attente.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card">
            <header className="card-head"><div><h2>Lots validés</h2><p>{props.batches.length} lot(s) — les écritures sont verrouillées.</p></div></header>
            <div className="table-wrap">
              <table className="tbl">
                <thead><tr><th>Date</th><th>Journal</th><th>Période</th><th className="num">Écritures</th><th>Note</th></tr></thead>
                <tbody>
                  {props.batches.map((b) => {
                    const j = props.journals.find((x) => x.id === b.journalId);
                    return (
                      <tr key={b.id}>
                        <td className="cell-muted" style={{ whiteSpace: "nowrap" }}>{b.at}</td>
                        <td><span className="pill green"><i />{j?.code ?? "—"}</span></td>
                        <td className="cell-muted">{b.periodStart} → {b.periodEnd}</td>
                        <td className="num cell-strong">{b.entryCount}</td>
                        <td className="cell-muted" style={{ fontSize: 12 }}>{b.note ?? "—"}</td>
                      </tr>
                    );
                  })}
                  {props.batches.length === 0 && (
                    <tr><td colSpan={5} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun lot validé.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* ═══ Analyse financière ═══ */}
      {tab === "analyse" && (
        <>
          <section className="card">
            <header className="card-head"><div><h2>Chiffre d’affaires par exercice</h2><p>Produits (classe 7) — échelle commune.</p></div></header>
            <div className="card-body" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {props.analysis.map((a) => (
                <div key={a.year} style={{ display: "grid", gridTemplateColumns: "70px 1fr 140px", gap: 10, alignItems: "center", fontSize: 12.5 }}>
                  <span className="cell-muted">{a.year}</span>
                  <div className="meter"><i style={{ width: `${(a.ratios.chiffreAffaires / maxCA) * 100}%` }} /></div>
                  <b className="num" style={{ textAlign: "right" }}>{amount(Math.round(a.ratios.chiffreAffaires))}</b>
                </div>
              ))}
              {props.analysis.length === 0 && <p className="cell-muted">Aucun exercice.</p>}
            </div>
          </section>

          <section className="card">
            <header className="card-head"><div><h2>Ratios par exercice</h2><p>Calculés depuis la balance de chaque exercice.</p></div></header>
            <div className="table-wrap">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Exercice</th><th className="num">Liquidité</th><th className="num">Solvabilité</th>
                    <th className="num">Endettement</th><th className="num">Fonds de roulement</th>
                    <th className="num">BFR</th><th className="num">Trésorerie nette</th>
                    <th className="num">Seuil rentabilité</th><th className="num">Résultat net</th>
                  </tr>
                </thead>
                <tbody>
                  {props.analysis.map((a) => (
                    <tr key={a.year}>
                      <td className="cell-strong">{a.year} <span className={`pill ${a.status === "OPEN" ? "blue" : "gray"}`} style={{ fontSize: 10 }}><i />{a.status === "OPEN" ? "ouvert" : "clôturé"}</span></td>
                      <td className="num">{a.ratios.liquidite != null ? a.ratios.liquidite.toFixed(2) : "—"}</td>
                      <td className="num">{a.ratios.solvabilite != null ? `${(a.ratios.solvabilite * 100).toFixed(0)} %` : "—"}</td>
                      <td className="num">{a.ratios.endettement != null ? a.ratios.endettement.toFixed(2) : "—"}</td>
                      <td className="num">{amount(Math.round(a.ratios.fondsRoulement ?? 0))}</td>
                      <td className="num" style={{ color: (a.ratios.bfr ?? 0) > 0 ? "var(--red, #e5484d)" : "var(--green)" }}>{amount(Math.round(a.ratios.bfr ?? 0))}</td>
                      <td className="num">{amount(Math.round(a.ratios.tresorerieNette))}</td>
                      <td className="num">{a.ratios.seuilRentabilite != null ? amount(Math.round(a.ratios.seuilRentabilite)) : "—"}</td>
                      <td className="num cell-strong" style={{ color: a.ratios.resultatNet >= 0 ? "var(--green)" : "var(--red, #e5484d)" }}>{amount(Math.round(a.ratios.resultatNet))}</td>
                    </tr>
                  ))}
                  {props.analysis.length === 0 && (
                    <tr><td colSpan={9} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun exercice comptable.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* ═══ Budget ═══ */}
      {tab === "budget" && (
        <>
          <section className="card">
            <header className="card-head">
              <div><h2>Budget {props.selectedYearId ? `— ${props.fiscalYears.find((f) => f.id === props.selectedYearId)?.label ?? ""}` : ""}</h2><p>Lignes budgétaires par compte, agence et période (?ex= pour choisir l’exercice).</p></div>
            </header>
            {props.canBudget && (
              <div className="card-body" style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "end" }}>
                <label style={{ fontSize: 12 }} className="cell-muted">Compte (6/7)
                  <select value={bAccount} onChange={(e) => setBAccount(e.target.value)} style={{ ...inputStyle, display: "block", marginTop: 4, maxWidth: 260 }}>
                    <option value="">—</option>
                    {props.accounts.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.label}</option>)}
                  </select>
                </label>
                <label style={{ fontSize: 12 }} className="cell-muted">Agence
                  <select value={bAgency} onChange={(e) => setBAgency(e.target.value)} style={{ ...inputStyle, display: "block", marginTop: 4 }}>
                    <option value="">Consolidé</option>
                    {props.agencies.map((a) => <option key={a.id} value={a.id}>{a.code}</option>)}
                  </select>
                </label>
                <label style={{ fontSize: 12 }} className="cell-muted">Période
                  <input value={bPeriod} onChange={(e) => setBPeriod(e.target.value)} placeholder="2026 ou 2026-03" style={{ ...inputStyle, display: "block", marginTop: 4, width: 120 }} />
                </label>
                <label style={{ fontSize: 12 }} className="cell-muted">Montant (F)
                  <input value={bAmount} onChange={(e) => setBAmount(e.target.value)} inputMode="numeric" style={{ ...inputStyle, display: "block", marginTop: 4, width: 140 }} />
                </label>
                <button
                  className="btn btn-primary"
                  disabled={busy || !bAccount || !bPeriod || !bAmount}
                  onClick={() => {
                    toast(() => saveBudgetLineAction({
                      fiscalYearId: props.selectedYearId,
                      accountId: bAccount,
                      agencyId: bAgency || null,
                      period: bPeriod,
                      amount: Number(bAmount.replace(/\s/g, "")),
                    }), "Ligne budgétaire enregistrée");
                    setBAccount(""); setBAgency(""); setBPeriod(""); setBAmount("");
                  }}
                >{busy ? <Spinner size={13} /> : "Ajouter"}</button>
              </div>
            )}
            <div className="table-wrap">
              <table className="tbl">
                <thead><tr><th>Période</th><th>Compte</th><th>Agence</th><th className="num">Budget</th><th></th></tr></thead>
                <tbody>
                  {props.budgetLines
                    .filter((b) => !props.selectedYearId || b.fiscalYearId === props.selectedYearId || b.fiscalYearId == null)
                    .map((b) => (
                      <tr key={b.id}>
                        <td className="cell-muted num">{b.period}</td>
                        <td className="cell-strong" style={{ fontSize: 12.5 }}>{b.accountCode} — {b.accountLabel}</td>
                        <td className="cell-muted">{b.agencyCode ?? "Consolidé"}</td>
                        <td className="num">{amount(Math.round(b.amount))}</td>
                        <td>{props.canBudget && <button className="btn btn-sm btn-secondary" disabled={busy} onClick={() => toast(() => deleteBudgetLineAction(b.id), "Ligne supprimée")}>{busy ? <Spinner size={12} /> : "Suppr."}</button>}</td>
                      </tr>
                    ))}
                  {props.budgetLines.length === 0 && (
                    <tr><td colSpan={5} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune ligne budgétaire.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {props.budgetReport && (
            <section className="card">
              <header className="card-head"><div><h2>Réalisé vs budget</h2><p>Exercice {props.fiscalYears.find((f) => f.id === props.selectedYearId)?.label ?? ""} — charges positives, produits en valeur absolue.</p></div></header>
              <div className="table-wrap">
                <table className="tbl">
                  <thead><tr><th>Compte</th><th>Agence</th><th>Période</th><th className="num">Budget</th><th className="num">Réalisé</th><th className="num">Écart</th><th className="num">Écart %</th></tr></thead>
                  <tbody>
                    {props.budgetReport.map((r) => (
                      <tr key={r.id}>
                        <td className="cell-strong" style={{ fontSize: 12.5 }}>{r.accountCode} — {r.accountLabel}</td>
                        <td className="cell-muted">{r.agencyCode ?? "Consolidé"}</td>
                        <td className="cell-muted num">{r.period}</td>
                        <td className="num">{amount(Math.round(r.budget))}</td>
                        <td className="num">{amount(Math.round(r.realized))}</td>
                        <td className="num cell-strong" style={{ color: r.ecart > 0 ? "var(--red, #e5484d)" : r.ecart < 0 ? "var(--green)" : "inherit" }}>{r.ecart > 0 ? "+" : ""}{amount(Math.round(r.ecart))}</td>
                        <td className="num cell-muted">{r.ecartPct != null ? `${r.ecartPct > 0 ? "+" : ""}${r.ecartPct} %` : "—"}</td>
                      </tr>
                    ))}
                    {props.budgetReport.length === 0 && (
                      <tr><td colSpan={7} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune ligne budgétaire sur cet exercice.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}

      {/* ═══ Clôtures ═══ */}
      {tab === "clotures" && (
        <section className="card">
          <header className="card-head">
            <div><h2>Clôtures mensuelles</h2><p>Une clôture est refusée tant qu’une anomalie bloquante reste ouverte.</p></div>
          </header>
          <div className="card-body" style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "end" }}>
            <label style={{ fontSize: 12 }} className="cell-muted">Année
              <input type="number" value={cYear} onChange={(e) => setCYear(Number(e.target.value))} style={{ ...inputStyle, display: "block", marginTop: 4, width: 90 }} />
            </label>
            <label style={{ fontSize: 12 }} className="cell-muted">Mois
              <select value={cMonth} onChange={(e) => setCMonth(Number(e.target.value))} style={{ ...inputStyle, display: "block", marginTop: 4 }}>
                {Array.from({ length: 12 }, (_, i) => <option key={i + 1} value={i + 1}>{String(i + 1).padStart(2, "0")}</option>)}
              </select>
            </label>
            {props.canClose ? (
              <button
                className="btn btn-danger"
                disabled={busy || closedSet.has(`${cYear}-${cMonth}`)}
                onClick={async () => {
                  if (!await askConfirm(`Clôturer le mois ${String(cMonth).padStart(2, "0")}/${cYear} ?`)) return;
                  toast(() => closeMonthAction(cYear, cMonth), "Mois clôturé");
                }}
              >{busy ? <><Spinner size={13} /> Clôture…</> : "Clôturer le mois"}</button>
            ) : (
              <span className="cell-muted" style={{ fontSize: 12 }}>Droit CLOTURER_PERIODE requis.</span>
            )}
          </div>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Période</th><th>Clôturée le</th></tr></thead>
              <tbody>
                {props.closes.map((c) => (
                  <tr key={c.id}>
                    <td className="cell-strong">{String(c.month).padStart(2, "0")}/{c.year}</td>
                    <td className="cell-muted">{c.at}</td>
                  </tr>
                ))}
                {props.closes.length === 0 && (
                  <tr><td colSpan={2} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune clôture mensuelle.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
