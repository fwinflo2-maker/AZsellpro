"use client";

import { useState } from "react";
import { ArrowRight, Building2, CheckCircle2, Eye, EyeOff, Loader2 } from "lucide-react";

export function OnboardingForm({ onGoLogin }: { onGoLogin: () => void }) {
  const [form, setForm] = useState({
    companyName: "",
    legalForm: "",
    taxId: "",
    rccm: "",
    shareCapital: "",
    address: "",
    phone: "",
    email: "",
    adminName: "",
    adminEmail: "",
    adminPassword: "",
    confirmPassword: "",
  });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [showPwd, setShowPwd] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [done, setDone] = useState<{ email: string } | null>(null);
  const [step, setStep] = useState<1 | 2>(1);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (step === 1) {
      setStep(2);
      return;
    }
    if (form.adminPassword !== form.confirmPassword) {
      setError("Les deux mots de passe ne correspondent pas.");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/onboarding/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyName: form.companyName,
          legalForm: form.legalForm || undefined,
          taxId: form.taxId || undefined,
          rccm: form.rccm || undefined,
          shareCapital: form.shareCapital === "" ? null : Number(form.shareCapital),
          address: form.address || undefined,
          phone: form.phone || undefined,
          email: form.email || undefined,
          adminName: form.adminName,
          adminEmail: form.adminEmail,
          adminPassword: form.adminPassword,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Enregistrement impossible.");
        setLoading(false);
        return;
      }
      setDone({ email: data.email ?? form.adminEmail });
    } catch {
      setError("Serveur injoignable. Réessayez.");
      setLoading(false);
    }
  }

  if (done) {
    return (
      <div className="login-auth" style={{ textAlign: "center" }}>
        <CheckCircle2 size={34} style={{ color: "var(--green)", marginBottom: 10 }} />
        <h2 style={{ margin: "0 0 8px", fontSize: 18, color: "var(--ink)" }}>Demande d’inscription envoyée</h2>
        <p style={{ margin: "0 0 18px", color: "var(--muted)", fontSize: 12.5, lineHeight: 1.6 }}>
          La demande pour <b style={{ color: "var(--ink-2)" }}>{done.email}</b> sera examinée par le superadmin.
          Vous pourrez vous connecter après l’activation de l’espace entreprise.
        </p>
        <button type="button" className="btn-login" onClick={onGoLogin}>
          Retour à la connexion <ArrowRight size={16} />
        </button>
      </div>
    );
  }

  const input = { width: "100%" } as const;

  return (
    <form onSubmit={submit} className="login-auth login-onboarding">
      <div className="onboard-step-indicator" aria-current="step" aria-label={`Étape ${step} sur 2`}>
        <span className="onboard-step-number">{step}</span>
        <div className="onboard-step-copy">
          <strong>{step === 1 ? "Entreprise" : "Coordinateur initial"}</strong>
          <small>{step === 1 ? "Informations générales" : "Votre accès sécurisé"}</small>
        </div>
        <span className="onboard-step-count">ÉTAPE {step} SUR 2</span>
        <div className="onboard-step-progress" aria-hidden="true">
          <span style={{ width: step === 1 ? "50%" : "100%" }} />
        </div>
      </div>

      {step === 1 ? (
        <>
          <section className="onboard-section">
            <h3>Entreprise</h3>
            <div className="onboard-grid">
              <label className="f-plain"><span>Raison sociale *</span><input style={input} required value={form.companyName} onChange={(e) => setForm({ ...form, companyName: e.target.value })} placeholder="Ex. Distribution Horizon" /></label>
              <label className="f-plain"><span>Forme juridique</span>
                <select style={input} value={form.legalForm} onChange={(e) => setForm({ ...form, legalForm: e.target.value })}>
                  <option value="">—</option>
                  <option value="SARL">SARL</option>
                  <option value="SA">SA</option>
                  <option value="SAS">SAS</option>
                  <option value="SUARL">SUARL</option>
                  <option value="EI">Entreprise individuelle</option>
                  <option value="GIE">GIE</option>
                  <option value="Autre">Autre</option>
                </select>
              </label>
              <label className="f-plain"><span>N° fiscal / NCC</span><input style={input} value={form.taxId} onChange={(e) => setForm({ ...form, taxId: e.target.value })} placeholder="N° NCC" /></label>
              <label className="f-plain"><span>RCCM</span><input style={input} value={form.rccm} onChange={(e) => setForm({ ...form, rccm: e.target.value })} placeholder="N° RCCM" /></label>
              <label className="f-plain"><span>Capital social (FCFA)</span><input style={input} type="number" min="0" step="1000" value={form.shareCapital} onChange={(e) => setForm({ ...form, shareCapital: e.target.value })} placeholder="0" /></label>
              <label className="f-plain"><span>Téléphone</span><input style={input} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+242 …" /></label>
              <label className="f-plain"><span>Email entreprise</span><input style={input} type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="contact@entreprise.cg" /></label>
              <label className="f-plain"><span>Adresse</span><input style={input} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="Ville, commune, quartier" /></label>
            </div>
          </section>

          <div className="onboard-stage-actions">
            <div className="onboard-note">
              <Building2 size={15} />
              <p>
                Les agences, dépôts et points de vente ne sont pas créés ici.
                Après votre première connexion, configurez votre réseau depuis{" "}
                <b>Administration → Agences &amp; sites</b>.
              </p>
            </div>
            <button type="submit" className="btn-login">
              Continuer <ArrowRight size={16} />
            </button>
          </div>
        </>
      ) : (
        <>
          <section className="onboard-section">
            <h3>Coordinateur de l’entreprise</h3>
            <div className="onboard-grid">
              <label className="f-plain"><span>Nom complet *</span><input style={input} required value={form.adminName} onChange={(e) => setForm({ ...form, adminName: e.target.value })} placeholder="Prénom Nom" /></label>
              <label className="f-plain"><span>Email de connexion *</span><input style={input} required type="email" value={form.adminEmail} onChange={(e) => setForm({ ...form, adminEmail: e.target.value })} placeholder="admin@entreprise.cg" /></label>
              <label className="f-plain"><span>Mot de passe *</span>
                <span className="f-pwd-wrap">
                  <input style={{ ...input, paddingRight: 42 }} required type={showPwd ? "text" : "password"} minLength={12} autoComplete="new-password" value={form.adminPassword} onChange={(e) => setForm({ ...form, adminPassword: e.target.value })} placeholder="12 caractères minimum" />
                  <button type="button" className="f-eye" onClick={() => setShowPwd((v) => !v)} aria-label={showPwd ? "Masquer le mot de passe" : "Afficher le mot de passe"}>
                    {showPwd ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </span>
              </label>
              <label className="f-plain"><span>Confirmation *</span>
                <span className="f-pwd-wrap">
                  <input style={{ ...input, paddingRight: 42 }} required type={showConfirm ? "text" : "password"} minLength={8} autoComplete="new-password" value={form.confirmPassword} onChange={(e) => setForm({ ...form, confirmPassword: e.target.value })} placeholder="Répéter le mot de passe" />
                  <button type="button" className="f-eye" onClick={() => setShowConfirm((v) => !v)} aria-label={showConfirm ? "Masquer le mot de passe" : "Afficher le mot de passe"}>
                    {showConfirm ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </span>
              </label>
            </div>
          </section>

          {error && <div className="login-error" role="alert">{error}</div>}

          <div className="onboard-actions-row">
            <button type="button" className="btn btn-secondary onboard-back" onClick={() => setStep(1)} disabled={loading}>
              Retour
            </button>
            <button type="submit" className="btn-login" disabled={loading}>
              {loading ? <Loader2 size={16} className="spin" /> : <>Créer mon espace <ArrowRight size={16} /></>}
            </button>
          </div>
          <p className="onboard-auto-note">
            Plan comptable SYSCOHADA révisé, exercice courant, journaux et taxes sont préparés automatiquement.
          </p>
        </>
      )}
    </form>
  );
}
