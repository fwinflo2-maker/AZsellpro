"use client";

import { askConfirm, askText, tell } from "@/lib/dialogs";
import { useState, useTransition, type CSSProperties } from "react";
import { KeyRound, Pencil, Power, Trash2, X } from "lucide-react";
import { Spinner } from "@/components/spinner";
import { GodModeButton } from "../../god-mode-button";
import {
  deleteCompanyUserAction,
  resetCompanyUserPasswordAction,
  updateCompanyUserAction,
} from "../../actions";

interface UserRow {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
  lastLoginAt: string | null;
  roleName: string;
  roleId: string;
  agencyIds: string[];
}

interface RoleRow { id: string; name: string; scope: string }
interface AgencyOpt { id: string; code: string; name: string }

const inputStyle: CSSProperties = {
  width: "100%", padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)",
  background: "var(--surface)", font: "inherit", fontSize: 13, color: "var(--ink)",
};

export function UserManager({
  companyId, companyName, users, roles, agencies,
}: {
  companyId: string;
  companyName: string;
  users: UserRow[];
  roles: RoleRow[];
  agencies: AgencyOpt[];
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [editing, setEditing] = useState<UserRow | null>(null);
  const [form, setForm] = useState({ name: "", email: "", roleId: "", isActive: true, agencyIds: [] as string[] });

  function openEdit(u: UserRow) {
    setEditing(u);
    setForm({ name: u.name, email: u.email, roleId: u.roleId, isActive: u.isActive, agencyIds: u.agencyIds });
    setError(null);
  }

  function toggleAgency(id: string) {
    setForm((f) => ({
      ...f,
      agencyIds: f.agencyIds.includes(id) ? f.agencyIds.filter((a) => a !== id) : [...f.agencyIds, id],
    }));
  }

  function saveEdit() {
    if (!editing) return;
    setError(null);
    startTransition(async () => {
      const res = await updateCompanyUserAction(companyId, editing.id, form);
      if (res.ok) setEditing(null);
      else setError(res.error ?? "Erreur.");
    });
  }

  async function toggleActive(u: UserRow) {
    if (!u.isActive) {
      // Réactivation : passer par l'édition pour choisir profil/agences.
      openEdit(u);
      return;
    }
    if (!await askConfirm(`Désactiver le compte ${u.email} ? Ses sessions seront fermées.`)) return;
    setError(null);
    startTransition(async () => {
      const res = await updateCompanyUserAction(companyId, u.id, {
        name: u.name, email: u.email, roleId: u.roleId, isActive: false, agencyIds: u.agencyIds,
      });
      if (!res.ok) setError(res.error ?? "Erreur.");
    });
  }

  async function remove(u: UserRow) {
    if (!await askConfirm(`Supprimer DÉFINITIVEMENT le compte ${u.email} ?\n\nImpossible si le compte a produit des documents ou gère des agences — désactivez-le alors.`)) return;
    setError(null);
    startTransition(async () => {
      const res = await deleteCompanyUserAction(companyId, u.id);
      if (!res.ok) setError(res.error ?? "Erreur.");
    });
  }

  async function resetPassword(u: UserRow) {
    const pwd = await askText(`Nouveau mot de passe pour ${u.email} (8 caractères min.) :`);
    if (pwd === null) return;
    setError(null);
    startTransition(async () => {
      const res = await resetCompanyUserPasswordAction(companyId, u.id, pwd);
      if (!res.ok) setError(res.error ?? "Erreur.");
      else tell("Mot de passe réinitialisé — l'utilisateur devra le changer à la prochaine connexion.");
    });
  }

  return (
    <section className="card">
      <header className="card-head">
        <div>
          <h2>Utilisateurs</h2>
          <p>Comptes métier rattachés à l&apos;entreprise — modification, réinitialisation et suppression.</p>
        </div>
      </header>
      {error && <p className="form-error" style={{ margin: "0 16px 10px" }}>{error}</p>}
      <div className="table-wrap">
        <table className="tbl">
          <thead>
            <tr><th>Nom</th><th>Email</th><th>Profil</th><th>Agences</th><th>Dernière connexion</th><th>Statut</th><th /></tr>
          </thead>
          <tbody>
            {users.map((u) => {
              const agencyLabels = u.agencyIds
                .map((id) => agencies.find((a) => a.id === id))
                .filter(Boolean)
                .map((a) => a!.code)
                .join(", ");
              return (
                <tr key={u.id} style={{ opacity: u.isActive ? 1 : 0.6 }}>
                  <td className="cell-strong">{u.name}</td>
                  <td className="cell-muted">{u.email}</td>
                  <td><span className="pill blue"><i />{u.roleName}</span></td>
                  <td className="cell-muted">{agencyLabels || "—"}</td>
                  <td className="cell-muted num">{u.lastLoginAt ? u.lastLoginAt.slice(0, 16).replace("T", " ") : "—"}</td>
                  <td><span className={`pill ${u.isActive ? "green" : "gray"}`}><i />{u.isActive ? "Actif" : "Inactif"}</span></td>
                  <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                    {u.isActive && <GodModeButton compact companyId={companyId} companyName={companyName} userId={u.id} userLabel={u.email} />}
                    <button className="icon-btn" onClick={() => resetPassword(u)} disabled={pending} title="Réinitialiser le mot de passe" aria-label="Réinitialiser le mot de passe">
                      <KeyRound size={14} />
                    </button>
                    <button className="icon-btn" onClick={() => openEdit(u)} disabled={pending} title="Modifier" aria-label="Modifier">
                      <Pencil size={14} />
                    </button>
                    <button className="icon-btn" onClick={() => toggleActive(u)} disabled={pending}
                      title={u.isActive ? "Désactiver" : "Modifier / réactiver"}
                      style={{ color: u.isActive ? "var(--red)" : "var(--green)" }}
                      aria-label={u.isActive ? "Désactiver" : "Réactiver"}>
                      <Power size={14} />
                    </button>
                    <button className="icon-btn" onClick={() => remove(u)} disabled={pending} title="Supprimer définitivement" aria-label="Supprimer">
                      <Trash2 size={14} />
                    </button>
                  </td>
                </tr>
              );
            })}
            {users.length === 0 && <tr><td colSpan={7} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucun utilisateur.</td></tr>}
          </tbody>
        </table>
      </div>

      {editing && (
        <div className="modal-backdrop" onClick={() => setEditing(null)}>
          <div className="modal-card" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div><h3>Modifier le compte</h3><p>{editing.email}</p></div>
              <button className="icon-btn" onClick={() => setEditing(null)} aria-label="Fermer"><X size={16} /></button>
            </header>
            <div className="modal-body">
              <div className="form-grid-2">
                <label className="field"><span>Nom</span>
                  <input style={inputStyle} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                </label>
                <label className="field"><span>Identifiant de connexion</span>
                  <input style={inputStyle} type="text" autoCapitalize="none" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
                </label>
                <label className="field"><span>Profil</span>
                  <select style={inputStyle} value={form.roleId} onChange={(e) => setForm({ ...form, roleId: e.target.value })}>
                    {roles.map((r) => <option key={r.id} value={r.id}>{r.name} ({r.scope === "COMPANY" ? "consolidé" : "agence"})</option>)}
                  </select>
                </label>
                <label className="field" style={{ flexDirection: "row", alignItems: "center", gap: 10, alignSelf: "end", paddingBottom: 8 }}>
                  <input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                    style={{ width: 16, height: 16, accentColor: "var(--accent)" }} />
                  <span>Compte actif</span>
                </label>
              </div>
              <div className="field">
                <span>Agences rattachées</span>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 14px", padding: "8px 0" }}>
                  {agencies.map((a) => (
                    <label key={a.id} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: "var(--ink-2)", cursor: "pointer" }}>
                      <input type="checkbox" checked={form.agencyIds.includes(a.id)} onChange={() => toggleAgency(a.id)}
                        style={{ width: 15, height: 15, accentColor: "var(--accent)" }} />
                      {a.code} — {a.name}
                    </label>
                  ))}
                  {agencies.length === 0 && <span className="cell-muted">Aucune agence — créez-en une d&apos;abord.</span>}
                </div>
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
    </section>
  );
}
