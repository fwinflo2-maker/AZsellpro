"use client";

import { EntryHint, moneyAccountName } from "@/components/entry-hint";
import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { HandCoins, UserRound, Wallet, Landmark } from "lucide-react";
import { CashFlowVisual } from "@/components/cash-flow-visual";
import { Window, Flash, fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { amount, dateFr } from "@/lib/format";
import { registerAdvanceAction } from "../ventes/actions";
import { EncaissementTabs } from "./encaissement-tabs";
import { PdfPreviewButton } from "@/components/pdf-preview-button";
import type { Advance } from "@/lib/advances";
import { EditName } from "@/components/record-editor";

type Method = "cash" | "bank" | "mobile_money" | "check";
const METHOD: Record<string, string> = { cash: "Espèces", bank: "Virement", mobile_money: "Mobile Money", check: "Chèque" };

export function AdvanceWindow(props: {
  customers: { id: string; name: string }[];
  buyers: { id: string; name: string; phone: string | null }[];
  agencies: { id: string; name: string }[];
  advances: Advance[];
  canCreate: boolean;
  isAdmin?: boolean;
}) {
  const router = useRouter();
  const [kind, setKind] = useState<"confirmed" | "counter">("confirmed");
  const [customerId, setCustomerId] = useState("");
  const [buyerName, setBuyerName] = useState("");
  const [buyerPhone, setBuyerPhone] = useState("");
  const [agencyId, setAgencyId] = useState(props.agencies[0]?.id ?? "");
  const [amountV, setAmountV] = useState("");
  const [method, setMethod] = useState<Method>("cash");
  const [reference, setReference] = useState("");
  const [all, setAll] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const waiting = props.advances.filter((a) => a.remaining > 0.005);
  const rows = all ? props.advances : waiting;
  const total = waiting.reduce((s, a) => s + a.remaining, 0);

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const a = Number(amountV);
    if (kind === "confirmed" && !customerId) return setError("Choisissez le client.");
    if (kind === "counter" && !buyerName.trim()) return setError("Saisissez le nom du client comptoir.");
    if (!(a > 0)) return setError("Saisissez un montant positif.");
    startTransition(async () => {
      const res = await registerAdvanceAction({
        ...(kind === "confirmed" ? { customerId } : { buyerName, buyerPhone }),
        agencyId: agencyId || undefined, method, amount: a, reference: reference.trim() || undefined,
      });
      if (!res.ok) return setError(res.error ?? "Erreur.");
      setNotice(res.pending ? "Avance soumise au circuit d'approbation." : `Avance de ${amount(a)} FCFA enregistrée.`);
      if (res.reference && !res.pending) setReceipt(`/api/reglements/${res.reference}/pdf?kind=client`);
      setAmountV("");
      setReference("");
      router.refresh();
    });
  }

  return (
    <Window domain="caisses" eyebrow="Caisse" title="Avance client" subtitle="Argent reçu avant la marchandise : l'avance est déduite de la prochaine facture du client." icon={HandCoins}>
      <Flash notice={notice} error={error} />
      {receipt && notice && (
        <p style={{ margin: "0 0 12px" }}>
          <PdfPreviewButton key={receipt} defaultOpen url={receipt} title="Reçu d'avance" label="Aperçu / Imprimer le reçu" className="btn btn-primary btn-sm" />
        </p>
      )}
      <EncaissementTabs active="avance" />
      <div className={props.canCreate ? "win-split" : undefined}>
        {props.canCreate && (
          <form className="card win-form" onSubmit={submit}>
            <header className="card-head"><div><h2>Nouvelle avance</h2><p>Sans marchandise : aucune sortie de stock.</p></div></header>
            <div className="card-body">
              <CashFlowVisual
                from={{ icon: UserRound, label: "Client", name: (kind === "counter" ? buyerName.trim() : props.customers.find((c) => c.id === customerId)?.name) || "À choisir" }}
                to={{ icon: method === "cash" ? Wallet : Landmark, label: method === "cash" ? "Caisse" : "Compte", name: METHOD[method] }}
                value={Number(amountV)}
              />
              <div className="form-grid-2">
                <label className="field" style={{ gridColumn: "1 / -1" }}><span>Type de client</span>
                  <select style={fieldInput} value={kind} onChange={(e) => setKind(e.target.value as "confirmed" | "counter")}>
                    <option value="confirmed">Client confirmé</option>
                    <option value="counter">Client comptoir</option>
                  </select>
                </label>
                {kind === "confirmed" ? (
                  <label className="field" style={{ gridColumn: "1 / -1" }}><span>Client *</span>
                    <select style={fieldInput} value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                      <option value="">— Choisir un client —</option>
                      {props.customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </label>
                ) : (<>
                  <label className="field"><span>Nom du client *</span>
                    <input style={fieldInput} list="advance-buyers" value={buyerName} onChange={(e) => {
                      setBuyerName(e.target.value);
                      const known = props.buyers.find((b) => b.name === e.target.value);
                      if (known?.phone) setBuyerPhone(known.phone);
                    }} />
                    <datalist id="advance-buyers">{props.buyers.map((b) => <option key={b.id} value={b.name}>{b.phone ?? ""}</option>)}</datalist>
                  </label>
                  <label className="field"><span>Téléphone</span>
                    <input style={fieldInput} value={buyerPhone} onChange={(e) => setBuyerPhone(e.target.value)} />
                  </label>
                </>)}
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
                {props.agencies.length > 1 && (
                  <label className="field" style={{ gridColumn: "1 / -1" }}><span>Agence</span>
                    <select style={fieldInput} value={agencyId} onChange={(e) => setAgencyId(e.target.value)}>
                      {props.agencies.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                    </select>
                  </label>
                )}
                <label className="field" style={{ gridColumn: "1 / -1" }}><span>Référence / objet</span>
                  <input style={fieldInput} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Marchandise attendue, n° de transaction…" />
                </label>
              </div>
              {method === "cash" && <p style={{ margin: 0, fontSize: 12.5, color: "var(--muted)" }}>Les espèces entrent dans la caisse ouverte de l&apos;agence.</p>}
            </div>
            <EntryHint debit={moneyAccountName(method, true)} credit="411 Clients (compte du client)" />
            <footer className="win-form-foot">
              <button type="submit" className="btn btn-primary" disabled={pending}>
                {pending ? <><Spinner size={13} /> Enregistrement…</> : "Encaisser l'avance"}
              </button>
            </footer>
          </form>
        )}
        <section className="card">
          <header className="card-head">
            <div><h2>{all ? "Toutes les avances" : "Avances en attente de marchandise"}</h2><p>Reste à servir : <b className="num" style={{ color: "var(--green)" }}>+ {amount(total)} FCFA</b></p></div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAll(!all)}>{all ? "En attente seulement" : "Voir tout"}</button>
          </header>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Date</th><th>Client</th><th>Mode</th><th className="num">Versé</th><th className="num">Servi</th><th className="num">Reste</th><th>Reçu</th></tr></thead>
              <tbody>
                {rows.map((a) => (
                  <tr key={a.id}>
                    <td className="cell-muted">{dateFr(a.date)}{props.isAdmin && <div><EditName kind="customerPayment" id={a.id}>Modifier / supprimer</EditName></div>}</td>
                    <td>{a.customer}{a.reference ? <small style={{ display: "block", color: "var(--muted)" }}>{a.reference}</small> : null}</td>
                    <td className="cell-muted">{METHOD[a.method] ?? a.method}</td>
                    <td className="num">{amount(a.amount)}</td>
                    <td className="num cell-muted">{amount(a.used)}</td>
                    <td className="num cell-strong" style={{ color: a.remaining > 0.005 ? "var(--green)" : undefined }}>{a.remaining > 0.005 ? "+ " : ""}{amount(a.remaining)}</td>
                    <td><PdfPreviewButton url={`/api/reglements/${a.id}/pdf?kind=client`} title={`Reçu d'avance — ${a.customer}`} label="Aperçu" className="btn btn-secondary btn-sm" /></td>
                  </tr>
                ))}
                {rows.length === 0 && <tr><td colSpan={7} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune avance.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </Window>
  );
}
