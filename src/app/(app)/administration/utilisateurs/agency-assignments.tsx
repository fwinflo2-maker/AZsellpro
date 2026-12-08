"use client";

import Link from "next/link";
import { Globe, Trash2 } from "lucide-react";
import { SCOPE_LABEL } from "./labels";
import type { AccessDraft, AgencyOption, RoleRow } from "./types";

const inputStyle = {
  padding: "8px 10px", borderRadius: 8, border: "1px solid var(--line)",
  background: "var(--surface)", font: "inherit", fontSize: 12.5, color: "var(--ink)",
} as const;

/**
 * Section « Rattachements » de la fiche utilisateur : lignes agence + profil,
 * option « Toutes les agences », surcharges de droits par périmètre.
 */
export function AgencyAssignments({
  draft,
  onChange,
  agencies,
  roles,
  disabled,
}: {
  draft: AccessDraft;
  onChange: (next: AccessDraft) => void;
  agencies: AgencyOption[];
  roles: RoleRow[];
  disabled?: boolean;
}) {

  const allAgencies = draft.agencyIds.length === 0;
  const agencyById = new Map(agencies.map((a) => [a.id, a]));

  function toggleAgency(agencyId: string) {
    const has = draft.agencyIds.includes(agencyId);
    const agencyIds = has ? draft.agencyIds.filter((x) => x !== agencyId) : [...draft.agencyIds, agencyId];
    // Nettoie les surcharges des agences retirées.
    const overrides = draft.overrides.filter((o) => o.agencyId === "" || agencyIds.includes(o.agencyId));
    const agencyRoles = { ...draft.agencyRoles };
    if (has) delete agencyRoles[agencyId];
    onChange({ ...draft, agencyIds, agencyRoles, overrides });
  }

  return (
    <div className="field" style={{ marginBottom: 0 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <span style={{ fontSize: 11.5, fontWeight: 650, color: "var(--ink-3)" }}>Rattachements</span>
        <small style={{ color: "var(--faint)", fontSize: 10.5 }}>
          {allAgencies ? "Toutes les agences (profil principal)" : `${draft.agencyIds.length} agence(s) dédiée(s)`}
        </small>
      </div>

      {/* Liste des agences existantes : cocher celles à associer à l'utilisateur */}
      <div style={{ marginTop: 8, border: "1px solid var(--line)", borderRadius: 10, overflow: "hidden" }}>
        <label style={{ display: "flex", alignItems: "center", gap: 9, padding: "9px 12px", cursor: disabled ? "default" : "pointer", background: allAgencies ? "var(--accent-soft)" : "var(--surface)", borderBottom: "1px solid var(--line)", fontSize: 12.5, fontWeight: 650 }}>
          <input type="radio" name="agency-scope" checked={allAgencies} disabled={disabled}
            onChange={() => onChange({ ...draft, agencyIds: [], agencyRoles: {}, overrides: draft.overrides.filter((o) => o.agencyId === "") })} />
          <Globe size={13} /> Toutes les agences
          <small style={{ marginLeft: "auto", color: "var(--faint)", fontWeight: 500 }}>accès consolidé</small>
        </label>
        {agencies.length === 0 ? (
          <div style={{ padding: "12px", fontSize: 12, color: "var(--muted)" }}>
            Aucune agence n’existe encore. <Link href="/administration/agences" style={{ color: "var(--accent-strong)", fontWeight: 650 }}>Créer une agence</Link> (le responsable est facultatif), puis revenez rattacher cet utilisateur.
          </div>
        ) : (
          <div style={{ maxHeight: 220, overflowY: "auto" }}>
            {agencies.map((a) => {
              const on = draft.agencyIds.includes(a.id);
              return (
                <label key={a.id} style={{ display: "flex", alignItems: "center", gap: 9, padding: "8px 12px", cursor: disabled ? "default" : "pointer", background: on ? "var(--accent-soft)" : "var(--surface)", borderTop: "1px solid var(--line)", fontSize: 12.5 }}>
                  <input type="checkbox" checked={on} disabled={disabled} onChange={() => toggleAgency(a.id)} />
                  <span className="pill blue" style={{ fontSize: 10.5 }}><i />{a.code}</span>
                  <span style={{ fontWeight: 600 }}>{a.name}</span>
                </label>
              );
            })}
          </div>
        )}
      </div>

      {/* Lignes agence + profil */}
      {!allAgencies && (
        <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
          {draft.agencyIds.map((aid) => {
            const a = agencyById.get(aid);
            if (!a) return null;
            const roleId = draft.agencyRoles[aid] ?? "";
            return (
              <div key={aid} style={{ border: "1px solid var(--line)", borderRadius: 10, padding: "10px 12px", background: "var(--canvas, #fbfcfe)" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span className="pill blue" style={{ fontSize: 10.5 }}><i />{a.code}</span>
                  <span style={{ fontSize: 12, fontWeight: 650, color: "var(--ink)" }}>{a.name}</span>
                  <select
                    value={roleId}
                    disabled={disabled}
                    onChange={(e) => onChange({
                      ...draft,
                      agencyRoles: { ...draft.agencyRoles, [aid]: e.target.value },
                    })}
                    style={{ ...inputStyle, flex: "1 1 180px", maxWidth: 260 }}
                    title="Profil sur cette agence — vide = profil principal du compte"
                  >
                    <option value="">Profil principal ({roleLabel(draft.roleId, roles)})</option>
                    {roles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} — {SCOPE_LABEL[r.scope] ?? r.scope}{r.isSystem ? " (système)" : ""}
                      </option>
                    ))}
                  </select>
                  <button type="button" disabled={disabled} onClick={() => toggleAgency(aid)}
                    className="icon-btn" title="Retirer ce rattachement" style={{ marginLeft: "auto" }}>
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            );
          })}

        </div>
      )}

      <small style={{ color: "var(--faint)", fontSize: 11, marginTop: 8, display: "block" }}>
        Les droits sont déjà définis par le profil : aucun ajustement manuel n’est nécessaire. Une agence peut avoir son propre profil si besoin.
      </small>
    </div>
  );
}

function roleLabel(roleId: string, roles: RoleRow[]): string {
  return roles.find((r) => r.id === roleId)?.name ?? "…";
}
