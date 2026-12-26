"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { acknowledgeBelowCostAction, checkBelowCostAction, fixSalePricesAction } from "@/app/(app)/below-cost-actions";
import { askConfirm, tell } from "@/lib/dialogs";
import { fieldInput } from "@/components/window";
import type { BelowCostSale } from "@/lib/below-cost";

/** Reste affichée tant que le prix n'est pas confirmé, ou relevé au-dessus du prix d'achat. */
export function BelowCostAlert({ sales, readOnly = false }: { sales: BelowCostSale[]; readOnly?: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = useState<string | null>(null);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [pending, startTransition] = useTransition();
  if (!sales.length) return null;
  const mine = sales.filter((s) => s.mine).length;

  function confirmSale(sale: BelowCostSale) {
    startTransition(async () => {
      if (!(await askConfirm(`Confirmer la vente ${sale.reference} au-dessous du prix d'achat ?`, { danger: true }))) return;
      await acknowledgeBelowCostAction(sale.id);
      router.refresh();
    });
  }

  function save(sale: BelowCostSale) {
    const changes = sale.lines.map((l) => ({ lineId: l.id, unitPrice: Number(prices[l.id] ?? l.unitPrice) }));
    startTransition(async () => {
      const res = await fixSalePricesAction(sale.id, changes);
      tell(res.message);
      if (!res.ok) return;
      setEditing(null);
      setPrices({});
      router.refresh();
    });
  }

  return (
    <section role="alert" style={{ margin: "0 0 14px", padding: 14, border: "2px solid var(--red, #dc2626)", borderRadius: 12, background: "rgb(220 38 38 / 8%)" }}>
      <h2 style={{ display: "flex", gap: 8, alignItems: "center", margin: 0, fontSize: 15, color: "var(--red, #dc2626)" }}>
        <AlertTriangle size={18} /> {sales.length} vente(s) au-dessous du prix d&apos;achat
      </h2>
      {mine > 0 && !readOnly && (
        <p style={{ margin: "6px 0 0", color: "var(--red, #dc2626)", fontWeight: 700, fontSize: 13 }}>
          Vous avez vendu au-dessous du prix d&apos;achat : modifiez le prix de vente, ou confirmez-le s&apos;il est voulu.
        </p>
      )}
      <ul style={{ listStyle: "none", margin: "8px 0 0", padding: 0, maxHeight: 260, overflowY: "auto" }}>
        {sales.map((s) => (
          <li key={s.id} style={{ padding: "6px 0", fontSize: 13 }}>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
              <span><Link href={`/documents/${s.id}`}><b>{s.reference}</b></Link> · {new Date(s.date).toLocaleDateString("fr-FR", { timeZone: "UTC" })} · {s.customer} ·{" "}
                <b style={{ color: "var(--red, #dc2626)" }}>{s.mine ? "Vous avez fait" : `${s.seller} a fait`} une vente au-dessous du prix d&apos;achat</b>
                {" "}— {s.lines.map((l) => l.name).join(", ")}
              </span>
              {!readOnly && <span style={{ display: "flex", gap: 8 }}>
                <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => { setEditing(editing === s.id ? null : s.id); setPrices({}); }}>
                  {editing === s.id ? "Fermer" : "Modifier le prix"}
                </button>
                <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={() => confirmSale(s)}>Confirmer ce prix</button>
              </span>}
            </div>
            {editing === s.id && (
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end", marginTop: 8 }}>
                {s.lines.map((l) => (
                  <label key={l.id} className="field" style={{ width: 220 }}>
                    <span>{l.name} — prix de vente HT</span>
                    <input style={fieldInput} type="number" min={l.unitPrice} step="any" value={prices[l.id] ?? String(l.unitPrice)} onChange={(e) => setPrices((p) => ({ ...p, [l.id]: e.target.value }))} />
                  </label>
                ))}
                <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => save(s)}>Enregistrer le nouveau prix</button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
