"use client";

import { askConfirm } from "@/lib/dialogs";
import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Save, Trash2 } from "lucide-react";
import { Flash, fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import type { ProductTargetResult } from "@/lib/sales-targets";
import { deleteProductTargetAction, saveProductTargetAction } from "./actions";
import { ComboSelect } from "@/components/combo-select";

const qty = (v: number) => v.toLocaleString("fr-FR", { maximumFractionDigits: 3 });
const fr = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const TONE = { Atteint: "var(--green)", "Non atteint": "var(--red)", "En cours": "#b45309", "À venir": undefined } as const;

/** Objectifs de vente par produit : saisie (direction) et suivi du taux d'atteinte. */
export function ProductTargets({ results, reps, items, from, to }: {
  results: ProductTargetResult[];
  reps: { id: string; name: string }[];
  items: { id: string; label: string }[];
  from: string;
  to: string;
}) {
  const router = useRouter();
  const [repId, setRepId] = useState("");
  const [itemId, setItemId] = useState("");
  const [start, setStart] = useState(from);
  const [end, setEnd] = useState(to);
  const [quantity, setQuantity] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function run(fn: () => Promise<{ ok: boolean; error?: string; notice?: string }>) {
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const res = await fn();
      if (!res.ok) return setError(res.error ?? "Erreur.");
      setNotice(res.notice ?? "Enregistré.");
      router.refresh();
    });
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    run(() => saveProductTargetAction({ repId: repId || null, itemId, from: start, to: end, quantity: Number(quantity) }));
  }

  return (
    <section className="card" id="objectifs-produits">
      <header className="card-head">
        <div><h2>Objectifs de ventes par produit</h2><p>Fixez la quantité d&apos;un article à vendre sur une période ; le taux se calcule sur les ventes validées, avoirs déduits.</p></div>
      </header>
      <form className="card-body no-print" onSubmit={submit}>
        <Flash notice={notice} error={error} />
        <div className="rep-filters" style={{ padding: 0 }}>
          <label className="field"><span>Vendeuse</span>
            <select style={fieldInput} value={repId} onChange={(e) => setRepId(e.target.value)}>
              <option value="">Chaque vendeuse active</option>
              {reps.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </label>
          <label className="field"><span>Produit *</span>
            <ComboSelect style={fieldInput} value={itemId} onChange={(e) => setItemId(e.target.value)} required>
              <option value="">Choisir un article…</option>
              {items.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
            </ComboSelect>
          </label>
          <label className="field"><span>Du</span><input style={fieldInput} type="date" value={start} onChange={(e) => setStart(e.target.value)} required /></label>
          <label className="field"><span>Au</span><input style={fieldInput} type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} required /></label>
          <label className="field"><span>Quantité à vendre *</span><input style={fieldInput} type="number" min={0} step="any" value={quantity} onChange={(e) => setQuantity(e.target.value)} required /></label>
          <button type="submit" className="btn btn-primary" disabled={pending || !reps.length}>{pending ? <Spinner size={13} /> : <Save size={14} />} Fixer l&apos;objectif</button>
        </div>
      </form>
      <div className="table-wrap">
        <table className="tbl tbl-compact">
          <thead>
            <tr><th>Vendeuse</th><th>Produit</th><th>Période</th><th className="num">Objectif</th><th className="num">Vendu</th><th className="num">Reste</th><th className="num">Taux</th><th>Statut</th><th className="no-print" /></tr>
          </thead>
          <tbody>
            {results.map((r) => (
              <tr key={r.id}>
                <td className="cell-strong">{r.repName}</td>
                <td className="cell-wrap">{r.sku} — {r.label}</td>
                <td className="cell-muted">{fr(r.from)} → {fr(r.to)}</td>
                <td className="num">{qty(r.target)}</td>
                <td className="num">{qty(r.sold)}</td>
                <td className="num">{qty(r.remaining)}</td>
                <td className="num">{r.pct.toLocaleString("fr-FR")} %</td>
                <td style={{ color: TONE[r.status], fontWeight: 650 }}>{r.status}</td>
                <td className="no-print">
                  <button type="button" className="icon-btn" aria-label={`Supprimer l'objectif ${r.label} de ${r.repName}`} disabled={pending}
                    onClick={async () => await askConfirm(`Supprimer l'objectif « ${r.label} » de ${r.repName} ?`) && run(() => deleteProductTargetAction(r.id))}>
                    <Trash2 size={14} />
                  </button>
                </td>
              </tr>
            ))}
            {results.length === 0 && <tr><td colSpan={9} className="empty-cell">Aucun objectif produit sur la période.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
