"use client";

import { EntryHint } from "@/components/entry-hint";
import { DeleteButton } from "@/components/delete-button";
import { useState, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, Eye, RotateCcw, UserRound, Warehouse } from "lucide-react";
import { CashFlowVisual } from "@/components/cash-flow-visual";
import { Window, Flash, fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { DocumentPreview } from "@/components/document-preview";
import { amount } from "@/lib/format";
import { createCreditNoteAction, validateSalesDocAction } from "../actions";
import { refundReturnAction } from "../../caisses/actions";
import { RefundPanel } from "@/components/refund-panel";
import type { PendingRefund } from "@/lib/counter-refunds";
import { STATUS_PILL, type SalesDoc } from "../types";

export function AvoirsWindow(props: {
  invoices: SalesDoc[];
  creditNotes: SalesDoc[];
  initialId: string | null;
  canCreate: boolean;
  canValidate: boolean;
  direct?: boolean;
  refunds: PendingRefund[];
  counterId: string | null;
  canRefund: boolean;
}) {
  const router = useRouter();
  const [invoiceId, setInvoiceId] = useState(props.invoices.some((i) => i.id === props.initialId) ? props.initialId! : "");
  const [qty, setQty] = useState<Record<number, string>>({});
  const [cash, setCash] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ id: string; reference: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const invoice = props.invoices.find((i) => i.id === invoiceId) ?? null;
  const total = invoice ? invoice.lineItems.reduce((s, l, i) => s + (Number(qty[i]) || 0) * l.unitPrice * (1 - l.discount / 100) * (1 + l.taxRate / 100), 0) : 0;

  function pick(id: string) {
    setInvoiceId(id);
    setQty({});
    setCash("");
    setError(null);
  }

  /** Sort l'argent de la caisse ; en cas d'échec le retour reste dans la liste « à rembourser ». */
  async function payBack(creditNoteId: string, done: string, value: number) {
    const res = await refundReturnAction({ creditNoteId, amount: value });
    if (res.ok) setNotice(`${done} ${amount(res.amount ?? value)} FCFA sortis de la caisse.`);
    else { setNotice(done); setError(`Argent non rendu : ${res.error}`); }
  }

  /** Message après validation : la somme sortie de caisse d'office (client comptoir). */
  function announce(done: string, res: { refunded?: number; refundError?: string }) {
    setNotice(res.refunded ? `${done} ${amount(res.refunded)} FCFA sortis de la caisse.` : done);
    if (res.refundError) setError(`Argent non rendu : ${res.refundError}`);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!invoice) return setError("Choisissez la facture concernée.");
    const lines = invoice.lineItems
      .map((l, i) => ({ ...l, quantity: Math.min(l.quantity, Number(qty[i]) || 0) }))
      .filter((l) => l.quantity > 0)
      .map((l) => ({ itemId: l.itemId, description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, discount: l.discount, taxRate: l.taxRate }));
    if (!lines.length) return setError("Indiquez au moins une quantité retournée.");
    startTransition(async () => {
      const res = await createCreditNoteAction({ customerId: invoice.customerId, agencyId: invoice.agencyId, parentId: invoice.id, lines });
      if (!res.ok) return setError(res.error ?? "Erreur lors de la création de l'avoir.");
      const ref = res.reference ?? "";
      const value = Number(cash) || 0;
      if (!props.direct) setNotice(`Avoir ${ref} créé en brouillon — validez-le ci-contre pour réintégrer le stock et passer l'écriture.`);
      else if (res.documentId && props.canRefund && invoice.customerId !== props.counterId && value > 0) {
        await payBack(res.documentId, `Avoir ${ref} généré : stock réintégré.`, value);
      } else announce(`Avoir ${ref} généré : stock réintégré.`, res);
      setInvoiceId("");
      setQty({});
      router.refresh();
    });
  }

  function validate(d: SalesDoc) {
    setError(null);
    setNotice(null);
    setPendingId(d.id);
    startTransition(async () => {
      const res = await validateSalesDocAction(d.id);
      if (!res.ok) { setPendingId(null); return setError(res.error ?? "Erreur."); }
      announce(d.customerId === props.counterId ? `Avoir ${d.reference} validé.` : `Avoir ${d.reference} validé. S'il reste une somme à rendre, saisissez-la ci-dessous.`, res);
      setPendingId(null);
      router.refresh();
    });
  }

  return (
    <Window domain="ventes" eyebrow="Ventes" title="Retours ventes (avoirs)" subtitle="Retour de marchandises d'un client : avoir sur facture, réintégration en stock à la validation." icon={RotateCcw}>
      <Flash notice={notice} error={error} />
      <DocumentPreview doc={preview} onClose={() => setPreview(null)} />
      <RefundPanel
        refunds={props.refunds}
        canPay={props.canRefund}
        onNotice={(n) => { setError(null); setNotice(n); }}
        onError={(m) => { setNotice(null); setError(m); }}
      />
      <div className={props.canCreate ? "win-split wide-form" : undefined}>
        {props.canCreate && (
          <form className="card win-form" onSubmit={submit}>
            <header className="card-head"><div><h2>Nouvel avoir</h2><p>Choisissez la facture, puis les quantités retournées.</p></div></header>
            <div className="card-body">
              <CashFlowVisual
                from={{ icon: UserRound, label: "Client", name: invoice?.customer ?? "À choisir" }}
                to={{ icon: Warehouse, label: "Retour en stock", name: "Agence" }}
                value={total}
                empty="Retour"
              />
              <label className="field"><span>Facture d&apos;origine *</span>
                <select style={fieldInput} value={invoiceId} onChange={(e) => pick(e.target.value)} autoFocus>
                  <option value="">— Choisir une facture —</option>
                  {props.invoices.map((i) => <option key={i.id} value={i.id}>{i.reference} — {i.customer} — {amount(i.total)} FCFA</option>)}
                </select>
              </label>
              {invoice && (
                <>
                  <div className="table-wrap">
                    <table className="tbl tbl-lines">
                      <thead><tr><th>Désignation</th><th className="num" style={{ width: 80 }}>Facturé</th><th className="num" style={{ width: 110 }}>Qté retour</th><th className="num" style={{ width: 110 }}>P.U. HT</th></tr></thead>
                      <tbody>
                        {invoice.lineItems.map((l, i) => (
                          <tr key={i}>
                            <td className="cell-strong">{l.description}</td>
                            <td className="num cell-muted">{amount(l.quantity)}</td>
                            <td><input style={fieldInput} type="number" min={0} max={l.quantity} step="any" placeholder="0" value={qty[i] ?? ""} onChange={(e) => setQty((q) => ({ ...q, [i]: e.target.value }))} /></td>
                            <td className="num">{amount(l.unitPrice)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="totals-box"><div className="grand"><span>Montant TTC de l&apos;avoir</span><b className="num">{amount(total)} FCFA</b></div></div>
                  {invoice.customerId === props.counterId ? (
                    <p style={{ margin: "8px 0 0", fontSize: 12.5, fontWeight: 600 }}>Client comptoir : la totalité ({amount(total)} FCFA) sort de la caisse à la validation.</p>
                  ) : props.direct && props.canRefund && (
                    <label className="field" style={{ marginTop: 10 }}><span>Somme à rendre en espèces (FCFA)</span>
                      <input style={fieldInput} type="number" min={0} max={total} step="any" placeholder="0" value={cash} onChange={(e) => setCash(e.target.value)} />
                      <small style={{ color: "var(--muted)" }}>Total ou partie, dans la limite de ce que le client a payé. Le reste diminue sa dette.</small>
                    </label>
                  )}
                </>
              )}
            </div>
<EntryHint debit="701 Ventes · 443 TVA facturée" credit="411 Clients (compte du client)" note="Le retour en stock passe au 311 / 6031." />
            <footer className="win-form-foot">
              <button type="submit" className="btn btn-primary" disabled={pending || !invoice}>
                {pending && !pendingId ? <><Spinner size={13} /> Création…</> : "Créer l'avoir"}
              </button>
            </footer>
          </form>
        )}
        <section className="card">
          <header className="card-head"><div><h2>Avoirs émis</h2><p>{props.creditNotes.length} avoir(s).</p></div></header>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Référence</th><th>Client</th><th className="num">Montant</th><th>Statut</th><th /></tr></thead>
              <tbody>
                {props.creditNotes.map((d) => (
                  <tr key={d.id}>
                    <td className="cell-strong num">{d.reference}</td>
                    <td>{d.customer}</td>
                    <td className="num">{amount(d.total)}</td>
                    <td><span className={`pill ${STATUS_PILL[d.statusKey] ?? "gray"}`}><i />{d.status}</span></td>
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      <button type="button" className="btn btn-secondary btn-sm" style={{ marginRight: 6 }} aria-label={`Aperçu ${d.reference}`} onClick={() => setPreview(d)}><Eye size={13} /> Aperçu</button>
                      {d.statusKey === "DRAFT" && props.canCreate && <DeleteButton kind="salesDraft" id={d.id} name={d.reference} />}
                      {d.statusKey === "DRAFT" && props.canValidate && (
                        <button className="btn btn-secondary btn-sm" disabled={pendingId === d.id} onClick={() => validate(d)}>
                          {pendingId === d.id ? <Spinner size={13} /> : <CheckCircle2 size={13} />} Valider
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {props.creditNotes.length === 0 && <tr><td colSpan={5} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun avoir.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </Window>
  );
}
