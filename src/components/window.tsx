// Cadre commun d'une « fenêtre » de l'ERP : une fonction = une page.
// En-tête compact (icône du module, domaine, titre, une phrase d'aide,
// actions éventuelles) puis le contenu — sans tuiles de présentation.

import type { CSSProperties, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

export type WindowDomain =
  | "ventes" | "achats" | "stocks" | "caisses" | "banque" | "tiers" | "comptabilite" | "general";

export function Window({ domain, eyebrow, title, subtitle, icon: Icon, actions, children }: {
  domain: WindowDomain;
  eyebrow: string;
  title: string;
  subtitle?: string;
  icon: LucideIcon;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="win" data-domain={domain}>
      <header className="win-head">
        <span className="win-icon"><Icon size={20} strokeWidth={1.9} /></span>
        <div className="win-title">
          <span className="eyebrow">{eyebrow}</span>
          <h1>{title}</h1>
          {subtitle && <p>{subtitle}</p>}
        </div>
        {actions && <div className="win-actions">{actions}</div>}
      </header>
      {children}
    </div>
  );
}

/** Message de succès / d'erreur en tête de fenêtre. */
export function Flash({ notice, error }: { notice?: string | null; error?: string | null }) {
  return (
    <>
      {notice && <p className="win-notice">{notice}</p>}
      {error && <p className="form-error" style={{ margin: 0 }}>{error}</p>}
    </>
  );
}

/** Style des champs de saisie des fenêtres. */
export const fieldInput: CSSProperties = {
  width: "100%",
  padding: "8px 10px",
  borderRadius: 8,
  border: "1px solid var(--line)",
  background: "var(--surface)",
  font: "inherit",
  fontSize: 13,
  color: "var(--ink)",
};

/** Petite carte d'indicateur. */
export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: string; tone?: "red" | "green" | "amber" | "accent" }) {
  // Les totaux de soldes s'affichent en rouge partout.
  const isBalance = /solde|reste/i.test(label) && !/ouverture/i.test(label);
  const color = isBalance || tone === "red" ? "var(--red)" : tone === "green" ? "var(--green)" : tone === "amber" ? "var(--amber, #b45309)" : tone === "accent" ? "var(--accent, #4f46e5)" : undefined;
  return (
    <article className="card" style={{ padding: 16 }}>
      <small style={{ color: "var(--muted)" }}>{label}</small>
      <b className="num" style={{ fontSize: 20, display: "block", color }}>{value}</b>
      {hint && <small style={{ color: "var(--faint)", fontSize: 10.5 }}>{hint}</small>}
    </article>
  );
}

export function StatRow({ children }: { children: ReactNode }) {
  return (
    <section className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))" }}>
      {children}
    </section>
  );
}
