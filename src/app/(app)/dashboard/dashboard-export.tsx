"use client";

import { Download } from "lucide-react";

interface FluxRow {
  kind: string; ref: string; label: string; agency: string;
  date: Date | string; amount: number | null; status: string;
}

const STATUS_LABEL: Record<string, string> = {
  DRAFT: "Brouillon", VALIDATED: "Validée", PARTIALLY_PAID: "Partielle", PAID: "Payée",
  CANCELLED: "Annulée", ORDERED: "Commandée", PARTIALLY_RECEIVED: "Réception partielle",
  RECEIVED: "Réceptionnée", INVOICED: "Facturée", REQUESTED: "Demandé", SHIPPED: "En transit",
  UNPAID: "Impayée", PARTIAL: "Partielle",
};

export function DashboardExport({ rows, period }: { rows: FluxRow[]; period: string }) {
  function exportCsv() {
    const header = ["Type", "Référence", "Description", "Agence", "Date", "Montant (FCFA)", "Statut"];
    const lines = rows.map((r) => [
      r.kind, r.ref, r.label, r.agency,
      new Date(r.date).toLocaleDateString("fr-FR"),
      r.amount != null ? String(Math.round(r.amount)) : "",
      STATUS_LABEL[r.status] ?? r.status,
    ]);
    const csv = [header, ...lines]
      .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(";"))
      .join("\r\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `supervision-${period.replace(/\s+/g, "-")}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <button className="btn btn-secondary btn-sm" onClick={exportCsv}>
      <Download size={14} /> Exporter
    </button>
  );
}
