"use client";

import { MODULE_LABEL, postLabel } from "./labels";
import { SPECIAL_RIGHT_LABELS, isSpecialRightCode } from "@/lib/profiles";
import type { RoleRow } from "./types";

const ACTION_SHORT: Record<string, string> = {
  view: "Voir", create: "Créer", edit: "Modifier", delete: "Supprimer", validate: "Valider",
  cancel: "Annuler", close: "Clôturer",
};

/** Fonctionnalités d'un poste : « Ventes — Voir · Créer… » (hors imprimer/exporter). */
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
      actions: Object.keys(ACTION_SHORT).filter((a) => byModule.get(m)!.has(a)).map((a) => ACTION_SHORT[a]),
    }));
}

function specialLabel(code: string, limit: number | null): string {
  const meta = isSpecialRightCode(code) ? SPECIAL_RIGHT_LABELS[code] : null;
  const base = meta?.label ?? code;
  if (limit == null) return base;
  return `${base} ≤ ${limit}${meta?.hasLimit === "percent" ? " %" : ""}`;
}

/** Ce que le poste permet de faire (lecture seule). */
export function PostFeatures({ role }: { role: RoleRow }) {
  const specials = role.specialRights.filter((s) => !s.agencyId);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
      {summarize(role.grants).map((s) => (
        <div key={s.module} style={{ display: "flex", gap: 8, fontSize: 11.5 }}>
          <b style={{ minWidth: 110, color: "var(--ink-2)" }}>{s.module}</b>
          <span style={{ color: "var(--muted)" }}>{s.actions.join(" · ") || "Imprimer / exporter"}</span>
        </div>
      ))}
      {role.grants.length === 0 && <span style={{ fontSize: 11.5, color: "var(--muted)" }}>Aucune fonctionnalité définie pour ce poste.</span>}
      {specials.length > 0 && (
        <div style={{ marginTop: 6, display: "flex", gap: 5, flexWrap: "wrap" }}>
          {specials.map((s) => (
            <span key={s.code} className="pill blue" style={{ fontSize: 10.5 }}><i />{specialLabel(s.code, s.numericLimit)}</span>
          ))}
        </div>
      )}
    </div>
  );
}

/** Choix du poste : ses fonctionnalités s'affichent aussitôt, sans réglage. */
export function ProfilePicker({ roles, value, onChange, disabled }: {
  roles: RoleRow[];
  value: string;
  onChange: (roleId: string) => void;
  disabled?: boolean;
}) {
  const company = roles.filter((r) => r.scope === "COMPANY");
  const agency = roles.filter((r) => r.scope !== "COMPANY");
  const selected = roles.find((r) => r.id === value);

  return (
    <div>
      <label className="field"><span>Poste</span>
        <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}
          style={{ width: "100%", padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)", background: "var(--surface)", font: "inherit", fontSize: 13, color: "var(--ink)" }}>
          <option value="">— Choisir le poste —</option>
          {agency.length > 0 && (
            <optgroup label="Postes d'agence">
              {agency.map((r) => <option key={r.id} value={r.id}>{postLabel(r.name)}</option>)}
            </optgroup>
          )}
          {company.length > 0 && (
            <optgroup label="Postes au siège (toutes les agences)">
              {company.map((r) => <option key={r.id} value={r.id}>{postLabel(r.name)}</option>)}
            </optgroup>
          )}
        </select>
      </label>

      {selected && (
        <div style={{ marginTop: 8, padding: "10px 12px", border: "1px solid var(--line)", borderRadius: 10, background: "var(--canvas, #fbfcfe)" }}>
          <p style={{ margin: "0 0 8px", fontSize: 12, color: "var(--ink-3)", lineHeight: 1.5 }}>
            {selected.description || "Fonctionnalités attribuées automatiquement :"}
          </p>
          <PostFeatures role={selected} />
        </div>
      )}
    </div>
  );
}
