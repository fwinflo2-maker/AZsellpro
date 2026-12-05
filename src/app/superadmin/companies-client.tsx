"use client";

import Link from "next/link";
import { useState, useTransition, type CSSProperties } from "react";
import { Check, Eye, Pencil, Power, Trash2, X } from "lucide-react";
import { deleteCompanyAction, toggleCompanyAction, updateCompanyAction } from "./actions";
import { Spinner } from "@/components/spinner";

interface CompanyRow {
  id: string;
  name: string;
  legalForm: string;
  taxId: string;
  email: string;
  phone: string;
  isActive: boolean;
  onboardingStatus: string;
  createdAt: string;
  agencies: number;
  agenciesActive: number;
  users: number;
}

const inputStyle: CSSProperties = {
  width: "100%", padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)",
  background: "var(--surface)", font: "inherit", fontSize: 13, color: "var(--ink)",
};

export function SuperadminCompanies({ companies }: { companies: CompanyRow[] }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [editing, setEditing] = useState<CompanyRow | null>(null);
  const [deleting, setDeleting] = useState<CompanyRow | null>(null);
  const [confirmName, setConfirmName] = useState("");
  const [form, setForm] = useState({ name: "", legalForm: "", taxId: "", email: "", phone: "" });

  function toggle(c: CompanyRow) {
    if (!c.isActive) {
      const action = c.onboardingStatus === "PENDING" ? "Approuver et activer" : c.onboardingStatus === "REJECTED" ? "Approuver de nouveau" : "Réactiver";
      const ok = window.confirm(`${action} l'entreprise « ${c.name} » ?`);
      if (!ok) return;
    } else {
      const ok = window.confirm(`Désactiver l'entreprise « ${c.name} » ? Les utilisateurs perdront l'accès à l'ERP.`);
      if (!ok) return;
    }
    setError(null);
    startTransition(async () => {
      const res = await toggleCompanyAction(c.id, !c.isActive);
      if (!res.ok) setError(res.error ?? "Erreur.");
    });
  }

  function reject(c: CompanyRow) {
    const ok = window.confirm(`Refuser la demande d'inscription de l'entreprise « ${c.name} » ?`);
    if (!ok) return;
    setError(null);
    startTransition(async () => {
      const res = await toggleCompanyAction(c.id, false);
      if (!res.ok) setError(res.error ?? "Erreur.");
    });
  }

  function openEdit(c: CompanyRow) {
    setEditing(c);
    setForm({ name: c.name, legalForm: c.legalForm, taxId: c.taxId, email: c.email, phone: c.phone });
    setError(null);
  }

  function saveEdit() {
    if (!editing) return;
    setError(null);
    startTransition(async () => {
      const res = await updateCompanyAction(editing.id, form);
      if (res.ok) setEditing(null);
      else setError(res.error ?? "Erreur.");
    });
  }

  function remove(c: CompanyRow) {
    setError(null);
    setConfirmName("");
    setDeleting(c);
  }

  function confirmDelete() {
    if (!deleting) return;
    setError(null);
    startTransition(async () => {
      const res = await deleteCompanyAction(deleting.id);
      if (res.ok) {
        setDeleting(null);
        setConfirmName("");
      } else {
        setError(res.error ?? "Erreur.");
      }
    });
  }

  return (
    <section className="card">
      <header className="card-head">
        <div>
          <h2>Entreprises enregistrées</h2>
          <p>Chaque entreprise possède une ou plusieurs agences/sites. Cliquez sur une ligne pour gérer ses agences.</p>
        </div>
      </header>
      {error && <p className="form-error" style={{ margin: "0 16px 10px" }}>{error}</p>}
      <div className="table-wrap">
        <table className="tbl">
          <thead>
            <tr>
              <th>Entreprise</th>
              <th>Contact</th>
              <th className="num">Agences</th>
              <th className="num">Utilisateurs</th>
              <th>Créée le</th>
              <th>Statut</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {companies.map((c) => (
              <tr key={c.id} style={{ opacity: c.isActive ? 1 : 0.6 }}>
                <td>
                  <Link href={`/superadmin/entreprises/${c.id}`} className="cell-strong" style={{ color: "var(--accent-strong)" }}>
                    {c.name}
                  </Link>
                  <div className="cell-muted">
                    {[c.legalForm, c.taxId].filter(Boolean).join(" · ") || "—"}
                  </div>
                </td>
                <td className="cell-muted">
                  {c.email || c.phone || "—"}
                  {c.email && c.phone ? <div>{c.phone}</div> : null}
                </td>
                <td className="num">
                  {c.agenciesActive}<span className="cell-muted">/{c.agencies}</span>
                </td>
                <td className="num">{c.users}</td>
                <td className="cell-muted num">{c.createdAt}</td>
                <td>
                  {c.onboardingStatus === "PENDING" ? (
                    <span className="pill amber"><i />En attente d’approbation</span>
                  ) : c.onboardingStatus === "REJECTED" ? (
                    <span className="pill red"><i />Refusée</span>
                  ) : (
                    <span className={`pill ${c.isActive ? "green" : "gray"}`}><i />{c.isActive ? "Active" : "Désactivée"}</span>
                  )}
                </td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  {c.onboardingStatus === "PENDING" && (
                    <>
                      <button className="btn btn-primary btn-sm" onClick={() => toggle(c)} disabled={pending}>
                        <Check size={13} /> Approuver
                      </button>{" "}
                      <button className="btn btn-secondary btn-sm" onClick={() => reject(c)} disabled={pending}>
                        <X size={13} /> Refuser
                      </button>{" "}
                    </>
                  )}
                  <Link className="icon-btn" href={`/superadmin/entreprises/${c.id}`} aria-label="Voir les agences" title="Voir les agences">
                    <Eye size={14} />
                  </Link>
                  <button className="icon-btn" onClick={() => openEdit(c)} disabled={pending} aria-label="Modifier" title="Modifier">
                    <Pencil size={14} />
                  </button>
                  <button className="icon-btn" onClick={() => toggle(c)} disabled={pending}
                    aria-label={c.isActive ? "Désactiver" : c.onboardingStatus === "PENDING" ? "Approuver et activer" : "Réactiver"}
                    title={c.isActive ? "Désactiver" : c.onboardingStatus === "PENDING" ? "Approuver et activer" : "Réactiver"}
                    style={{ color: c.isActive ? "var(--red)" : "var(--green)" }}>
                    <Power size={14} />
                  </button>
                  <button className="icon-btn" onClick={() => remove(c)} disabled={pending} aria-label="Supprimer" title="Supprimer définitivement"
                    style={{ color: "var(--red)" }}>
                    <Trash2 size={14} />
                  </button>
                </td>
              </tr>
            ))}
            {companies.length === 0 && (
              <tr><td colSpan={7} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune entreprise enregistrée.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {editing && (
        <div className="modal-backdrop" onClick={() => setEditing(null)}>
          <div className="modal-card" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div><h3>Modifier l&apos;entreprise</h3><p>{editing.name}</p></div>
              <button className="icon-btn" onClick={() => setEditing(null)} aria-label="Fermer"><X size={16} /></button>
            </header>
            <div className="modal-body">
              <div className="form-grid-2">
                <label className="field"><span>Nom</span><input style={inputStyle} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
                <label className="field"><span>Forme juridique</span><input style={inputStyle} value={form.legalForm} onChange={(e) => setForm({ ...form, legalForm: e.target.value })} placeholder="SA, SARL…" /></label>
                <label className="field"><span>N° fiscal</span><input style={inputStyle} value={form.taxId} onChange={(e) => setForm({ ...form, taxId: e.target.value })} /></label>
                <label className="field"><span>Email</span><input style={inputStyle} type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
                <label className="field"><span>Téléphone</span><input style={inputStyle} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
              </div>
              {error && <p className="form-error">{error}</p>}
            </div>
            <footer className="modal-foot">
              <button className="btn btn-secondary" onClick={() => setEditing(null)}>Annuler</button>
              <button className="btn btn-primary" onClick={saveEdit} disabled={pending}>{pending ? <><Spinner size={13} /> Enregistrement…</> : "Enregistrer"}</button>
            </footer>
          </div>
        </div>
      )}

      {deleting && (
        <div className="modal-backdrop" onClick={() => !pending && setDeleting(null)}>
          <div className="modal-card" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div>
                <h3 style={{ color: "var(--red)" }}>Supprimer l&apos;entreprise</h3>
                <p>{deleting.name}</p>
              </div>
              <button className="icon-btn" onClick={() => !pending && setDeleting(null)} aria-label="Fermer"><X size={16} /></button>
            </header>
            <div className="modal-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>
                Cette action supprime <b>définitivement</b> l&apos;entreprise <b>{deleting.name}</b> ainsi que ses{" "}
                <b>{deleting.agencies} agence(s)</b>, ses <b>{deleting.users} utilisateur(s)</b>, ses documents, stocks et écritures comptables.
              </p>
              <label className="field">
                <span>Tapez <b>{deleting.name}</b> pour confirmer</span>
                <input
                  style={inputStyle}
                  value={confirmName}
                  onChange={(e) => setConfirmName(e.target.value)}
                  placeholder={deleting.name}
                  autoFocus
                />
              </label>
              {error && <p className="form-error">{error}</p>}
            </div>
            <footer className="modal-foot">
              <button className="btn btn-secondary" onClick={() => setDeleting(null)} disabled={pending}>Annuler</button>
              <button
                className="btn btn-danger"
                onClick={confirmDelete}
                disabled={pending || confirmName.trim() !== deleting.name.trim()}
              >
                {pending ? <><Spinner size={13} /> Suppression…</> : "Supprimer définitivement"}
              </button>
            </footer>
          </div>
        </div>
      )}
    </section>
  );
}
