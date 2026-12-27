"use client";

// Retours fournisseurs dont l'argent reste à recevoir : somme totale ou partielle.

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { supplierRefundAction } from "@/app/(app)/achats/actions";
import { EntryHint } from "@/components/entry-hint";
import { Flash, fieldInput } from "@/components/window";
import { askConfirm } from "@/lib/dialogs";
import { amount, dateFr } from "@/lib/format";

export interface SupplierRefundRow {
  reference: string;
  orderReference: string;
  supplier: string;
  date: string;
  total: number;
  refunded: number;
  deducted: number;
  amount: number;
}

export function SupplierRefundPanel(props: { refunds: SupplierRefundRow[]; canPay: boolean }) {
  const router = useRouter();
  const [values, setValues] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  async function receive(r: SupplierRefundRow) {
    setError(null);
    setNotice(null);
    const value = Number(values[r.reference] ?? r.amount);
    if (!(value > 0) || value > r.amount + 0.005) return setError(`Saisissez une somme entre 1 et ${amount(r.amount)} FCFA.`);
    if (!await askConfirm(`Encaisser ${amount(value)} FCFA rendus par ${r.supplier} ?`)) return;
    startTransition(async () => {
      const res = await supplierRefundAction({ returnReference: r.reference, amount: value });
      if (!res.ok) return setError(res.error ?? "Erreur.");
      const rest = Math.max(0, r.amount - value);
      setNotice(`${amount(value)} FCFA entrés en caisse.${rest > 0.005 ? ` Reste à recevoir : ${amount(rest)} FCFA.` : ""}`);
      setValues((v) => {
        const next = { ...v };
        delete next[r.reference];
        return next;
      });
      router.refresh();
    });
  }

  return (
    <>
      <Flash notice={notice} error={error} />
      {props.refunds.length > 0 && (
        <section className="card" style={{ marginBottom: 14 }}>
          <header className="card-head"><div><h2>Retours à encaisser auprès des fournisseurs</h2><p>Le reste d&apos;un remboursement partiel reste inscrit ici.</p></div></header>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Retour</th><th>Commande</th><th>Fournisseur</th><th>Date</th><th className="num">Retour TTC</th><th className="num">Déjà reçu</th><th className="num">Reste</th><th className="num">Reçu maintenant</th><th /></tr></thead>
              <tbody>
                {props.refunds.map((r) => (
                  <tr key={r.reference}>
                    <td className="cell-strong num">{r.reference}</td>
                    <td className="cell-muted num">{r.orderReference}</td>
                    <td>{r.supplier}</td>
                    <td className="cell-muted">{dateFr(r.date)}</td>
                    <td className="num">{amount(r.total)}{r.deducted > 0 && <div className="dc-sub">dont {amount(r.deducted)} déduit de la dette</div>}</td>
                    <td className="num">{amount(r.refunded)}</td>
                    <td className="num cell-strong">{amount(r.amount)}</td>
                    <td className="num">
                      <input style={{ ...fieldInput, width: 130 }} type="number" min={0} max={r.amount} step="any" aria-label={`Somme reçue pour ${r.reference}`}
                        value={values[r.reference] ?? String(r.amount)} onChange={(e) => setValues((v) => ({ ...v, [r.reference]: e.target.value }))} />
                    </td>
                    <td style={{ textAlign: "right" }}>
                      {props.canPay && <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => receive(r)}>Encaisser</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <EntryHint debit="571 Caisse" credit="401 Fournisseurs" note="L'entrée apparaît au brouillard de caisse." />
        </section>
      )}
    </>
  );
}
