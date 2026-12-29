"use client";

import { Printer } from "lucide-react";

export function PortalPrintButton() {
  return <button type="button" className="btn btn-secondary btn-sm" onClick={() => window.print()}><Printer size={14} /> Imprimer</button>;
}
