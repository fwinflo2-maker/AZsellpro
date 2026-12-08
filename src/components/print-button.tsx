"use client";

import { Printer } from "lucide-react";

/** Bouton d'impression de la fenêtre courante (les éléments `.no-print` sont masqués). */
export function PrintButton({ label = "Imprimer" }: { label?: string }) {
  return (
    <button type="button" className="btn btn-secondary btn-sm no-print" onClick={() => window.print()}>
      <Printer size={14} /> {label}
    </button>
  );
}
