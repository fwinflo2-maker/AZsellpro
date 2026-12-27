"use client";

// Retours clients dont l'argent reste à rendre : comptoir = somme complète,
// client en compte = somme saisie (au plus ce qu'il a payé).

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { refundReturnAction } from "@/app/(app)/caisses/actions";
import { EntryHint } from "@/components/entry-hint";
import { fieldInput } from "@/components/window";
import { askConfirm } from "@/lib/dialogs";
import { amount, dateFr } from "@/lib/format";
import type { PendingRefund } from "@/lib/counter-refunds";

export function RefundPanel(props: {
  refunds: PendingRefund[];
  canPay: boolean;
  /** Caisse choisie à l'écran ; à défaut le serveur prend une caisse ouverte de l'agence. */
  sessionFor?: (r: PendingRefund) => string | undefined;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}) {
  const router = useRouter();
  const [values, setValues] = useState<Record<string, string>>({});
  const [pending, startTransition] = useTransition();
  if (!props.refunds.length) return null;

  async function pay(r: PendingRefund) {
    const value = r.counter ? r.amount : Number(values[r.id] ?? r.amount);
    if (!(value > 0) || value > r.amount + 0.005) return props.onError(`Saisissez une somme entre 1 et ${amount(r.amount)} FCFA.`);
    if (!await askConfirm(`Rendre ${amount(value)} FCFA à ${r.buyer} en espèces ?`)) return;
    startTransition(async () => {
      const res = await refundReturnAction({ creditNoteId: r.id, sessionId: props.sessionFor?.(r), amount: value });
      if (!res.ok) return props.onError(res.error ?? "Erreur.");
      props.onNotice(`Retour ${r.reference} remboursé : ${amount(res.amount ?? value)} FCFA sortis de la caisse.`);
      setValues((v) => {
        const next = { ...v };
        delete next[r.id];
        return next;
      });
      router.refresh();
    });
  }

  return (
    <section className="card" style={{ marginBottom: 14 }}>
      <header className="card-head"><div><h2>Retours à rembourser</h2><p>Client comptoir : la somme complète. Client en compte : la somme à préciser.</p></div></header>
      <div className="table-wrap">
        <table className="tbl">
          <thead><tr><th>Avoir</th><th>Facture</th><th>Client</th><th>Date</th><th className="num">Avoir</th><th className="num">Déjà rendu</th><th className="num">Reste</th><th className="num">À rendre maintenant</th><th /></tr></thead>
          <tbody>
            {props.refunds.map((r) => (
              <tr key={r.id}>
                <td className="cell-strong num"><Link href={`/documents/${r.id}`}>{r.reference}</Link></td>
                <td className="cell-muted num">{r.invoiceReference ?? "—"}</td>
                <td>{r.buyer}</td>
                <td className="cell-muted">{dateFr(r.date)}</td>
                <td className="num">{amount(r.total)}{r.deducted > 0 && <div className="dc-sub">dont {amount(r.deducted)} déduit de la dette</div>}</td>
                <td className="num">{amount(r.refunded)}</td>
                <td className="num cell-strong">{amount(r.amount)}</td>
                <td className="num">
                  {r.counter ? <b>{amount(r.amount)}</b> : (
                    <input style={{ ...fieldInput, width: 130 }} type="number" min={0} max={r.amount} step="any" aria-label={`Somme à rendre pour ${r.reference}`}
                      value={values[r.id] ?? String(r.amount)} onChange={(e) => setValues((v) => ({ ...v, [r.id]: e.target.value }))} />
                  )}
                </td>
                <td style={{ textAlign: "right" }}>
                  {props.canPay && <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => pay(r)}>Rembourser</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <EntryHint debit="411 Clients (compte du client)" credit="571 Caisse" note="La sortie apparaît au brouillard de caisse." />
    </section>
  );
}
