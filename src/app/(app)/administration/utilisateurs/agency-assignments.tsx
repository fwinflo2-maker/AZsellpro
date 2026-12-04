"use client";

import { useState } from "react";
import { Globe, Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import { OverrideMatrix } from "./override-matrix";
import { SCOPE_LABEL } from "./labels";
import type { AccessDraft, AgencyOption, PermissionOverrideRow, RoleRow } from "./types";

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
  const [expanded, setExpanded] = useState<string | null>(null);
  const [pickAgency, setPickAgency] = useState("");

  const allAgencies = draft.agencyIds.length === 0;
  const agencyById = new Map(agencies.map((a) => [a.id, a]));

  const overridesFor = (agencyId: string) => draft.overrides.filter((o) => o.agencyId === agencyId);
  const setOverridesFor = (agencyId: string, next: PermissionOverrideRow[]) => {
    onChange({
      ...draft,
      overrides: [...draft.overrides.filter((o) => o.agencyId !== agencyId), ...next],
    });
  };

  function toggleAgency(agencyId: string) {
    const has = draft.agencyIds.includes(agencyId);
    const agencyIds = has ? draft.agencyIds.filter((x) => x !== agencyId) : [...draft.agencyIds, agencyId];
    // Nettoie les surcharges des agences retirées.
    const overrides = draft.overrides.filter((o) => o.agencyId === "" || agencyIds.includes(o.agencyId));
    const agencyRoles = { ...draft.agencyRoles };
    if (has) delete agencyRoles[agencyId];
    onChange({ ...draft, agencyIds, agencyRoles, overrides });
  }

  function addAgency() {
    if (!pickAgency || draft.agencyIds.includes(pickAgency)) return;
    onChange({ ...draft, agencyIds: [...draft.agencyIds, pickAgency] });
    setPickAgency("");
  }

  const available = agencies.filter((a) => !draft.agencyIds.includes(a.id));

  return (
    <div className="field" style={{ marginBottom: 0 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <span style={{ fontSize: 11.5, fontWeight: 650, color: "var(--ink-3)" }}>Rattachements</span>
        <small style={{ color: "var(--faint)", fontSize: 10.5 }}>
          {allAgencies ? "Toutes les agences (profil principal)" : `${draft.agencyIds.length} agence(s) dédiée(s)`}
        </small>
      </div>

      {/* Basculer toutes agences ↔ agences dédiées */}
      <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
        <button type="button" disabled={disabled} onClick={() => onChange({ ...draft, agencyIds: [] })}
          style={{ ...chipStyle(allAgencies), display: "inline-flex", alignItems: "center", gap: 6 }}>
          <Globe size={12} /> Toutes les agences
        </button>
        {!allAgencies && draft.agencyIds.map((aid) => {
          const a = agencyById.get(aid);
          if (!a) return null;
          const on = draft.agencyIds.includes(aid);
          return (
            <button key={aid} type="button" disabled={disabled} onClick={() => toggleAgency(aid)}
              style={chipStyle(on)}>
              {a.code} — {a.name}
            </button>
          );
        })}
      </div>

      {/* Lignes agence + profil */}
      {!allAgencies && (
        <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
          {draft.agencyIds.map((aid) => {
            const a = agencyById.get(aid);
            if (!a) return null;
            const roleId = draft.agencyRoles[aid] ?? "";
            const ovCount = overridesFor(aid).length;
            const isOpen = expanded === aid;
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
                  <button type="button" disabled={disabled}
                    onClick={() => setExpanded(isOpen ? null : aid)}
                    style={{ ...chipStyle(ovCount > 0 || isOpen), display: "inline-flex", alignItems: "center", gap: 5 }}>
                    <SlidersHorizontal size={12} />
                    Ajuster les droits{ovCount ? ` (${ovCount})` : ""}
                  </button>
                  <button type="button" disabled={disabled} onClick={() => toggleAgency(aid)}
                    className="icon-btn" title="Retirer ce rattachement" style={{ marginLeft: "auto" }}>
                    <Trash2 size={14} />
                  </button>
                </div>
                {isOpen && (
                  <div style={{ marginTop: 10 }}>
                    <OverrideMatrix
                      agencyId={aid}
                      overrides={overridesFor(aid)}
                      onChange={(next) => setOverridesFor(aid, next)}
                      disabled={disabled}
                      title={`Surcharges sur ${a.code} — base : ${roleId ? roleLabel(roleId, roles) : roleLabel(draft.roleId, roles)}`}
                    />
                  </div>
                )}
              </div>
            );
          })}

          {available.length > 0 && !disabled && (
            <div style={{ display: "flex", gap: 8 }}>
              <select value={pickAgency} onChange={(e) => setPickAgency(e.target.value)} style={{ ...inputStyle, flex: "1 1 200px" }}>
                <option value="">Ajouter une agence…</option>
                {available.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
              </select>
              <button type="button" className="btn btn-secondary btn-sm" onClick={addAgency} disabled={!pickAgency}>
                <Plus size={13} /> Ajouter
              </button>
            </div>
          )}
        </div>
      )}

      {/* Surcharges « toutes agences » (profil principal) */}
      <div style={{ marginTop: 12 }}>
        <OverrideMatrix
          agencyId=""
          overrides={overridesFor("")}
          onChange={(next) => setOverridesFor("", next)}
          disabled={disabled}
          title="Surcharges sur toutes les agences — base : profil principal"
        />
      </div>

      <small style={{ color: "var(--faint)", fontSize: 11, marginTop: 8, display: "block" }}>
        Profil « consolidé » sans agence dédiée = toutes les agences. Chaque agence peut avoir son propre profil et ses propres ajustements de droits.
      </small>
    </div>
  );
}

function chipStyle(on: boolean) {
  return {
    padding: "7px 12px", borderRadius: 999, fontSize: 12, fontWeight: 650,
    cursor: "pointer" as const,
    border: `1px solid ${on ? "var(--accent)" : "var(--line)"}`,
    background: on ? "var(--accent-soft)" : "var(--surface)",
    color: on ? "var(--accent-strong)" : "var(--ink-3)",
  };
}

function roleLabel(roleId: string, roles: RoleRow[]): string {
  return roles.find((r) => r.id === roleId)?.name ?? "…";
}
