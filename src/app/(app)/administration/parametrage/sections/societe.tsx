"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveCompanyAction } from "../actions";
import { Spinner } from "@/components/spinner";

interface CompanyForm {
  name: string; legalForm: string; taxId: string; rccm: string;
  shareCapital: string; address: string; phone: string; email: string;
  country: string; currency: string; logoUrl: string;
}

export function SocieteSection({ company, canEdit }: { company: CompanyForm | null; canEdit: boolean }) {
  const router = useRouter();
  const [form, setForm] = useState<CompanyForm>(company ?? {
    name: "", legalForm: "", taxId: "", rccm: "", shareCapital: "", address: "",
    phone: "", email: "", country: "CG", currency: "XAF", logoUrl: "",
  });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const set = (k: keyof CompanyForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null); setNotice(null);
    startTransition(async () => {
      const res = await saveCompanyAction({
        name: form.name, legalForm: form.legalForm || undefined, taxId: form.taxId || undefined,
        rccm: form.rccm || undefined,
        shareCapital: form.shareCapital ? Number(form.shareCapital.replace(/\s/g, "").replace(",", ".")) : null,
        address: form.address || undefined, phone: form.phone || undefined, email: form.email || undefined,
        country: form.country, currency: form.currency, logoUrl: form.logoUrl || undefined,
      });
      if (!res.ok) setError(res.error ?? "Erreur.");
      else { setNotice(res.message ?? "Enregistré."); router.refresh(); }
    });
  }

  const input = { width: "100%", padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)", background: "var(--surface)", font: "inherit", fontSize: 13, color: "var(--ink)" };

  return (
    <section className="card">
      <header className="card-head">
        <div><h2>Fiche société</h2><p>Identité légale, coordonnées et logo utilisés sur les documents.</p></div>
        {!canEdit && <span className="pill gray"><i />Lecture seule</span>}
      </header>
      <form onSubmit={submit} className="card-body" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        {error && <p className="form-error">{error}</p>}
        {notice && <p style={{ color: "var(--green)", fontSize: 12.5, fontWeight: 600 }}>{notice}</p>}
        <div className="form-grid-2">
          <label className="field"><span>Raison sociale *</span><input style={input} value={form.name} onChange={set("name")} required disabled={!canEdit} /></label>
          <label className="field"><span>Forme juridique</span>
            <select style={input} value={form.legalForm} onChange={set("legalForm")} disabled={!canEdit}>
              <option value="">—</option><option value="SA">SA</option><option value="SARL">SARL</option>
              <option value="SUARL">SUARL</option><option value="SAS">SAS</option><option value="GIE">GIE</option>
              <option value="AUTRE">Autre</option>
            </select></label>
          <label className="field"><span>Identifiant fiscal (NCC / N° contribuable)</span><input style={input} value={form.taxId} onChange={set("taxId")} disabled={!canEdit} /></label>
          <label className="field"><span>RCCM</span><input style={input} value={form.rccm} onChange={set("rccm")} disabled={!canEdit} /></label>
          <label className="field"><span>Capital social (FCFA)</span><input style={input} value={form.shareCapital} onChange={set("shareCapital")} inputMode="decimal" disabled={!canEdit} /></label>
          <label className="field"><span>Pays</span><input style={input} value={form.country} onChange={set("country")} maxLength={2} disabled={!canEdit} /></label>
          <label className="field"><span>Devise principale</span><input style={input} value={form.currency} onChange={set("currency")} maxLength={3} disabled={!canEdit} /></label>
          <label className="field"><span>Téléphone</span><input style={input} value={form.phone} onChange={set("phone")} disabled={!canEdit} /></label>
          <label className="field"><span>Email</span><input style={input} value={form.email} onChange={set("email")} type="email" disabled={!canEdit} /></label>
        </div>
        <label className="field"><span>Adresse</span><input style={input} value={form.address} onChange={set("address")} disabled={!canEdit} /></label>
        <label className="field"><span>Logo (URL ou data-URI)</span><input style={input} value={form.logoUrl} onChange={set("logoUrl")} placeholder="https://… ou data:image/png;base64,…" disabled={!canEdit} /></label>
        {canEdit && <div><button className="btn btn-primary" type="submit" disabled={pending}>{pending ? <><Spinner size={13} /> Enregistrement…</> : "Enregistrer la société"}</button></div>}
      </form>
    </section>
  );
}
