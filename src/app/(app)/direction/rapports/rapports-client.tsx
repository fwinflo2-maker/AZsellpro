"use client";

import { useState } from "react";
import { Download, FileDown, Loader2, Printer } from "lucide-react";

interface Bundle {
  title: string;
  headers: string[];
  rows: (string | number)[][];
}

function csvEscape(v: string | number) {
  const s = String(v);
  return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function DirectionRapportsClient({ bundles }: { bundles: Record<string, Bundle> }) {
  const [loadingKey, setLoadingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function exportCsv(key: string) {
    const b = bundles[key];
    const csv = [b.headers.join(";"), ...b.rows.map((r) => r.map(csvEscape).join(";"))].join("\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${key}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  async function downloadPdf(key: string) {
    const b = bundles[key];
    setLoadingKey(key);
    setError(null);
    try {
      const res = await fetch("/api/rapports/pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          key,
          title: b.title,
          subtitle: `Synthèse Direction — ${b.rows.length} ligne(s)`,
          orientation: b.headers.length > 5 ? "landscape" : "portrait",
          filename: `${key}-${new Date().toISOString().slice(0, 10)}`,
          headers: b.headers,
          rows: b.rows,
        }),
      });
      if (!res.ok) {
        const msg = await res.json().catch(() => ({}));
        throw new Error(msg.error || `Erreur PDF (${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${key}-${new Date().toISOString().slice(0, 10)}.pdf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Impossible de générer le PDF");
    } finally {
      setLoadingKey(null);
    }
  }

  function printReport(key: string) {
    const b = bundles[key];
    const w = window.open("", "_blank");
    if (!w) return;
    const rows = b.rows.map((r) => `<tr>${r.map((c) => `<td>${String(c)}</td>`).join("")}</tr>`).join("");
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${b.title}</title>
      <style>body{font-family:system-ui,sans-serif;padding:32px}h1{font-size:18px}table{border-collapse:collapse;width:100%;margin-top:16px}
td,th{border:1px solid #ccc;padding:6px 10px;font-size:12px;text-align:left}th{background:#f4f6fb}</style></head>
      <body><h1>${b.title}</h1><p>Édité le ${new Date().toLocaleDateString("fr-FR")} — AZsellpro+</p>
      <table><thead><tr>${b.headers.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>
      <script>window.onload=()=>window.print()</script></body></html>`);
    w.document.close();
  }

  return (
    <>
      {error && (
        <div className="badge badge-danger" style={{ padding: "8px 12px", borderRadius: 8 }}>
          {error}
        </div>
      )}
      <section className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))" }}>
        {Object.entries(bundles).map(([key, b]) => (
          <article className="card" key={key} style={{ padding: "16px 18px", display: "flex", flexDirection: "column", gap: 10 }}>
            <div>
              <div className="cell-strong" style={{ fontSize: 14 }}>{b.title}</div>
              <small className="cell-muted">{b.rows.length} ligne(s)</small>
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: "auto", flexWrap: "wrap" }}>
              <button className="btn btn-primary btn-sm" disabled={loadingKey === key} onClick={() => downloadPdf(key)}>
                {loadingKey === key ? <Loader2 size={13} className="spin" /> : <FileDown size={13} />} Télécharger PDF
              </button>
              <button className="btn btn-secondary btn-sm" onClick={() => exportCsv(key)}><Download size={13} /> CSV</button>
              <button className="btn btn-secondary btn-sm" onClick={() => printReport(key)}><Printer size={13} /> Imprimer</button>
            </div>
          </article>
        ))}
      </section>
    </>
  );
}
