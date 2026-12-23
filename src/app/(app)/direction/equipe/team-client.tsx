"use client";

import { askConfirm } from "@/lib/dialogs";
import { PasswordInput } from "@/components/password-input";
import { useState, useTransition } from "react";
import { Plus, Power, UserRound } from "lucide-react";
import { UserAvatar } from "@/components/user-avatar";
import { createAgencyUserAction, toggleAgencyUserAction } from "./actions";

interface TeamUser {
  id: string; name: string; email: string; active: boolean; avatar: string | null; roleName: string; isAgencyEmployee: boolean; lastLoginAt: string | null;
}
interface Activity { id: string; date: string; user: string; action: string; entity: string; detail: string }

export function AgencyTeamClient({ agencyName, currentUserId, roles, users, activity }: {
  agencyName: string; currentUserId: string; roles: { id: string; name: string; description: string }[]; users: TeamUser[]; activity: Activity[];
}) {
  const [rows, setRows] = useState(users);
  const [formOpen, setFormOpen] = useState(false);
  const defaultRole = roles.find((r) => r.name === "Caissier")?.id ?? roles[0]?.id ?? "";
  const [form, setForm] = useState({ name: "", email: "", password: "", roleId: defaultRole });
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [pending, startTransition] = useTransition();

  function submit(event: React.FormEvent) {
    event.preventDefault(); setError(""); setSuccess("");
    startTransition(async () => {
      const result = await createAgencyUserAction(form);
      if (!result.ok) { setError(result.error ?? "Création impossible."); return; }
      setForm({ name: "", email: "", password: "", roleId: defaultRole }); setFormOpen(false);
      setSuccess("Compte créé. Communiquez les identifiants au nouvel utilisateur.");
      window.location.reload();
    });
  }

  async function toggle(user: TeamUser) {
    const next = !user.active;
    if (!await askConfirm(`${next ? "Activer" : "Désactiver"} le compte de ${user.name} ?`)) return;
    setError(""); setSuccess("");
    startTransition(async () => {
      const result = await toggleAgencyUserAction(user.id, next);
      if (!result.ok) { setError(result.error ?? "Modification impossible."); return; }
      setRows((previous) => previous.map((row) => row.id === user.id ? { ...row, active: next } : row));
    });
  }

  return (
    <div className="page-stack" style={{ gap: 18 }}>
      <section className="card">
        <header className="card-head">
          <div><h2>Utilisateurs de {agencyName}</h2><p>Créez les comptes de votre équipe par métier : caissier, commercial, gestionnaire de stock, acheteur, comptable d’agence.</p></div>
          <button className="btn btn-primary btn-sm" onClick={() => setFormOpen((open) => !open)}><Plus size={14} /> Nouveau compte</button>
        </header>
        {formOpen && <form className="card-body team-user-form" onSubmit={submit}>
          <label className="field"><span>Nom complet</span><input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label className="field"><span>Pseudo de connexion</span><input required type="text" autoCapitalize="none" placeholder="ex. jean.mbemba" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /><small className="cell-muted">Sans adresse e-mail.</small></label>
          <label className="field"><span>Métier / profil</span>
            <select required value={form.roleId} onChange={(e) => setForm({ ...form, roleId: e.target.value })}>
              {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
            {roles.find((r) => r.id === form.roleId)?.description && <small className="cell-muted">{roles.find((r) => r.id === form.roleId)?.description}</small>}
          </label>
          <label className="field"><span>Mot de passe initial (12 caractères minimum)</span><PasswordInput required minLength={12} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></label>
          <button className="btn btn-primary btn-sm" disabled={pending}>Créer le compte</button>
        </form>}
        {error && <p className="form-error" role="alert" style={{ margin: "0 20px 12px" }}>{error}</p>}
        {success && <p className="form-success" role="status" style={{ margin: "0 20px 12px" }}>{success}</p>}
        <div className="table-wrap"><table className="tbl">
          <thead><tr><th>Utilisateur</th><th>Profil</th><th>Dernière connexion</th><th>État</th><th /></tr></thead>
          <tbody>{rows.map((user) => <tr key={user.id}>
            <td><div style={{ display: "flex", gap: 10, alignItems: "center" }}><UserAvatar name={user.name} src={user.avatar} size={34} /><div><b>{user.name}</b><div className="cell-muted">{user.email}</div></div></div></td>
            <td>{user.roleName}</td>
            <td className="cell-muted">{user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString("fr-FR") : "Jamais"}</td>
            <td><span className={`pill ${user.active ? "green" : "gray"}`}><i />{user.active ? "Actif" : "Désactivé"}</span></td>
            <td style={{ textAlign: "right" }}>{user.isAgencyEmployee && user.id !== currentUserId && <button className="icon-btn" disabled={pending} onClick={() => toggle(user)} title={user.active ? "Désactiver le compte" : "Activer le compte"} aria-label={user.active ? "Désactiver" : "Activer"}><Power size={14} /></button>}</td>
          </tr>)}{rows.length === 0 && <tr><td colSpan={5} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun utilisateur dans cette agence.</td></tr>}</tbody>
        </table></div>
      </section>
      <section className="card">
        <header className="card-head"><div><h2>Journal d’activité de l’agence</h2><p>Les 40 dernières opérations tracées dans cette agence.</p></div></header>
        <div className="table-wrap"><table className="tbl"><thead><tr><th>Date</th><th>Utilisateur</th><th>Action</th><th>Élément</th><th>Détail</th></tr></thead><tbody>
          {activity.map((entry) => <tr key={entry.id}><td className="cell-muted">{new Date(entry.date).toLocaleString("fr-FR")}</td><td>{entry.user}</td><td><span className="pill blue"><i />{entry.action}</span></td><td>{entry.entity}</td><td className="cell-muted">{entry.detail || "—"}</td></tr>)}
          {activity.length === 0 && <tr><td colSpan={5} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune activité enregistrée.</td></tr>}
        </tbody></table></div>
      </section>
      <p className="cell-muted"><UserRound size={13} style={{ verticalAlign: "-2px" }} /> Les comptes de démonstration ne doivent pas être utilisés en production.</p>
    </div>
  );
}
