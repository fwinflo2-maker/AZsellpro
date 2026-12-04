"use client";

import { useState, useTransition, type CSSProperties } from "react";
import { KeyRound, Pencil, Power, Plus, ShieldCheck, Trash2, X } from "lucide-react";
import type { PlatformSettings } from "@/lib/platform-settings";
import {
  changeSuperAdminEmailAction,
  changeSuperAdminPasswordAction,
  createSuperAdminAction,
  deleteSuperAdminAction,
  revokeOtherSuperAdminSessionsAction,
  revokeSuperAdminSessionAction,
  savePlatformSettingsAction,
  toggleSuperAdminAction,
  updateSuperAdminAction,
} from "../actions";
import { Spinner } from "@/components/spinner";

interface SuperAdminRow {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
  lastLoginAt: string;
  activeSessions: number;
}

interface SessionRow {
  id: string;
  adminName: string;
  adminEmail: string;
  ip: string;
  userAgent: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

const inputStyle: CSSProperties = {
  width: "100%", padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)",
  background: "var(--surface)", font: "inherit", fontSize: 13, color: "var(--ink)",
};

function useAction() {
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  function run(fn: () => Promise<{ ok: boolean; error?: string }>, successText: string) {
    setMessage(null);
    startTransition(async () => {
      const res = await fn();
      setMessage(res.ok ? { ok: true, text: successText } : { ok: false, text: res.error ?? "Erreur." });
    });
  }
  return { pending, message, run };
}

function Notice({ message }: { message: { ok: boolean; text: string } | null }) {
  if (!message) return null;
  return (
    <p className="form-error" style={message.ok ? { color: "var(--green)", borderColor: "rgb(18 184 134 / 30%)", background: "rgb(18 184 134 / 8%)" } : undefined}>
      {message.text}
    </p>
  );
}

// ─── Paramètres plateforme ──────────────────────────────────────────────────

function SettingsSection({ settings }: { settings: PlatformSettings }) {
  const { pending, message, run } = useAction();
  const [form, setForm] = useState({
    onboardingEnabled: settings.onboardingEnabled,
    defaultCountry: settings.defaultCountry,
    defaultCurrency: settings.defaultCurrency,
    maxAgencies: String(settings.maxAgencies),
    loginBanner: settings.loginBanner,
  });

  function save() {
    run(
      () => savePlatformSettingsAction({
        onboardingEnabled: form.onboardingEnabled,
        defaultCountry: form.defaultCountry,
        defaultCurrency: form.defaultCurrency,
        maxAgencies: Number(form.maxAgencies) || 10,
        loginBanner: form.loginBanner,
      }),
      "Paramètres enregistrés.",
    );
  }

  return (
    <section className="card">
      <header className="card-head">
        <div>
          <h2>Paramètres plateforme</h2>
          <p>Valeurs appliquées à l’inscription publique et à la page de connexion.</p>
        </div>
      </header>
      <div className="modal-body" style={{ paddingTop: 4 }}>
        <div className="form-grid-2">
          <label className="field" style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <input
              type="checkbox" checked={form.onboardingEnabled}
              onChange={(e) => setForm({ ...form, onboardingEnabled: e.target.checked })}
              style={{ width: 16, height: 16, accentColor: "var(--accent)" }}
            />
            <span>Inscription publique activée</span>
          </label>
          <label className="field"><span>Pays par défaut</span>
            <input style={inputStyle} value={form.defaultCountry} maxLength={4}
              onChange={(e) => setForm({ ...form, defaultCountry: e.target.value.toUpperCase() })} placeholder="CG" />
          </label>
          <label className="field"><span>Devise par défaut</span>
            <input style={inputStyle} value={form.defaultCurrency} maxLength={4}
              onChange={(e) => setForm({ ...form, defaultCurrency: e.target.value.toUpperCase() })} placeholder="XAF" />
          </label>
          <label className="field"><span>Agences max à l’inscription</span>
            <input style={inputStyle} type="number" min={1} max={50} value={form.maxAgencies}
              onChange={(e) => setForm({ ...form, maxAgencies: e.target.value })} />
          </label>
        </div>
        <label className="field"><span>Bandeau page de connexion</span>
          <input style={inputStyle} value={form.loginBanner} maxLength={300}
            onChange={(e) => setForm({ ...form, loginBanner: e.target.value })}
            placeholder="Ex. Maintenance prévue samedi 22 h — saisissez ici le message (vide = masqué)" />
        </label>
        <Notice message={message} />
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <button className="btn btn-primary" onClick={save} disabled={pending}>
            {pending ? <><Spinner size={13} /> Enregistrement…</> : "Enregistrer les paramètres"}
          </button>
        </div>
      </div>
    </section>
  );
}

