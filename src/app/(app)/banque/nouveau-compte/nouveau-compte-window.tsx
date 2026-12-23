"use client";

import { EntryHint } from "@/components/entry-hint";
import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Landmark, Plus } from "lucide-react";
import { Window, Flash, fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { amount } from "@/lib/format";
import { createAccountAction } from "../actions";
import type { AccountRow } from "../types";
import { EditRow } from "@/components/record-editor";

export function NouveauCompteWindow(props: { accounts: AccountRow[]; agencies: { id: string; label: string }[] }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [bankName, setBankName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [agencyId, setAgencyId] = useState("");
  const [opening, setOpening] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!name.trim()) return setError("Le nom du compte est obligatoire.");
    startTransition(async () => {
      const res = await createAccountAction({
        name: name.trim(), bankName: bankName.trim() || undefined, accountNumber: accountNumber.trim() || undefined,
        agencyId: agencyId || undefined, openingBalance: Number(opening) || 0,
      });
      if (!res.ok) return setError(res.error ?? "Erreur.");
      setNotice(`Compte « ${name.trim()} » créé.`);
      setName(""); setBankName(""); setAccountNumber(""); setOpening("");
      router.refresh();
    });
  }

  return (
    <Window domain="banque" eyebrow="Banque" title="Nouveau compte bancaire" subtitle="Le solde d'ouverture génère une écriture d'apport (521 / 101)." icon={Landmark}>
      <Flash notice={notice} error={error} />
      <div className="win-split">
        <form className="card win-form" onSubmit={submit}>
          <header className="card-head"><div><h2>Compte</h2><p>Seul le nom est obligatoire.</p></div></header>
          <div className="card-body">
            <div className="form-grid-2">
              <label className="field" style={{ gridColumn: "1 / -1" }}><span>Nom du compte *</span>
                <input style={fieldInput} value={name} onChange={(e) => setName(e.target.value)} placeholder="Compte principal — SG CI" autoFocus />
              </label>
              <label className="field"><span>Banque</span><input style={fieldInput} value={bankName} onChange={(e) => setBankName(e.target.value)} placeholder="SG, BOA, Ecobank…" /></label>
              <label className="field"><span>N° de compte</span><input style={fieldInput} value={accountNumber} onChange={(e) => setAccountNumber(e.target.value)} /></label>
              <label className="field"><span>Agence</span>
                <select style={fieldInput} value={agencyId} onChange={(e) => setAgencyId(e.target.value)}>
                  <option value="">— Central / siège —</option>
                  {props.agencies.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
                </select>
              </label>
              <label className="field"><span>Solde d&apos;ouverture (FCFA)</span><input style={fieldInput} type="number" min={0} value={opening} onChange={(e) => setOpening(e.target.value)} placeholder="0" /></label>
            </div>
          </div>
          <EntryHint debit="521 Banque" credit="101 Capital" note="Passée seulement s'il y a un solde d'ouverture." />
          <footer className="win-form-foot">
            <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? <><Spinner size={13} /> Création…</> : <><Plus size={14} /> Créer le compte</>}</button>
          </footer>
        </form>
        <section className="card">
          <header className="card-head"><div><h2>Comptes existants</h2><p>{props.accounts.length} compte(s) — cliquer sur une ligne pour la modifier.</p></div></header>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Compte</th><th>Agence</th><th className="num">Solde</th></tr></thead>
              <tbody>
                {props.accounts.map((a) => (
                  <EditRow key={a.id} kind="bankAccount" id={a.id}><td className="cell-strong">{a.name}<div className="cell-muted" style={{ fontSize: 11 }}>{a.bankName ?? ""}{a.accountNumber ? ` · ${a.accountNumber}` : ""}</div></td><td className="cell-muted">{a.agencyLabel}</td><td className="num">{amount(a.balance)}</td></EditRow>
                ))}
                {props.accounts.length === 0 && <tr><td colSpan={3} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun compte.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </Window>
  );
}
