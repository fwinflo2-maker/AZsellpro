"use client";

import { EntryHint, moneyAccountName } from "@/components/entry-hint";
import { useState, useTransition, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { HandCoins, UserRound, Wallet, Landmark } from "lucide-react";
import { CashFlowVisual } from "@/components/cash-flow-visual";
import { Window, Flash, fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { amount, dateFr } from "@/lib/format";
import { PdfPreviewButton } from "@/components/pdf-preview-button";
import { registerGlobalPaymentAction, registerPaymentAction } from "../actions";
import { BulkPaymentForm } from "@/components/bulk-payment-form";
import { STATUS_PILL, type SalesDoc } from "../types";

type Method = "cash" | "bank" | "mobile_money" | "check";
const rest = (d: SalesDoc) => Math.max(0, Math.round((d.total - d.paid) * 100) / 100);

export function ReglementClientWindow(props: { invoices: SalesDoc[]; initialId: string | null; canPay: boolean; direct?: boolean; counterId: string | null; history?: ReactNode; today: string; canDate: boolean; banks: { id: string; name: string; bankName: string | null }[] }) {
  const router = useRouter();
  const initial = props.invoices.find((i) => i.id === props.initialId) ?? null;
  const [mode, setMode] = useState<"global" | "facture">(initial ? "facture" : "global");
  const [docId, setDocId] = useState(initial?.id ?? "");
  const [amountV, setAmountV] = useState(initial ? String(rest(initial)) : "");
  const [method, setMethod] = useState<Method>("cash");
  const [reference, setReference] = useState("");
  const [bankId, setBankId] = useState("");
  const [date, setDate] = useState(props.today);
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const selected = props.invoices.find((i) => i.id === docId) ?? null;
  const q = search.trim().toLowerCase();
  const list = props.invoices.filter((d) => !q || d.reference.toLowerCase().includes(q) || d.customer.toLowerCase().includes(q));

  function pick(id: string) {
    setDocId(id);
    setMode("facture");
    const d = props.invoices.find((i) => i.id === id);
    setAmountV(d ? String(rest(d)) : "");
    setError(null);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const a = Number(amountV);
    if (!selected) return setError("Choisissez la facture à encaisser.");
    if (!(a > 0)) return setError("Saisissez un montant positif.");
    if (a > rest(selected) + 0.01) return setError(`Le montant dépasse le reste à payer (${amount(rest(selected))} FCFA).`);
    startTransition(async () => {
      const res = await registerPaymentAction({ customerId: selected.customerId, documentId: selected.id, method, amount: a, reference: reference.trim() || undefined, bankAccountId: method === "bank" ? bankId || undefined : undefined, date: props.canDate ? date : undefined });
      if (!res.ok) return setError(res.error ?? "Erreur lors de l'encaissement.");
      setNotice(res.pending ? "Règlement soumis au circuit d'approbation." : `Encaissement de ${amount(a)} FCFA enregistré sur ${selected.reference}.`);
      if (res.reference && !res.pending) setReceipt(`/api/reglements/${res.reference}/pdf?kind=client`);
      setDocId("");
      setAmountV("");
      setReference("");
      setDate(props.today);
      router.refresh();
    });
  }

  return (
    <Window domain="ventes" eyebrow="Ventes" title="Règlement client" subtitle="Encaissement d'une facture client — imputation et écriture comptable automatiques." icon={HandCoins}>
      <Flash notice={notice} error={error} />
      {receipt && notice && (
        <p style={{ margin: "0 0 12px" }}>
          <PdfPreviewButton key={receipt} defaultOpen url={receipt} title="Reçu de règlement" label="Aperçu / Imprimer le reçu" className="btn btn-primary btn-sm" />
        </p>
      )}
      <p style={{ margin: "0 0 12px", fontSize: 13 }}>
        Argent reçu sans marchandise ? <Link href="/caisses/encaissement?type=avance" style={{ color: "var(--accent-strong)" }}>Enregistrer une avance client</Link>
      </p>
      {props.canPay && (
        <nav className="seg" aria-label="Mode de règlement" style={{ marginBottom: 12 }}>
          <button type="button" className={mode === "global" ? "is-active" : undefined} aria-pressed={mode === "global"} onClick={() => setMode("global")}>Montant global</button>
          <button type="button" className={mode === "facture" ? "is-active" : undefined} aria-pressed={mode === "facture"} onClick={() => setMode("facture")}>Facture par facture</button>
        </nav>
      )}
      <div className={props.canPay ? "win-split" : undefined}>
        {props.canPay && mode === "global" && (
          <BulkPaymentForm
            partyLabel="Client"
            date={props.today}
            dateEditable={props.canDate}
            banks={props.banks}
            defaultMethod="cash"
            allowSurplus
            submitLabel={props.direct ? "Valider et comptabiliser" : "Enregistrer l'encaissement"}
            invoices={props.invoices.filter((d) => d.customerId !== props.counterId).map((d) => ({ partyId: d.customerId, party: d.customer, agencyId: d.agencyId, reference: d.reference, date: d.date, rest: rest(d) }))}
            onPay={({ partyId, ...input }) => registerGlobalPaymentAction({ ...input, customerId: partyId })}
          />
        )}
        {props.canPay && mode === "facture" && (
          <form className="card win-form" onSubmit={submit}>
            <header className="card-head"><div><h2>Nouvel encaissement</h2><p>Choisissez la facture puis le montant reçu.</p></div></header>
            <div className="card-body">
              <CashFlowVisual
                from={{ icon: UserRound, label: "Client", name: selected?.customer ?? "À choisir" }}
                to={{ icon: method === "cash" ? Wallet : Landmark, label: method === "cash" ? "Caisse" : "Compte", name: method === "cash" ? "Caisse" : method === "bank" ? "Banque" : method === "check" ? "Chèque" : "Mobile Money" }}
                value={Number(amountV)}
              />
              <label className="field"><span>Facture *</span>
                <select style={fieldInput} value={docId} onChange={(e) => pick(e.target.value)} autoFocus>
                  <option value="">— Choisir une facture —</option>
                  {props.invoices.map((d) => <option key={d.id} value={d.id}>{d.reference} du {dateFr(d.date)} — {d.customer} — reste {amount(rest(d))} FCFA</option>)}
                </select>
              </label>
              {selected && (
                <p style={{ margin: "0 0 10px", fontSize: 12.5, color: "var(--muted)" }}>
                  {selected.customer} · total {amount(selected.total)} FCFA · déjà encaissé {amount(selected.paid)} FCFA · échéance {selected.dueDate}
                </p>
              )}
              <div className="form-grid-2">
                <label className="field" style={{ gridColumn: "1 / -1" }}><span>Date du règlement</span>
                  {props.canDate
                    ? <input style={fieldInput} type="date" max={props.today} required value={date} onChange={(e) => setDate(e.target.value)} />
                    : <input style={fieldInput} value={dateFr(props.today)} readOnly />}
                </label>
                <label className="field"><span>Montant reçu (FCFA) *</span>
                  <input style={fieldInput} type="number" min={0} step="any" value={amountV} onChange={(e) => setAmountV(e.target.value)} />
                </label>
                <label className="field"><span>Mode de paiement</span>
                  <select style={fieldInput} value={method} onChange={(e) => setMethod(e.target.value as Method)}>
                    <option value="cash">Espèces</option>
                    <option value="bank">Virement bancaire</option>
                    <option value="mobile_money">Mobile Money</option>
                    <option value="check">Chèque</option>
                  </select>
                </label>
                {method === "bank" && props.banks.length > 1 && (
                  <label className="field" style={{ gridColumn: "1 / -1" }}><span>Compte bancaire crédité</span>
                    <select style={fieldInput} value={bankId} onChange={(e) => setBankId(e.target.value)}>
                      <option value="">— Compte de l&apos;agence —</option>
                      {props.banks.map((b) => <option key={b.id} value={b.id}>{b.name}{b.bankName ? ` — ${b.bankName}` : ""}</option>)}
                    </select>
                  </label>
                )}
                <label className="field" style={{ gridColumn: "1 / -1" }}><span>Référence de la pièce</span>
                  <input style={fieldInput} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="N° chèque, virement, transaction…" />
                </label>
              </div>
            </div>
            <EntryHint debit={moneyAccountName(method, true)} credit="411 Clients (compte du client)" />
            <footer className="win-form-foot">
              <button type="submit" className="btn btn-primary" disabled={pending}>
                {pending ? <><Spinner size={13} /> Encaissement…</> : props.direct ? "Valider et comptabiliser" : "Enregistrer l'encaissement"}
              </button>
            </footer>
          </form>
        )}
        <section className="card">
          <header className="card-head">
            <div><h2>Factures à encaisser</h2><p>{props.invoices.length} facture(s) — cliquer pour la sélectionner.</p></div>
            <input aria-label="Rechercher" style={{ ...fieldInput, width: 170, padding: "7px 10px", fontSize: 12 }} placeholder="Réf., client…" value={search} onChange={(e) => setSearch(e.target.value)} />
          </header>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Référence</th><th>Date</th><th>Client</th><th>Échéance</th><th className="num">Reste</th><th>Statut</th></tr></thead>
              <tbody>
                {list.map((d) => (
                  <tr key={d.id} className={`is-clickable ${docId === d.id ? "is-selected" : ""}`} onClick={() => pick(d.id)}>
                    <td className="cell-strong num">{d.reference}</td>
                    <td className="cell-muted">{d.date}</td>
                    <td>{d.customer}</td>
                    <td className="cell-muted">{d.dueDate}</td>
                    <td className="num cell-strong">{amount(rest(d))}</td>
                    <td><span className={`pill ${STATUS_PILL[d.statusKey] ?? "gray"}`}><i />{d.status}</span></td>
                  </tr>
                ))}
                {list.length === 0 && <tr><td colSpan={6} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune facture à encaisser.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </div>
      {props.history}
    </Window>
  );
}
