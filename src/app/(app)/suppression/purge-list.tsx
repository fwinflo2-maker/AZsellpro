"use client";

import { useState, useTransition } from "react";
import { Trash2 } from "lucide-react";
import type { PurgeKind } from "@/lib/purge";
import { purgeAction } from "./actions";

export interface PurgeListRow {
  kind: PurgeKind;
  id: string;
  reference: string;
  label: string;
  tiers: string;
  date: string;
  total: string;
  status: string;
}

export function PurgeList({ rows }: { rows: PurgeListRow[] }) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [query, setQuery] = useState("");
  const [type, setType] = useState("");
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();

  const needle = query.trim().toLowerCase();
  const shown = rows.filter((r) => (!type || r.label === type) && (!needle || `${r.reference} ${r.tiers}`.toLowerCase().includes(needle)));
  const chosen = rows.filter((r) => selected.has(r.id));
  const allShown = shown.length > 0 && shown.every((r) => selected.has(r.id));

  function toggle(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected((current) => {
      const next = new Set(current);
      for (const r of shown) {
        if (allShown) next.delete(r.id);
        else next.add(r.id);
      }
      return next;
    });
  }

  function remove() {
    const refs = chosen.slice(0, 15).map((r) => r.reference).join(", ");
    if (!window.confirm(`Supprimer définitivement ${chosen.length} pièce(s) ?\n${refs}${chosen.length > 15 ? "…" : ""}\n\nCette action est irréversible.`)) return;
    start(async () => {
      setResult(await purgeAction(chosen.map((r) => ({ kind: r.kind, id: r.id }))));
      setSelected(new Set());
    });
  }

  return (
    <section className="card">
      {result && <p className="rpt-note" role={result.ok ? "status" : "alert"}>{result.message}</p>}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, padding: 16 }}>
        <label className="field" style={{ flex: "1 1 220px", marginBottom: 0 }}><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="N° de pièce, client ou fournisseur" aria-label="Rechercher une pièce" /></label>
        <label className="field" style={{ flex: "0 1 230px", marginBottom: 0 }}><select value={type} onChange={(e) => setType(e.target.value)} aria-label="Type de pièce">
          <option value="">Tous les types</option>
          {[...new Set(rows.map((r) => r.label))].map((label) => <option key={label}>{label}</option>)}
        </select></label>
        <button type="button" className="btn btn-primary" disabled={pending || chosen.length === 0} onClick={remove}>
          <Trash2 size={14} /> {pending ? "Suppression…" : `Supprimer ${chosen.length} pièce(s)`}
        </button>
      </div>
      <div className="table-wrap">
        <table className="tbl tbl-compact">
          <thead>
            <tr>
              <th><input type="checkbox" checked={allShown} onChange={toggleAll} aria-label="Tout sélectionner" /></th>
              <th>Date</th><th>Pièce</th><th>Type</th><th>Client / fournisseur</th><th>État</th><th className="num">Montant</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id}>
                <td><input type="checkbox" checked={selected.has(r.id)} onChange={() => toggle(r.id)} aria-label={`Sélectionner ${r.reference}`} /></td>
                <td className="cell-muted">{r.date}</td>
                <td className="cell-strong">{r.reference}</td>
                <td>{r.label}</td>
                <td>{r.tiers}</td>
                <td className="cell-muted">{r.status}</td>
                <td className="num">{r.total}</td>
              </tr>
            ))}
            {shown.length === 0 && <tr><td colSpan={7} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune pièce à supprimer.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