// ─── Comptes superadmin ──────────────────────────────────────────────────────

function AdminsSection({ admins, currentId }: { admins: SuperAdminRow[]; currentId: string }) {
  const { pending, message, run } = useAction();
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<SuperAdminRow | null>(null);
  const [editForm, setEditForm] = useState({ name: "", email: "" });
  const [form, setForm] = useState({ name: "", email: "", password: "" });

  function create() {
    run(async () => {
      const res = await createSuperAdminAction(form);
      if (res.ok) {
        setShowForm(false);
        setForm({ name: "", email: "", password: "" });
      }
      return res;
    }, "Compte superadmin créé.");
  }

  function openEdit(a: SuperAdminRow) {
    setEditing(a);
    setEditForm({ name: a.name, email: a.email });
  }

  function saveEdit() {
    if (!editing) return;
    run(async () => {
      const res = await updateSuperAdminAction(editing.id, editForm);
      if (res.ok) setEditing(null);
      return res;
    }, "Compte superadmin modifié.");
  }

  function remove(a: SuperAdminRow) {
    if (!window.confirm(`Supprimer DÉFINITIVEMENT le compte superadmin ${a.email} ? Ses sessions seront perdues.`)) return;
    run(() => deleteSuperAdminAction(a.id), "Compte superadmin supprimé.");
  }

  function toggle(a: SuperAdminRow) {
    if (a.isActive && !window.confirm(`Désactiver le compte ${a.email} ? Ses sessions seront révoquées.`)) return;
    run(() => toggleSuperAdminAction(a.id, !a.isActive), a.isActive ? "Compte désactivé." : "Compte réactivé.");
  }

  return (
    <section className="card">
      <header className="card-head">
        <div>
          <h2>Comptes superadmin</h2>
          <p>Accès à la supervision plateforme — même écran de connexion que les entreprises.</p>
        </div>
        <button className="btn btn-primary btn-sm" onClick={() => setShowForm((v) => !v)}>
          {showForm ? <X size={14} /> : <Plus size={14} />} {showForm ? "Fermer" : "Nouveau compte"}
        </button>
      </header>

      {showForm && (
        <div className="modal-body" style={{ borderBottom: "1px solid var(--line)" }}>
          <div className="form-grid-2">
            <label className="field"><span>Nom</span>
              <input style={inputStyle} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Supervision AZ" />
            </label>
            <label className="field"><span>Email</span>
              <input style={inputStyle} type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="admin@azsellpro.ci" />
            </label>
            <label className="field"><span>Mot de passe</span>
              <input style={inputStyle} type="password" minLength={8} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="8 caractères minimum" />
            </label>
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
            <button className="btn btn-secondary" onClick={() => setShowForm(false)}>Annuler</button>
            <button className="btn btn-primary" onClick={create} disabled={pending}>{pending ? <><Spinner size={13} /> Création…</> : "Créer le compte"}</button>
          </div>
        </div>
      )}

      <Notice message={message} />
      <div className="table-wrap">
        <table className="tbl">
          <thead>
            <tr><th>Nom</th><th>Email</th><th>Dernière connexion</th><th className="num">Sessions</th><th>Statut</th><th /></tr>
          </thead>
          <tbody>
            {admins.map((a) => (
              <tr key={a.id} style={{ opacity: a.isActive ? 1 : 0.55 }}>
                <td className="cell-strong">
                  {a.name}
                  {a.id === currentId && <span className="cell-muted"> (vous)</span>}
                </td>
                <td className="cell-muted">{a.email}</td>
                <td className="cell-muted num">{a.lastLoginAt}</td>
                <td className="num">{a.activeSessions}</td>
                <td><span className={`pill ${a.isActive ? "green" : "gray"}`}><i />{a.isActive ? "Actif" : "Inactif"}</span></td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  {a.id !== currentId && (
                    <>
                      <button className="icon-btn" onClick={() => openEdit(a)} disabled={pending} title="Modifier" aria-label="Modifier">
                        <Pencil size={14} />
                      </button>
                      <button className="icon-btn" onClick={() => toggle(a)} disabled={pending}
                        title={a.isActive ? "Désactiver" : "Réactiver"}
                        style={{ color: a.isActive ? "var(--red)" : "var(--green)" }}>
                        <Power size={14} />
                      </button>
                      <button className="icon-btn" onClick={() => remove(a)} disabled={pending} title="Supprimer définitivement" aria-label="Supprimer"
                        style={{ color: "var(--red)" }}>
                        <Trash2 size={14} />
                      </button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing && (
        <div className="modal-backdrop" onClick={() => setEditing(null)}>
          <div className="modal-card" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div><h3>Modifier le compte superadmin</h3><p>{editing.email}</p></div>
              <button className="icon-btn" onClick={() => setEditing(null)} aria-label="Fermer"><X size={16} /></button>
            </header>
            <div className="modal-body">
              <div className="form-grid-2">
                <label className="field"><span>Nom</span>
                  <input style={inputStyle} value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} />
                </label>
                <label className="field"><span>Email</span>
                  <input style={inputStyle} type="email" value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} />
                </label>
              </div>
              <Notice message={message} />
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

// ─── Identifiant de connexion ────────────────────────────────────────────────

function EmailSection({ currentEmail }: { currentEmail: string }) {
  const { pending, message, run } = useAction();
  const [form, setForm] = useState({ current: "", next: "", confirm: "" });

  function save() {
    if (form.next !== form.confirm) {
      run(async () => ({ ok: false, error: "Les deux adresses ne correspondent pas." }), "");
      return;
    }
    run(async () => {
      const res = await changeSuperAdminEmailAction(form.current, form.next);
      if (res.ok) setForm({ current: "", next: "", confirm: "" });
      return res;
    }, `Identifiant mis à jour — utilisez désormais ${form.next.trim().toLowerCase()} pour vous connecter.`);
  }

  return (
    <section className="card">
      <header className="card-head">
        <div>
          <h2>Identifiant de connexion</h2>
          <p>Adresse email utilisée pour vous connecter à l’espace superadmin. Actuellement : <b>{currentEmail}</b></p>
        </div>
      </header>
      <div className="modal-body" style={{ paddingTop: 4 }}>
        <div className="form-grid-2">
          <label className="field"><span>Mot de passe actuel</span>
            <input style={inputStyle} type="password" autoComplete="current-password" value={form.current} onChange={(e) => setForm({ ...form, current: e.target.value })} />
          </label>
          <label className="field"><span>Nouvel email</span>
            <input style={inputStyle} type="email" autoComplete="email" value={form.next} onChange={(e) => setForm({ ...form, next: e.target.value })} placeholder="superadmin@azsellpro.ci" />
          </label>
          <label className="field"><span>Confirmation</span>
            <input style={inputStyle} type="email" autoComplete="email" value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} placeholder="Répéter le nouvel email" />
          </label>
        </div>
        <Notice message={message} />
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <button className="btn btn-primary" onClick={save} disabled={pending || !form.current || !form.next || !form.confirm}>
            {pending ? <><Spinner size={13} /> Modification…</> : "Changer l’identifiant"}
          </button>
        </div>
      </div>
    </section>
  );
}

// ─── Mot de passe ────────────────────────────────────────────────────────────

function PasswordSection() {
  const { pending, message, run } = useAction();
  const [form, setForm] = useState({ current: "", next: "", confirm: "" });

  function save() {
    if (form.next !== form.confirm) {
      run(async () => ({ ok: false, error: "Les deux mots de passe ne correspondent pas." }), "");
      return;
    }
    run(async () => {
      const res = await changeSuperAdminPasswordAction(form.current, form.next);
      if (res.ok) setForm({ current: "", next: "", confirm: "" });
      return res;
    }, "Mot de passe modifié — vos autres sessions ont été fermées.");
  }

  return (
    <section className="card">
      <header className="card-head">
        <div>
          <h2>Mon mot de passe</h2>
          <p>Le changement révoque vos autres sessions superadmin.</p>
        </div>
      </header>
      <div className="modal-body" style={{ paddingTop: 4 }}>
        <div className="form-grid-2">
          <label className="field"><span>Mot de passe actuel</span>
            <input style={inputStyle} type="password" autoComplete="current-password" value={form.current} onChange={(e) => setForm({ ...form, current: e.target.value })} />
          </label>
          <label className="field"><span>Nouveau mot de passe</span>
            <input style={inputStyle} type="password" autoComplete="new-password" minLength={8} value={form.next} onChange={(e) => setForm({ ...form, next: e.target.value })} />
          </label>
          <label className="field"><span>Confirmation</span>
            <input style={inputStyle} type="password" autoComplete="new-password" minLength={8} value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} />
          </label>
        </div>
        <Notice message={message} />
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <button className="btn btn-primary" onClick={save} disabled={pending || !form.current || !form.next}>
            <KeyRound size={14} /> {pending ? <><Spinner size={13} /> Modification…</> : "Changer le mot de passe"}
          </button>
        </div>
      </div>
    </section>
  );
}

// ─── Sessions ────────────────────────────────────────────────────────────────

function SessionsSection({ sessions }: { sessions: SessionRow[] }) {
  const { pending, message, run } = useAction();

  function revoke(s: SessionRow) {
    if (s.isCurrent) return;
    if (!window.confirm(`Révoquer la session de ${s.adminEmail} (${s.ip}) ?`)) return;
    run(() => revokeSuperAdminSessionAction(s.id), "Session révoquée.");
  }

  return (
    <section className="card">
      <header className="card-head">
        <div>
          <h2>Sessions actives</h2>
          <p>Sessions superadmin non révoquées et non expirées.</p>
        </div>
        <button className="btn btn-secondary btn-sm" onClick={() => run(revokeOtherSuperAdminSessionsAction, "Vos autres sessions ont été révoquées.")} disabled={pending}>
          {pending ? <Spinner size={13} /> : <Trash2 size={14} />} Révoquer mes autres sessions
        </button>
      </header>
      <Notice message={message} />
      <div className="table-wrap">
        <table className="tbl">
          <thead>
            <tr><th>Compte</th><th>IP</th><th>Appareil</th><th>Créée le</th><th>Dernière activité</th><th>Expire le</th><th /></tr>
          </thead>
          <tbody>
            {sessions.map((s) => (
              <tr key={s.id} style={{ opacity: s.isCurrent ? 1 : 0.75 }}>
                <td className="cell-strong">
                  {s.adminName}
                  {s.isCurrent && <span className="cell-muted"> (courante)</span>}
                  <div className="cell-muted">{s.adminEmail}</div>
                </td>
                <td className="cell-muted num">{s.ip}</td>
                <td className="cell-muted" style={{ maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={s.userAgent}>{s.userAgent}</td>
                <td className="cell-muted num">{s.createdAt}</td>
                <td className="cell-muted num">{s.lastSeenAt}</td>
                <td className="cell-muted num">{s.expiresAt}</td>
                <td style={{ textAlign: "right" }}>
                  {!s.isCurrent && (
                    <button className="icon-btn" onClick={() => revoke(s)} disabled={pending} title="Révoquer">
                      <Trash2 size={14} />
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {sessions.length === 0 && (
              <tr><td colSpan={7} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucune session active.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ─── Page ────────────────────────────────────────────────────────────────────

export function ParametresClient({
  settings,
  currentAdmin,
  superAdmins,
  sessions,
}: {
  settings: PlatformSettings;
  currentAdmin: { id: string; name: string; email: string };
  superAdmins: SuperAdminRow[];
  sessions: SessionRow[];
}) {
  return (
    <>
      <div className="card" style={{ padding: "14px 18px", display: "flex", alignItems: "center", gap: 10 }}>
        <ShieldCheck size={16} color="var(--accent-strong)" />
        <span style={{ fontSize: 12.5, color: "var(--ink-3)" }}>
          Connecté en tant que <b>{currentAdmin.name}</b> — {currentAdmin.email}
        </span>
      </div>
      <SettingsSection settings={settings} />
      <AdminsSection admins={superAdmins} currentId={currentAdmin.id} />
      <EmailSection currentEmail={currentAdmin.email} />
      <PasswordSection />
      <SessionsSection sessions={sessions} />
    </>
  );
}
