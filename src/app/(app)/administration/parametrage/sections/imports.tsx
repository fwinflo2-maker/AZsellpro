"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Download, FileSpreadsheet, Upload } from "lucide-react";
import { importDataAction } from "../actions";
import type { ImportFormat, ImportKind } from "@/lib/imports";
import { Spinner } from "@/components/spinner";

interface ImportSpec { label: string; columns: string; required: string[] }
interface ImportRow { id: string; kind: string; fileName: string; totalRows: number; okRows: number; createdAt: string; issues: { row: number; field: string; message: string }[] }

const KIND_ORDER: ImportKind[] = ["CUSTOMERS", "SUPPLIERS", "ITEMS", "OPENING_STOCK"];

const FORMATS: { key: ImportFormat; label: string; accept: string; hint: string }[] = [
  { key: "csv", label: "CSV / Texte", accept: ".csv,.txt,text/csv,text/plain", hint: "Séparateur « ; », « , » ou tabulation détecté automatiquement — UTF-8 ou ANSI." },
  { key: "excel", label: "Excel (.xlsx)", accept: ".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", hint: "Première feuille du classeur, première ligne = en-têtes." },
  { key: "sage", label: "Sage Saari / Sage 100", accept: ".txt,.csv,.xlsx", hint: "Export des tiers (CT_Num, CT_Intitule, CT_Type, CT_Adresse, CT_Ville, CT_Telephone, CT_EMail, CT_Encours) ou des articles (AR_Ref, AR_Design, AR_PrixAch, AR_PrixVen). Un même fichier tiers alimente clients (CT_Type 0) et fournisseurs (CT_Type 1)." },
];

const SAGE_HEADERS: Record<ImportKind, string> = {
  CUSTOMERS: "CT_Num;CT_Intitule;CT_Type;CT_Adresse;CT_CodePostal;CT_Ville;CT_Telephone;CT_EMail;CT_Encours",
  SUPPLIERS: "CT_Num;CT_Intitule;CT_Type;CT_Adresse;CT_CodePostal;CT_Ville;CT_Telephone;CT_EMail",
  ITEMS: "AR_Ref;AR_Design;AR_PrixAch;AR_PrixVen",
  OPENING_STOCK: "AR_Ref;DE_Code;AS_QteSto;AR_PrixAch",
};

function fileToBase64(f: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onerror = () => reject(new Error("Lecture du fichier impossible."));
    r.onload = () => resolve(String(r.result ?? "").split(",")[1] ?? "");
    r.readAsDataURL(f);
  });
}

