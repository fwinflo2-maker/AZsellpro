"use client";

import { PasswordInput } from "@/components/password-input";
import { useMemo, useState, useTransition, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import { Download, KeyRound, Plus, Power, Search, ShieldCheck, UserCog, X } from "lucide-react";
import { Spinner } from "@/components/spinner";
import {
  resetPasswordAction, saveUserAction, toggleUserAction, toggleRoleGrantsAction,
} from "../actions";

// ─── Types ──────────────────────────────────────────────────────────────────

interface UserRow {
  id: string; name: string; email: string;
  roleId: string; roleName: string; roleScope: string; roleLocked: boolean;
  agencies: { id: string; code: string; name: string }[];
  isActive: boolean; lastLoginAt: string | null;
}
interface RoleOpt {
  id: string; name: string; scope: string; users: number; isSystem: boolean; locked: boolean;
  grants: string[]; // "module:action"
}
interface AgencyOpt { id: string; code: string; name: string }
interface SensitiveRow { id: string; user: string; action: string; detail: string; agency: string; at: string }

// ─── Libellés FR ────────────────────────────────────────────────────────────

const MODULE_LABEL: Record<string, string> = {
  sales: "Ventes", purchases: "Achats", stock: "Stocks", cash: "Caisse",
  bank: "Banque", accounting: "Comptabilité", pos: "Point de vente",
  tax: "Fiscalité", reports: "Rapports", administration: "Administration",
};
const MODULES = Object.keys(MODULE_LABEL);
const ACTIONS = [
  { key: "view", label: "Voir" },
  { key: "create", label: "Créer" },
  { key: "edit", label: "Modifier" },
  { key: "validate", label: "Valider" },
  { key: "delete", label: "Supprimer" },
  { key: "export", label: "Exporter" },
];
const ACTION_LABEL: Record<string, string> = {
  create: "Création", update: "Modification", delete: "Suppression",
  suspend: "Suspension", reactivate: "Réactivation", deactivate: "Désactivation",
  validate: "Validation", cancel: "Annulation", close: "Clôture",
  login_failed: "Échec de connexion", reset_password: "Réinit. mot de passe",
};
const SCOPE_LABEL: Record<string, string> = { COMPANY: "Consolidé", AGENCY: "Agence" };

const EMPTY_FORM = { name: "", email: "", password: "", roleId: "", agencyIds: [] as string[] };

// ─── Composant ──────────────────────────────────────────────────────────────

export function UtilisateursClient(props: {
  users: UserRow[];
  roles: RoleOpt[];
  agencies: AgencyOpt[];
  kpis: { active: number; disabled: number; loginsToday: number };
  sensitive: SensitiveRow[];
  currentUserId: string;
  canEdit: boolean;
  canDelete: boolean;
}) {
  const router = useRouter();
  const { users, roles, agencies } = props;

  const [query, setQuery] = useState("");
  const [fRole, setFRole] = useState("");
  const [fAgency, setFAgency] = useState("");
  const [fStatus, setFStatus] = useState("");

  const [selected, setSelected] = useState<UserRow | null>(null);
  const [draft, setDraft] = useState<typeof EMPTY_FORM | null>(null);
  const [matrix, setMatrix] = useState<Set<string>>(new Set());
  const [matrixRoleId, setMatrixRoleId] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [createForm, setCreateForm] = useState(EMPTY_FORM);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const inputStyle: CSSProperties = {
    width: "100%", padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)",
    background: "var(--surface)", font: "inherit", fontSize: 13, color: "var(--ink)",
  };
  const selectStyle: CSSProperties = { ...inputStyle, width: "auto", minWidth: 140 };

  // ── Filtres ──────────────────────────────────────────────────────────────

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return users.filter((u) => {
      if (q && !(`${u.name} ${u.email}`.toLowerCase().includes(q))) return false;
      if (fRole && u.roleId !== fRole) return false;
      if (fAgency && !u.agencies.some((a) => a.id === fAgency)) return false;
      if (fStatus === "active" && !u.isActive) return false;
      if (fStatus === "disabled" && u.isActive) return false;
      return true;
    });
  }, [users, query, fRole, fAgency, fStatus]);

  // ── Sheet : ouverture / chargement de la matrice ─────────────────────────

  function openUser(u: UserRow) {
    setSelected(u);
    setDraft({
      name: u.name, email: u.email, password: "",
      roleId: u.roleId, agencyIds: u.agencies.map((a) => a.id),
    });
    setNewPassword("");
    setError(null); setNotice(null);
    loadMatrix(u.roleId);
  }

  function loadMatrix(roleId: string) {
    setMatrixRoleId(roleId);
    const role = roles.find((r) => r.id === roleId);
    const shown = new Set<string>();
    for (const m of MODULES) for (const a of ACTIONS) shown.add(`${m}:${a.key}`);
    setMatrix(new Set((role?.grants ?? []).filter((g) => shown.has(g))));
  }

  const matrixRole = roles.find((r) => r.id === matrixRoleId) ?? null;
  const matrixEditable = props.canEdit && matrixRole && !matrixRole.locked;

  function toggleCell(module: string, action: string) {
    if (!matrixEditable) return;
    setMatrix((prev) => {
      const next = new Set(prev);
      const key = `${module}:${action}`;
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }

  // ── Actions ──────────────────────────────────────────────────────────────

  function saveSelected() {
    if (!selected || !draft) return;
    setError(null); setNotice(null);
    startTransition(async () => {
      const res = await saveUserAction({
        id: selected.id, name: draft.name, email: draft.email,
        password: draft.password || undefined, roleId: draft.roleId,
        agencyIds: draft.agencyIds,
      });
      if (!res.ok) { setError(res.error ?? "Erreur."); return; }

      // Sauvegarde des droits du profil si la matrice a changé
      if (matrixRole && matrixRoleId === draft.roleId) {
        const toggles: { module: string; action: string; granted: boolean }[] = [];
        for (const m of MODULES) {
          for (const a of ACTIONS) {
            const key = `${m}:${a.key}`;
            const was = matrixRole.grants.includes(key);
            const now = matrix.has(key);
            if (was !== now) toggles.push({ module: m, action: a.key, granted: now });
          }
        }
        if (toggles.length) {
          const mres = await toggleRoleGrantsAction(matrixRole.id, toggles);
          if (!mres.ok) { setError(`Utilisateur enregistré, mais droits non mis à jour : ${mres.error}`); router.refresh(); return; }
        }
      }
      setNotice("Enregistré.");
      router.refresh();
      setSelected(null); setDraft(null);
    });
  }

  function submitReset() {
    if (!selected || newPassword.length < 8) return;
    setError(null); setNotice(null);
    startTransition(async () => {
      const res = await resetPasswordAction(selected.id, newPassword);
      if (res.ok) { setNewPassword(""); setNotice("Mot de passe réinitialisé."); }
      else setError(res.error ?? "Erreur.");
    });
  }

  function toggleStatus(u: UserRow) {
    setError(null); setNotice(null);
    startTransition(async () => {
      const res = await toggleUserAction(u.id, !u.isActive);
      if (!res.ok) setError(res.error ?? "Erreur.");
      router.refresh();
    });
  }

  function toggleAgency(id: string) {
    setDraft((d) => d && ({
      ...d,
      agencyIds: d.agencyIds.includes(id) ? d.agencyIds.filter((x) => x !== id) : [...d.agencyIds, id],
    }));
  }

  function exportCsv() {
    const header = ["Nom", "Identifiant de connexion", "Profil", "Périmètre", "Agences", "Dernière connexion", "Statut"];
    const rows = filtered.map((u) => [
      u.name, u.email, u.roleName, SCOPE_LABEL[u.roleScope] ?? u.roleScope,
      u.agencies.map((a) => a.code).join(" ") || "—",
      u.lastLoginAt ?? "jamais", u.isActive ? "Actif" : "Désactivé",
    ]);
    const csv = [header, ...rows].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(";")).join("\r\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `utilisateurs-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function submitCreate() {
    setError(null);
    startTransition(async () => {
      const res = await saveUserAction({
        name: createForm.name, email: createForm.email,
        password: createForm.password, roleId: createForm.roleId,
        agencyIds: createForm.agencyIds,
      });
      if (res.ok) { setShowCreate(false); setCreateForm(EMPTY_FORM); router.refresh(); }
      else setError(res.error ?? "Erreur.");
    });
  }

  // ── Rendu ────────────────────────────────────────────────────────────────

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {/* KPIs */}
      <section className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
        {[
          { label: "Utilisateurs actifs", value: props.kpis.active, tone: "#12B886", icon: UserCog },
          { label: "Comptes désactivés", value: props.kpis.disabled, tone: "#E5484D", icon: Power },
          { label: "Connexions aujourd'hui", value: props.kpis.loginsToday, tone: "#4F46E5", icon: ShieldCheck },
          { label: "Dernière sauvegarde", value: "Non planifiée", tone: "#F59F00", icon: Download },
        ].map((k) => (
          <article className="card" key={k.label} style={{ padding: "16px 18px" }}>
            <small style={{ color: "var(--muted)", fontSize: 11.5 }}>{k.label}</small>
            <div className="num" style={{ fontSize: 22, fontWeight: 700, marginTop: 4, color: k.tone }}>{k.value}</div>
          </article>
        ))}
      </section>

      {/* Tableau */}
      <article className="card">
        <header className="card-head">
          <div>
            <h2>Utilisateurs et droits</h2>
            <p>{filtered.length} compte(s) — cliquez sur une ligne pour gérer le profil et les droits.</p>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn btn-secondary btn-sm" onClick={exportCsv}><Download size={14} /> Exporter</button>
            {props.canEdit && (
              <button className="btn btn-primary btn-sm" onClick={() => { setShowCreate(true); setCreateForm({ ...EMPTY_FORM, roleId: roles[0]?.id ?? "" }); setError(null); }}>
                <Plus size={14} /> Nouvel utilisateur
              </button>
            )}
          </div>
        </header>

        {/* Filtres */}
        <div style={{ display: "flex", gap: 10, padding: "0 16px 12px", flexWrap: "wrap", alignItems: "center" }}>
          <div style={{ position: "relative", flex: "1 1 220px", maxWidth: 340 }}>
            <Search size={14} style={{ position: "absolute", left: 11, top: "50%", transform: "translateY(-50%)", color: "var(--faint)" }} />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Rechercher nom, pseudo…"
              style={{ ...inputStyle, paddingLeft: 32 }} />
          </div>
          <select value={fRole} onChange={(e) => setFRole(e.target.value)} style={selectStyle}>
            <option value="">Tous les profils</option>
            {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
          <select value={fAgency} onChange={(e) => setFAgency(e.target.value)} style={selectStyle}>
            <option value="">Toutes les agences</option>
            {agencies.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
          </select>
          <select value={fStatus} onChange={(e) => setFStatus(e.target.value)} style={selectStyle}>
            <option value="">Tous les statuts</option>
            <option value="active">Actifs</option>
            <option value="disabled">Désactivés</option>
          </select>
        </div>

        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr><th>Utilisateur</th><th>Profil</th><th>Agence(s)</th><th>Dernière connexion</th><th>Statut</th><th /></tr>
            </thead>
            <tbody>
              {filtered.map((u) => (
                <tr key={u.id} onClick={() => openUser(u)} style={{ cursor: "pointer", opacity: u.isActive ? 1 : 0.55 }}>
                  <td>
                    <div className="cell-strong">{u.name}</div>
                    <div className="cell-muted" style={{ fontSize: 11 }}>{u.email}</div>
                  </td>
                  <td>
                    <span className="pill blue"><i />{u.roleName}</span>
                    <span className="cell-muted" style={{ fontSize: 10.5, marginLeft: 6 }}>{SCOPE_LABEL[u.roleScope]}</span>
                  </td>
                  <td className="cell-muted">{u.agencies.length ? u.agencies.map((a) => a.code).join(", ") : "—"}</td>
                  <td className="cell-muted num">{u.lastLoginAt ?? "jamais"}</td>
                  <td><span className={`pill ${u.isActive ? "green" : "red"}`}><i />{u.isActive ? "Actif" : "Désactivé"}</span></td>
                  <td style={{ textAlign: "right" }} onClick={(e) => e.stopPropagation()}>
                    {(props.canEdit || props.canDelete) && u.id !== props.currentUserId && (
                      <button className="icon-btn" title={u.isActive ? "Désactiver" : "Réactiver"} disabled={pending}
                        onClick={() => toggleStatus(u)} style={{ color: u.isActive ? "var(--red)" : "var(--green)" }}>
                        <Power size={14} />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr><td colSpan={6} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>Aucun utilisateur ne correspond aux filtres.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </article>

      {/* Actions sensibles */}
      <article className="card">
        <header className="card-head">
          <div><h2>Dernières actions sensibles</h2><p>Créations, modifications, suspensions et échecs de connexion.</p></div>
        </header>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Utilisateur</th><th>Action</th><th>Détail</th><th>Agence</th><th>Date</th></tr></thead>
            <tbody>
              {props.sensitive.map((s) => (
                <tr key={s.id}>
                  <td className="cell-strong" style={{ fontSize: 12.5 }}>{s.user}</td>
                  <td><span className={`pill ${s.action === "login_failed" || s.action === "delete" || s.action === "suspend" ? "red" : "gray"}`}><i />{ACTION_LABEL[s.action] ?? s.action}</span></td>
                  <td className="cell-muted" style={{ fontSize: 12 }}>{s.detail}</td>
                  <td className="cell-muted">{s.agency}</td>
                  <td className="cell-muted num" style={{ fontSize: 12 }}>{s.at}</td>
                </tr>
              ))}
              {props.sensitive.length === 0 && <tr><td colSpan={5} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucune action sensible enregistrée.</td></tr>}
            </tbody>
          </table>
        </div>
      </article>

      {/* ── Sheet utilisateur ─────────────────────────────────────────── */}
      {selected && draft && (
        <>
          <div className="sheet-backdrop" onClick={() => { setSelected(null); setDraft(null); }} />
          <aside className="sheet-panel">
            <header className="sheet-head">
              <div>
                <h3>{selected.name}</h3>
                <p>{selected.email} · {selected.isActive ? "Compte actif" : "Compte désactivé"}</p>
              </div>
              <button className="icon-btn" onClick={() => { setSelected(null); setDraft(null); }} aria-label="Fermer"><X size={16} /></button>
            </header>

            <div className="sheet-body">
              {error && <p className="form-error">{error}</p>}
              {notice && <p style={{ padding: "9px 12px", borderRadius: 8, background: "var(--green-soft, #ecfdf5)", color: "var(--green)", fontSize: 12.5, fontWeight: 600 }}>{notice}</p>}

              <div className="form-grid-2" style={{ marginBottom: 16 }}>
                <label className="field"><span>Nom complet</span>
                  <input style={inputStyle} value={draft.name} disabled={!props.canEdit} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
                </label>
                <label className="field"><span>Identifiant de connexion</span>
                  <input style={inputStyle} type="text" autoCapitalize="none" value={draft.email} disabled={!props.canEdit} onChange={(e) => setDraft({ ...draft, email: e.target.value })} />
                </label>
                <label className="field"><span>Profil</span>
                  <select style={inputStyle} value={draft.roleId} disabled={!props.canEdit}
                    onChange={(e) => { setDraft({ ...draft, roleId: e.target.value }); loadMatrix(e.target.value); }}>
                    {roles.map((r) => <option key={r.id} value={r.id}>{r.name} — {SCOPE_LABEL[r.scope]}</option>)}
                  </select>
                </label>
                <label className="field"><span>Dernière connexion</span>
                  <input style={{ ...inputStyle, background: "var(--canvas)", color: "var(--muted)" }} value={selected.lastLoginAt ?? "jamais"} disabled readOnly />
                </label>
              </div>

              <div className="field" style={{ marginBottom: 16 }}>
                <span style={{ fontSize: 11.5, fontWeight: 650, color: "var(--ink-3)" }}>Périmètre d&apos;agences</span>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
                  {agencies.map((a) => {
                    const on = draft.agencyIds.includes(a.id);
                    return (
                      <button key={a.id} type="button" disabled={!props.canEdit} onClick={() => toggleAgency(a.id)}
                        style={{ padding: "7px 12px", borderRadius: 999, fontSize: 12, fontWeight: 650, cursor: props.canEdit ? "pointer" : "default",
                          border: `1px solid ${on ? "var(--accent)" : "var(--line)"}`,
                          background: on ? "var(--accent-soft)" : "var(--surface)",
                          color: on ? "var(--accent-strong)" : "var(--ink-3)" }}>
                        {a.code}
                      </button>
                    );
                  })}
                </div>
                <small style={{ color: "var(--faint)", fontSize: 11, marginTop: 6, display: "block" }}>
                  Profil « consolidé » sans site coché = toutes les agences. Profil « agence » = cantonné à ses sites.
                </small>
              </div>

              {/* Matrice des droits du profil */}
              <div className="field" style={{ marginBottom: 16 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                  <span style={{ fontSize: 11.5, fontWeight: 650, color: "var(--ink-3)" }}>
                    Droits du profil « {matrixRole?.name ?? "…"} »
                  </span>
                  {matrixRole && <small style={{ color: "var(--faint)", fontSize: 10.5 }}>{matrixRole.users} utilisateur(s) concerné(s)</small>}
                </div>
                <div style={{ overflowX: "auto", marginTop: 8, border: "1px solid var(--line)", borderRadius: 10 }}>
                  <table className="perm-matrix">
                    <thead>
                      <tr>
                        <th style={{ textAlign: "left" }}>Module</th>
                        {ACTIONS.map((a) => <th key={a.key}>{a.label}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {MODULES.map((m) => (
                        <tr key={m}>
                          <td className="cell-strong" style={{ fontSize: 12 }}>{MODULE_LABEL[m]}</td>
                          {ACTIONS.map((a) => {
                            const on = matrix.has(`${m}:${a.key}`);
                            return (
                              <td key={a.key}>
                                <input type="checkbox" className="perm-check" checked={on}
                                  disabled={!matrixEditable} onChange={() => toggleCell(m, a.key)} />
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <small style={{ color: "var(--faint)", fontSize: 11, marginTop: 6, display: "block" }}>
                  {matrixRole?.locked
                    ? "Le profil Administrateur conserve tous les droits."
                    : "Ces droits s'appliquent à tous les utilisateurs du profil — pas seulement à ce compte."}
                </small>
              </div>

              {/* Réinitialisation mot de passe */}
              <div className="field">
                <span style={{ fontSize: 11.5, fontWeight: 650, color: "var(--ink-3)" }}>Réinitialiser le mot de passe</span>
                <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                  <PasswordInput style={inputStyle} autoComplete="new-password" placeholder="Nouveau mot de passe (8 min.)"
                    value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
                  <button className="btn btn-secondary btn-sm" onClick={submitReset}
                    disabled={pending || newPassword.length < 8 || !props.canEdit}>
                    <KeyRound size={13} /> Réinitialiser
                  </button>
                </div>
              </div>
            </div>

            <footer className="sheet-foot">
              <button className="btn btn-secondary btn-sm"
                onClick={() => toggleStatus(selected)}
                disabled={pending || selected.id === props.currentUserId || (!props.canEdit && !props.canDelete)}
                style={{ color: selected.isActive ? "var(--red)" : "var(--green)" }}>
                <Power size={14} /> {selected.isActive ? "Désactiver le compte" : "Réactiver le compte"}
              </button>
              <div style={{ display: "flex", gap: 8 }}>
                <button className="btn btn-secondary" onClick={() => { setSelected(null); setDraft(null); }}>Fermer</button>
                {props.canEdit && <button className="btn btn-primary" onClick={saveSelected} disabled={pending}>{pending ? <><Spinner size={13} /> Enregistrement…</> : "Enregistrer"}</button>}
              </div>
            </footer>
          </aside>
        </>
      )}

      {/* ── Modal nouvel utilisateur ──────────────────────────────────── */}
      {showCreate && (
        <div className="modal-backdrop" onClick={() => setShowCreate(false)}>
          <div className="modal-card" style={{ maxWidth: 620 }} onClick={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div><h3>Nouvel utilisateur</h3><p>Compte de connexion et périmètre d&apos;accès.</p></div>
              <button className="icon-btn" onClick={() => setShowCreate(false)} aria-label="Fermer"><X size={16} /></button>
            </header>
            <div className="modal-body">
              <div className="form-grid-2">
                <label className="field"><span>Nom complet</span>
                  <input style={inputStyle} value={createForm.name} onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })} />
                </label>
                <label className="field"><span>Pseudo de connexion</span>
                  <input style={inputStyle} type="text" autoCapitalize="none" placeholder="ex. jean.mbemba" value={createForm.email} onChange={(e) => setCreateForm({ ...createForm, email: e.target.value })} />
                  <small className="cell-muted">Utilisez un pseudo sans adresse e-mail.</small>
                </label>
                <label className="field"><span>Profil de droits</span>
                  <select style={inputStyle} value={createForm.roleId} onChange={(e) => setCreateForm({ ...createForm, roleId: e.target.value })}>
                    {roles.map((r) => <option key={r.id} value={r.id}>{r.name} ({SCOPE_LABEL[r.scope]})</option>)}
                  </select>
                </label>
                <label className="field"><span>Mot de passe</span>
                  <PasswordInput style={inputStyle} autoComplete="new-password" value={createForm.password} onChange={(e) => setCreateForm({ ...createForm, password: e.target.value })} placeholder="8 caractères min." />
                </label>
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <span style={{ fontSize: 11.5, fontWeight: 650, color: "var(--ink-3)" }}>Agences autorisées</span>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
                  {agencies.map((a) => {
                    const on = createForm.agencyIds.includes(a.id);
                    return (
                      <button key={a.id} type="button" onClick={() => setCreateForm((f) => ({ ...f, agencyIds: on ? f.agencyIds.filter((x) => x !== a.id) : [...f.agencyIds, a.id] }))}
                        style={{ padding: "7px 12px", borderRadius: 999, fontSize: 12, fontWeight: 650, cursor: "pointer",
                          border: `1px solid ${on ? "var(--accent)" : "var(--line)"}`,
                          background: on ? "var(--accent-soft)" : "var(--surface)",
                          color: on ? "var(--accent-strong)" : "var(--ink-3)" }}>
                        {a.code} — {a.name}
                      </button>
                    );
                  })}
                </div>
              </div>
              {error && <p className="form-error">{error}</p>}
            </div>
            <footer className="modal-foot">
              <button className="btn btn-secondary" onClick={() => setShowCreate(false)}>Annuler</button>
              <button className="btn btn-primary" onClick={submitCreate} disabled={pending || !createForm.name || !createForm.email || createForm.password.length < 8}>
                {pending ? <><Spinner size={13} /> Création…</> : "Créer le compte"}
              </button>
            </footer>
          </div>
        </div>
      )}
    </div>
  );
}
