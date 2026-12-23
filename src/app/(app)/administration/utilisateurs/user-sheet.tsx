"use client";

import { askConfirm } from "@/lib/dialogs";
import { PasswordInput } from "@/components/password-input";
import { useState, useTransition, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import { Dices, KeyRound, Power, Trash2, X } from "lucide-react";
import { deleteUserAction, saveUserAction, toggleUserAction } from "../actions";
import { generateTempPassword } from "@/lib/permissions";
import { ProfilePicker } from "./profile-picker";
import type { AccessDraft, AdminPerms, AgencyOption, RoleRow, UserRow } from "./types";
import { Spinner } from "@/components/spinner";

const inputStyle: CSSProperties = {
  width: "100%", padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)",
  background: "var(--surface)", font: "inherit", fontSize: 13, color: "var(--ink)",
};

function draftFromUser(u: UserRow | null, presetRoleId: string): AccessDraft {
  if (!u) {
    return { roleId: presetRoleId, agencyIds: [], agencyRoles: {}, overrides: [], specialRights: [] };
  }
  return {
    roleId: u.roleId,
    agencyIds: u.agencies.map((a) => a.id),
    agencyRoles: Object.fromEntries(u.agencies.filter((a) => a.roleId).map((a) => [a.id, a.roleId!])),
    overrides: u.overrides.map((o) => ({ ...o })),
    specialRights: u.specialRights.filter((s) => s.agencyId === "").map((s) => ({ ...s })),
  };
}

/**
 * Fiche utilisateur (panneau latéral) : informations générales, rattachements
 * multi-agences avec profils spécifiques et surcharges, mot de passe, statut.
 * `user = null` → mode création.
 */
