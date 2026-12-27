"use client";

import { EntryHint } from "@/components/entry-hint";
import { useState, useTransition, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { RotateCcw, Warehouse, Truck } from "lucide-react";
import { CashFlowVisual } from "@/components/cash-flow-visual";
import { Window, Flash, fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { amount } from "@/lib/format";
import { returnPurchaseOrderAction } from "../actions";
import { ORDER_LABEL, ORDER_PILL, type Order } from "../types";

export function RetoursAchatsWindow(props: { orders: Order[]; initialId: string | null; canReturn: boolean; history?: ReactNode; paid: Record<string, number>; rates: Record<string, number> }) {
  const router = useRouter();
  const [orderId, setOrderId] = useState(props.orders.some((o) => o.id === props.initialId) ? props.initialId! : "");
  const [qty, setQty] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  // null : la somme suit le maximum ; une saisie la remplace (remboursement partiel).
  const [refundV, setRefundV] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const order = props.orders.find((o) => o.id === orderId) ?? null;
  const lines = order?.lines.filter((l) => l.received > 0) ?? [];
  const totalReturn = lines.reduce((s, l) => s + (Number(qty[l.id]) || 0) * l.unitPrice, 0);
  const totalTtc = lines.reduce((s, l) => s + (Number(qty[l.id]) || 0) * l.unitPrice * (1 + (props.rates[l.id] ?? 0) / 100), 0);
  const maxRefund = order ? Math.max(0, Math.round(Math.min(totalTtc, props.paid[order.id] ?? 0) * 100) / 100) : 0;
  const refund = maxRefund > 0 ? Number(refundV ?? maxRefund) || 0 : 0;

  function pick(id: string) {
    setOrderId(id);
    setQty({});
    setRefundV(null);
    setError(null);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!order) return setError("Choisissez la commande concernée.");
    const payload = lines.map((l) => ({ lineId: l.id, quantity: Math.min(l.received, Number(qty[l.id]) || 0) })).filter((l) => l.quantity > 0);
    if (!payload.length) return setError("Indiquez au moins une quantité à retourner.");
    if (refund > maxRefund + 0.005) return setError(`Remboursement : au plus ${amount(maxRefund)} FCFA.`);
    startTransition(async () => {
      const res = await returnPurchaseOrderAction({ orderId: order.id, lines: payload, reason: reason.trim() || undefined, refundAmount: refund });
      if (!res.ok) return setError(res.error ?? "Erreur lors du retour.");
      setNotice(`Retour fournisseur ${res.reference ?? ""} enregistré — stock et comptabilité mis à jour.${refund > 0 ? ` ${amount(refund)} FCFA entrés en caisse.` : ""}`);
      setRefundV(null);
      setQty({});
      setReason("");
      setOrderId("");
      router.refresh();
    });
  }

  return (
    <Window domain="achats" eyebrow="Achats" title="Retours achats" subtitle="Renvoi au fournisseur d'articles reçus : sortie de stock et avoir sur le compte fournisseur." icon={RotateCcw}>
      <Flash notice={notice} error={error} />
      <div className={props.canReturn ? "win-split wide-form" : undefined}>
        {props.canReturn && (
          <form className="card win-form" onSubmit={submit}>
            <header className="card-head"><div><h2>Nouveau retour</h2><p>Choisissez la commande, puis les quantités à renvoyer.</p></div></header>
            <div className="card-body">
              <CashFlowVisual
                from={{ icon: Warehouse, label: "Sortie de stock", name: "Agence" }}
                to={{ icon: Truck, label: "Fournisseur", name: order?.supplier ?? "À choisir" }}
                value={totalReturn}
                empty="Retour"
              />
              <label className="field"><span>Commande d&apos;origine *</span>
                <select style={fieldInput} value={orderId} onChange={(e) => pick(e.target.value)} autoFocus>
                  <option value="">— Choisir une commande réceptionnée —</option>
                  {props.orders.map((o) => <option key={o.id} value={o.id}>{o.reference} — {o.supplier} ({o.date})</option>)}
                </select>
              </label>
              {order && (
                <>
                  <div className="table-wrap">
                    <table className="tbl tbl-lines">
                      <thead><tr><th>Article</th><th className="num" style={{ width: 80 }}>Reçu</th><th className="num" style={{ width: 110 }}>Qté retour</th><th className="num" style={{ width: 110 }}>P.U. HT</th></tr></thead>
                      <tbody>
                        {lines.map((l) => (
                          <tr key={l.id}>
                            <td className="cell-strong">{l.item}</td>
                            <td className="num cell-muted">{amount(l.received)}</td>
                            <td><input style={fieldInput} type="number" min={0} max={l.received} step="any" value={qty[l.id] ?? ""} placeholder="0"
                              onChange={(e) => setQty((q) => ({ ...q, [l.id]: e.target.value }))} /></td>
                            <td className="num">{amount(l.unitPrice)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <label className="field" style={{ marginTop: 10 }}><span>Motif du retour</span>
                    <input style={fieldInput} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Défectueux, non conforme, surplus…" />
                  </label>
                  <div className="totals-box"><div className="grand"><span>Montant HT retourné</span><b className="num">{amount(totalReturn)} FCFA</b></div></div>
                  {maxRefund > 0 ? (
                    <label className="field" style={{ marginTop: 10 }}><span>Somme rendue en espèces par le fournisseur (FCFA)</span>
                      <input style={fieldInput} type="number" min={0} max={maxRefund} step="any" value={refundV ?? String(maxRefund)} onChange={(e) => setRefundV(e.target.value)} />
                      <small style={{ color: "var(--muted)" }}>Total ou partie, au plus {amount(maxRefund)} FCFA. Elle entre dans la caisse ouverte (571 / 401) ; 0 = à déduire du compte fournisseur.</small>
                    </label>
                  ) : lines.some((l) => Number(qty[l.id]) > 0) && (
                    <p style={{ margin: "8px 0 0", fontSize: 12.5, color: "var(--muted)" }}>Aucune somme à encaisser : rien n&apos;a été payé sur cette commande (ou elle n&apos;est pas facturée).</p>
                  )}
                </>
              )}
            </div>
<EntryHint debit="401 Fournisseurs" credit="601 Achats · 445 TVA récupérable" note="La sortie de stock passe au 6031 / 311." />
            <footer className="win-form-foot">
              <button type="submit" className="btn btn-primary" disabled={pending || !order}>
                {pending ? <><Spinner size={13} /> Validation…</> : "Valider le retour"}
              </button>
            </footer>
          </form>
        )}
        <section className="card">
          <header className="card-head"><div><h2>Commandes réceptionnées</h2><p>Cliquer pour préparer un retour.</p></div></header>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Référence</th><th>Fournisseur</th><th>Statut</th></tr></thead>
              <tbody>
                {props.orders.map((o) => (
                  <tr key={o.id} className={`is-clickable ${orderId === o.id ? "is-selected" : ""}`} onClick={() => pick(o.id)}>
                    <td className="cell-strong num">{o.reference}</td>
                    <td>{o.supplier}</td>
                    <td><span className={`pill ${ORDER_PILL[o.status] ?? "gray"}`}><i />{ORDER_LABEL[o.status] ?? o.status}</span></td>
                  </tr>
                ))}
                {props.orders.length === 0 && <tr><td colSpan={3} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune commande réceptionnée.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </div>
      {props.history}
    </Window>
  );
}
