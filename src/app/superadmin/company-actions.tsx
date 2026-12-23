"use client";

import { askConfirm } from "@/lib/dialogs";
import { useState, useTransition, type CSSProperties } from "react";
import { CalendarClock, Copy, KeyRound, Pencil, Power, X } from "lucide-react";
import { regenerateAdminPasswordAction, saveSubscriptionAction, toggleCompanyAction, updateCompanyAction } from "./actions";
import { PLANS } from "@/lib/subscription";
import type { CompanyOverview } from "@/lib/superadmin-overview";
import { Spinner } from "@/components/spinner";

const inputStyle: CSSProperties = {
  width: "100%", padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)",
  background: "var(--surface)", font: "inherit", fontSize: 13, color: "var(--ink)",
};

/** Actions de gestion d'une entreprise : fiche, abonnement, mot de passe admin, suspension. */
export function CompanyActions({ company: c }: { company: CompanyOverview }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [modal, setModal] = useState<null | "edit" | "sub">(null);
  const [sub, setSub] = useState({ plan: "", expiresAt: "", note: "" });
  const [form, setForm] = useState({ name: "", legalForm: "", taxId: "", email: "", phone: "" });
  const [credentials, setCredentials] = useState<{ login: string; password: string } | null>(null);

  async function toggle() {
    const ok = await askConfirm(c.isActive
      ? `Suspendre « ${c.name} » ? Les utilisateurs perdront l'accès à l'ERP.`
      : `Réactiver « ${c.name} » ?`);
    if (!ok) return;
    setError(null);
    startTransition(async () => {
      const res = await toggleCompanyAction(c.id, !c.isActive);
      if (!res.ok) setError(res.error ?? "Erreur.");
    });
  }

  async function newPassword() {
    if (!await askConfirm(`Générer un nouveau mot de passe pour ${c.adminName} ? Ses sessions ouvertes seront fermées.`)) return;
    setError(null);
    setCredentials(null);
    startTransition(async () => {
      const res = await regenerateAdminPasswordAction(c.id);
      if (!res.ok || !res.password) return setError(res.error ?? "Erreur.");
      setCredentials({ login: res.login ?? c.adminLogin, password: res.password });
    });
  }

  function save() {
    setError(null);
    startTransition(async () => {
      const res = modal === "edit" ? await updateCompanyAction(c.id, form) : await saveSubscriptionAction(c.id, sub);
      if (res.ok) setModal(null);
      else setError(res.error ?? "Erreur.");
    });
  }

  return (
    <>
      <div className="sa-company-actions">
        <button type="button" className="btn btn-secondary btn-sm" disabled={pending}
          onClick={() => { setForm({ name: c.name, legalForm: c.legalForm, taxId: c.taxId, email: c.email, phone: c.phone }); setError(null); setModal("edit"); }}>
          <Pencil size={14} /> Modifier
        </button>
        <button type="button" className="btn btn-secondary btn-sm" disabled={pending}
          onClick={() => { setSub(c.subscription ?? { plan: "", expiresAt: "", note: "" }); setError(null); setModal("sub"); }}>
          <CalendarClock size={14} /> Abonnement
        </button>
        <button type="button" className="btn btn-secondary btn-sm" disabled={pending || !c.adminLogin} onClick={newPassword}>
          <KeyRound size={14} /> Mot de passe admin
        </button>
        <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={toggle}
          style={{ color: c.isActive ? "var(--amber)" : "var(--green)" }}>
          <Power size={14} /> {c.isActive ? "Suspendre" : "Réactiver"}
        </button>
      </div>
      {error && !modal && <p className="form-error">{error}</p>}
      {credentials && (
        <div className="sa-created" role="status" style={{ marginTop: 12 }}>
          <b>Nouveau mot de passe — {c.name}</b>
          <p>Affiché une seule fois. Il sera changé à la prochaine connexion.</p>
          <div className="sa-created-grid">
            <span>Identifiant</span><code>{credentials.login}</code>
            <span>Mot de passe provisoire</span>
            <code>
              {credentials.password}{" "}
              <button type="button" className="icon-btn" title="Copier" aria-label="Copier le mot de passe" onClick={() => navigator.clipboard?.writeText(credentials.password)}><Copy size={13} /></button>
            </code>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" style={{ marginTop: 10 }} onClick={() => setCredentials(null)}>Fermer</button>
        </div>
      )}

      {modal && (
        <div className="modal-backdrop" onClick={() => setModal(null)}>
          <div className="modal-card" style={{ maxWidth: modal === "edit" ? 560 : 460 }} onClick={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div><h3>{modal === "edit" ? "Modifier l'entreprise" : "Abonnement"}</h3><p>{c.name}</p></div>
              <button className="icon-btn" onClick={() => setModal(null)} aria-label="Fermer"><X size={16} /></button>
            </header>
            <div className="modal-body">
              {modal === "edit" ? (
                <div className="form-grid-2">
                  <label className="field"><span>Nom</span><input style={inputStyle} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
                  <label className="field"><span>Forme juridique</span><input style={inputStyle} value={form.legalForm} onChange={(e) => setForm({ ...form, legalForm: e.target.value })} placeholder="SA, SARL…" /></label>
                  <label className="field"><span>N° fiscal</span><input style={inputStyle} value={form.taxId} onChange={(e) => setForm({ ...form, taxId: e.target.value })} /></label>
                  <label className="field"><span>Email</span><input style={inputStyle} type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
                  <label className="field"><span>Téléphone</span><input style={inputStyle} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
                </div>
              ) : (
                <>
                  <div className="form-grid-2">
                    <label className="field"><span>Formule</span>
                      <select style={inputStyle} value={sub.plan} onChange={(e) => setSub({ ...sub, plan: e.target.value })}>
                        <option value="">—</option>
                        {PLANS.map((p) => <option key={p}>{p}</option>)}
                      </select>
                    </label>
                    <label className="field"><span>Échéance</span><input style={inputStyle} type="date" value={sub.expiresAt} onChange={(e) => setSub({ ...sub, expiresAt: e.target.value })} /></label>
                    <label className="field" style={{ gridColumn: "1 / -1" }}><span>Note interne</span><input style={inputStyle} value={sub.note} onChange={(e) => setSub({ ...sub, note: e.target.value })} placeholder="Montant, mode de paiement, contact…" /></label>
                  </div>
                  <p className="cell-muted">Suivi interne : une échéance dépassée n&apos;interrompt pas l&apos;accès. Utilisez « Suspendre » pour le couper.</p>
                </>
              )}
              {error && <p className="form-error">{error}</p>}
            </div>
            <footer className="modal-foot">
              <button className="btn btn-secondary" onClick={() => setModal(null)}>Annuler</button>
              <button className="btn btn-primary" onClick={save} disabled={pending}>{pending ? <><Spinner size={13} /> Enregistrement…</> : "Enregistrer"}</button>
            </footer>
          </div>
        </div>
      )}
    </>
  );
}
