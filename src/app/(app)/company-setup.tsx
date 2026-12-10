"use client";

import { useState, useTransition, type FormEvent } from "react";
import { fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { completeCompanySetupAction, type CompanySetupInput } from "./company-setup-actions";

const EMPTY: CompanySetupInput = { name: "", legalForm: "", taxId: "", rccm: "", shareCapital: "", address: "", phone: "", email: "", agencyName: "" };

/** Première connexion de l'administrateur : informations de son entreprise. */
export function CompanySetup({ needsAgency }: { needsAgency: boolean }) {
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const field = (k: keyof CompanySetupInput) => ({
    style: fieldInput,
    value: form[k],
    onChange: (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value }),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const res = await completeCompanySetupAction(form);
      if (!res.ok) return setError(res.error ?? "Erreur.");
      window.location.assign("/espace");
    });
  }

  return (
    <form onSubmit={submit}>
      <div className="form-grid-2">
        <label className="field" style={{ gridColumn: "1 / -1" }}><span>Raison sociale *</span><input {...field("name")} required autoFocus /></label>
        <label className="field"><span>Forme juridique</span>
          <select {...field("legalForm")}>
            <option value="">—</option><option>SA</option><option>SARL</option><option>SAS</option><option>SARLU</option><option>SNC</option><option>GIE</option><option value="EI">Entreprise individuelle</option>
          </select>
        </label>
        <label className="field"><span>NIU (n° fiscal)</span><input {...field("taxId")} /></label>
        <label className="field"><span>RCCM</span><input {...field("rccm")} /></label>
        <label className="field"><span>Capital social (FCFA)</span><input {...field("shareCapital")} inputMode="decimal" placeholder="Ex. 1 000 000" /></label>
        <label className="field"><span>Téléphone</span><input {...field("phone")} /></label>
        <label className="field"><span>Email de la société</span><input {...field("email")} type="email" /></label>
        {needsAgency && <label className="field"><span>Première agence / boutique *</span><input {...field("agencyName")} required /></label>}
        <label className="field" style={{ gridColumn: "1 / -1" }}><span>Adresse</span><input {...field("address")} /></label>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button type="submit" className="btn btn-primary" disabled={pending} style={{ width: "100%", marginTop: 12 }}>
        {pending ? <><Spinner size={13} /> Enregistrement…</> : "Enregistrer et ouvrir mon espace"}
      </button>
    </form>
  );
}
