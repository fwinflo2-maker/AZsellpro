"use client";

import { EntryHint, moneyAccountName } from "@/components/entry-hint";
import { useState, useTransition, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Wallet, Landmark, Truck } from "lucide-react";
import { CashFlowVisual } from "@/components/cash-flow-visual";
import { Window, Flash, fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { amount } from "@/lib/format";
import { paySupplierGlobalAction, paySupplierInvoiceAction } from "../actions";
import { BulkPaymentForm } from "@/components/bulk-payment-form";
import { INV_LABEL, INV_PILL, type SupplierInvoice } from "../types";

type Method = "cash" | "bank" | "mobile_money" | "check";
const rest = (i: SupplierInvoice) => Math.max(0, Math.round((i.total - i.paid) * 100) / 100);

export function ReglementFournisseurWindow(props: { invoices: SupplierInvoice[]; initialId: string | null; canPay: boolean; history?: ReactNode; banks: { id: string; name: string; bankName: string | null }[] }) {
  const router = useRouter();
  const initial = props.invoices.find((i) => i.id === props.initialId) ?? null;
  const [mode, setMode] = useState<"global" | "facture">(initial ? "facture" : "global");
  const [invoiceId, setInvoiceId] = useState(initial?.id ?? "");
  const [amountV, setAmountV] = useState(initial ? String(rest(initial)) : "");
  const [method, setMethod] = useState<Method>("bank");
  const [bankId, setBankId] = useState("");
  const viaBank = method === "bank" || method === "check";
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const selected = props.invoices.find((i) => i.id === invoiceId) ?? null;

  function pick(id: string) {
    setInvoiceId(id);
    setMode("facture");
    const inv = props.invoices.find((i) => i.id === id);
    setAmountV(inv ? String(rest(inv)) : "");
    setError(null);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const a = Number(amountV);
    if (!selected) return setError("Choisissez la facture à régler.");
    if (!(a > 0)) return setError("Saisissez un montant positif.");
    if (a > rest(selected) + 0.01) return setError(`Le montant dépasse le reste à payer (${amount(rest(selected))} FCFA).`);
    startTransition(async () => {
      const res = await paySupplierInvoiceAction({ invoiceId: selected.id, method, amount: a, bankAccountId: viaBank ? bankId || undefined : undefined });
      if (!res.ok) return setError(res.error ?? "Erreur.");
      setNotice(res.pending ? "Paiement soumis au circuit de validation." : `Paiement de ${amount(a)} FCFA enregistré sur ${selected.reference}.`);
      setInvoiceId("");
      setAmountV("");
      router.refresh();
    });
  }

  return (
    <Window domain="achats" eyebrow="Achats" title="Règlement fournisseur" subtitle="Paiement d'une facture fournisseur — l'écriture comptable est générée automatiquement." icon={Wallet}>
      <Flash notice={notice} error={error} />
      {props.canPay && (
        <nav className="seg" aria-label="Mode de règlement" style={{ marginBottom: 12 }}>
          <button type="button" className={mode === "global" ? "is-active" : undefined} aria-pressed={mode === "global"} onClick={() => setMode("global")}>Montant global</button>
          <button type="button" className={mode === "facture" ? "is-active" : undefined} aria-pressed={mode === "facture"} onClick={() => setMode("facture")}>Facture par facture</button>
        </nav>
      )}
      <div className={props.canPay ? "win-split" : undefined}>
        {props.canPay && mode === "global" && (
          <BulkPaymentForm
            partyLabel="Fournisseur"
            banks={props.banks}
            defaultMethod="bank"
            submitLabel="Enregistrer le paiement"
            invoices={props.invoices.map((i) => ({ partyId: i.supplierId, party: i.supplier, agencyId: i.agencyId, reference: i.reference, date: i.date, rest: rest(i) }))}
            onPay={({ partyId, ...input }) => paySupplierGlobalAction({ ...input, supplierId: partyId })}
          />
        )}
        {props.canPay && mode === "facture" && (
          <form className="card win-form" onSubmit={submit}>
            <header className="card-head"><div><h2>Nouveau paiement</h2><p>Choisissez la facture puis le montant versé.</p></div></header>
            <div className="card-body">
              <CashFlowVisual
                from={{ icon: method === "cash" ? Wallet : Landmark, label: "Trésorerie", name: method === "cash" ? "Caisse" : method === "check" ? "Chèque" : method === "bank" ? "Banque" : "Mobile Money" }}
                to={{ icon: Truck, label: "Fournisseur", name: selected?.supplier ?? "À choisir" }}
                value={Number(amountV)}
              />
              <label className="field"><span>Facture à régler *</span>
                <select style={fieldInput} value={invoiceId} onChange={(e) => pick(e.target.value)} autoFocus>
                  <option value="">— Choisir une facture —</option>
                  {props.invoices.map((i) => <option key={i.id} value={i.id}>{i.reference} — {i.supplier} — reste {amount(rest(i))} FCFA</option>)}
                </select>
              </label>
              {selected && (
                <p style={{ margin: "0 0 10px", fontSize: 12.5, color: "var(--muted)" }}>
                  {selected.supplier} · total {amount(selected.total)} FCFA · déjà payé {amount(selected.paid)} FCFA · échéance {selected.dueDate}
                </p>
              )}
              <div className="form-grid-2">
                <label className="field"><span>Montant (FCFA) *</span>
                  <input style={fieldInput} type="number" min={0} step="any" value={amountV} onChange={(e) => setAmountV(e.target.value)} />
                </label>
                <label className="field"><span>Moyen de paiement</span>
                  <select style={fieldInput} value={method} onChange={(e) => setMethod(e.target.value as Method)}>
                    <option value="bank">Banque</option>
                    <option value="cash">Espèces</option>
                    <option value="mobile_money">Mobile Money</option>
                    <option value="check">Chèque</option>
                  </select>
                </label>
                {viaBank && props.banks.length > 1 && (
                  <label className="field" style={{ gridColumn: "1 / -1" }}><span>Compte bancaire débité</span>
                    <select style={fieldInput} value={bankId} onChange={(e) => setBankId(e.target.value)}>
                      <option value="">— Compte de l&apos;agence —</option>
                      {props.banks.map((b) => <option key={b.id} value={b.id}>{b.name}{b.bankName ? ` — ${b.bankName}` : ""}</option>)}
                    </select>
                  </label>
                )}
              </div>
            </div>
            <EntryHint debit="401 Fournisseurs (compte du fournisseur)" credit={moneyAccountName(method, false)} />
            <footer className="win-form-foot">
              <button type="submit" className="btn btn-primary" disabled={pending}>
                {pending ? <><Spinner size={13} /> Paiement…</> : "Enregistrer le paiement"}
              </button>
            </footer>
          </form>
        )}
        <section className="card">
          <header className="card-head"><div><h2>Factures à payer</h2><p>{props.invoices.length} facture(s) non soldée(s) — cliquer pour la sélectionner.</p></div></header>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Référence</th><th>Fournisseur</th><th>Échéance</th><th className="num">Reste</th><th>Statut</th></tr></thead>
              <tbody>
                {props.invoices.map((i) => (
                  <tr key={i.id} className={`is-clickable ${invoiceId === i.id ? "is-selected" : ""}`} onClick={() => pick(i.id)}>
                    <td className="cell-strong num">{i.reference}</td>
                    <td>{i.supplier}</td>
                    <td className="cell-muted">{i.dueDate}</td>
                    <td className="num cell-strong">{amount(rest(i))}</td>
                    <td><span className={`pill ${INV_PILL[i.status] ?? "gray"}`}><i />{INV_LABEL[i.status] ?? i.status}</span></td>
                  </tr>
                ))}
                {props.invoices.length === 0 && <tr><td colSpan={5} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune facture à payer.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </div>
      {props.history}
    </Window>
  );
}