export function UserSheet({
  user,
  roles,
  agencies,
  perms,
  currentUserId,
  presetRoleId = "",
  onClose,
  onChanged,
}: {
  user: UserRow | null;
  roles: RoleRow[];
  agencies: AgencyOption[];
  perms: AdminPerms;
  currentUserId: string;
  /** Poste présélectionné à la création. */
  presetRoleId?: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const router = useRouter();
  const isNew = user === null;
  const canEdit = isNew ? perms.canCreate : perms.canEdit;
  const canDelete = !isNew && perms.canDelete;

  const [name, setName] = useState(user?.name ?? "");
  const [email, setEmail] = useState(user?.email ?? "");
  const [password, setPassword] = useState("");
  const [draft, setDraft] = useState<AccessDraft>(() => draftFromUser(user, presetRoleId));
  const [hoursStart, setHoursStart] = useState(user?.allowedHoursStart ?? "");
  const [hoursEnd, setHoursEnd] = useState(user?.allowedHoursEnd ?? "");
  const [ips, setIps] = useState((user?.allowedIps ?? []).join(", "));
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const isSelf = user?.id === currentUserId;

  function submit() {
    setError(null); setNotice(null);
    startTransition(async () => {
      const res = await saveUserAction({
        id: user?.id,
        name, email,
        password: password || undefined,
        roleId: draft.roleId,
        agencyIds: draft.agencyIds,
        agencyRoles: draft.agencyRoles,
        overrides: draft.overrides,
        specialRights: draft.specialRights.map((s) => ({ ...s, agencyId: s.agencyId || "" })),
        allowedHoursStart: hoursStart || null,
        allowedHoursEnd: hoursEnd || null,
        allowedIps: ips.split(",").map((s) => s.trim()).filter(Boolean),
      });
      if (!res.ok) { setError(res.error ?? "Erreur."); return; }
      setNotice(isNew ? "Compte créé. Communiquez-lui son mot de passe temporaire." : "Enregistré.");
      onChanged();
      router.refresh();
      if (isNew) { setName(""); setEmail(""); setPassword(""); setDraft(draftFromUser(null, presetRoleId)); }
    });
  }

  async function toggleStatus() {
    if (!user) return;
    const action = user.isActive ? "désactiver" : "réactiver";
    if (!await askConfirm(`Confirmer : ${action} le compte de ${user.name} (${user.email}) ?`)) return;
    setError(null);
    startTransition(async () => {
      const res = await toggleUserAction(user.id, !user.isActive);
      if (!res.ok) setError(res.error ?? "Erreur.");
      else { setNotice(user.isActive ? "Compte désactivé." : "Compte réactivé."); onChanged(); router.refresh(); }
    });
  }

  async function removeUser() {
    if (!user) return;
    if (!await askConfirm(`Supprimer DÉFINITIVEMENT l'employé ${user.name} (${user.email}) ?\n\nCette action est irréversible.`)) return;
    setError(null);
    startTransition(async () => {
      const res = await deleteUserAction(user.id);
      if (!res.ok) setError(res.error ?? "Erreur.");
      else { onChanged(); onClose(); router.refresh(); }
    });
  }

  const selectedRole = roles.find((r) => r.id === draft.roleId);
  const needsAgency = !!selectedRole && selectedRole.scope !== "COMPANY";
  const missingAgency = needsAgency && draft.agencyIds.length === 0;
  const customized = draft.overrides.length > 0 || draft.specialRights.length > 0 || Object.values(draft.agencyRoles).some(Boolean);

  function toggleAgency(id: string) {
    const agencyIds = draft.agencyIds.includes(id) ? draft.agencyIds.filter((x) => x !== id) : [...draft.agencyIds, id];
    const agencyRoles = Object.fromEntries(Object.entries(draft.agencyRoles).filter(([k]) => agencyIds.includes(k)));
    setDraft({ ...draft, agencyIds, agencyRoles, overrides: draft.overrides.filter((o) => o.agencyId === "" || agencyIds.includes(o.agencyId)) });
  }
  const canSave = canEdit && !missingAgency && !!name.trim() && !!email.trim() && !!draft.roleId
    && (isNew ? password.length >= 8 : true);

  return (
    <>
      <div className="sheet-backdrop" onClick={onClose} />
      <aside className="sheet-panel">
        <header className="sheet-head">
          <div>
            <h3>{isNew ? "Nouvel utilisateur" : user!.name}</h3>
            <p>
              {isNew ? "Compte de connexion et périmètre d'accès." : `${user!.email} · ${user!.isActive ? "Compte actif" : "Compte désactivé"}`}
              {user?.mustChangePassword && " · mot de passe à changer"}
            </p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Fermer"><X size={16} /></button>
        </header>

        <div className="sheet-body">
          {error && <p className="form-error">{error}</p>}
          {notice && <p style={{ padding: "9px 12px", borderRadius: 8, background: "var(--green-soft, #ecfdf5)", color: "var(--green)", fontSize: 12.5, fontWeight: 600 }}>{notice}</p>}

          <div className="form-grid-2" style={{ marginBottom: 12 }}>
            <label className="field"><span>Nom complet</span>
              <input style={inputStyle} value={name} disabled={!canEdit} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="field"><span>{isNew ? "Pseudo de connexion" : "Identifiant de connexion"}</span>
              <input style={inputStyle} type="text" autoCapitalize="none" placeholder={isNew ? "ex. jean.mbemba" : ""} value={email} disabled={!canEdit} onChange={(e) => setEmail(e.target.value)} />
            </label>
            <label className="field"><span>{isNew ? "Mot de passe temporaire" : "Nouveau mot de passe"}</span>
              <div style={{ display: "flex", gap: 6 }}>
                <PasswordInput style={inputStyle} autoComplete="new-password"
                  placeholder={isNew ? "8 caractères min." : "Laisser vide pour ne pas changer"}
                  value={password} onChange={(e) => setPassword(e.target.value)} />
                {canEdit && (
                  <button type="button" className="btn btn-secondary btn-sm" title="Générer un mot de passe temporaire"
                    onClick={() => setPassword(generateTempPassword())}>
                    <Dices size={14} />
                  </button>
                )}
              </div>
            </label>
          </div>
          <p style={{ margin: "-4px 0 14px", color: "var(--faint)", fontSize: 11 }}>
            <KeyRound size={11} style={{ verticalAlign: -1 }} /> Le mot de passe devra être changé à la prochaine connexion.
          </p>
          {isNew && <p className="cell-muted" style={{ margin: "-8px 0 14px", fontSize: 11 }}>Le pseudo ne doit pas être une adresse e-mail.</p>}

          {/* Poste : les fonctionnalités en découlent */}
          <div style={{ marginBottom: 16 }}>
            <ProfilePicker roles={roles} value={draft.roleId} disabled={!canEdit}
              onChange={(roleId) => {
                const r = roles.find((x) => x.id === roleId);
                // Changer de poste remet exactement les droits du nouveau poste.
                setDraft({ roleId, agencyIds: r?.scope === "COMPANY" ? [] : draft.agencyIds, agencyRoles: {}, overrides: [], specialRights: [] });
              }} />
            {customized && (
              <p style={{ margin: "8px 0 0", fontSize: 12, color: "var(--ink-3)" }}>
                Ce compte a des droits ajustés à la main, différents de son poste.{" "}
                {canEdit && (
                  <button type="button" className="btn btn-secondary btn-sm"
                    onClick={() => setDraft({ ...draft, agencyRoles: {}, overrides: [], specialRights: [] })}>
                    Revenir aux droits du poste
                  </button>
                )}
              </p>
            )}
          </div>

          {needsAgency && (
            <div style={{ marginBottom: 16 }}>
              <div style={{ fontSize: 11.5, fontWeight: 650, color: "var(--ink-3)", marginBottom: 6 }}>Agence</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {agencies.map((a) => {
                  const on = draft.agencyIds.includes(a.id);
                  return (
                    <button key={a.id} type="button" disabled={!canEdit} aria-pressed={on} onClick={() => toggleAgency(a.id)}
                      className={`btn btn-sm ${on ? "btn-primary" : "btn-secondary"}`}>
                      {a.code} — {a.name}
                    </button>
                  );
                })}
              </div>
              {missingAgency && <p className="form-error" style={{ marginTop: 8 }}>Choisissez au moins une agence.</p>}
            </div>
          )}

          <details>
            <summary style={{ cursor: "pointer", fontSize: 12, color: "var(--faint)" }}>Restrictions de connexion (facultatif)</summary>
            <div className="form-grid-2" style={{ marginTop: 8 }}>
              <label className="field"><span>Heure min. (HH:MM)</span>
                <input style={inputStyle} placeholder="08:00" value={hoursStart} disabled={!canEdit} onChange={(e) => setHoursStart(e.target.value)} /></label>
              <label className="field"><span>Heure max. (HH:MM)</span>
                <input style={inputStyle} placeholder="19:00" value={hoursEnd} disabled={!canEdit} onChange={(e) => setHoursEnd(e.target.value)} /></label>
            </div>
            <label className="field" style={{ marginTop: 8 }}><span>Adresses IP autorisées</span>
              <input style={inputStyle} placeholder="192.168.1.10, 10.0.0.* — vide = toutes" value={ips} disabled={!canEdit} onChange={(e) => setIps(e.target.value)} /></label>
          </details>
        </div>

        <footer className="sheet-foot">
          {!isNew && user && (canEdit || canDelete) && !isSelf && (
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <button className="btn btn-secondary btn-sm"
                onClick={toggleStatus}
                disabled={pending}
                style={{ color: user.isActive ? "var(--amber, #b45309)" : "var(--green)" }}>
                {pending ? <Spinner size={13} /> : <Power size={14} />} {user.isActive ? "Suspendre" : "Réactiver"}
              </button>
              {canDelete && (
                <button className="btn btn-danger btn-sm"
                  onClick={removeUser}
                  disabled={pending}>
                  {pending ? <Spinner size={13} /> : <Trash2 size={14} />} Supprimer
                </button>
              )}
            </div>
          )}
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn btn-secondary" onClick={onClose}>Fermer</button>
            {canEdit && (
              <button className="btn btn-primary" onClick={submit} disabled={pending || !canSave}>
                {pending ? <><Spinner size={13} /> Enregistrement…</> : isNew ? "Créer le compte" : "Enregistrer"}
              </button>
            )}
          </div>
        </footer>
      </aside>
    </>
  );
}
