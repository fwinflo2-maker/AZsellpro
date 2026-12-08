"use client";

import { useState } from "react";
import { FileDown } from "lucide-react";
import { Spinner } from "@/components/spinner";

export function RapportsPdfButton(props: {
  period: string;
  kpis: { label: string; value: string }[];
  tables: { title: string; subtitle?: string; headers: string[]; rows: (string | number)[][] }[];
}) {
  const [loading, setLoading] = useState(false);

  async function download() {
    setLoading(true);
    try {
      const res = await fetch("/api/rapports/pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          key: "rapport-pilotage",
          title: `Rapport de pilotage — ${props.period}`,
          subtitle: "Indicateurs commerciaux, stocks et créances",
          period: props.period,
          kpis: props.kpis,
          tables: props.tables,
        }),
      });
      if (!res.ok) return;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `rapport-pilotage-${new Date().toISOString().slice(0, 10)}.pdf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } finally {
      setLoading(false);
    }
  }

  return (
    <button type="button" className="btn btn-primary btn-sm" onClick={download} disabled={loading}>
      {loading ? <Spinner size={13} /> : <FileDown size={13} />} Télécharger PDF
    </button>
  );
}
