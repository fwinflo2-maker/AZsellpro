"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { acknowledgeBelowCostAction, checkBelowCostAction, fixSalePricesAction } from "@/app/(app)/below-cost-actions";
import { askConfirm, tell } from "@/lib/dialogs";
import { fieldInput } from "@/components/window";
import { Popup } from "@/components/popup";
import { playAlertSound } from "@/components/alert-sound";
import { amount } from "@/lib/format";
import type { BelowCostSale } from "@/lib/below-cost";

/** Reste affichée tant que le prix n'est pas confirmé, ou relevé au-dessus du prix d'achat. */
export function BelowCostAlert({ sales, readOnly = false }: { sales: BelowCostSale[]; readOnly?: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = useState<string | null>(null);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [pending, startTransition] = useTransition();
  // Le carillon dure tant qu'une vente reste à traiter ; il se tait pendant la
  // modification. En mode God (rien ne peut s'enregistrer), il ne sonne qu'une fois.
  const signature = editing ? "" : sales.map((s) => s.id).join();
  useEffect(() => (signature ? playAlertSound({ repeat: !readOnly }) : undefined), [signature, readOnly]);
  if (!sales.length) return null;
  const mine = sales.filter((s) => s.mine).length;
  const open = sales.find((s) => s.id === editing);

  // Mode God : même écran que l'utilisateur, mais rien ne s'enregistre à sa place.
  const diagnostic = () => tell("Mode God : affichage de diagnostic. Seul l'utilisateur peut confirmer ou modifier sa vente.");

  function confirmSale(sale: BelowCostSale) {
    if (readOnly) return void diagnostic();
    startTransition(async () => {
      if (!(await askConfirm(`Confirmer la vente ${sale.reference} au-dessous du prix d'achat ?`, { danger: true }))) return;
      await acknowledgeBelowCostAction(sale.id);
      router.refresh();
    });
  }

  function save(sale: BelowCostSale) {
    if (readOnly) return void diagnostic();
    const changes = sale.lines.filter((l) => l.flagged).map((l) => ({ lineId: l.id, unitPrice: Number(prices[l.id] ?? l.unitPrice) }));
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
      {mine > 0 && (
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
                {" "}— {s.lines.filter((l) => l.flagged).map((l) => l.name).join(", ")}
                {s.confirmedBySeller && !s.mine && <span className="pill" style={{ marginLeft: 8 }}>Prix confirmé par {s.seller}</span>}
              </span>
              <span style={{ display: "flex", gap: 8 }}>
                <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => { setEditing(s.id); setPrices({}); }}>
                  Modifier
                </button>
                <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={() => confirmSale(s)}>Confirmer ce prix</button>
              </span>
            </div>
          </li>
        ))}
      </ul>
      {open && (
        <Popup wide label={`Facture ${open.reference}`} onClose={() => setEditing(null)}>
          <form className="card win-form" onSubmit={(e) => { e.preventDefault(); save(open); }}>
            <header className="card-head">
              <div>
                <h2>Facture {open.reference}</h2>
                <p>{open.customer} · {new Date(open.date).toLocaleDateString("fr-FR", { timeZone: "UTC" })} · vendu par {open.seller} · total {amount(open.total)} FCFA</p>
              </div>
            </header>
            <div className="card-body">
              <div className="table-wrap">
                <table className="tbl tbl-compact">
                  <thead><tr><th>Article</th><th className="num">Qté</th><th className="num">Prix unitaire HT</th><th className="num">Remise %</th></tr></thead>
                  <tbody>
                    {open.lines.map((l) => (
                      <tr key={l.id}>
                        <td className="cell-strong" style={l.flagged ? { color: "var(--red, #dc2626)" } : undefined}>{l.name}</td>
                        <td className="num">{l.quantity}</td>
                        <td className="num">
                          {l.flagged
                            ? <input aria-label={`Prix de vente ${l.name}`} style={{ ...fieldInput, textAlign: "right", borderColor: "var(--red, #dc2626)", minWidth: 120 }} type="number" min={l.unitPrice} step="any" value={prices[l.id] ?? String(l.unitPrice)} onChange={(e) => setPrices((p) => ({ ...p, [l.id]: e.target.value }))} />
                            : amount(l.unitPrice)}
                        </td>
                        <td className="num">{l.discount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p style={{ margin: "10px 0 0", fontSize: 12.5, color: "var(--red, #dc2626)" }}>Les lignes en rouge sont vendues sous le prix d&apos;achat : saisissez le nouveau prix de vente.</p>
              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 14, flexWrap: "wrap" }}>
                <Link className="btn btn-secondary btn-sm" href={`/documents/${open.id}`}>Voir la facture imprimable</Link>
                <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>Enregistrer la modification</button>
              </div>
            </div>
          </form>
        </Popup>
      )}
    </section>
  );
}
