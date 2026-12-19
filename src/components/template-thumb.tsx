import type { CSSProperties } from "react";
import type { PdfStyle } from "@/lib/pdf/pdf-templates";

export function initialsOf(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("");
}

/** Miniature A4 d'un modèle, dessinée en CSS avec les couleurs et la mise en page du PDF. */
export function TemplateThumb({ style: s, name, logo, large }: { style: PdfStyle; name: string; logo: string; large?: boolean }) {
  const band = s.header === "band";
  const grad = `linear-gradient(90deg, ${s.brandFrom}, ${s.brandTo})`;
  const rule = s.stripe ? `linear-gradient(90deg, ${s.stripe.map((c, i, a) => `${c} ${(i / a.length) * 100}% ${((i + 1) / a.length) * 100}%`).join(", ")})` : s.gold;
  const header: CSSProperties = band
    ? { background: grad, color: "#fff", borderBottom: "3px solid transparent", borderImage: `${rule.startsWith("linear") ? rule : `linear-gradient(${rule}, ${rule})`} 1` }
    : s.header === "classic"
      ? { background: `linear-gradient(90deg, #fff 52%, ${s.accentSoft} 52%)`, color: s.navy, borderBottom: "3px solid transparent", borderImage: `${grad} 1` }
      : { background: "#fff", color: s.navy, borderTop: `3px solid ${s.brandFrom}`, borderBottom: `1px solid ${s.accentLine}` };
  return (
    <div className={`tpl-thumb${large ? " is-large" : ""}`} aria-hidden="true">
      <div className="tpl-h" style={header}>
        <div className="tpl-logo" style={{ background: logo ? "transparent" : band ? "#fff" : s.accentSoft, color: s.accent }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {logo ? <img src={logo} alt="" /> : initialsOf(name) || "AZ"}
        </div>
        <div className="tpl-co">
          <b style={{ color: band ? "#fff" : s.navy }}>{name || "Votre société"}</b>
          <i style={{ background: band ? s.onBrand : s.accentLine }} />
          <i style={{ background: band ? s.onBrand : s.accentLine, width: "60%" }} />
        </div>
        <div className="tpl-title">
          <b style={{ color: band ? "#fff" : s.accent, letterSpacing: s.header === "minimal" ? ".08em" : 0 }}>{s.header === "minimal" ? "FACTURE" : "Facture"}</b>
          <span style={band ? { background: s.gold, color: s.navy } : s.header === "classic" ? { background: s.accent, color: "#fff" } : { border: `1px solid ${s.accent}`, color: s.accent }}>FA-0042</span>
        </div>
      </div>
      <div className="tpl-body">
        <div className="tpl-card" style={{ background: s.surface, borderColor: s.border }} />
        <div className="tpl-th" style={s.table === "lined" ? { borderBottom: `2px solid ${s.accent}` } : { background: grad }} />
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="tpl-tr" style={{ background: s.table === "filled" && i % 2 ? s.surface : "transparent", borderColor: s.border }} />
        ))}
        <div className="tpl-foot">
          <div className="tpl-words" style={{ background: s.surface, borderLeft: `2px solid ${s.accent}` }} />
          <div className="tpl-total" style={{ background: grad }} />
        </div>
      </div>
      <div className="tpl-bottom" style={{ background: grad }} />
    </div>
  );
}
