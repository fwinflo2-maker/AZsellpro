"use client";

import { useState, useTransition, type CSSProperties, type FormEvent } from "react";
import { Copy, UserPlus } from "lucide-react";
import { createCompanyAction } from "./actions";
import { Spinner } from "@/components/spinner";

const inputStyle: CSSProperties = {
  width: "100%", minWidth: 0, padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)",
  background: "var(--surface)", font: "inherit", fontSize: 13, color: "var(--ink)", boxSizing: "border-box",
};

/** Ouverture d'un compte entreprise : le nom de l'administrateur suffit. */
export function CreateCompany() {
  const [adminName, setAdminName] = useState("");
  const [adminLogin, setAdminLogin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ login: string; password: string } | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setCreated(null);
    startTransition(async () => {
      const res = await createCompanyAction({ adminName, adminLogin });
      if (!res.ok || !res.password || !res.login) return setError(res.error ?? "Erreur.");
      setCreated({ login: res.login, password: res.password });
      setAdminName("");
      setAdminLogin("");
    });
  }

  return (
    <section className="card">
      <header className="card-head">
        <div>
          <h2><UserPlus size={16} style={{ verticalAlign: -2 }} /> Nouveau compte entreprise</h2>
          <p>Saisissez seulement le nom de l&apos;administrateur. Il complétera les informations de son entreprise à sa première connexion.</p>
        </div>
      </header>
      <form className="card-body" onSubmit={submit}>
        <div className="form-grid-2">
          <label className="field"><span>Nom de l&apos;administrateur *</span><input style={inputStyle} value={adminName} onChange={(e) => setAdminName(e.target.value)} required /></label>
          <label className="field"><span>Pseudo de connexion</span><input style={inputStyle} value={adminLogin} onChange={(e) => setAdminLogin(e.target.value)} placeholder="Facultatif : son nom par défaut" autoCapitalize="none" /><small className="cell-muted">Sans adresse e-mail.</small></label>
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 10 }}>
          <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? <><Spinner size={13} /> Création…</> : "Créer le compte"}</button>
        </div>
        {created && (
          <div className="sa-created" role="status">
            <b>Compte créé.</b>
            <p>Transmettez ces identifiants. Le mot de passe provisoire n&apos;est affiché qu&apos;une fois et sera changé à la première connexion.</p>
            <div className="sa-created-grid">
              <span>Identifiant</span><code>{created.login}</code>
              <span>Mot de passe provisoire</span>
              <code>
                {created.password}{" "}
                <button type="button" className="icon-btn" title="Copier" aria-label="Copier le mot de passe" onClick={() => navigator.clipboard?.writeText(created.password)}><Copy size={13} /></button>
              </code>
            </div>
          </div>
        )}
      </form>
    </section>
  );
}
