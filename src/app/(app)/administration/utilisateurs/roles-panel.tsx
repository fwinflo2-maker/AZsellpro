"use client";

import { askConfirm, askText } from "@/lib/dialogs";
import { useState, useTransition, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import { Copy, Pencil, Plus, Trash2, X } from "lucide-react";
import { deleteRoleAction, duplicateRoleAction, saveRoleAction, saveRolePermissionsAction, saveRoleSpecialRightsAction } from "../actions";
import { PermissionMatrix } from "./permission-matrix";
import { RoleSpecialRightsEditor, type RoleSpecialRightRow } from "./special-rights-editor";
import { SCOPE_LABEL } from "./labels";
import type { AdminPerms, RoleRow } from "./types";
import { Spinner } from "@/components/spinner";

const inputStyle: CSSProperties = {
  width: "100%", padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)",
  background: "var(--surface)", font: "inherit", fontSize: 13, color: "var(--ink)",
};

/**
 * Onglet « Profils » : liste des profils avec nombre d'utilisateurs,
 * création, duplication, édition (matrice) et suppression sécurisée.
 */
export function RolesPanel({ roles, perms }: { roles: RoleRow[]; perms: AdminPerms }) {
  const router = useRouter();
  const [editing, setEditing] = useState<RoleRow | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  async function duplicate(r: RoleRow) {
    const name = await askText(`Nom du nouveau profil (copie de « ${r.name} ») :`, `${r.name} (copie)`);
    if (name === null) return;
    setError(null);
    startTransition(async () => {
      const res = await duplicateRoleAction(r.id, name);
      if (!res.ok) setError(res.error ?? "Erreur.");
      router.refresh();
    });
  }

  async function remove(r: RoleRow) {
    const used = r.users + r.agencyAssignments;
    const msg = used > 0
      ? `« ${r.name} » est encore utilisé (${used} rattachement(s)). Supprimer quand même ?`
      : `Supprimer définitivement le profil « ${r.name} » ?`;
    if (!await askConfirm(msg)) return;
    setError(null);
    startTransition(async () => {
      const res = await deleteRoleAction(r.id);
      if (!res.ok) setError(res.error ?? "Erreur.");
      router.refresh();
    });
  }

  return (
    <article className="card">
      <header className="card-head">
        <div>
          <h2>Profils et droits</h2>
          <p>Profils système non modifiables — dupliquez-les pour créer une variante. {roles.length} profil(s).</p>
        </div>
        {(perms.canCreate || perms.canEdit) && (
          <button className="btn btn-primary btn-sm" onClick={() => setEditing("new")}>
            <Plus size={14} /> Nouveau profil
          </button>
        )}
      </header>

      {error && <p className="form-error" style={{ margin: "0 16px 10px" }}>{error}</p>}

      <div className="table-wrap">
        <table className="tbl">
          <thead>
            <tr><th>Profil</th><th>Périmètre</th><th className="num">Utilisateurs</th><th className="num">Rattachements</th><th>Type</th><th /></tr>
          </thead>
          <tbody>
            {roles.map((r) => (
              <tr key={r.id}>
                <td>
                  <div className="cell-strong">{r.name}</div>
                  {r.description && <div className="cell-muted" style={{ fontSize: 11 }}>{r.description}</div>}
                </td>
                <td><span className="pill blue"><i />{SCOPE_LABEL[r.scope] ?? r.scope}</span></td>
                <td className="num">{r.users}</td>
                <td className="num">{r.agencyAssignments}</td>
                <td>{r.isSystem ? <span className="pill gray"><i />Système</span> : <span className="pill teal"><i />Personnalisé</span>}</td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  <button className="icon-btn" title="Dupliquer" disabled={pending || !perms.canCreate} onClick={() => duplicate(r)}>
                    <Copy size={14} />
                  </button>
                  {(perms.canEdit || perms.canDelete) && (
                    <>
                      <button className="icon-btn" title={r.isSystem ? "Profil système — dupliquez pour modifier" : "Modifier"}
                        disabled={pending} onClick={() => setEditing(r)}>
                        <Pencil size={14} />
                      </button>
                      {!r.isSystem && perms.canDelete && (
                        <button className="icon-btn" title="Supprimer" disabled={pending}
                          onClick={() => remove(r)} style={{ color: "var(--red)" }}>
                          <Trash2 size={14} />
                        </button>
                      )}
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing && (
        <RoleEditor
          role={editing === "new" ? null : editing}
          perms={perms}
          onClose={() => setEditing(null)}
        />
      )}
    </article>
  );
}

/** Éditeur de profil : métadonnées + matrice des droits. */
function RoleEditor({ role, perms, onClose }: {
  role: RoleRow | null;
  perms: AdminPerms;
  onClose: () => void;
}) {
  const router = useRouter();
  const isSystem = role?.isSystem ?? false;
  const canEditMeta = !isSystem && (perms.canCreate || perms.canEdit);

  const [name, setName] = useState(role?.name ?? "");
  const [description, setDescription] = useState(role?.description ?? "");
  const [scope, setScope] = useState<"COMPANY" | "AGENCY">((role?.scope as "COMPANY" | "AGENCY") ?? "AGENCY");
  const [grants, setGrants] = useState<Set<string>>(() => new Set(role?.grants ?? []));
  const [specialRights, setSpecialRights] = useState<RoleSpecialRightRow[]>(
    () => (role?.specialRights ?? []).filter((s) => s.agencyId === "").map((s) => ({ code: s.code, numericLimit: s.numericLimit })),
  );
  const [dirtyGrants, setDirtyGrants] = useState(false);
  const [dirtySpecial, setDirtySpecial] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();

  function toggle(module: string, action: string) {
    const key = `${module}:${action}`;
    setGrants((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
    setDirtyGrants(true);
    setSaved(false);
  }

  function save() {
    setError(null); setSaved(false);
    startTransition(async () => {
      let roleId = role?.id;
      if (!roleId) {
        const res = await saveRoleAction({ name, description, scope });
        if (!res.ok || !res.id) { setError(res.error ?? "Erreur."); return; }
        roleId = res.id;
      } else {
        const res = await saveRoleAction({ id: roleId, name, description, scope });
        if (!res.ok) { setError(res.error ?? "Erreur."); return; }
      }
      if (!isSystem && (dirtyGrants || !role)) {
        const list = [...grants].map((k) => {
          const [module, action] = k.split(":");
          return { module, action };
        });
        const res = await saveRolePermissionsAction(roleId, list);
        if (!res.ok) { setError(`Profil enregistré, mais droits non mis à jour : ${res.error}`); router.refresh(); return; }
      }
      if (!isSystem && (dirtySpecial || !role)) {
        const res = await saveRoleSpecialRightsAction(roleId, specialRights.map((s) => ({ agencyId: "", ...s })));
        if (!res.ok) { setError(`Profil enregistré, mais droits spéciaux non mis à jour : ${res.error}`); router.refresh(); return; }
      }
      setSaved(true);
      setDirtyGrants(false);
      setDirtySpecial(false);
      router.refresh();
      setTimeout(onClose, 600);
    });
  }

  const grantsChanged = role ? dirtyGrants : true;
  const canSave = canEditMeta && !!name.trim() && (grantsChanged || !role || !isSystem);

  return (
    <>
      <div className="sheet-backdrop" onClick={onClose} />
      <aside className="sheet-panel" style={{ maxWidth: 860 }}>
        <header className="sheet-head">
          <div>
            <h3>{role ? `Profil « ${role.name} »` : "Nouveau profil"}</h3>
            <p>{isSystem ? "Profil système — lecture seule, dupliquez pour modifier." : "Personnalisé — droits modifiables."}</p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Fermer"><X size={16} /></button>
        </header>

        <div className="sheet-body">
          {error && <p className="form-error">{error}</p>}
          {saved && <p style={{ padding: "9px 12px", borderRadius: 8, background: "var(--green-soft, #ecfdf5)", color: "var(--green)", fontSize: 12.5, fontWeight: 600 }}>Profil enregistré.</p>}

          <div className="form-grid-2" style={{ marginBottom: 16 }}>
            <label className="field"><span>Nom du profil</span>
              <input style={inputStyle} value={name} disabled={!canEditMeta} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="field"><span>Description</span>
              <input style={inputStyle} value={description} disabled={!canEditMeta} onChange={(e) => setDescription(e.target.value)} placeholder="Ex. : gestion courante d'agence" />
            </label>
            <label className="field"><span>Périmètre</span>
              <select style={inputStyle} value={scope} disabled={!canEditMeta} onChange={(e) => setScope(e.target.value as "COMPANY" | "AGENCY")}>
                <option value="COMPANY">Consolidé — toutes agences</option>
                <option value="AGENCY">Agence — restreint à ses sites</option>
              </select>
            </label>
            <label className="field"><span>Utilisateurs concernés</span>
              <input style={{ ...inputStyle, background: "var(--canvas)", color: "var(--muted)" }}
                value={`${role?.users ?? 0} utilisateur(s) · ${role?.agencyAssignments ?? 0} rattachement(s)`} disabled readOnly />
            </label>
          </div>

          <PermissionMatrix
            grants={grants}
            onToggle={toggle}
            disabled={!canEditMeta || isSystem}
          />
          {isSystem && (
            <small style={{ color: "var(--faint)", fontSize: 11, marginTop: 6, display: "block" }}>
              Les profils système ne sont pas modifiables — utilisez « Dupliquer » pour créer une variante ajustable.
            </small>
          )}

          <div style={{ marginTop: 18 }}>
            <div style={{ fontSize: 11.5, fontWeight: 650, color: "var(--ink-3)", marginBottom: 6 }}>
              Droits spéciaux — habilitations et plafonds
            </div>
            <RoleSpecialRightsEditor
              rights={specialRights}
              onChange={(next) => { setSpecialRights(next); setDirtySpecial(true); }}
              disabled={!canEditMeta || isSystem}
            />
          </div>
        </div>

        <footer className="sheet-foot">
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn btn-secondary" onClick={onClose}>Fermer</button>
            {canEditMeta && (
              <button className="btn btn-primary" onClick={save} disabled={pending || !canSave}>
                {pending ? <><Spinner size={13} /> Enregistrement…</> : "Enregistrer"}
              </button>
            )}
          </div>
        </footer>
      </aside>
    </>
  );
}
