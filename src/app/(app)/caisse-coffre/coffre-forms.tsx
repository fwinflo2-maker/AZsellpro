"use client";

import { askConfirm } from "@/lib/dialogs";
import { EntryHint } from "@/components/entry-hint";
import { useState, useTransition, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Flash, fieldInput } from "@/components/window";
import { HandCoins, Landmark, Truck, UserRound, Vault, Wallet } from "lucide-react";
import { CashFlowVisual } from "@/components/cash-flow-visual";
import { Spinner } from "@/components/spinner";
import { amount } from "@/lib/format";
import { detectExpense, suggestAccount } from "@/lib/expense-accounts";
import { AccountSelect } from "@/components/account-select";
import type { AccountChoice } from "@/lib/cash-accounts";
import {
  coffreConfirmAction, coffreMovementAction, coffreSupplierAction, coffreTransferAction, coffreWithdrawalAction,
  type CoffreResult,
} from "./actions";

export function ConfirmButton(props: { id: string; question: string; label: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <>
      <button type="button" className="btn btn-primary btn-sm" disabled={pending}
        onClick={async () => {
          if (!await askConfirm(props.question)) return;
          setError(null);
          startTransition(async () => {
            const res = await coffreConfirmAction(props.id);
            if (!res.ok) return setError(res.error ?? "Erreur.");
            router.refresh();
          });
        }}>
        {pending ? <><Spinner size={13} /> Confirmation…</> : props.label}
      </button>
      {error && <small role="alert" style={{ display: "block", marginTop: 4, color: "var(--red)" }}>{error}</small>}
    </>
  );
}

export interface CoffreFormData {
  accounts: AccountChoice[];
  balance: number;
  banks: { id: string; label: string; balance: number }[];
  registers: { id: string; label: string }[];
  invoices: { id: string; label: string; remaining: number }[];
}

export type CoffreOperation = "transfert-agence" | "versement-banque" | "retrait-banque" | "fournisseur" | "depense" | "entree";

