"use client";

import { Download, ExternalLink, Printer } from "lucide-react";

export function PrintButton({ pdfUrl }: { pdfUrl?: string }) {
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
      {pdfUrl && (
        <>
          <a className="btn btn-primary btn-sm" href={pdfUrl} download>
            <Download size={14} /> Télécharger PDF
          </a>
          <a className="btn btn-secondary btn-sm" href={`${pdfUrl}?inline=1`} target="_blank" rel="noopener noreferrer">
            <ExternalLink size={14} /> Ouvrir PDF
          </a>
        </>
      )}
      <button className="btn btn-secondary btn-sm" onClick={() => window.print()}>
        <Printer size={14} /> Imprimer
      </button>
    </div>
  );
}
