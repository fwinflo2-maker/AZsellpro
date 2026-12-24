"use client";

import { EntryHint, moneyAccountName } from "@/components/entry-hint";
import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { fieldInput } from "@/components/window";
import { UserRound, Wallet, Truck } from "lucide-react";
import { CashFlowVisual } from "@/components/cash-flow-visual";
import { Spinner } from "@/components/spinner";
import { PdfPreviewButton } from "@/components/pdf-preview-button";
import { amount, dateFr } from "@/lib/format";

type Method = "cash" | "bank" | "mobile_money" | "check";

/** Facture ouverte d'un tiers. */
export interface OpenInvoice { partyId: string; party: string; agencyId: string; reference: string; date: string; rest: number }

export interface BulkResult { ok: boolean; error?: string; pending?: boolean; receipts?: { id: string; label: string }[] }

export function BulkPaymentForm(props: {
  /** « Client » ou « Fournisseur ». */
  partyLabel: string;
  invoices: OpenInvoice[];
  banks: { id: string; name: string; bankName: string | null }[];
  defaultMethod: Method;
  submitLabel: string;
  /** Date du jour, affichée ; modifiable si `dateEditable` (administrateur). */
  date?: string;
  dateEditable?: boolean;
  /** Un montant supérieur au dû reste en avance (clients). */
  allowSurplus?: boolean;
  onPay: (input: { partyId: string; agencyId: string; method: Method; amount: number; reference?: string; bankAccountId?: string; date?: string }) => Promise<BulkResult>;
}) {
  const router = useRouter();
  const [key, setKey] = useState("");
  const [amountV, setAmountV] = useState("");
  const [method, setMethod] = useState<Method>(props.defaultMethod);
  const [bankId, setBankId] = useState("");
  const [reference, setReference] = useState("");
  const [chosen, setChosen] = useState(props.date ?? "");
  const [notice, setNotice] = useState<string | null>(null);
  const [receipts, setReceipts] = useState<{ id: string; label: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const groups = new Map<string, { partyId: string; agencyId: string; party: string; invoices: OpenInvoice[]; due: number }>();
  for (const i of [...props.invoices].sort((a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference))) {
    const k = `${i.partyId}|${i.agencyId}`;
    const g = groups.get(k) ?? { partyId: i.partyId, agencyId: i.agencyId, party: i.party, invoices: [], due: 0 };
    g.invoices.push(i);
    g.due = Math.round((g.due + i.rest) * 100) / 100;
    groups.set(k, g);
  }
  const options = [...groups.entries()].sort((a, b) => a[1].party.localeCompare(b[1].party));
  const selected = groups.get(key) ?? null;
  const value = Number(amountV) || 0;
  const viaBank = method === "bank" || method === "check";

  // Aperçu de la répartition (plus anciennes d'abord), recalculée côté serveur.
  const parts = (selected?.invoices ?? []).map((i, index, all) => {
    const before = all.slice(0, index).reduce((s, x) => s + x.rest, 0);
    return { ...i, paid: Math.max(0, Math.min(i.rest, Math.round((value - before) * 100) / 100)) };
  });
  const surplus = selected ? Math.max(0, Math.round((value - selected.due) * 100) / 100) : 0;

  function pick(k: string) {
    setKey(k);
    setAmountV(k ? String(groups.get(k)?.due ?? "") : "");
    setError(null);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setReceipts([]);
    if (!selected) return setError(`Choisissez le ${props.partyLabel.toLowerCase()}.`);
    if (!(value > 0)) return setError("Saisissez un montant positif.");
    if (surplus > 0.005 && !props.allowSurplus) return setError(`Le montant dépasse le total dû (${amount(selected.due)} FCFA).`);
    startTransition(async () => {
      const res = await props.onPay({
        partyId: selected.partyId, agencyId: selected.agencyId, method, amount: value,
        reference: reference.trim() || undefined, bankAccountId: viaBank ? bankId || undefined : undefined,
        date: props.dateEditable ? chosen : undefined,
      }).catch((): BulkResult => ({ ok: false, error: "Connexion interrompue : vérifiez l'historique des règlements avant de recommencer." }));
      // Même en cas d'échec partiel, la liste doit refléter ce qui est passé.
      router.refresh();
      if (!res.ok) return setError(res.error ?? "Erreur lors du règlement.");
      setNotice(res.pending ? "Règlement soumis au circuit d'approbation." : `Règlement de ${amount(value)} FCFA enregistré pour ${selected.party}.`);
      setReceipts(res.receipts ?? []);
      setKey("");
      setAmountV("");
      setReference("");
      setChosen(props.date ?? "");
    });
  }

  return (
    <form className="card win-form" onSubmit={submit}>
      <header className="card-head"><div><h2>Règlement global</h2><p>Un seul montant, réparti sur les factures les plus anciennes d&apos;abord.</p></div></header>
      <div className="card-body">
        <CashFlowVisual
          from={props.partyLabel === "Client" ? { icon: UserRound, label: "Client", name: selected?.party ?? "À choisir" } : { icon: Wallet, label: "Trésorerie", name: method === "cash" ? "Caisse" : "Banque" }}
          to={props.partyLabel === "Client" ? { icon: Wallet, label: "Trésorerie", name: method === "cash" ? "Caisse" : "Banque" } : { icon: Truck, label: "Fournisseur", name: selected?.party ?? "À choisir" }}
          value={value}
        />
        {error && <p className="form-error">{error}</p>}
        {notice && <p role="status" style={{ margin: "0 0 10px", color: "var(--green)", fontSize: 12.5 }}>{notice}</p>}
        {receipts.length > 0 && (
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
            {receipts.map((r) => <PdfPreviewButton key={r.id} url={`/api/reglements/${r.id}/pdf?kind=client`} title={`Reçu — ${r.label}`} label={`Reçu ${r.label}`} className="btn btn-secondary btn-sm" />)}
          </div>
        )}
        <label className="field"><span>{props.partyLabel} *</span>
          <select style={fieldInput} value={key} onChange={(e) => pick(e.target.value)}>
            <option value="">— Choisir —</option>
            {options.map(([k, g]) => <option key={k} value={k}>{g.party} — {g.invoices.length} facture(s) — dû {amount(g.due)} FCFA</option>)}
          </select>
        </label>
        <div className="form-grid-2">
          {props.date && (
            <label className="field" style={{ gridColumn: "1 / -1" }}><span>Date du règlement</span>
              {props.dateEditable
                ? <input style={fieldInput} type="date" max={props.date} required value={chosen} onChange={(e) => setChosen(e.target.value)} />
                : <input style={fieldInput} value={dateFr(props.date)} readOnly />}
            </label>
          )}
          <label className="field"><span>Montant global (FCFA) *</span>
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
          {viaBank && props.banks.length > 1 && (
            <label className="field" style={{ gridColumn: "1 / -1" }}><span>Compte bancaire</span>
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
        {selected && value > 0 && (
          <table className="tbl tbl-compact">
            <thead><tr><th>Facture</th><th>Date</th><th className="num">Reste</th><th className="num">Imputé</th></tr></thead>
            <tbody>
              {parts.map((p) => <tr key={p.reference}><td className="num">{p.reference}</td><td>{dateFr(p.date)}</td><td className="num">{amount(p.rest)}</td><td className="num cell-strong">{amount(p.paid)}</td></tr>)}
              {surplus > 0.005 && props.allowSurplus && <tr><td>Avance sur le compte</td><td /><td /><td className="num cell-strong">{amount(surplus)}</td></tr>}
            </tbody>
          </table>
        )}
      </div>
      <EntryHint debit={props.partyLabel === "Client" ? moneyAccountName(method, true) : "401 Fournisseurs"} credit={props.partyLabel === "Client" ? "411 Clients" : moneyAccountName(method, false)} />
      <footer className="win-form-foot">
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? <><Spinner size={13} /> Enregistrement…</> : props.submitLabel}
        </button>
      </footer>
    </form>
  );
}
