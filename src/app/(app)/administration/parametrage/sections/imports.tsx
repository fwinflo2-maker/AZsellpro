"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Upload } from "lucide-react";
import { importDataAction } from "../actions";
import type { ImportKind } from "@/lib/imports";
import { excelToCsv, sageTextToCsv } from "@/lib/import-file";
import { Spinner } from "@/components/spinner";

interface ImportSpec { label: string; columns: string; required: string[] }
interface ImportRow { id: string; kind: string; fileName: string; totalRows: number; okRows: number; createdAt: string; issues: { row: number; field: string; message: string }[] }

const KIND_ORDER: ImportKind[] = ["CUSTOMERS", "SUPPLIERS", "ITEMS", "OPENING_STOCK"];

export function ImportsSection({ specs, imports, canEdit }: {
  specs: Record<ImportKind, ImportSpec>; imports: ImportRow[]; canEdit: boolean;
}) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<ImportKind>("CUSTOMERS");
  const [format, setFormat] = useState<"csv" | "excel" | "sage">("csv");
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [issues, setIssues] = useState<{ row: number; field: string; message: string }[]>([]);
  const [pending, startTransition] = useTransition();

  const spec = specs[kind];

  function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    setError(null); setIssues([]); setNotice(null);
    if (!f) return;
    setFileName(f.name);
    startTransition(async () => {
      try {
        const extension = f.name.split(".").pop()?.toLowerCase();
        if ((format === "excel" && extension !== "xlsx") || (format === "csv" && extension !== "csv") || (format === "sage" && !["txt", "csv"].includes(extension ?? ""))) throw new Error("Format de fichier incompatible avec le format sélectionné.");
        if (f.size > 5 * 1024 * 1024) throw new Error("Le fichier dépasse la limite de 5 Mo.");
        let text: string;
        if (format === "excel") text = await excelToCsv(await f.arrayBuffer());
        else {
          const bytes = await f.arrayBuffer();
          try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
          catch { text = new TextDecoder("windows-1252").decode(bytes); }
          if (format === "sage") text = sageTextToCsv(text);
        }
        if (new TextEncoder().encode(text).length > 600_000) throw new Error("Les données dépassent la limite de 600 Ko après conversion. Réduisez le fichier.");
        const res = await importDataAction({ kind, fileName: f.name, csv: text });
        if (res.error) setError(res.error);
        else setNotice(res.message ?? "Import terminé.");
        if (res.issues) setIssues(res.issues);
        router.refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Impossible de lire le fichier.");
      }
    });
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {canEdit && (
        <section className="card">
          <header className="card-head">
            <div><h2>Nouvel import</h2><p>Première ligne = en-tête. Les anomalies sont rapportées sans bloquer le reste.</p></div>
          </header>
          <div className="card-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <label className="field"><span>Format du fichier</span>
              <select value={format} onChange={e => { setFormat(e.target.value as "csv" | "excel" | "sage"); setFileName(""); setError(null); setNotice(null); setIssues([]); }}>
                <option value="csv">CSV (point-virgule)</option><option value="excel">Excel (.xlsx)</option><option value="sage">Export Sage Saari (.txt ou .csv)</option>
              </select></label>
            <p style={{ margin: 0, color: "var(--ink-3)", fontSize: 12 }}>Excel : première feuille uniquement, enregistrez les anciens fichiers .xls en .xlsx. Sage : export paramétrable délimité par tabulation ou point-virgule, avec les en-têtes attendus ci-dessous ; les fichiers natifs Sage ne sont pas pris en charge.</p>
            <div className="form-grid-2">
              <label className="field"><span>Type de données</span>
                <select value={kind} onChange={(e) => { setKind(e.target.value as ImportKind); setError(null); setIssues([]); }} style={{ width: "100%", padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)", background: "var(--surface)", font: "inherit", fontSize: 13 }}>
                  {KIND_ORDER.map((k) => <option key={k} value={k}>{specs[k].label}</option>)}
                </select></label>
              <label className="field"><span>Colonnes attendues</span>
                <input readOnly value={spec.columns} style={{ width: "100%", padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)", background: "var(--bg, #f7f9fc)", font: "inherit", fontSize: 12, color: "var(--muted)" }} /></label>
            </div>
            <div>
              <input ref={fileRef} type="file" accept={format === "excel" ? ".xlsx" : format === "sage" ? ".txt,.csv" : ".csv"} onChange={onFile} style={{ display: "none" }} />
              <button className="btn btn-primary" onClick={() => fileRef.current?.click()} disabled={pending}>
                <Upload size={14} /> {pending ? <><Spinner size={13} /> Import en cours…</> : fileName ? `Importer ${fileName}` : "Choisir un fichier"}
              </button>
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
