"use client";

import { askConfirm } from "@/lib/dialogs";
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
  blocked: string | null;
  linked: string | null;
}

const CATEGORIES = ["Devis", "Commandes clients", "Bons de livraison", "Factures en brouillon", "Avoirs en brouillon", "Avoirs validés", "Commandes fournisseurs", "Règlements clients", "Règlements fournisseurs"];

export function PurgeList({ rows }: { rows: PurgeListRow[] }) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [query, setQuery] = useState("");
  const [type, setType] = useState("");
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();

  const needle = query.trim().toLowerCase();
  const shown = rows.filter((r) => (!type || r.label === type) && (!needle || `${r.reference} ${r.tiers}`.toLowerCase().includes(needle)));
  const chosen = rows.filter((r) => selected.has(r.id));

  function toggle(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  function toggleAll(list: PurgeListRow[], checked: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      for (const r of list) {
        if (checked) next.add(r.id);
        else next.delete(r.id);
      }
      return next;
    });
  }

  async function remove() {
    const refs = chosen.slice(0, 15).map((r) => r.reference).join(", ");
    const paid = chosen.some((r) => r.kind !== "sale" && r.kind !== "purchase")
      ? "\nAvoirs validés et règlements gardent leur trace : écriture inverse en comptabilité et ligne au journal d'audit."
      : "";
    if (!await askConfirm(`Supprimer définitivement ${chosen.length} pièce(s) ?\n${refs}${chosen.length > 15 ? "…" : ""}\n${paid}\nCette action est irréversible.`)) return;
    start(async () => {
      setResult(await purgeAction(chosen.map((r) => ({ kind: r.kind, id: r.id }))));
      setSelected(new Set());
    });
  }

  return (
    <div style={{ display: "grid", gap: 14 }}>
      {result && <p className="rpt-note" role={result.ok ? "status" : "alert"}>{result.message}</p>}
      <section className="card" style={{ display: "flex", flexWrap: "wrap", gap: 10, padding: 16 }}>
        <label className="field" style={{ flex: "1 1 220px", marginBottom: 0 }}><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="N° de pièce, référence, client ou fournisseur" aria-label="Rechercher une pièce" /></label>
        <label className="field" style={{ flex: "0 1 230px", marginBottom: 0 }}><select value={type} onChange={(e) => setType(e.target.value)} aria-label="Catégorie">
          <option value="">Toutes les catégories</option>
          {CATEGORIES.map((label) => <option key={label}>{label}</option>)}
        </select></label>
        <button type="button" className="btn btn-primary" disabled={pending || chosen.length === 0} onClick={remove}>
          <Trash2 size={14} /> {pending ? "Suppression…" : `Supprimer ${chosen.length} pièce(s)`}
        </button>
      </section>
      {CATEGORIES.filter((c) => !type || c === type).map((category) => {
        const list = shown.filter((r) => r.label === category);
        const free = list.filter((r) => !r.blocked);
        const all = free.length > 0 && free.every((r) => selected.has(r.id));
        return (
          <details key={category} className="card" open={list.length > 0}>
            <summary style={{ padding: "12px 16px", cursor: "pointer", fontWeight: 650 }}>
              {category} <span className="cell-muted" style={{ fontWeight: 400 }}>({list.length}{list.length ? `, dont ${free.length} supprimable(s)` : ""})</span>
            </summary>
            {list.length === 0 ? (
              <p style={{ padding: "0 16px 16px", margin: 0, color: "var(--muted)" }}>Aucune pièce.</p>
            ) : (
              <div className="table-wrap">
                <table className="tbl tbl-compact">
                  <thead>
                    <tr>
                      <th><input type="checkbox" checked={all} disabled={free.length === 0} onChange={(e) => toggleAll(free, e.target.checked)} aria-label={`Tout sélectionner : ${category}`} /></th>
                      <th>Date</th><th>Pièce</th><th>Client / fournisseur</th><th>État</th><th className="num">Montant</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((r) => (
                      <tr key={r.id}>
                        <td><input type="checkbox" checked={selected.has(r.id)} disabled={!!r.blocked} onChange={() => toggle(r.id)} aria-label={`Sélectionner ${r.reference}`} /></td>
                        <td className="cell-muted">{r.date}</td>
                        <td className="cell-strong">{r.reference}</td>
                        <td>{r.tiers}</td>
                        <td className="cell-muted">
                          {r.status}
                          {r.blocked && <small style={{ display: "block", color: "#b91c1c" }}>{r.blocked}</small>}
                          {r.linked && <small style={{ display: "block", color: "#b45309" }}>À cocher avec {r.linked}</small>}
                        </td>
                        <td className="num">{r.total}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </details>
        );
      })}
    </div>
  );
}
