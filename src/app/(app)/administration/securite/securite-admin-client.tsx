"use client";

import { askConfirm } from "@/lib/dialogs";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { MonitorSmartphone, Users } from "lucide-react";
import { reactivateDeviceAction, revokeDeviceAction, saveSecurityPolicyAction, toggleRoleTwoFactorAction } from "./actions";
import { adminRevokeUserSessionsAction } from "../../securite/actions";
import { Spinner } from "@/components/spinner";

interface Policy {
  passwordMinLength: number;
  complexity: string[];
  passwordMaxAgeDays: number;
  passwordHistoryCount: number;
  sessionIdleMinutes: number;
}
interface RoleRow { id: string; name: string; scope: string; isSystem: boolean; requiresTwoFactor: boolean; users: number }
interface SessionRow { id: string; userId: string; user: string; ip: string; userAgent: string; lastSeenAt: string }
interface DeviceRow {
  id: string;
  name: string;
  platform: string;
  fingerprintPrefix: string;
  user: string;
  agencyLabel: string;
  lastSeenAt: string;
  lastSyncAt: string;
  revoked: boolean;
}

const input = { width: "100%", padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)", background: "var(--surface)", font: "inherit", fontSize: 13, color: "var(--ink)" } as const;
const COMPLEXITY = [
  { v: "upper", l: "Majuscule" }, { v: "lower", l: "Minuscule" },
  { v: "digit", l: "Chiffre" }, { v: "special", l: "Caractère spécial" },
] as const;

/** Libellé lisible de la plateforme d'un poste (sans nom de framework). */
function platformLabel(p: string): string {
  const v = p.toLowerCase().replace(/^(tauri|electron)[-_ ]?\d*[-_ ]?/, "");
  if (v.startsWith("win")) return "Windows";
  if (v.startsWith("mac") || v.startsWith("darwin")) return "macOS";
  if (v.startsWith("linux")) return "Linux";
  return v ? v.charAt(0).toUpperCase() + v.slice(1) : "Poste de travail";
}

