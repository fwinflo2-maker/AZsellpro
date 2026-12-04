"use client";

import { useState } from "react";
import { MATRIX_ACTIONS, MODULES, MODULE_LABEL } from "./labels";

/**
 * Matrice modules × actions en cases à cocher — utilisée par l'éditeur de profil.
 * `grants` = ensemble « module:action » accordé(s).
 */
export function PermissionMatrix({
  grants,
  onToggle,
  disabled,
}: {
  grants: ReadonlySet<string>;
  onToggle: (module: string, action: string) => void;
  disabled?: boolean;
}) {
  return (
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
                const key = `${m}:${a.key}`;
                return (
                  <td key={a.key}>
                    <input
                      type="checkbox"
                      className="perm-check"
                      checked={grants.has(key)}
                      disabled={disabled}
                      onChange={() => onToggle(m, a.key)}
                      aria-label={`${MODULE_LABEL[m]} — ${a.label}`}
                    />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** État local « grants » d'une matrice de profil (init depuis une liste "m:a"). */
export function useGrantSet(initial: string[]) {
  const [grants, setGrants] = useState<Set<string>>(() => new Set(initial));
  const toggle = (module: string, action: string) => {
    const key = `${module}:${action}`;
    setGrants((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };
  const reset = (keys: string[]) => setGrants(new Set(keys));
  return { grants, toggle, reset };
}