export function ImportsSection({ specs, imports, canEdit }: {
  specs: Record<ImportKind, ImportSpec>; imports: ImportRow[]; canEdit: boolean;
}) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<ImportKind>("CUSTOMERS");
  const [format, setFormat] = useState<ImportFormat>("csv");
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [issues, setIssues] = useState<{ row: number; field: string; message: string }[]>([]);
  const [pending, startTransition] = useTransition();

  const spec = specs[kind];

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    setError(null); setIssues([]); setNotice(null);
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) { setError("Fichier trop volumineux (5 Mo maximum)."); return; }
    setFileName(f.name);
    let data: string;
    try { data = await fileToBase64(f); } catch (err) { setError(err instanceof Error ? err.message : "Lecture impossible."); return; }
    startTransition(async () => {
      const res = await importDataAction({ kind, fileName: f.name, format, data });
      if (res.error) setError(res.error);
      else setNotice(res.message ?? "Import terminé.");
      if (res.issues) setIssues(res.issues);
      router.refresh();
    });
  }

  function downloadTemplate() {
    const head = format === "sage" ? SAGE_HEADERS[kind] : spec.columns;
    const blob = new Blob(["\uFEFF" + head + "\r\n"], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `modele-${spec.label.toLowerCase().replace(/[^a-z]+/g, "-")}${format === "sage" ? "-sage" : ""}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const fmt = FORMATS.find((x) => x.key === format)!;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {canEdit && (
        <section className="card">
          <header className="card-head">
            <div><h2>Importer clients, fournisseurs, articles</h2><p>Formats acceptés : CSV, Excel (.xlsx) et Sage Saari / Sage 100. Les en-têtes sont reconnus automatiquement ; un code existant est mis à jour, sinon la fiche est créée. Les anomalies sont rapportées sans bloquer le reste.</p></div>
          </header>
          <div className="card-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="form-grid-2">
              <label className="field"><span>Type de données</span>
                <select value={kind} onChange={(e) => { setKind(e.target.value as ImportKind); setError(null); setIssues([]); }} style={{ width: "100%", padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)", background: "var(--surface)", font: "inherit", fontSize: 13 }}>
                  {KIND_ORDER.map((k) => <option key={k} value={k}>{specs[k].label}</option>)}
                </select></label>
              <label className="field"><span>Colonnes attendues</span>
                <input readOnly value={spec.columns} style={{ width: "100%", padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)", background: "var(--bg, #f7f9fc)", font: "inherit", fontSize: 12, color: "var(--muted)" }} /></label>
            </div>
            <div className="seg" role="radiogroup" aria-label="Format du fichier">
              {FORMATS.map((x) => (
                <button key={x.key} type="button" role="radio" aria-checked={format === x.key} className={format === x.key ? "is-on" : ""} onClick={() => setFormat(x.key)}>
                  {x.key === "excel" && <FileSpreadsheet size={13} />} {x.label}
                </button>
              ))}
            </div>
            <p className="cell-muted" style={{ margin: 0, fontSize: 12 }}>{fmt.hint}</p>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <input ref={fileRef} type="file" accept={fmt.accept} onChange={onFile} style={{ display: "none" }} />
              <button className="btn btn-primary" onClick={() => fileRef.current?.click()} disabled={pending}>
                <Upload size={14} /> {pending ? <><Spinner size={13} /> Import en cours…</> : `Choisir le fichier ${fmt.label}`}
              </button>
              <button className="btn btn-secondary" type="button" onClick={downloadTemplate}><Download size={14} /> Modèle à remplir</button>
              {fileName && !pending && <span className="cell-muted" style={{ alignSelf: "center", fontSize: 12 }}>Dernier fichier : {fileName}</span>}
            </div>
            {error && <p className="form-error">{error}</p>}
            {notice && <p style={{ color: "var(--green)", fontSize: 12.5, fontWeight: 600 }}>{notice}</p>}
            {issues.length > 0 && (
              <div className="card" style={{ padding: 12, background: "var(--bg, #f7f9fc)" }}>
                <div className="cell-strong" style={{ fontSize: 12.5, marginBottom: 6 }}>{issues.length} anomalie(s) — les lignes valides ont été importées :</div>
                <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: "var(--muted)" }}>
                  {issues.slice(0, 15).map((i, n) => <li key={n}>L{i.row} · {i.field} : {i.message}</li>)}
                  {issues.length > 15 && <li>… et {issues.length - 15} autre(s)</li>}
                </ul>
              </div>
            )}
          </div>
        </section>
      )}

      <section className="card">
        <header className="card-head"><div><h2>Historique des imports</h2><p>Rapports d&apos;anomalies conservés.</p></div></header>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Date</th><th>Type</th><th>Fichier</th><th className="num">Lignes</th><th className="num">OK</th><th>Anomalies</th></tr></thead>
            <tbody>
              {imports.map((i) => (
                <tr key={i.id}>
                  <td className="cell-muted">{i.createdAt}</td>
                  <td><span className="pill blue"><i />{specs[i.kind as ImportKind]?.label ?? i.kind}</span></td>
                  <td className="cell-muted" style={{ fontSize: 11.5 }}>{i.fileName}</td>
                  <td className="num">{i.totalRows}</td>
                  <td className="num cell-strong">{i.okRows}</td>
                  <td className="cell-muted" style={{ fontSize: 11.5 }}>
                    {i.issues.length === 0 ? "—" : i.issues.slice(0, 2).map((x, n) => <div key={n}>L{x.row} {x.field}</div>)}
                    {i.issues.length > 2 && <div>+{i.issues.length - 2}</div>}
                  </td>
                </tr>
              ))}
              {imports.length === 0 && (
                <tr><td colSpan={6} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun import.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
