"use client";

import { useState, useTransition } from "react";
import { Save } from "lucide-react";
import { saveRolePermissionsAction, saveRoleSpecialRightsAction } from "../actions";
import { PERMISSION_ACTIONS, PERM_MODULES } from "@/lib/profiles";
import { RoleSpecialRightsEditor, type RoleSpecialRightRow } from "../utilisateurs/special-rights-editor";
import { Spinner } from "@/components/spinner";

const MODULE_LABELS: Record<string, string> = {
  sales: "Ventes",
  purchases: "Achats",
  stock: "Stocks",
  cash: "Caisse",
  bank: "Banque",
  accounting: "Comptabilité",
  pos: "Point de vente",
  tax: "Fiscalité",
  reports: "Rapports",
  administration: "Administration",
  tiers: "Tiers",
  immobilisations: "Immobilisations",
};

const ACTION_LABELS: Record<string, string> = {
  view: "Consulter",
  create: "Créer",
  edit: "Modifier",
  delete: "Supprimer",
  validate: "Valider",
  reject: "Rejeter",
  cancel: "Annuler",
  export: "Exporter",
  print: "Imprimer",
  close: "Clôturer",
  reopen: "Rouvrir",
};

interface RoleRow {
  id: string;
  name: string;
  scope: string;
  isSystem: boolean;
  users: number;
  grants: { module: string; action: string }[];
  specialRights: (RoleSpecialRightRow & { agencyId: string })[];
}

export function PermissionsClient({ roles, canEdit }: { roles: RoleRow[]; canEdit: boolean }) {
  const [roleId, setRoleId] = useState(roles[0]?.id ?? "");
  const role = roles.find((r) => r.id === roleId) ?? roles[0];

  return (
    <section className="card">
      <header className="card-head">
        <div>
          <h2>Permissions par profil</h2>
          <p>Droits granulaires : profil × module × opération. L’admin garde tous les droits.</p>
        </div>
        <select value={role?.id ?? ""} onChange={(e) => setRoleId(e.target.value)}
          style={{ padding: "8px 12px", borderRadius: 9, border: "1px solid var(--line)", font: "inherit", fontSize: 13, fontWeight: 650, color: "var(--ink)", background: "var(--surface)" }}>
          {roles.map((r) => <option key={r.id} value={r.id}>{r.name} — {r.users} utilisateur(s)</option>)}
        </select>
      </header>

      {role && (
        <PermMatrix key={role.id} role={role} canEdit={canEdit} />
      )}
    </section>
  );
}

function PermMatrix({ role, canEdit }: { role: RoleRow; canEdit: boolean }) {
  const locked = !canEdit || role.isSystem;
  const [grants, setGrants] = useState<Set<string>>(
    () => new Set(role.grants.map((g) => `${g.module}:${g.action}`)),
  );
  const [specialRights, setSpecialRights] = useState<RoleSpecialRightRow[]>(
    () => role.specialRights.filter((s) => s.agencyId === "").map((s) => ({ code: s.code, numericLimit: s.numericLimit })),
  );
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();

  function toggle(module: string, action: string) {
    const key = `${module}:${action}`;
    setGrants((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
    setDirty(true);
    setSaved(false);
  }

  function has(module: string, action: string) {
    return grants.has(`${module}:${action}`);
  }

  function save() {
    setError(null);
    startTransition(async () => {
      const list = [...grants].map((k) => {
        const [module, action] = k.split(":");
        return { module, action };
      });
      const res = await saveRolePermissionsAction(role.id, list);
      if (!res.ok) { setError(res.error ?? "Erreur."); return; }
      const res2 = await saveRoleSpecialRightsAction(role.id, specialRights.map((s) => ({ agencyId: "", ...s })));
      if (!res2.ok) { setError(`Droits enregistrés, mais droits spéciaux non mis à jour : ${res2.error}`); return; }
      setDirty(false);
      setSaved(true);
    });
  }

  return (
    <>
      {role.isSystem && (
        <p className="form-error" style={{ margin: "0 16px 10px", background: "var(--accent-soft)", borderColor: "var(--accent-line)", color: "var(--accent-strong)" }}>
          Profil système — non modifiable. Dupliquez-le depuis « Utilisateurs et droits » pour créer une variante.
        </p>
      )}
      {error && <p className="form-error" style={{ margin: "0 16px 10px" }}>{error}</p>}
      {saved && !dirty && <p style={{ margin: "0 16px 10px", color: "var(--green)", fontSize: 12.5, fontWeight: 600 }}>Permissions enregistrées — effet immédiat pour les prochaines requêtes des utilisateurs du profil.</p>}

      <div className="table-wrap">
        <table className="perm-matrix">
          <thead>
            <tr>
              <th>Module</th>
              {PERMISSION_ACTIONS.map((a) => <th key={a}>{ACTION_LABELS[a]}</th>)}
            </tr>
          </thead>
          <tbody>
            {PERM_MODULES.map((m) => (
              <tr key={m}>
                <td>{MODULE_LABELS[m]}</td>
                {PERMISSION_ACTIONS.map((a) => {
                  const checked = locked || has(m, a);
                  return (
                    <td key={a}>
                      <input
                        type="checkbox"
                        className="perm-check"
                        checked={checked}
                        disabled={locked}
                        onChange={() => toggle(m, a)}
                        aria-label={`${MODULE_LABELS[m]} — ${ACTION_LABELS[a]}`}
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div style={{ padding: "0 16px 16px" }}>
        <div style={{ fontSize: 11.5, fontWeight: 650, color: "var(--ink-3)", marginBottom: 6 }}>
          Droits spéciaux — habilitations et plafonds
        </div>
        <RoleSpecialRightsEditor
          rights={specialRights}
          onChange={(next) => { setSpecialRights(next); setDirty(true); setSaved(false); }}
          disabled={locked}
        />
      </div>

      <div className="tbl-foot" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span>{role.name} · {role.scope === "COMPANY" ? "vision consolidée" : "restreint à ses agences"}</span>
        <span style={{ display: "flex", gap: 12, alignItems: "center" }}>
          <span>{grants.size} droit(s) accordé(s){dirty ? " · modifications non enregistrées" : ""}</span>
          {!locked && (
            <button className="btn btn-primary btn-sm" onClick={save} disabled={!dirty || pending}>
              <Save size={14} /> {pending ? <><Spinner size={13} /> Enregistrement…</> : "Enregistrer"}
            </button>
          )}
        </span>
      </div>
    </>
  );
}
