"use client";

import { Building2, Check, Store } from "lucide-react";
import { MODULE_LABEL } from "./labels";
import { SPECIAL_RIGHT_LABELS, isSpecialRightCode } from "@/lib/profiles";
import type { RoleRow } from "./types";

const ACTION_SHORT: Record<string, string> = {
  view: "Voir", create: "Créer", edit: "Modifier", delete: "Supprimer", validate: "Valider",
  reject: "Rejeter", cancel: "Annuler", close: "Clôturer", print: "Imprimer", export: "Exporter",
};

/** Résume les droits d'un profil : « Ventes — Voir, Créer… » (hors imprimer/exporter). */
function summarize(grants: string[]): { module: string; actions: string[] }[] {
  const byModule = new Map<string, Set<string>>();
  for (const g of grants) {
    const [m, a] = g.split(":");
    if (!MODULE_LABEL[m]) continue;
    if (!byModule.has(m)) byModule.set(m, new Set());
    byModule.get(m)!.add(a);
  }
  return Object.keys(MODULE_LABEL)
    .filter((m) => byModule.has(m))
    .map((m) => ({
      module: MODULE_LABEL[m],
      actions: ["view", "create", "edit", "delete", "validate", "cancel", "close"]
        .filter((a) => byModule.get(m)!.has(a))
        .map((a) => ACTION_SHORT[a]),
    }));
}

function specialLabel(code: string, limit: number | null): string {
  const meta = isSpecialRightCode(code) ? SPECIAL_RIGHT_LABELS[code] : null;
  const base = meta?.label ?? code;
  if (limit == null) return base;
  return `${base} ≤ ${limit}${meta?.hasLimit === "percent" ? " %" : ""}`;
}

/**
 * Sélecteur de profil : cartes groupées « entreprise » / « agence » avec
 * description, droits par module et droits spéciaux du profil choisi.
 */
export function ProfilePicker({ roles, value, onChange, disabled }: {
  roles: RoleRow[];
  value: string;
  onChange: (roleId: string) => void;
  disabled?: boolean;
}) {
  const groups = [
    { key: "COMPANY", title: "Profils d'entreprise — toutes les agences", icon: Building2, items: roles.filter((r) => r.scope === "COMPANY") },
    { key: "AGENCY", title: "Profils d'agence — agences attribuées", icon: Store, items: roles.filter((r) => r.scope !== "COMPANY") },
  ].filter((g) => g.items.length);
  const selected = roles.find((r) => r.id === value);

  return (
    <div className="field" style={{ marginBottom: 0 }}>
      <span style={{ fontSize: 11.5, fontWeight: 650, color: "var(--ink-3)" }}>Profil métier</span>
      {groups.map((g) => {
        const Icon = g.icon;
        return (
          <div key={g.key} style={{ marginTop: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: "var(--faint)", fontWeight: 650, marginBottom: 6 }}>
              <Icon size={12} /> {g.title}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 6 }}>
              {g.items.map((r) => {
                const on = r.id === value;
                return (
                  <button key={r.id} type="button" disabled={disabled} onClick={() => onChange(r.id)}
                    style={{
                      textAlign: "left", padding: "8px 10px", borderRadius: 10, cursor: disabled ? "default" : "pointer",
                      border: `1px solid ${on ? "var(--accent)" : "var(--line)"}`,
                      background: on ? "var(--accent-soft)" : "var(--surface)",
                      color: on ? "var(--accent-strong)" : "var(--ink-2)", font: "inherit", fontSize: 12, fontWeight: 650,
                      display: "flex", alignItems: "center", gap: 6,
                    }}>
                    {on && <Check size={13} />} <span>{r.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}

      {selected && (
        <div style={{ marginTop: 10, padding: "10px 12px", border: "1px solid var(--line)", borderRadius: 10, background: "var(--canvas, #fbfcfe)" }}>
          {selected.description && <p style={{ margin: "0 0 8px", fontSize: 12, color: "var(--ink-3)", lineHeight: 1.5 }}>{selected.description}</p>}
          <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
            {summarize(selected.grants).map((s) => (
              <div key={s.module} style={{ display: "flex", gap: 8, fontSize: 11.5 }}>
                <b style={{ minWidth: 110, color: "var(--ink-2)" }}>{s.module}</b>
                <span style={{ color: "var(--muted)" }}>{s.actions.join(" · ") || "Imprimer / exporter"}</span>
              </div>
            ))}
            {selected.grants.length === 0 && <span style={{ fontSize: 11.5, color: "var(--muted)" }}>Aucun droit défini pour ce profil.</span>}
          </div>
          {selected.specialRights.filter((s) => s.agencyId === "" || !s.agencyId).length > 0 && (
            <div style={{ marginTop: 8, display: "flex", gap: 5, flexWrap: "wrap" }}>
              {selected.specialRights.map((s) => (
                <span key={`${s.code}-${s.agencyId}`} className="pill blue" style={{ fontSize: 10.5 }}><i />{specialLabel(s.code, s.numericLimit)}</span>
              ))}
            </div>
          )}
          <small style={{ display: "block", marginTop: 8, color: "var(--faint)", fontSize: 11 }}>
            {selected.scope === "COMPANY"
              ? "Accès consolidé à toutes les agences : aucun rattachement nécessaire."
              : "Ce profil agit uniquement dans les agences cochées ci-dessous (au moins une)."}
          </small>
        </div>
      )}
    </div>
  );
}
