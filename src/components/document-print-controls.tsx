"use client";

import Link from "next/link";
import { Download, ExternalLink, Printer } from "lucide-react";

export function DocumentPrintControls({ pdfUrl, modeUrl, format = "a4" }: {
  pdfUrl?: string;
  modeUrl: string;
  format: "a4" | "thermal";
}) {
  const inlinePdfUrl = pdfUrl ? `${pdfUrl}${pdfUrl.includes("?") ? "&" : "?"}inline=1` : "";
  const formatUrl = (value: "a4" | "thermal") => `${modeUrl}${modeUrl.includes("?") ? "&" : "?"}format=${value}`;

  return (
    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <nav aria-label="Format d'impression" style={{ display: "flex", gap: 6 }}>
        <Link className={`btn btn-sm ${format === "a4" ? "btn-primary" : "btn-secondary"}`} href={formatUrl("a4")} replace aria-current={format === "a4" ? "page" : undefined}>A4</Link>
        <Link className={`btn btn-sm ${format === "thermal" ? "btn-primary" : "btn-secondary"}`} href={formatUrl("thermal")} replace aria-current={format === "thermal" ? "page" : undefined}>Thermique 80 mm</Link>
      </nav>
      {pdfUrl && (
        <>
          <a className="btn btn-primary btn-sm" href={pdfUrl} download>
            <Download size={14} /> PDF A4
          </a>
          <a className="btn btn-secondary btn-sm" href={inlinePdfUrl} target="_blank" rel="noopener noreferrer">
            <ExternalLink size={14} /> Ouvrir PDF A4
          </a>
        </>
      )}
      <button className="btn btn-secondary btn-sm" onClick={() => window.print()}>
        <Printer size={14} /> Imprimer {format === "thermal" ? "80 mm" : "A4"}
      </button>
    </div>
  );
}
