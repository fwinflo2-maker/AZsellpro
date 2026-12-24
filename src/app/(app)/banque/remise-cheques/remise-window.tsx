"use client";

import { askConfirm } from "@/lib/dialogs";
import { EntryHint } from "@/components/entry-hint";
import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Landmark, ReceiptText } from "lucide-react";
import { CashFlowVisual } from "@/components/cash-flow-visual";
import { Window, Flash, fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { amount } from "@/lib/format";
import type { CheckDeposit, PendingCheck } from "@/lib/check-deposits";
import { cancelCheckDepositAction, depositChecksAction } from "../actions";

const day = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");

export function RemiseChequesWindow(props: {
  checks: PendingCheck[];
  deposits: CheckDeposit[];
  banks: { id: string; name: string; bankName: string | null }[];
  canCreate: boolean;
  canCancel: boolean;
}) {
  const router = useRouter();
  const [picked, setPicked] = useState<string[]>([]);
  const [accountId, setAccountId] = useState(props.banks.length === 1 ? props.banks[0].id : "");
  const [date, setDate] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const selected = props.checks.filter((c) => picked.includes(c.paymentId));
  const total = selected.reduce((s, c) => s + c.amount, 0);
  const all = props.checks.length > 0 && selected.length === props.checks.length;
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  function run(action: () => Promise<{ ok: boolean; error?: string; reference?: string }>, done: (ref: string) => string) {
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const res = await action();
      if (!res.ok) return setError(res.error ?? "Erreur.");
      setNotice(done(res.reference ?? ""));
      setPicked([]);
      router.refresh();
    });
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!selected.length) return setError("Cochez au moins un chèque.");
    if (!accountId) return setError("Choisissez le compte bancaire.");
    run(() => depositChecksAction({ accountId, paymentIds: selected.map((c) => c.paymentId), date }), (ref) => `Remise ${ref} enregistrée : ${amount(total)} FCFA.`);
  }

  async function cancel(d: CheckDeposit) {
    if (!await askConfirm(`Annuler la remise ${d.reference} (${amount(d.total)} FCFA) ? Le solde du compte sera diminué et les chèques reviendront à remettre.`)) return;
    run(() => cancelCheckDepositAction(d.id), (ref) => `Remise ${ref} annulée.`);
  }

  return (
    <Window domain="banque" eyebrow="Trésorerie" title="Remise de chèques" subtitle="Chèques clients reçus, déposés en banque — le solde du compte et la comptabilité sont mis à jour." icon={Landmark}>
      <Flash notice={notice} error={error} />
      <div className={props.canCreate ? "win-split" : undefined}>
        {props.canCreate && (
          <form className="card win-form" onSubmit={submit}>
            <header className="card-head"><div><h2>Nouvelle remise</h2><p>Cochez les chèques dans la liste.</p></div></header>
            <div className="card-body">
              <CashFlowVisual
                from={{ icon: ReceiptText, label: "Chèques", name: `${selected.length} coché(s)` }}
                to={{ icon: Landmark, label: "Banque", name: props.banks.find((b) => b.id === accountId)?.name ?? "À choisir" }}
                value={total}
              />
              <label className="field"><span>Compte bancaire *</span>
                <select style={fieldInput} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                  <option value="">— Choisir un compte —</option>
                  {props.banks.map((b) => <option key={b.id} value={b.id}>{b.name}{b.bankName ? ` — ${b.bankName}` : ""}</option>)}
                </select>
              </label>
              <label className="field"><span>Date de la remise</span>
                <input style={fieldInput} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </label>
              <p style={{ margin: 0, fontSize: 13 }}>{selected.length} chèque(s) coché(s) — <strong>{amount(total)} FCFA</strong></p>
            </div>
            <EntryHint debit="521 Banque" credit="513 Chèques à encaisser (511 à défaut)" />
            <footer className="win-form-foot">
              <button type="submit" className="btn btn-primary" disabled={pending}>
                {pending ? <><Spinner size={13} /> Enregistrement…</> : "Enregistrer la remise"}
              </button>
            </footer>
          </form>
        )}
        <section className="card">
          <header className="card-head"><div><h2>Chèques à remettre</h2><p>{props.checks.length} chèque(s) en portefeuille.</p></div></header>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr>
                <th>{props.canCreate && <input type="checkbox" aria-label="Tout cocher" checked={all} onChange={() => setPicked(all ? [] : props.checks.map((c) => c.paymentId))} />}</th>
                <th>Reçu le</th><th>Client</th><th>N° / référence</th><th>Facture</th><th className="num">Montant</th>
              </tr></thead>
              <tbody>
                {props.checks.map((c) => (
                  <tr key={c.paymentId}>
                    <td>{props.canCreate && <input type="checkbox" aria-label={`Chèque de ${c.customer}`} checked={picked.includes(c.paymentId)} onChange={() => toggle(c.paymentId)} />}</td>
                    <td className="cell-muted">{day(c.date)}</td>
                    <td>{c.customer}</td>
                    <td>{c.number ?? "—"}</td>
                    <td className="cell-muted">{c.invoice ?? "Avance"}</td>
                    <td className="num cell-strong">{amount(c.amount)}</td>
                  </tr>
                ))}
                {props.checks.length === 0 && <tr><td colSpan={6} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun chèque à remettre.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </div>
      <section className="card">
        <header className="card-head"><div><h2>Remises enregistrées</h2><p>{props.deposits.length} remise(s).</p></div></header>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Référence</th><th>Date</th><th>Compte</th><th>Chèques</th><th className="num">Montant</th><th>Saisie par</th><th /></tr></thead>
            <tbody>
              {props.deposits.map((d) => (
                <tr key={d.id}>
                  <td className="cell-strong num">{d.reference}</td>
                  <td className="cell-muted">{day(d.date)}</td>
                  <td>{d.accountName}</td>
                  <td>{d.checks.map((c) => `${c.customer}${c.number ? ` (${c.number})` : ""}`).join(", ")}</td>
                  <td className="num cell-strong">{amount(d.total)}</td>
                  <td className="cell-muted">{d.createdByName}</td>
                  <td>{props.canCancel && <button type="button" className="btn btn-sm" disabled={pending} onClick={() => cancel(d)}>Annuler</button>}</td>
                </tr>
              ))}
              {props.deposits.length === 0 && <tr><td colSpan={7} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune remise enregistrée.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </Window>
  );
}
