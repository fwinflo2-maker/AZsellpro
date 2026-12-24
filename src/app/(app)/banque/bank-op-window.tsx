"use client";

import { EntryHint } from "@/components/entry-hint";
import { useState, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, HandCoins, Landmark, Wallet, Receipt } from "lucide-react";
import { CashFlowVisual } from "@/components/cash-flow-visual";
import { Window, Flash, fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { amount, dateFr } from "@/lib/format";
import { detectExpense, suggestAccount } from "@/lib/expense-accounts";
import { AccountSelect } from "@/components/account-select";
import type { AccountChoice } from "@/lib/cash-accounts";
import { bankOpAction } from "./actions";
import { PdfPreviewButton } from "@/components/pdf-preview-button";
import { TX_LABEL, TX_SIGN, type AccountRow } from "./types";

const META = {
  receipt: { title: "Autre entrée en banque", sub: "Apport, emprunt, intérêts ou autre recette reçue directement sur un compte (journal BQ).", icon: ArrowDownToLine, types: ["DEPOSIT"], cta: "Enregistrer l'entrée" },
  withdrawal: { title: "Paiement banque", sub: "Paiement d'une charge, retrait vers la caisse ou frais bancaires (journal BQ).", icon: ArrowUpFromLine, types: ["WITHDRAWAL", "FEE"], cta: "Enregistrer le paiement" },
  transfer: { title: "Virement entre comptes", sub: "Transfert de fonds d'un compte bancaire à un autre.", icon: ArrowLeftRight, types: ["TRANSFER_IN", "TRANSFER_OUT"], cta: "Enregistrer le virement" },
} as const;

export function BankOpWindow(props: { mode: "receipt" | "withdrawal" | "transfer"; accounts: AccountRow[]; canCreate: boolean; cashSessions?: { id: string; label: string }[]; natures?: AccountChoice[] }) {
  const meta = META[props.mode];
  const router = useRouter();
  const [chosenId, setAccountId] = useState(props.accounts[0]?.id ?? "");
  const [targetId, setTargetId] = useState("");
  const [debit, setDebit] = useState<"expense" | "withdrawal" | "fee">("expense");
  const [sessionChoice, setSessionId] = useState("");
  const [amountV, setAmountV] = useState("");
  const [label, setLabel] = useState("");
  const [chosenNature, setNature] = useState("");
  const paying = props.mode === "withdrawal" && debit === "expense";
  const natures = props.natures ?? [];
  // Le libellé remplit le compte ; un choix dans la liste l'emporte.
  const nature = chosenNature || (props.mode === "receipt" || paying ? suggestAccount(label, paying, natures) : "");
  const cashSessions = props.cashSessions ?? [];
  const sessionId = cashSessions.find((s) => s.id === sessionChoice)?.id ?? cashSessions[0]?.id ?? "";
  const toCash = props.mode === "withdrawal" && debit === "withdrawal";
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // Le compte affiché dans la liste fait foi : si l'identifiant mémorisé n'existe plus
  // (changement d'agence, rafraîchissement), on retombe sur le premier compte.
  const account = props.accounts.find((a) => a.id === chosenId) ?? props.accounts[0] ?? null;
  const accountId = account?.id ?? "";
  const history = (account?.transactions ?? []).filter((t) => (meta.types as readonly string[]).includes(t.type));

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const a = Number(amountV);
    if (!account) return setError("Choisissez un compte.");
    if (!(a > 0)) return setError("Saisissez un montant positif.");
    if (props.mode === "transfer" && !targetId) return setError("Choisissez le compte destinataire.");
    if (props.mode === "receipt" && !nature) return setError("Choisissez la nature de l'entrée.");
    if (paying && !nature) return setError("Choisissez la nature de la charge.");
    if (toCash && !sessionId) return setError("Aucune caisse ouverte : ouvrez une session de caisse d'abord.");
    const type = props.mode === "withdrawal" ? debit : props.mode;
    startTransition(async () => {
      const res = await bankOpAction({ type, accountId: account.id, targetAccountId: props.mode === "transfer" ? targetId : undefined, amount: a, label: label.trim() || undefined, counterpart: props.mode === "receipt" || paying ? nature : undefined, sessionId: toCash ? sessionId : undefined });
      if (!res.ok) return setError(res.error ?? "Erreur.");
      setNotice(`Opération de ${amount(a)} FCFA enregistrée${res.reference ? ` (${res.reference})` : ""}.`);
      setAmountV("");
      setLabel("");
      setNature("");
      router.refresh();
    });
  }

  return (
    <Window domain="banque" eyebrow="Banque" title={meta.title} subtitle={meta.sub} icon={meta.icon}>
      <Flash notice={notice} error={error} />
      {props.mode === "receipt" && (
        <p style={{ margin: "0 0 12px", fontSize: 12.5, color: "var(--muted)" }}>
          Espèces de la caisse : <Link href="/caisses/decaissement?type=versement" style={{ color: "var(--accent-strong)" }}>Transfert de fonds (coffre / caisse)</Link>.
          {" "}Paiement d&apos;un client : <Link href="/ventes/reglements" style={{ color: "var(--accent-strong)" }}>Règlement client</Link>.
        </p>
      )}
      {props.accounts.length === 0 || (props.mode === "transfer" && props.accounts.length < 2) ? (
        <section className="card" style={{ padding: 28, textAlign: "center", color: "var(--muted)" }}>
          {props.mode === "transfer" ? "Il faut au moins deux comptes bancaires pour un virement." : "Aucun compte bancaire."}{" "}
          <Link href="/banque/nouveau-compte" style={{ color: "var(--accent-strong)" }}>Créer un compte</Link>.
        </section>
      ) : (
        <div className={props.canCreate ? "win-split" : undefined}>
          {props.canCreate && (
            <form className="card win-form" onSubmit={submit}>
              <header className="card-head"><div><h2>Nouvelle opération</h2><p>L&apos;écriture comptable est générée automatiquement.</p></div></header>
              <div className="card-body">
                <CashFlowVisual
                  from={props.mode === "receipt" ? { icon: HandCoins, label: "Origine", name: label.trim() || "Entrée" } : { icon: Landmark, label: "Compte débité", name: account?.name ?? "—" }}
                  to={props.mode === "receipt" ? { icon: Landmark, label: "Compte crédité", name: account?.name ?? "—" }
                    : props.mode === "transfer" ? { icon: Landmark, label: "Compte crédité", name: props.accounts.find((a) => a.id === targetId)?.name ?? "À choisir" }
                    : toCash ? { icon: Wallet, label: "Caisse", name: cashSessions.find((s) => s.id === sessionId)?.label ?? "Aucune" }
                    : { icon: Receipt, label: debit === "fee" ? "Frais" : "Charge", name: label.trim() || "À saisir" }}
                  value={Number(amountV)}
                />
                <div className="form-grid-2">
                  <label className="field"><span>{props.mode === "transfer" ? "Compte débité" : "Compte"}</span>
                    <select style={fieldInput} value={accountId} onChange={(e) => { setAccountId(e.target.value); if (targetId === e.target.value) setTargetId(""); }}>
                      {props.accounts.map((a) => <option key={a.id} value={a.id}>{a.name} — {a.agencyLabel}</option>)}
                    </select>
                  </label>
                  {props.mode === "transfer" && (
                    <label className="field"><span>Compte crédité</span>
                      <select style={fieldInput} value={targetId} onChange={(e) => setTargetId(e.target.value)}>
                        <option value="">— Choisir —</option>
                        {props.accounts.filter((a) => a.id !== accountId).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                      </select>
                    </label>
                  )}
                  {props.mode === "withdrawal" && (
                    <label className="field"><span>Opération</span>
                      <select style={fieldInput} value={debit} onChange={(e) => { setDebit(e.target.value as typeof debit); setNature(""); }}>
                        <option value="expense">Payer une charge</option>
                        <option value="withdrawal">Retrait d&apos;espèces vers la caisse</option>
                        <option value="fee">Frais bancaires</option>
                      </select>
                    </label>
                  )}
                  {(props.mode === "receipt" || paying) && (
                    <div className="field"><span>{paying ? "Compte de la charge *" : "Compte de l'entrée *"}</span>
                      <AccountSelect accounts={natures} value={nature} onChange={setNature} />
                    </div>
                  )}
                  {toCash && (
                    <label className="field"><span>Caisse qui reçoit *</span>
                      <select style={fieldInput} value={sessionId} onChange={(e) => setSessionId(e.target.value)}>
                        {cashSessions.length === 0 && <option value="">Aucune caisse ouverte</option>}
                        {cashSessions.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                      </select>
                    </label>
                  )}
                  <label className="field"><span>Montant (FCFA) *</span>
                    <input style={fieldInput} type="number" min={0} step="any" value={amountV} onChange={(e) => setAmountV(e.target.value)} autoFocus />
                  </label>
                  <label className="field"><span>Libellé</span>
                    <input style={fieldInput} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Motif de l'opération" />
                  </label>
                </div>
                {paying && detectExpense(label).elsewhere && <p role="alert" style={{ margin: 0, fontSize: 12.5, color: "var(--red)" }}>{detectExpense(label).elsewhere}</p>}
                {account && <p style={{ margin: 0, fontSize: 12.5, color: "var(--muted)" }}>Solde de {account.name} : <b className="num">{amount(account.balance)} FCFA</b></p>}
              </div>
              {props.mode === "transfer" && <EntryHint debit="521 Banque (compte destinataire)" credit="521 Banque (compte d'origine)" />}
              {props.mode === "receipt" && <EntryHint debit="521 Banque" credit={nature || "compte choisi"} />}
              {props.mode === "withdrawal" && <EntryHint debit={debit === "fee" ? "631 Frais bancaires" : debit === "withdrawal" ? "571 Caisse" : nature || "compte choisi"} credit="521 Banque" />}
              <footer className="win-form-foot">
                <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? <><Spinner size={13} /> Enregistrement…</> : meta.cta}</button>
              </footer>
            </form>
          )}
          <section className="card">
            <header className="card-head"><div><h2>Dernières opérations</h2><p>{account?.name ?? ""}</p></div></header>
            <div className="table-wrap">
              <table className="tbl">
                <thead><tr><th>Date</th><th>Opération</th><th className="num">Montant</th><th>Avis</th></tr></thead>
                <tbody>
                  {history.map((t) => (
                    <tr key={t.id}>
                      <td className="cell-muted">{dateFr(t.date)}</td>
                      <td>{TX_LABEL[t.type] ?? t.type}{t.label ? <div className="cell-muted" style={{ fontSize: 11 }}>{t.label}</div> : null}</td>
                      <td className="num cell-strong" style={{ color: (TX_SIGN[t.type] ?? 1) > 0 ? "var(--green)" : undefined }}>{(TX_SIGN[t.type] ?? 1) > 0 ? "+" : "−"}{amount(t.amount)}</td>
                      <td><PdfPreviewButton url={`/api/banque/operations/${t.id}/pdf`} title="Avis d'opération bancaire" label="Aperçu" className="btn btn-secondary btn-sm" /></td>
                    </tr>
                  ))}
                  {history.length === 0 && <tr><td colSpan={4} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune opération de ce type.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </Window>
  );
}
