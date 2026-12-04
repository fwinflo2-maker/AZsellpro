"use client";

import { Printer } from "lucide-react";

export function PrintButton() {
  return (
    <button className="btn btn-primary btn-sm" onClick={() => window.print()}>
      <Printer size={14} /> Imprimer / PDF
    </button>
  );
}
