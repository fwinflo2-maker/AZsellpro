"use client";

import { SPECIAL_RIGHT_CODES, SPECIAL_RIGHT_LABELS } from "@/lib/profiles";

/**
 * Éditeur des droits spéciaux — PROMPT A §5.
 * Deux modes :
 *  - « role » : les droits du profil lui-même (agencyId "" = toutes agences).
 *  - « user » : surcharges par rapport aux droits hérités du profil —
 *    trois états par code : hérité / accordé (+ plafond) / refusé.
 */

export interface RoleSpecialRightRow {
  code: string;
  numericLimit: number | null;
}

export interface UserSpecialRightRow {
  code: string;
  numericLimit: number | null;
  granted: boolean;
}

const inputStyle: React.CSSProperties = {
  width: 130, padding: "6px 9px", borderRadius: 8, border: "1px solid var(--line)",
  font: "inherit", fontSize: 12, color: "var(--ink)", background: "var(--surface)",
};

function LimitInput({
  code, value, onChange, disabled,
}: { code: string; value: number | null; onChange: (v: number | null) => void; disabled?: boolean }) {
  const kind = SPECIAL_RIGHT_LABELS[code as keyof typeof SPECIAL_RIGHT_LABELS]?.hasLimit;
  if (!kind) return null;
  return (
    <input
      style={inputStyle}
      type="number" min={0} step={kind === "percent" ? 0.5 : 1000}
      placeholder={kind === "percent" ? "illimité %" : "illimité FCFA"}
      value={value ?? ""}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}
      aria-label={`Plafond ${SPECIAL_RIGHT_LABELS[code as keyof typeof SPECIAL_RIGHT_LABELS]?.label}`}
    />
  );
}

/** Droits spéciaux d'un profil (remplacement complet, agence "" uniquement en UI). */
export function RoleSpecialRightsEditor({
  rights,
  onChange,
  disabled,
}: {
  rights: RoleSpecialRightRow[];
  onChange: (next: RoleSpecialRightRow[]) => void;
  disabled?: boolean;
}) {
  const has = (code: string) => rights.some((r) => r.code === code);
  const limitOf = (code: string) => rights.find((r) => r.code === code)?.numericLimit ?? null;

  function set(code: string, granted: boolean, limit?: number | null) {
    const rest = rights.filter((r) => r.code !== code);
    onChange(granted ? [...rest, { code, numericLimit: limit ?? limitOf(code) }] : rest);
  }
  function setLimit(code: string, v: number | null) {
    onChange(rights.map((r) => (r.code === code ? { ...r, numericLimit: v } : r)));
  }

  return (
    <div style={{ overflowX: "auto", border: "1px solid var(--line)", borderRadius: 10 }}>
      <table className="perm-matrix">
        <thead>
          <tr><th style={{ textAlign: "left" }}>Droit spécial</th><th>Accordé</th><th>Plafond</th></tr>
        </thead>
        <tbody>
          {SPECIAL_RIGHT_CODES.map((code) => {
            const meta = SPECIAL_RIGHT_LABELS[code];
            return (
              <tr key={code}>
                <td>
                  <div className="cell-strong" style={{ fontSize: 12 }}>{meta.label}</div>
                  <div className="cell-muted" style={{ fontSize: 10.5 }}>{meta.hint}</div>
                </td>
                <td>
                  <input
                    type="checkbox"
                    className="perm-check"
                    checked={has(code)}
                    disabled={disabled}
                    onChange={(e) => set(code, e.target.checked)}
                    aria-label={meta.label}
                  />
                </td>
                <td>
                  <LimitInput code={code} value={limitOf(code)} disabled={disabled || !has(code)} onChange={(v) => setLimit(code, v)} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Surcharges de droits spéciaux d'un utilisateur (par rapport au profil). */
export function UserSpecialRightsEditor({
  overrides,
  onChange,
  disabled,
}: {
  overrides: UserSpecialRightRow[];
  onChange: (next: UserSpecialRightRow[]) => void;
  disabled?: boolean;
}) {
  const stateOf = (code: string): "inherit" | "grant" | "deny" => {
    const o = overrides.find((x) => x.code === code);
    if (!o) return "inherit";
    return o.granted ? "grant" : "deny";
  };
  const limitOf = (code: string) => overrides.find((x) => x.code === code)?.numericLimit ?? null;

  function cycle(code: string) {
    if (disabled) return;
    const current = stateOf(code);
    const next = current === "inherit" ? "grant" : current === "grant" ? "deny" : "inherit";
    const rest = overrides.filter((x) => x.code !== code);
    if (next === "inherit") { onChange(rest); return; }
    onChange([...rest, { code, granted: next === "grant", numericLimit: limitOf(code) }]);
  }
  function setLimit(code: string, v: number | null) {
    onChange(overrides.map((o) => (o.code === code ? { ...o, numericLimit: v } : o)));
  }

  return (
    <div style={{ overflowX: "auto", border: "1px solid var(--line)", borderRadius: 10 }}>
      <table className="perm-matrix">
        <thead>
          <tr><th style={{ textAlign: "left" }}>Droit spécial</th><th>Surcharge</th><th>Plafond</th></tr>
        </thead>
        <tbody>
          {SPECIAL_RIGHT_CODES.map((code) => {
            const meta = SPECIAL_RIGHT_LABELS[code];
            const st = stateOf(code);
            return (
              <tr key={code}>
                <td>
                  <div className="cell-strong" style={{ fontSize: 12 }}>{meta.label}</div>
                  <div className="cell-muted" style={{ fontSize: 10.5 }}>{meta.hint}</div>
                </td>
                <td>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => cycle(code)}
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
                <td>
                  {st === "grant" && (
                    <LimitInput code={code} value={limitOf(code)} disabled={disabled} onChange={(v) => setLimit(code, v)} />
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <small style={{ color: "var(--faint)", fontSize: 10.5, marginTop: 5, display: "block" }}>
        <b style={{ color: "var(--green)" }}>+</b> accordé · <b style={{ color: "var(--red)" }}>−</b> refusé · <b>·</b> hérité du profil — toutes agences
      </small>
    </div>
  );
}
