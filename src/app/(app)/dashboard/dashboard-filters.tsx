"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";

const PERIODS = [
  { key: "month", label: "Mois en cours" },
  { key: "quarter", label: "Trimestre" },
  { key: "year", label: "Année" },
  { key: "all", label: "Tout" },
] as const;

const TYPES = [
  { key: "", label: "Toutes opérations" },
  { key: "Vente", label: "Ventes" },
  { key: "Achat", label: "Achats" },
  { key: "Transfert", label: "Transferts" },
  { key: "Facture fournisseur", label: "Factures fournisseurs" },
] as const;

export function DashboardFilters(props: {
  agencies: { id: string; name: string; code: string }[];
  canChooseAgency: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [, startTransition] = useTransition();

  const agency = searchParams.get("agence") ?? "";
  const period = searchParams.get("periode") ?? "month";
  const type = searchParams.get("type") ?? "";

  function apply(key: string, value: string) {
    const params = new URLSearchParams(searchParams.toString());
    if (value) params.set(key, value); else params.delete(key);
    startTransition(() => router.push(`/dashboard?${params.toString()}`));
  }

  const selStyle = { padding: "7px 10px", borderRadius: 8, border: "1px solid var(--line)", background: "var(--surface)", font: "inherit", fontSize: 13, color: "var(--ink)" } as const;

  return (
    <div className="head-actions" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      {props.canChooseAgency && (
        <select style={selStyle} value={agency} onChange={(e) => apply("agence", e.target.value)} aria-label="Filtrer par agence">
          <option value="">Toutes les agences</option>
          {props.agencies.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
        </select>
      )}
      <select style={selStyle} value={period} onChange={(e) => apply("periode", e.target.value)} aria-label="Filtrer par période">
        {PERIODS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
      </select>
      <select style={selStyle} value={type} onChange={(e) => apply("type", e.target.value)} aria-label="Filtrer par type d'opération">
        {TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
      </select>
    </div>
  );
}
