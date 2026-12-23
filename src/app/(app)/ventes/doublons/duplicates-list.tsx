"use client";

import { askConfirm } from "@/lib/dialogs";
import Link from "next/link";
import { useState, useTransition } from "react";
import { Trash2 } from "lucide-react";
import { removeDuplicatesAction } from "./actions";

export interface DuplicateRow {
  customer: string;
  date: string;
  total: string;
  original: { id: string; reference: string; state: string };
  copies: { id: string; reference: string; state: string; likely: boolean }[];
}

export function DuplicatesList({ rows }: { rows: DuplicateRow[] }) {
  const [selected, setSelected] = useState(() => new Set(rows.flatMap((r) => r.copies.filter((c) => c.likely).map((c) => c.id))));
  const [removePayments, setRemovePayments] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();

  function toggle(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  async function remove() {
    if (!await askConfirm(`Supprimer définitivement ${selected.size} facture(s) en double ? Les originaux sont conservés.`)) return;
    start(async () => {
      setResult(await removeDuplicatesAction([...selected], removePayments));
      setSelected(new Set());
    });
  }

  return (
    <section className="card">
      {result && <p className="rpt-note" role={result.ok ? "status" : "alert"}>{result.message}</p>}
      <div className="table-wrap">
        <table className="tbl tbl-compact">
          <thead><tr><th>Date</th><th>Client / acheteur</th><th className="num">Montant TTC</th><th>Original conservé</th><th>Doubles à supprimer</th></tr></thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.original.id}>
                <td className="cell-muted">{row.date}</td>
                <td>{row.customer}</td>
                <td className="num cell-strong">{row.total}</td>
                <td><Link href={`/documents/${row.original.id}`}>{row.original.reference}</Link> <span className="cell-muted">{row.original.state}</span></td>
                <td>
                  {row.copies.map((copy) => (
                    <div key={copy.id} style={{ display: "flex", gap: 8, alignItems: "center", padding: "2px 0" }}>
                      <input type="checkbox" checked={selected.has(copy.id)} onChange={() => toggle(copy.id)} aria-label={`Supprimer ${copy.reference}`} />
                      <Link href={`/documents/${copy.id}`}>{copy.reference}</Link>
                      <span className="cell-muted">{copy.state}</span>
                    </div>
                  ))}
                </td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={5} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune facture en double.</td></tr>}
          </tbody>
        </table>
      </div>
      {rows.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 14, alignItems: "center", padding: 16 }}>
          <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input type="checkbox" checked={removePayments} onChange={(e) => setRemovePayments(e.target.checked)} />
            L&apos;argent des doubles n&apos;a pas été reçu : supprimer aussi leurs règlements
          </label>
          <button type="button" className="btn btn-primary" disabled={pending || selected.size === 0} onClick={remove}>
            <Trash2 size={14} /> {pending ? "Suppression…" : `Supprimer ${selected.size} double(s)`}
          </button>
        </div>
      )}
    </section>
  );
}