export function SecuriteAdminClient({ canEdit, policy, roles, sessions, devices }: {
  canEdit: boolean; policy: Policy; roles: RoleRow[]; sessions: SessionRow[]; devices: DeviceRow[];
}) {
  const router = useRouter();
  const [form, setForm] = useState<Policy>(policy);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function savePolicy(e: React.FormEvent) {
    e.preventDefault(); setError(null);
    startTransition(async () => {
      const res = await saveSecurityPolicyAction(form);
      if (!res.ok) setError(res.error ?? "Erreur.");
      else { setNotice("Politique enregistrée."); router.refresh(); }
    });
  }

  async function toggle2fa(roleId: string, required: boolean) {
    const msg = required
      ? "Rendre la 2FA obligatoire pour ce profil ? Les comptes concernés devront la configurer à leur prochaine connexion."
      : "Rendre la 2FA optionnelle pour ce profil ?";
    if (!await askConfirm(msg)) return;
    setError(null);
    startTransition(async () => {
      const res = await toggleRoleTwoFactorAction(roleId, required);
      if (!res.ok) setError(res.error ?? "Erreur.");
      else router.refresh();
    });
  }

  async function revokeUserSessions(userId: string, userLabel: string) {
    if (!await askConfirm(`Révoquer toutes les sessions actives de ${userLabel} ?`)) return;
    setError(null);
    startTransition(async () => {
      const res = await adminRevokeUserSessionsAction(userId);
      if (!res.ok) setError(res.error ?? "Erreur.");
      else { setNotice("Sessions révoquées."); router.refresh(); }
    });
  }

  async function toggleDeviceRevoke(d: DeviceRow) {
    const msg = d.revoked
      ? `Réactiver le poste « ${d.name} » ?`
      : `Révoquer le poste « ${d.name} » ? La prochaine requête desktop bloquera l'accès et effacera le cache local.`;
    if (!await askConfirm(msg)) return;
    setError(null);
    startTransition(async () => {
      const res = d.revoked ? await reactivateDeviceAction(d.id) : await revokeDeviceAction(d.id);
      if (!res.ok) setError(res.error ?? "Erreur.");
      else { setNotice(d.revoked ? "Poste réactivé." : "Poste révoqué."); router.refresh(); }
    });
  }

  const byUser = new Map<string, SessionRow[]>();
  for (const s of sessions) {
    const arr = byUser.get(s.userId) ?? [];
    arr.push(s); byUser.set(s.userId, arr);
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {error && <p className="form-error">{error}</p>}
      {notice && <p style={{ color: "var(--green)", fontSize: 12.5, fontWeight: 600 }}>{notice}</p>}

      {/* Politique de mots de passe & sessions */}
      <section className="card">
        <header className="card-head">
          <div>
            <h2>Politique de mots de passe &amp; sessions</h2>
            <p>Versionnée et auditée à chaque changement.</p>
          </div>
        </header>
        <form onSubmit={savePolicy} className="card-body" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div className="form-grid-2">
            <label className="field"><span>Longueur minimale</span>
              <input style={input} type="number" min={6} max={64} value={form.passwordMinLength}
                onChange={(e) => setForm({ ...form, passwordMinLength: Number(e.target.value) })} disabled={!canEdit} /></label>
            <label className="field"><span>Durée de vie (jours, 0 = sans expiration)</span>
              <input style={input} type="number" min={0} max={3650} value={form.passwordMaxAgeDays}
                onChange={(e) => setForm({ ...form, passwordMaxAgeDays: Number(e.target.value) })} disabled={!canEdit} /></label>
            <label className="field"><span>Historique des anciens mots de passe (0 = désactivé)</span>
              <input style={input} type="number" min={0} max={20} value={form.passwordHistoryCount}
                onChange={(e) => setForm({ ...form, passwordHistoryCount: Number(e.target.value) })} disabled={!canEdit} /></label>
            <label className="field"><span>Inactivité max. d&apos;une session (minutes)</span>
              <input style={input} type="number" min={5} max={10080} value={form.sessionIdleMinutes}
                onChange={(e) => setForm({ ...form, sessionIdleMinutes: Number(e.target.value) })} disabled={!canEdit} /></label>
          </div>
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6, color: "var(--ink-3)" }}>Complexité exigée</div>
            <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
              {COMPLEXITY.map((c) => (
                <label key={c.v} style={{ display: "flex", gap: 7, alignItems: "center", fontSize: 13 }}>
                  <input type="checkbox" disabled={!canEdit}
                    checked={form.complexity.includes(c.v)}
                    onChange={(e) => setForm({
                      ...form,
                      complexity: e.target.checked
                        ? [...form.complexity, c.v]
                        : form.complexity.filter((x) => x !== c.v),
                    })} />
                  {c.l}
                </label>
              ))}
            </div>
          </div>
          {canEdit && <div><button className="btn btn-primary" type="submit" disabled={pending}>{pending ? <><Spinner size={13} /> …</> : "Enregistrer la politique"}</button></div>}
        </form>
      </section>

      {/* 2FA obligatoire par profil */}
      <section className="card">
        <header className="card-head">
          <div>
            <h2>Double authentification par profil</h2>
            <p>Les profils cochés imposent la 2FA à leurs utilisateurs (codes de secours inclus).</p>
          </div>
        </header>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Profil</th><th>Portée</th><th className="num">Comptes</th><th>2FA obligatoire</th></tr></thead>
            <tbody>
              {roles.map((r) => (
                <tr key={r.id}>
                  <td className="cell-strong">{r.name}{r.isSystem && <span className="cell-muted" style={{ fontSize: 11 }}> · système</span>}</td>
                  <td className="cell-muted">{r.scope === "COMPANY" ? "Consolidé" : "Agence"}</td>
                  <td className="num cell-muted">{r.users}</td>
                  <td>
                    <label style={{ display: "inline-flex", gap: 8, alignItems: "center", cursor: canEdit ? "pointer" : "default" }}>
                      <input type="checkbox" checked={r.requiresTwoFactor} disabled={!canEdit}
                        onChange={(e) => toggle2fa(r.id, e.target.checked)} />
                      <span style={{ fontSize: 12.5 }}>{r.requiresTwoFactor ? "Obligatoire" : "Optionnelle"}</span>
                    </label>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Sessions actives */}
      <section className="card">
        <header className="card-head">
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <Users size={17} style={{ color: "var(--muted)" }} />
            <div>
              <h2>Sessions actives</h2>
              <p>{sessions.length} session(s) non révoquée(s) — révocation immédiate effective.</p>
            </div>
          </div>
        </header>
        <div className="table-wrap" style={{ maxHeight: 420, overflow: "auto" }}>
          <table className="tbl">
            <thead><tr><th>Utilisateur</th><th>Appareil</th><th>IP</th><th>Dernière activité</th><th /></tr></thead>
            <tbody>
              {sessions.map((s) => (
                <tr key={s.id}>
                  <td className="cell-strong" style={{ fontSize: 12.5 }}>{s.user}</td>
                  <td className="cell-muted" style={{ fontSize: 11.5 }}>{s.userAgent.slice(0, 50)}</td>
                  <td className="cell-muted num">{s.ip}</td>
                  <td className="cell-muted">{s.lastSeenAt}</td>
                  <td style={{ textAlign: "right" }}>
                    {canEdit && (
                      <button className="btn btn-secondary btn-sm" disabled={pending}
                        onClick={() => revokeUserSessions(s.userId, s.user)}>
                        {pending ? <Spinner size={13} /> : "Révoquer ses sessions"}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {sessions.length === 0 && (
                <tr><td colSpan={5} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune session active.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Postes desktop enregistrés */}
      <section id="postes" className="card">
        <header className="card-head">
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <MonitorSmartphone size={17} style={{ color: "var(--muted)" }} />
            <div>
              <h2>Postes Desktop</h2>
              <p>{devices.length} appareil(s) enregistré(s) pour la synchronisation hors ligne et l&apos;accès API JWT.</p>
            </div>
          </div>
        </header>
        <div className="table-wrap" style={{ maxHeight: 420, overflow: "auto" }}>
          <table className="tbl">
            <thead>
              <tr>
                <th>Poste</th>
                <th>Utilisateur</th>
                <th>Agence</th>
                <th>Dernière synchro</th>
                <th>Statut</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {devices.map((d) => (
                <tr key={d.id}>
                  <td>
                    <div className="cell-strong" style={{ fontSize: 12.5 }}>{d.name}</div>
                    <div className="cell-muted mono" style={{ fontSize: 11 }}>{platformLabel(d.platform)} · {d.fingerprintPrefix}…</div>
                  </td>
                  <td className="cell-muted" style={{ fontSize: 12.5 }}>{d.user}</td>
                  <td className="cell-muted" style={{ fontSize: 12 }}>{d.agencyLabel}</td>
                  <td className="cell-muted" style={{ fontSize: 12 }}>{d.lastSyncAt}</td>
                  <td>
                    <span className={`badge ${d.revoked ? "badge-danger" : "badge-success"}`}>
                      {d.revoked ? "Révoqué" : "Actif"}
                    </span>
                  </td>
                  <td style={{ textAlign: "right" }}>
                    {canEdit && (
                      <button
                        className="btn btn-secondary btn-sm"
                        disabled={pending}
                        onClick={() => toggleDeviceRevoke(d)}
                      >
                        {pending ? <Spinner size={13} /> : d.revoked ? "Réactiver" : "Révoquer"}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {devices.length === 0 && (
                <tr>
                  <td colSpan={6} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>
                    Aucun poste desktop connecté pour le moment.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
