"use client";

import { MATRIX_ACTIONS, MODULES, MODULE_LABEL } from "./labels";
import type { PermissionOverrideRow } from "./types";

/**
 * Matrice de surcharges « par rapport au profil » — trois états par case :
 * hérité (défaut), accordé (vert), refusé (rouge). Les surcharges accordées
 * ou refusées sont signalées visuellement et enregistrées comme overrides.
 */
export function OverrideMatrix({
  agencyId,
  overrides,
  onChange,
  disabled,
  title,
}: {
  /** Périmètre de ces surcharges — "" = toutes les agences. */
  agencyId: string;
  /** Surcharges de CE périmètre uniquement (déjà filtrées). */
  overrides: PermissionOverrideRow[];
  onChange: (next: PermissionOverrideRow[]) => void;
  disabled?: boolean;
  title?: string;
}) {
  const stateOf = (module: string, action: string): "inherit" | "grant" | "deny" => {
    const o = overrides.find((x) => x.module === module && x.action === action);
    if (!o) return "inherit";
    return o.granted ? "grant" : "deny";
  };

  function cycle(module: string, action: string) {
    if (disabled) return;
    const current = stateOf(module, action);
    const next = current === "inherit" ? "grant" : current === "grant" ? "deny" : "inherit";
    const filtered = overrides.filter((x) => !(x.module === module && x.action === action));
    if (next !== "inherit") {
      filtered.push({ agencyId, module, action, granted: next === "grant" });
    }
    onChange(filtered);
  }

  const count = overrides.length;

  return (
    <div>
      {title && (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 6 }}>
          <span style={{ fontSize: 11.5, fontWeight: 650, color: "var(--ink-3)" }}>{title}</span>
          <small style={{ color: "var(--faint)", fontSize: 10.5 }}>
            {count ? `${count} surcharge(s)` : "aucune surcharge"}
          </small>
        </div>
      )}
      <div style={{ overflowX: "auto", border: "1px solid var(--line)", borderRadius: 10 }}>
        <table className="perm-matrix">
          <thead>
            <tr>
              <th style={{ textAlign: "left" }}>Module</th>
              {MATRIX_ACTIONS.map((a) => <th key={a.key}>{a.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {MODULES.map((m) => (
              <tr key={m}>
                <td className="cell-strong" style={{ fontSize: 12 }}>{MODULE_LABEL[m]}</td>
                {MATRIX_ACTIONS.map((a) => {
                  const st = stateOf(m, a.key);
                  return (
                    <td key={a.key}>
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => cycle(m, a.key)}
                        title={st === "inherit" ? "Hérité du profil — cliquer pour accorder" : st === "grant" ? "Accordé (surcharge) — cliquer pour refuser" : "Refusé (surcharge) — cliquer pour revenir au profil"}
                        style={{
                          width: 26, height: 26, borderRadius: 7, border: "1px solid var(--line)",
                          cursor: disabled ? "default" : "pointer", fontSize: 12, fontWeight: 800,
                          display: "inline-grid", placeItems: "center",
                          background: st === "grant" ? "var(--green-soft, #ecfdf5)" : st === "deny" ? "var(--red-soft, #fef2f2)" : "var(--surface)",
                          color: st === "grant" ? "var(--green)" : st === "deny" ? "var(--red)" : "var(--faint)",
                          borderColor: st === "inherit" ? "var(--line)" : st === "grant" ? "var(--green)" : "var(--red)",
                        }}
                      >
                        {st === "inherit" ? "·" : st === "grant" ? "+" : "−"}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <small style={{ color: "var(--faint)", fontSize: 10.5, marginTop: 5, display: "block" }}>
        <b style={{ color: "var(--green)" }}>+</b> accordé · <b style={{ color: "var(--red)" }}>−</b> refusé · <b>·</b> hérité du profil
      </small>
    </div>
  );
}