export function CoffreForm({ operation, data }: { operation: CoffreOperation; data: CoffreFormData }) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [target, setTarget] = useState("");
  const [mode, setMode] = useState<"cheque" | "virement" | "especes">("cheque");
  const [reference, setReference] = useState("");
  const [label, setLabel] = useState("");
  const [chosenCode, setCode] = useState("");
  const [typed, setTyped] = useState(false);
  const [partyName, setPartyName] = useState("");
  const [partyPhone, setPartyPhone] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const out = operation === "depense";
  // Le motif remplit le compte ; un choix dans la liste l'emporte.
  const code = chosenCode || (operation === "depense" || operation === "entree" ? suggestAccount(label, out, data.accounts) : "");

  // Et l'inverse : un compte choisi dans la liste remplit le motif, tant qu'il n'a pas été saisi.
  function chooseAccount(next: string) {
    setCode(next);
    if (!typed) setLabel(data.accounts.find((a) => a.code === next)?.label ?? "");
  }

  function action(a: number): Promise<CoffreResult> | string {
    switch (operation) {
      case "transfert-agence":
        if (!target) return "Choisissez la caisse de destination.";
        return coffreTransferAction({ destination: "agency", targetRegisterId: target, amount: a });
      case "versement-banque":
        if (!target) return "Choisissez le compte bancaire.";
        return coffreTransferAction({ destination: "bank", bankAccountId: target, amount: a });
      case "retrait-banque":
        if (!target) return "Choisissez le compte bancaire.";
        if (mode === "cheque" && !reference.trim()) return "Saisissez le numéro du chèque.";
        return coffreWithdrawalAction({ accountId: target, amount: a, mode, reference, label });
      case "fournisseur":
        if (!target) return "Choisissez la facture à régler.";
        return coffreSupplierAction({ invoiceId: target, amount: a });
      default:
        if (!code) return "Choisissez le code SYSCOHADA.";
        if (out && !label.trim()) return "Saisissez le motif de la dépense.";
        if (out && !partyName.trim()) return "Saisissez le nom et le prénom du bénéficiaire.";
        return coffreMovementAction({ direction: out ? "OUT" : "IN", accountCode: code, amount: a, reason: label, beneficiaryName: partyName, beneficiaryPhone: partyPhone });
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const a = Number(value);
    if (!(a > 0)) return setError("Saisissez un montant positif.");
    const call = action(a);
    if (typeof call === "string") return setError(call);
    startTransition(async () => {
      const res = await call;
      if (!res.ok) return setError(res.error ?? "Erreur.");
      setNotice(res.message ?? "Opération enregistrée.");
      setValue(""); setReference(""); setLabel(""); setCode(""); setTyped(false); setPartyName(""); setPartyPhone("");
      if (operation === "fournisseur") setTarget("");
      router.refresh();
    });
  }

  const select = (caption: string, options: { id: string; text: string }[], empty: ReactNode) =>
    options.length === 0 ? (
      <div className="field" style={{ gridColumn: "1 / -1" }}><span>{caption}</span><p style={{ margin: 0, color: "var(--muted)", fontSize: 12.5 }}>{empty}</p></div>
    ) : (
      <label className="field" style={{ gridColumn: "1 / -1" }}><span>{caption}</span>
        <select style={fieldInput} value={target} onChange={(e) => {
          setTarget(e.target.value);
          if (operation === "fournisseur") {
            const invoice = data.invoices.find((i) => i.id === e.target.value);
            setValue(invoice ? String(invoice.remaining) : "");
          }
        }}>
          <option value="">— Choisir —</option>
          {options.map((o) => <option key={o.id} value={o.id}>{o.text}</option>)}
        </select>
      </label>
    );

  const coffre = { icon: Vault, label: "Origine", name: "Caisse coffre" };
  const bankName = data.banks.find((b) => b.id === target)?.label ?? "Banque";
  const party = partyName.trim() || "À saisir";
  const flow = {
    "transfert-agence": { from: coffre, to: { icon: Wallet, label: "Destination", name: data.registers.find((r) => r.id === target)?.label ?? "À choisir" } },
    "versement-banque": { from: coffre, to: { icon: Landmark, label: "Destination", name: bankName } },
    "retrait-banque": { from: { icon: Landmark, label: "Origine", name: bankName }, to: { ...coffre, label: "Destination" } },
    fournisseur: { from: coffre, to: { icon: Truck, label: "Fournisseur", name: data.invoices.find((i) => i.id === target)?.label.split(" — ")[0] ?? "À choisir" } },
    depense: { from: coffre, to: { icon: UserRound, label: "Bénéficiaire", name: party } },
    entree: { from: { icon: HandCoins, label: "Origine", name: label.trim() || "Entrée" }, to: { ...coffre, label: "Destination" } },
  }[operation];

  const bankOptions = data.banks.map((b) => ({ id: b.id, text: `${b.label} · solde ${amount(b.balance)}` }));
  const noBank = <>Aucun compte bancaire. <Link href="/banque/nouveau-compte" style={{ color: "var(--accent-strong)" }}>Créer un compte</Link>.</>;

  return (
    <form className="card win-form" onSubmit={submit} style={{ maxWidth: 640 }}>
      <header className="card-head"><div><h2>Nouvelle opération</h2><p>Solde du coffre : <b className="num">{amount(data.balance)} FCFA</b>. L&apos;écriture comptable est générée automatiquement.</p></div></header>
      <div className="card-body">
        <Flash notice={notice} error={error} />
        <CashFlowVisual from={flow.from} to={flow.to} value={Number(value)} />
        <div className="form-grid-2">
          {operation === "transfert-agence" && <label className="field" style={{ gridColumn: "1 / -1" }}><span>Caisse d&apos;origine</span><input style={fieldInput} value="Caisse coffre" readOnly /></label>}
          {operation === "transfert-agence" && select("Caisse de destination *", data.registers.map((r) => ({ id: r.id, text: r.label })), "Aucune caisse : créez-en une dans Paramétrage → Banques & caisses.")}
          {operation === "versement-banque" && select("Compte bancaire à créditer *", bankOptions, noBank)}
          {operation === "retrait-banque" && select("Compte bancaire à débiter *", bankOptions, noBank)}
          {operation === "fournisseur" && select("Facture fournisseur à régler *", data.invoices.map((i) => ({ id: i.id, text: i.label })), "Aucune facture fournisseur en attente de règlement.")}
          {operation === "retrait-banque" && (
            <label className="field"><span>Mode de retrait *</span>
              <select style={fieldInput} value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
                <option value="cheque">Chèque</option>
                <option value="virement">Virement</option>
                <option value="especes">Espèces (cash)</option>
              </select>
            </label>
          )}
          {(operation === "depense" || operation === "entree") && (
            <>
              <label className="field" style={{ gridColumn: "1 / -1" }}><span>{out ? "Motif de la dépense *" : "Motif de l'entrée"}</span>
                <input style={fieldInput} value={label} onChange={(e) => { setLabel(e.target.value); setTyped(e.target.value.trim() !== ""); }} placeholder={out ? "Facture d'électricité, loyer, carburant…" : "Apport, emprunt…"} autoFocus />
              </label>
              {out && <>
                <label className="field"><span>Nom et prénom du bénéficiaire *</span>
                  <input style={fieldInput} value={partyName} onChange={(e) => setPartyName(e.target.value)} />
                </label>
                <label className="field"><span>Numéro de téléphone</span>
                  <input style={fieldInput} type="tel" value={partyPhone} onChange={(e) => setPartyPhone(e.target.value)} />
                </label>
              </>}
              <div className="field" style={{ gridColumn: "1 / -1" }}><span>Compte SYSCOHADA *</span>
                <AccountSelect accounts={data.accounts} value={code} onChange={chooseAccount} />
              </div>
            </>
          )}
          <label className="field"><span>Montant (FCFA) *</span>
            <input style={fieldInput} type="number" min={0} step="any" value={value} onChange={(e) => setValue(e.target.value)} />
          </label>
          {operation === "retrait-banque" && (
            <label className="field"><span>{mode === "cheque" ? "N° du chèque *" : "Référence"}</span>
              <input style={fieldInput} value={reference} onChange={(e) => setReference(e.target.value)} />
            </label>
          )}
          {operation === "retrait-banque" && (
            <label className="field" style={{ gridColumn: "1 / -1" }}><span>Libellé</span>
              <input style={fieldInput} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Motif du retrait" />
            </label>
          )}
        </div>
        {out && detectExpense(label).elsewhere && !chosenCode && <p role="alert" style={{ margin: 0, fontSize: 12.5, color: "var(--red)" }}>{detectExpense(label).elsewhere}</p>}
      </div>
      <EntryHint
        debit={operation === "transfert-agence" || operation === "versement-banque" ? "585 Virements de fonds" : operation === "retrait-banque" || operation === "entree" ? "571 Caisse coffre" : operation === "fournisseur" ? "401 Fournisseurs" : code || "compte choisi"}
        credit={operation === "retrait-banque" ? "521 Banque" : operation === "entree" ? code || "compte choisi" : "571 Caisse coffre"}
        note={operation === "versement-banque" ? "À la réception : débit 521 · crédit 585." : operation === "transfert-agence" ? "À la réception : débit 571 · crédit 585." : undefined}
      />
      <footer className="win-form-foot">
        <Link className="btn btn-secondary" href="/caisse-coffre">Retour au coffre</Link>
        <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? <><Spinner size={13} /> Enregistrement…</> : "Enregistrer"}</button>
      </footer>
    </form>
  );
}
