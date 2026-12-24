"use client";

// Paramétrage → Banques & caisses : création des caisses et accès aux comptes bancaires.

import { useState, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Flash, fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { EditName } from "@/components/record-editor";
import { createRegisterAction } from "../tresorerie-actions";

export function TresorerieSection(props: {
  registers: { id: string; code: string; name: string; agency: string; isActive: boolean }[];
  banks: { id: string; name: string; bankName: string }[];
  agencies: { id: string; code: string; name: string }[];
  canCreateRegister: boolean;
  canCreateBank: boolean;
  coffreAgency: string | null;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [agencyId, setAgencyId] = useState(props.agencies[0]?.id ?? "");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(e: FormEvent) {
    e.preventDefault();
    setNotice(null);
    setError(null);
    startTransition(async () => {
      const res = await createRegisterAction({ agencyId, name });
      if (!res.ok) return setError(res.error ?? "Erreur.");
      setNotice(`Caisse « ${name.trim()} » créée.`);
      setName("");
      router.refresh();
    });
  }

  return (
    <>
      <section className="card">
        <header className="card-head"><div><h2>Caisses</h2><p>Origines et destinations des transferts de fonds. Compte SYSCOHADA : 571 Caisse.</p></div></header>
        <div className="card-body">
          <Flash notice={notice} error={error} />
          {props.canCreateRegister && (
            <form onSubmit={submit} className="form-grid-2">
              <label className="field"><span>Nom de la caisse *</span>
                <input style={fieldInput} value={name} onChange={(e) => setName(e.target.value)} placeholder="Caisse facturation 2" required />
              </label>
              <label className="field"><span>Agence *</span>
                <select style={fieldInput} value={agencyId} onChange={(e) => setAgencyId(e.target.value)}>
                  {props.agencies.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
                </select>
              </label>
              <div><button type="submit" className="btn btn-primary" disabled={pending}>{pending ? <><Spinner size={13} /> Création…</> : "Créer la caisse"}</button></div>
            </form>
          )}
        </div>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Caisse</th><th>Agence</th><th>Compte</th><th>État</th></tr></thead>
            <tbody>
              {props.coffreAgency && (
                <tr>
                  <td className="cell-strong"><Link href="/caisse-coffre">Caisse coffre (coffre-fort)</Link><br /><small className="cell-muted">Reçoit les recettes à la clôture des caisses</small></td>
                  <td>{props.coffreAgency}</td>
                  <td className="num">571</td>
                  <td><span className="pill green"><i />Active</span></td>
                </tr>
              )}
              {props.registers.map((r) => (
                <tr key={r.id}>
                  <td><EditName kind="cashRegister" id={r.id}>{r.name}</EditName> <small className="cell-muted">{r.code}</small></td>
                  <td>{r.agency}</td>
                  <td className="num">571</td>
                  <td><span className={`pill ${r.isActive ? "green" : "gray"}`}><i />{r.isActive ? "Active" : "Désactivée"}</span></td>
                </tr>
              ))}
              {props.registers.length === 0 && !props.coffreAgency && <tr><td colSpan={4} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune caisse.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <header className="card-head">
          <div><h2>Banques</h2><p>Destinations des transferts ; le dépôt est confirmé par la comptabilité. Compte SYSCOHADA : 521 Banque.</p></div>
          {props.canCreateBank && <Link className="btn btn-secondary btn-sm" href="/banque/nouveau-compte">Créer un compte bancaire</Link>}
        </header>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Compte</th><th>Banque</th><th>Compte SYSCOHADA</th></tr></thead>
            <tbody>
              {props.banks.map((b) => (
                <tr key={b.id}>
                  <td><EditName kind="bankAccount" id={b.id}>{b.name}</EditName></td>
                  <td>{b.bankName || "—"}</td>
                  <td className="num">521</td>
                </tr>
              ))}
              {props.banks.length === 0 && <tr><td colSpan={3} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun compte bancaire.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
